"""The theory ``PlanillaGenerator``: orchestrates inputs, calculation, Excel and persistence."""
from __future__ import annotations

import logging
from datetime import date
from pathlib import Path
from typing import TYPE_CHECKING, Optional

from openpyxl import Workbook
from sqlalchemy.orm import Session

from app.models.attendance import AttendanceRecord
from app.models.designation import Designation
from app.models.planilla import PlanillaOutput
from app.models.teacher import Teacher
from app.services import app_settings_service
from app.services.payment_overrides import normalize_payment_overrides, validate_payment_override_targets
from app.services.payroll_schedule_source_service import PayrollScheduleSource, payroll_schedule_sources
from app.services.planilla import theory_rows
from app.services.planilla.amounts import calculation_totals, distribute_teacher_override
from app.services.planilla.constants import RATE_PER_HOUR
from app.services.planilla.detail_sheet import write_detail_sheet
from app.services.planilla.dto import (
    DetailRow,
    EffectiveDesignationRange,
    MonthBlock,
    PayrollDataError,
    PlanillaResult,
    PlanillaRow,
)
from app.services.planilla.excel_body import apply_formatting, write_data_row
from app.services.planilla.excel_headers import set_column_widths, write_column_headers, write_weekday_row
from app.services.planilla.excel_mixin import PlanillaWorkbookMixin
from app.services.planilla.excel_profile import THEORY_PROFILE
from app.services.planilla.hours import _is_excluded
from app.services.planilla.periods import _build_month_blocks, _resolve_payroll_period
from app.services.planilla.persistence import persist_planilla_output, save_workbook
from app.services.planilla.source_rows import load_teachers, source_effective_range, stamp_source
from app.services.planilla.theory_coverage import validate_attendance_coverage

if TYPE_CHECKING:
    from app.schemas.planilla import ExcludedDaySchema

# Keeps the logger name the monolithic module used so log filters keep matching.
logger = logging.getLogger("app.services.planilla_generator")


