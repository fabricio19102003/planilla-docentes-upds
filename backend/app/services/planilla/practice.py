"""The ``PracticePlanillaGenerator``: practice (asistencial) payroll from manual attendance logs."""
from __future__ import annotations

import logging
from datetime import date
from pathlib import Path
from typing import TYPE_CHECKING, Optional

from openpyxl import Workbook
from sqlalchemy.orm import Session

from app.models.designation import Designation
from app.models.practice_attendance import PracticeAttendanceLog
from app.models.practice_planilla import PracticePlanillaOutput
from app.models.teacher import Teacher
from app.services import app_settings_service
from app.services.payment_overrides import normalize_payment_overrides, validate_payment_override_targets
from app.services.payroll_schedule_source_service import PayrollScheduleSource, payroll_schedule_sources
from app.services.planilla import practice_coverage, practice_rows
from app.services.planilla.amounts import calculation_totals
from app.services.planilla.dto import EffectiveDesignationRange, MonthBlock, PayrollDataError, PlanillaRow
from app.services.planilla.excel_body import apply_formatting, write_data_row
from app.services.planilla.excel_headers import set_column_widths, write_column_headers, write_weekday_row
from app.services.planilla.excel_mixin import PlanillaWorkbookMixin
from app.services.planilla.excel_profile import PRACTICE_PROFILE
from app.services.planilla.hours import _is_excluded
from app.services.planilla.periods import _build_month_blocks, _resolve_payroll_period
from app.services.planilla.persistence import persist_planilla_output, save_workbook
from app.services.planilla.practice_dto import PracticePlanillaResult
from app.services.planilla.source_rows import load_teachers, source_effective_range, stamp_source

if TYPE_CHECKING:
    from app.schemas.planilla import ExcludedDaySchema

# Keeps the logger name the monolithic module used so log filters keep matching.
logger = logging.getLogger("app.services.practice_planilla_generator")


