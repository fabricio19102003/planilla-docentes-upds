"""Theory planilla rows: biometric attendance records → payable ``PlanillaRow``."""
from __future__ import annotations

import logging
from datetime import date
from typing import TYPE_CHECKING, Optional

from app.models.attendance import AttendanceRecord
from app.models.designation import Designation
from app.models.teacher import Teacher
from app.services.attendance_engine import WEEKDAY_MAP, _normalize_day
from app.services.payroll_schedule_source_service import PayrollScheduleSource
from app.services.planilla.constants import RATE_PER_HOUR, WEEKDAY_LETTERS
from app.services.planilla.dto import DetailRow, EffectiveDesignationRange, PlanillaRow
from app.services.planilla.row_calc import (
    AttendanceTally,
    apply_day_exclusions,
    fill_daily_gaps_from_schedule,
    finalize_row,
    resolve_row_range,
)

if TYPE_CHECKING:
    from app.schemas.planilla import ExcludedDaySchema

# Keeps the logger name the monolithic module used so log filters keep matching.
logger = logging.getLogger("app.services.planilla_generator")

CAP_WARNING = (
    "Designation %d (CI=%s): absent_hours=%d exceeds base_monthly_hours=%d "
    "— possible duplicate attendance records or schedule mismatch. "
    "Capping absent_hours at base_monthly_hours."
)


def get_slot_hours(desig: Designation, rec: AttendanceRecord) -> int:
    """
    Find the scheduled academic_hours for an ABSENT slot.

    The engine sets academic_hours=0 for ABSENT records; we must recover
    the scheduled hours from the designation's schedule_json by matching
    the slot's weekday + scheduled_start time (and optionally hora_fin).

    Matching priority:
      1. day-of-week + hora_inicio (most specific — avoids cross-day false match)
      2. hora_inicio only (fallback when schedule_json lacks "dia" field)

    Day matching uses _normalize_day() to handle accented variants ("miércoles" /
    "sábado") stored in schedule_json alongside the unaccented WEEKDAY_MAP values.
    """
    schedule: list[dict] = desig.schedule_json or []
    rec_start_str = rec.scheduled_start.strftime("%H:%M")

    # Use the canonical weekday map and day-name normalizer (single source of truth)
    target_weekday = rec.date.weekday()
    target_day_norm = WEEKDAY_MAP.get(target_weekday, "")

    # Pass 1: match by weekday + hora_inicio (most accurate)
    for slot in schedule:
        if slot.get("hora_inicio", "") == rec_start_str:
            slot_dia_norm = _normalize_day(slot.get("dia", ""))
            if slot_dia_norm == target_day_norm:
                return int(slot.get("horas_academicas", 0))

    # Pass 2: fallback — match by hora_inicio only (slot may lack "dia")
    for slot in schedule:
        if slot.get("hora_inicio", "") == rec_start_str:
            return int(slot.get("horas_academicas", 0))

    logger.debug(
        "Could not find schedule slot for absent record (designation=%d, start=%s, day=%s)",
        desig.id,
        rec_start_str,
        target_day_norm,
    )
    return 0


def tally_attendance_records(desig: Designation, records: list[AttendanceRecord]) -> AttendanceTally:
    """Accumulate hours, statuses and deductions from the biometric records."""
    tally = AttendanceTally()
    for rec in records:
        day = rec.date   # full date — supports cross-month day windows
        hours = rec.academic_hours
        status = rec.status.upper()

        # Accumulate hours for the day (could have multiple slots on same day)
        # For absent slots, academic_hours=0 per engine logic, but we count
        # the SCHEDULED hours via designation — here we show 0 for absent days
        tally.daily_hours[day] = tally.daily_hours.get(day, 0) + hours

        # Track worst status for coloring: ABSENT > LATE > NO_EXIT > ATTENDED
        current_status = tally.daily_status.get(day, "")

        if status == "ABSENT":
            tally.daily_status[day] = "ABSENT"
            tally.absent_count += 1
            tally.absent_count_by_day[day] = tally.absent_count_by_day.get(day, 0) + 1
            # Absent slots have academic_hours=0 in the record; we need to
            # count the slot hours from the designation schedule for deduction.
            slot_hrs = get_slot_hours(desig, rec)
            tally.absent_hours += slot_hrs
            tally.absent_hours_by_day[day] = tally.absent_hours_by_day.get(day, 0) + slot_hrs
        elif status == "LATE" and current_status != "ABSENT":
            tally.daily_status[day] = "LATE"
            tally.late_count += 1
            tally.attended_hours += hours
        elif status == "NO_EXIT" and current_status not in ("ABSENT", "LATE"):
            tally.daily_status[day] = "NO_EXIT"
            tally.attended_hours += hours
        elif status == "ATTENDED" and not current_status:
            tally.daily_status[day] = "ATTENDED"
            tally.attended_hours += hours
    return tally


def build_row(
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
    """
    Build a single PlanillaRow using Payment Model C.

    Model C rules:
      - Base pay = designation.monthly_hours × hourly_rate (from app_settings)
      - Deduct ONLY hours where status=ABSENT
      - No biometric at all → full pay (has_biometric=False)
      - discount_mode="full" → full pay for ALL teachers (no deductions)
      - attended/late/no_exit hours in daily_hours are for display only
      - excluded_days → set daily_hours[d]=0, daily_status[d]="EXCLUDED",
        reduce base_monthly_hours (but do NOT count as absent_hours)

    ``hourly_rate`` is injected from the caller (defaults to the legacy
    ``RATE_PER_HOUR`` constant so tests that construct rows directly keep
    working).
    """
    if excluded_days is None:
        excluded_days = []
    effective_range = resolve_row_range(desig, effective_range, month, year, start_date, end_date)

    tally = tally_attendance_records(desig, records)
    fill_daily_gaps_from_schedule(desig, effective_range, tally.daily_hours)
    apply_day_exclusions(tally, desig, excluded_days)
    return finalize_row(
        teacher,
        desig,
        tally,
        has_attendance=has_biometric,
        discount_mode=discount_mode,
        hourly_rate=hourly_rate,
        effective_range=effective_range,
        excluded_days=excluded_days,
        log=logger,
        cap_warning=CAP_WARNING,
    )


def build_detail_rows(
    teacher: Teacher,
    source: PayrollScheduleSource,
    records: list[AttendanceRecord],
) -> list[DetailRow]:
    """One granular class-slot row per attendance record of the source."""
    return [
        DetailRow(
            ci=source.teacher_ci,
            teacher_name=teacher.full_name,
            date=rec.date,
            day_letter=WEEKDAY_LETTERS[rec.date.weekday()],
            subject=source.subject,
            group_code=source.group_code,
            semester=source.semester,
            scheduled_start=rec.scheduled_start.strftime("%H:%M"),
            scheduled_end=rec.scheduled_end.strftime("%H:%M"),
            academic_hours=rec.academic_hours,
            status=rec.status,
            observation=rec.observation,
        )
        for rec in records
    ]
