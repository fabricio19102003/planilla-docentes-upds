"""Practice planilla rows: manual attendance logs → payable ``PlanillaRow``."""
from __future__ import annotations

import logging
from datetime import date
from typing import TYPE_CHECKING, Optional

from app.models.designation import Designation
from app.models.practice_attendance import PracticeAttendanceLog
from app.models.teacher import Teacher
from app.services.planilla.dto import EffectiveDesignationRange, PlanillaRow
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
logger = logging.getLogger("app.services.practice_planilla_generator")

PRACTICE_RATE_PER_HOUR = 50.0  # fallback when a row is built outside a DB context

CAP_WARNING = (
    "Practice designation %d (CI=%s): absent_hours=%d exceeds "
    "base_monthly_hours=%d — capping"
)


def tally_attendance_logs(logs: list[PracticeAttendanceLog]) -> AttendanceTally:
    """Accumulate hours, statuses and deductions from the manual logs."""
    tally = AttendanceTally()
    for log in logs:
        day = log.date
        hours = log.academic_hours
        status = log.status.lower()

        if status in ("absent", "pending"):  # an untaken class pays as an absence, as it always did
            tally.daily_hours[day] = tally.daily_hours.get(day, 0)  # 0 hours for absent
            tally.daily_status[day] = "ABSENT"
            tally.absent_count += 1
            tally.absent_count_by_day[day] = tally.absent_count_by_day.get(day, 0) + 1
            tally.absent_hours += hours  # Manual logs already have the scheduled hours
            tally.absent_hours_by_day[day] = tally.absent_hours_by_day.get(day, 0) + hours
        elif status == "late":
            tally.daily_hours[day] = tally.daily_hours.get(day, 0) + hours
            if tally.daily_status.get(day, "") != "ABSENT":
                tally.daily_status[day] = "LATE"
            tally.late_count += 1
            tally.attended_hours += hours
        elif status in ("attended", "present", "justified"):
            tally.daily_hours[day] = tally.daily_hours.get(day, 0) + hours
            if tally.daily_status.get(day, "") not in ("ABSENT", "LATE"):
                tally.daily_status[day] = "ATTENDED"
            tally.attended_hours += hours
    return tally


def build_row(
    teacher: Teacher,
    desig: Designation,
    logs: list[PracticeAttendanceLog],
    discount_mode: str = "attendance",
    hourly_rate: float = PRACTICE_RATE_PER_HOUR,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    month: int = 0,
    year: int = 0,
    excluded_days: "list[ExcludedDaySchema] | None" = None,
    effective_range: EffectiveDesignationRange | None = None,
) -> PlanillaRow:
    """
    Build a single PlanillaRow for a practice designation.

    Simpler than regular planilla — no biometric check.
    Absent hours come directly from PracticeAttendanceLog.
    """
    if excluded_days is None:
        excluded_days = []
    effective_range = resolve_row_range(desig, effective_range, month, year, start_date, end_date)

    tally = tally_attendance_logs(logs)
    fill_daily_gaps_from_schedule(desig, effective_range, tally.daily_hours)
    apply_day_exclusions(tally, desig, excluded_days)
    return finalize_row(
        teacher,
        desig,
        tally,
        has_attendance=bool(logs),  # True if any manual attendance exists
        discount_mode=discount_mode,
        hourly_rate=hourly_rate,
        effective_range=effective_range,
        excluded_days=excluded_days,
        log=logger,
        cap_warning=CAP_WARNING,
    )