class PracticePlanillaGenerator(PlanillaWorkbookMixin):
    """
    Generates the monthly practice-teacher payroll Excel file.

    Usage::

        gen = PracticePlanillaGenerator(output_dir="backend/data/output")
        result = gen.generate(db, month=3, year=2026)
        print(result.file_path)
    """

    profile = PRACTICE_PROFILE

    def __init__(self, output_dir: str = "backend/data/output"):
        # Created lazily on save: read-only consumers must not touch the filesystem.
        self.output_dir = Path(output_dir)

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    def generate(
        self,
        db: Session,
        month: int,
        year: int,
        payment_overrides: Optional[dict[str, float]] = None,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        discount_mode: str = "attendance",
        excluded_days: "list[ExcludedDaySchema] | None" = None,
    ) -> PracticePlanillaResult:
        """
        Generate the practice planilla Excel for a given month/year.

        Args:
            db: SQLAlchemy session
            month: Month number (1-12)
            year: Calendar year
            payment_overrides: Optional admin adjustments
            start_date: Optional start of attendance window
            end_date: Optional end of attendance window
            discount_mode: "attendance" (apply discounts) or "full" (no discounts)
            excluded_days: Optional list of days to exclude from the planilla.

        Returns:
            PracticePlanillaResult with file path and statistics
        """
        if payment_overrides is None:
            payment_overrides = {}
        payment_overrides = normalize_payment_overrides(payment_overrides)
        if excluded_days is None:
            excluded_days = []

        logger.info(
            "PracticePlanillaGenerator.generate: month=%d year=%d start=%s end=%s discount_mode=%s excluded_days=%d",
            month, year, start_date, end_date, discount_mode, len(excluded_days),
        )

        # Step 1: Build data
        rows, warnings = self._build_planilla_data(
            db, month, year,
            start_date=start_date, end_date=end_date,
            discount_mode=discount_mode,
            excluded_days=excluded_days,
        )
        validate_payment_override_targets(rows, payment_overrides)
        logger.info("Built %d practice planilla rows", len(rows))

        # Step 2: Create workbook
        blocks = _build_month_blocks(month, year, start_date, end_date)
        wb = self._create_workbook(rows, month, year, payment_overrides, blocks)

        # Step 3: Save file
        file_path = save_workbook(wb, self.output_dir, f"planilla_practicas_{month:02d}_{year}.xlsx")
        logger.info("Saved practice planilla to %s", file_path)

        # Step 4: Persist to DB
        total_hours, snapshot, total_payment, unique_teachers = calculation_totals(
            rows, payment_overrides, self._get_row_override,
            month=month, year=year, start_date=start_date, end_date=end_date,
            discount_mode=discount_mode, excluded_days=excluded_days,
        )
        planilla_output = self._persist_planilla_output(
            db=db,
            month=month,
            year=year,
            file_path=str(file_path),
            total_teachers=unique_teachers,
            total_hours=total_hours,
            total_payment=total_payment,
            payment_overrides=payment_overrides,
            start_date=start_date,
            end_date=end_date,
            discount_mode=discount_mode,
            excluded_days=excluded_days,
            calculation_snapshot=snapshot,
        )

        return PracticePlanillaResult(
            file_path=str(file_path),
            month=month,
            year=year,
            total_teachers=unique_teachers,
            total_rows=len(rows),
            total_hours=total_hours,
            total_payment=total_payment,
            planilla_output_id=planilla_output.id if planilla_output else None,
            warnings=warnings,
            discount_mode=discount_mode,
        )

    def _effective_period(
        self,
        month: int,
        year: int,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
    ) -> tuple[date, date]:
        """Resolve the period using the same semantics as generation."""
        period_start, period_end, _ = _resolve_payroll_period(
            month, year, start_date, end_date,
        )
        return period_start, period_end

    def _validate_attendance_coverage(
        self,
        db: Session,
        sources: list[PayrollScheduleSource],
        period_start: date,
        period_end: date,
        excluded_days: "list[ExcludedDaySchema] | None" = None,
    ) -> dict[str, list[PracticeAttendanceLog]]:
        """Require exactly one valid practice log for every payable slot."""
        return practice_coverage.validate_attendance_coverage(
            db, sources, period_start, period_end, excluded_days,
        )

    # ------------------------------------------------------------------
    # Data building
    # ------------------------------------------------------------------

    def _build_planilla_data(
        self,
        db: Session,
        month: int,
        year: int,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        discount_mode: str = "attendance",
        excluded_days: "list[ExcludedDaySchema] | None" = None,
    ) -> tuple[list[PlanillaRow], list[str]]:
        """
        Build PlanillaRow list from practice designations + manual attendance.

        Practice attendance logic:
          - No biometric — manual PracticeAttendanceLog is the ONLY source
          - If no attendance logs exist, teachers get full pay (same as Model C)
          - Absent hours are summed directly from logs where status == "absent"
          - discount_mode="full" → skip attendance, everyone gets full pay
          - excluded_days: optional admin day exclusions (same semantics as regular planilla)
        """
        warnings: list[str] = []

        # Rate and active period from app_settings
        hourly_rate = app_settings_service.get_practice_hourly_rate(db)
        active_period = app_settings_service.get_active_academic_period(db)

        period_start, period_end, _ = _resolve_payroll_period(month, year, start_date, end_date)
        sources = payroll_schedule_sources(
            db,
            academic_period=active_period,
            period_start=period_start,
            period_end=period_end,
            activity_kind="practice",
            explicit_cutoff=start_date is not None,
        )
        if not sources:
            warnings.append("No hay fuentes horarias de práctica para el período solicitado")
            return [], warnings

        exclusions = excluded_days or []
        att_index = self._load_attendance_index(
            db, sources, period_start, period_end, discount_mode, exclusions,
        )
        teachers = load_teachers(db, sources)

        # One row per immutable schedule source interval.
        planilla_rows: list[PlanillaRow] = []
        for source in sources:
            teacher = teachers.get(source.teacher_ci)
            if teacher is None:
                raise PayrollDataError(
                    f"La fuente práctica {source.source_key} referencia al docente CI {source.teacher_ci}, que no existe",
                    code="missing_teacher",
                )

            desig = source.designation_adapter()
            logs = [
                record
                for record in att_index.get(source.source_key, [])
                if source.effective_from <= record.date <= source.effective_to
                and not _is_excluded(
                    record.date,
                    desig.semester,
                    desig.subject,
                    desig.group_code,
                    exclusions,
                )
            ]

            row = self._build_row(
                teacher=teacher,
                desig=desig,
                logs=logs,
                discount_mode=discount_mode,
                hourly_rate=hourly_rate,
                start_date=start_date,
                end_date=end_date,
                month=month,
                year=year,
                excluded_days=exclusions,
                effective_range=source_effective_range(source, period_start, period_end, start_date),
            )
            stamp_source(row, source)
            planilla_rows.append(row)

        # Sort: by teacher name, then subject, then group
        planilla_rows.sort(key=lambda r: (r.teacher_name, r.subject, r.group_code))

        logger.info(
            "_build_planilla_data (practice): %d rows, %d teachers",
            len(planilla_rows),
            len({r.teacher_ci for r in planilla_rows}),
        )
        return planilla_rows, warnings

    def _load_attendance_index(
        self,
        db: Session,
        sources: list[PayrollScheduleSource],
        period_start: date,
        period_end: date,
        discount_mode: str,
        exclusions: "list[ExcludedDaySchema]",
    ) -> dict[str, list[PracticeAttendanceLog]]:
        """Manual logs by source key, after validating coverage (skipped in "full" mode)."""
        if discount_mode == "full":
            logger.info(
                "discount_mode=full — skipping practice attendance queries, "
                "paying contract/schedule/exclusion hours"
            )
            return {}
        return self._validate_attendance_coverage(db, sources, period_start, period_end, exclusions)

    def _build_row(
        self,
        teacher: Teacher,
        desig: Designation,
        logs: list[PracticeAttendanceLog],
        discount_mode: str = "attendance",
        hourly_rate: float = practice_rows.PRACTICE_RATE_PER_HOUR,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        month: int = 0,
        year: int = 0,
        excluded_days: "list[ExcludedDaySchema] | None" = None,
        effective_range: EffectiveDesignationRange | None = None,
    ) -> PlanillaRow:
        """Build a single PlanillaRow for a practice designation (see ``practice_rows.build_row``)."""
        return practice_rows.build_row(
            teacher, desig, logs,
            discount_mode=discount_mode,
            hourly_rate=hourly_rate,
            start_date=start_date,
            end_date=end_date,
            month=month,
            year=year,
            excluded_days=excluded_days,
            effective_range=effective_range,
        )

    # ------------------------------------------------------------------
    # Workbook creation
    # ------------------------------------------------------------------

    def _create_workbook(
        self,
        rows: list[PlanillaRow],
        month: int,
        year: int,
        payment_overrides: dict[str, float],
        blocks: list[MonthBlock],
    ) -> Workbook:
        """Create the Excel workbook with a single Planilla sheet."""
        wb = Workbook()

        ws = wb.create_sheet(title=self.profile.sheet_title, index=0)
        if len(wb.worksheets) > 1:
            default_sheet = wb.worksheets[1]
            del wb[default_sheet.title]

        scols = self._get_summary_cols(blocks)
        total_cols = scols['observaciones']

        self._write_headers(ws, month, year, blocks, scols, total_cols)
        last_data_row = self._write_data_rows(
            ws, rows, month, year, payment_overrides, blocks, scols
        )
        self._write_totals_row(
            ws, rows, last_data_row + 1, payment_overrides,
            blocks, scols, total_cols,
        )
        self._apply_formatting(ws, last_data_row + 1, total_cols)

        return wb

    def _write_column_headers(
        self, ws, blocks: list[MonthBlock], scols: dict[str, int],
    ) -> None:
        """Row 5: Actual column headers including day numbers."""
        write_column_headers(ws, blocks, scols, self.profile)

    def _write_weekday_row(
        self, ws, blocks: list[MonthBlock],
        scols: dict[str, int], total_cols: int,
    ) -> None:
        """Row 6: Day-of-week letters under each day column."""
        write_weekday_row(ws, blocks, total_cols)

    def _set_column_widths(
        self, ws, blocks: list[MonthBlock], scols: dict[str, int],
    ) -> None:
        """Set column widths."""
        set_column_widths(ws, blocks, scols, self.profile)

    def _write_data_row(
        self, ws, row_num: int, data: PlanillaRow,
        payment_overrides: dict[str, float],
        all_rows: list[PlanillaRow],
        blocks: list[MonthBlock], scols: dict[str, int],
    ) -> None:
        """Write one practice teacher data row."""
        write_data_row(
            ws, row_num, data, payment_overrides, all_rows, blocks, scols,
            self.profile, self._get_row_override,
        )

    def _apply_formatting(self, ws, last_row: int, total_cols: int) -> None:
        """Apply freeze panes and print settings."""
        apply_formatting(ws, last_row, total_cols)

    # ------------------------------------------------------------------
    # DB persistence
    # ------------------------------------------------------------------

    def _persist_planilla_output(
        self,
        db: Session,
        month: int,
        year: int,
        file_path: str,
        total_teachers: int,
        total_hours: int,
        total_payment: float,
        payment_overrides: Optional[dict[str, float]] = None,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        discount_mode: str = "attendance",
        excluded_days: "list[ExcludedDaySchema] | None" = None,
        calculation_snapshot: dict | None = None,
    ) -> Optional[PracticePlanillaOutput]:
        """Create or update a PracticePlanillaOutput record (upsert by month/year)."""
        return persist_planilla_output(
            PracticePlanillaOutput, logger, db, month, year, file_path,
            total_teachers, total_hours, total_payment,
            payment_overrides=payment_overrides,
            start_date=start_date,
            end_date=end_date,
            discount_mode=discount_mode,
            excluded_days=excluded_days,
            calculation_snapshot=calculation_snapshot,
        )