class PlanillaGenerator(PlanillaWorkbookMixin):
    """
    Generates the monthly teacher payroll Excel file.

    Usage::

        gen = PlanillaGenerator(output_dir="backend/data/output")
        result = gen.generate(db, month=3, year=2026)
        print(result.file_path)
    """

    profile = THEORY_PROFILE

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
    ) -> PlanillaResult:
        """
        Generate the planilla Excel for a given month/year.

        Steps:
          1. Build PlanillaRow list from attendance_records + designations + teachers.
          2. Create the Excel workbook (Planilla + Detalle sheets).
          3. Save to file.
          4. Persist/update PlanillaOutput record in DB.
          5. Return PlanillaResult.

        Args:
            db: SQLAlchemy session
            month: Month number (1–12)
            year: Calendar year
            payment_overrides: Optional {"teacher_ci:designation_id": override_amount}
                and/or {teacher_ci: teacher_total_override} for admin adjustments
            start_date: Optional start of attendance window to filter records
            end_date: Optional end of attendance window to filter records
            discount_mode: "attendance" (apply discounts) or "full" (no discounts,
                all teachers receive full assigned hours)
            excluded_days: Optional list of days to exclude from the planilla.
                Empty/None means backward-compatible behavior (no exclusions).

        Returns:
            PlanillaResult with file path and statistics
        """
        if payment_overrides is None:
            payment_overrides = {}
        payment_overrides = normalize_payment_overrides(payment_overrides)
        if excluded_days is None:
            excluded_days = []

        logger.info(
            "PlanillaGenerator.generate: month=%d year=%d start=%s end=%s discount_mode=%s excluded_days=%d",
            month, year, start_date, end_date, discount_mode, len(excluded_days),
        )

        # Step 1: Build data
        rows, detail_rows, warnings = self._build_planilla_data(
            db, month, year, start_date=start_date, end_date=end_date,
            discount_mode=discount_mode, excluded_days=excluded_days,
        )
        validate_payment_override_targets(rows, payment_overrides)
        logger.info("Built %d planilla rows with %d detail slots", len(rows), len(detail_rows))

        # Step 2: Create workbook.
        # Build month-blocks once so headers, data, and totals stay aligned
        # with the attendance window (1 block same-month, 2 blocks cross-month).
        blocks = _build_month_blocks(month, year, start_date, end_date)
        wb = self._create_workbook(
            rows, detail_rows, month, year, payment_overrides, blocks
        )

        # Step 3: Save file
        file_path = save_workbook(wb, self.output_dir, f"planilla_{month:02d}_{year}.xlsx")
        logger.info("Saved planilla to %s", file_path)

        # Step 4: Persist to DB — Model C: total payable hours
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

        return PlanillaResult(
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
    ) -> tuple[list[PlanillaRow], list[DetailRow], list[str]]:
        """Build canonical payroll rows shared by every regular-planilla consumer."""
        warnings: list[str] = []
        exclusions = excluded_days or []
        hourly_rate = app_settings_service.get_hourly_rate(db)
        active_period = app_settings_service.get_active_academic_period(db)
        period_start, period_end, _ = _resolve_payroll_period(
            month, year, start_date, end_date,
        )
        sources = payroll_schedule_sources(
            db,
            academic_period=active_period,
            period_start=period_start,
            period_end=period_end,
            activity_kind="theory",
            explicit_cutoff=start_date is not None,
        )
        if not sources:
            warnings.append("No hay fuentes horarias regulares para el período solicitado")
            return [], [], warnings

        att_index = self._load_attendance_index(
            db, sources, period_start, period_end, discount_mode, exclusions,
        )
        teachers = load_teachers(db, sources)

        planilla_rows: list[PlanillaRow] = []
        detail_rows: list[DetailRow] = []
        for source in sources:
            teacher = teachers.get(source.teacher_ci)
            if teacher is None:
                raise PayrollDataError(
                    f"La fuente {source.source_key} referencia al docente CI {source.teacher_ci}, que no existe",
                    code="missing_teacher",
                )
            records = [
                record
                for record in att_index.get(source.source_key, [])
                if source.effective_from <= record.date <= source.effective_to
                and not _is_excluded(
                    record.date,
                    source.semester,
                    source.subject,
                    source.group_code,
                    exclusions,
                )
            ]

            row = self._build_row(
                teacher,
                source.designation_adapter(),
                records,
                has_biometric=bool(records),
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
            detail_rows.extend(theory_rows.build_detail_rows(teacher, source, records))

        planilla_rows.sort(key=lambda r: (r.teacher_name, r.subject, r.group_code))
        detail_rows.sort(key=lambda r: (r.teacher_name, r.date, r.scheduled_start))
        logger.info(
            "_build_planilla_data: %d rows, %d detail records",
            len(planilla_rows),
            len(detail_rows),
        )
        return planilla_rows, detail_rows, warnings

    def _load_attendance_index(
        self,
        db: Session,
        sources: list[PayrollScheduleSource],
        period_start: date,
        period_end: date,
        discount_mode: str,
        exclusions: "list[ExcludedDaySchema]",
    ) -> dict[str, list[AttendanceRecord]]:
        """Biometric records by source key, after validating coverage (skipped in "full" mode)."""
        if discount_mode == "full":
            logger.info("discount_mode=full — skipping regular attendance queries")
            return {}

        att_query = db.query(AttendanceRecord).filter(
            AttendanceRecord.date >= period_start,
            AttendanceRecord.date <= period_end,
        )
        att_records: list[AttendanceRecord] = (
            att_query
            .order_by(
                AttendanceRecord.date,
                AttendanceRecord.scheduled_start,
            )
            .all()
        )
        self._validate_attendance_coverage(sources, att_records, exclusions)
        att_index: dict[str, list[AttendanceRecord]] = {}
        for rec in att_records:
            att_index.setdefault(rec.source_key, []).append(rec)
        return att_index

    def _validate_attendance_coverage(
        self,
        sources: list[PayrollScheduleSource],
        records: list[AttendanceRecord],
        excluded_days: "list[ExcludedDaySchema]",
    ) -> None:
        validate_attendance_coverage(sources, records, excluded_days)

    def _build_row(
        self,
        teacher: Teacher,
        desig: Designation,
        records: list[AttendanceRecord],
        has_biometric: bool = True,
        discount_mode: str = "attendance",
        hourly_rate: float = RATE_PER_HOUR,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
        month: int = 0,
        year: int = 0,
        excluded_days: "list[ExcludedDaySchema] | None" = None,
        effective_range: EffectiveDesignationRange | None = None,
    ) -> PlanillaRow:
        """Build a single PlanillaRow using Payment Model C (see ``theory_rows.build_row``)."""
        return theory_rows.build_row(
            teacher, desig, records,
            has_biometric=has_biometric,
            discount_mode=discount_mode,
            hourly_rate=hourly_rate,
            start_date=start_date,
            end_date=end_date,
            month=month,
            year=year,
            excluded_days=excluded_days,
            effective_range=effective_range,
        )

    def _get_slot_hours(self, desig: Designation, rec: AttendanceRecord) -> int:
        """Scheduled academic_hours of an ABSENT slot (see ``theory_rows.get_slot_hours``)."""
        return theory_rows.get_slot_hours(desig, rec)

    # ------------------------------------------------------------------
    # Workbook creation
    # ------------------------------------------------------------------

    def _create_workbook(
        self,
        rows: list[PlanillaRow],
        detail_rows: list[DetailRow],
        month: int,
        year: int,
        payment_overrides: dict[str, float],
        blocks: list[MonthBlock],
    ) -> Workbook:
        """Create the complete Excel workbook with Planilla + Detalle sheets."""
        wb = Workbook()

        # Sheet 1: Planilla principal
        # wb.active is always non-None on a freshly created Workbook
        ws = wb.create_sheet(title=self.profile.sheet_title, index=0)
        # Remove the default empty sheet that Workbook() creates
        if len(wb.worksheets) > 1:
            default_sheet = wb.worksheets[1]
            del wb[default_sheet.title]

        scols = self._get_summary_cols(blocks)
        # 13 summary columns → last column = observaciones
        total_cols = scols['observaciones']

        self._write_headers(ws, month, year, blocks, scols, total_cols)
        last_data_row = self._write_data_rows(
            ws, rows, month, year, payment_overrides, blocks, scols
        )
        self._write_totals_row(
            ws, rows, last_data_row + 1, payment_overrides,
            blocks, scols, total_cols,
        )
        self._apply_formatting(ws, last_data_row + 1, month, year, total_cols)

        # Sheet 2: Detalle granular
        ws_detail = wb.create_sheet(title="Detalle")
        self._write_detail_sheet(ws_detail, detail_rows, month, year)

        return wb

    def _write_column_headers(
        self, ws, month: int, year: int, blocks: list[MonthBlock], scols: dict[str, int],
    ) -> None:
        """Row 5: Actual column headers including day numbers."""
        write_column_headers(ws, blocks, scols, self.profile)

    def _write_weekday_row(
        self, ws, month: int, year: int, blocks: list[MonthBlock],
        scols: dict[str, int], total_cols: int,
    ) -> None:
        """Row 6: Day-of-week letter under each day column."""
        write_weekday_row(ws, blocks, total_cols)

    def _set_column_widths(
        self, ws, month: int, year: int, blocks: list[MonthBlock], scols: dict[str, int],
    ) -> None:
        set_column_widths(ws, blocks, scols, self.profile)

    def _write_data_row(
        self,
        ws,
        row_num: int,
        data: PlanillaRow,
        month: int,
        year: int,
        payment_overrides: dict[str, float],
        all_rows: list[PlanillaRow],
        blocks: list[MonthBlock],
        scols: dict[str, int],
    ) -> None:
        """Write one teacher×designation data row."""
        write_data_row(
            ws, row_num, data, payment_overrides, all_rows, blocks, scols,
            self.profile, self._get_row_override,
        )

    def _apply_formatting(
        self, ws, last_row: int, month: int, year: int, total_cols: int,
    ) -> None:
        """Apply freeze panes and print settings."""
        apply_formatting(ws, last_row, total_cols)

    def _write_detail_sheet(
        self, ws, detail_rows: list[DetailRow], month: int, year: int,
    ) -> None:
        """Write the Detalle sheet with granular class-slot data."""
        write_detail_sheet(ws, detail_rows, month, year)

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
    ) -> Optional[PlanillaOutput]:
        """Create or update the PlanillaOutput record for month/year (upsert)."""
        return persist_planilla_output(
            PlanillaOutput, logger, db, month, year, file_path,
            total_teachers, total_hours, total_payment,
            payment_overrides=payment_overrides,
            start_date=start_date,
            end_date=end_date,
            discount_mode=discount_mode,
            excluded_days=excluded_days,
            calculation_snapshot=calculation_snapshot,
        )

    def _distribute_teacher_override(
        self,
        row: PlanillaRow,
        teacher_rows: list[PlanillaRow],
        teacher_override: float,
    ) -> float:
        """Distribute a teacher-level override proportionally by row hours."""
        return distribute_teacher_override(row, teacher_rows, teacher_override)
