"""Read model of the periods the staff can work in: the billing month and the academic periods that exist.

The billing period is the month the dashboard declares as «Período facturación»: the latest attendance month and,
when none was loaded yet, the latest generated payroll (theory or practice). Nothing here writes.
"""
from __future__ import annotations

import re

from sqlalchemy import desc
from sqlalchemy.orm import Session

from app.models.academic_management import AcademicGroup, AcademicScheduleDraft, SubjectOffering, TeacherAvailability
from app.models.attendance import AttendanceRecord
from app.models.designation import Designation
from app.models.planilla import PlanillaOutput
from app.models.practice_planilla import PracticePlanillaOutput
from app.services import app_settings_service

_PERIOD_RE = re.compile(r"^(I|II|VER|INV)/(\d{4})$")
# Within a year: summer course, first semester, winter course, second semester.
_TERM_ORDER = {"VER": 0, "I": 1, "INV": 2, "II": 3}


def latest_attendance_period(db: Session):
    """The most recent month with attendance records, or None."""
    return (
        db.query(AttendanceRecord.month, AttendanceRecord.year)
        .order_by(desc(AttendanceRecord.year), desc(AttendanceRecord.month))
        .first()
    )


def latest_billing_period(db: Session, attendance_period=None):
    """The billing month: the latest attendance month, else the latest theory or practice payroll, else None."""
    if attendance_period is not None:
        return attendance_period
    planilla_period = (
        db.query(PlanillaOutput.month, PlanillaOutput.year)
        .order_by(desc(PlanillaOutput.year), desc(PlanillaOutput.month))
        .first()
    )
    practice_period = (
        db.query(PracticePlanillaOutput.month, PracticePlanillaOutput.year)
        .order_by(desc(PracticePlanillaOutput.year), desc(PracticePlanillaOutput.month))
        .first()
    )
    return max(
        [period for period in (planilla_period, practice_period) if period is not None],
        key=lambda period: (period.year, period.month),
        default=None,
    )


def _newest_first(period: str) -> tuple:
    match = _PERIOD_RE.match(period)
    if match is None:
        return (1, 0, 0, period)
    return (0, -int(match.group(2)), -_TERM_ORDER[match.group(1)], period)


def academic_periods(db: Session) -> list[str]:
    """Every academic period some record uses (offerings, groups, drafts, availability, designations) plus the
    active one, newest first; periods in an unknown format come last."""
    found = {app_settings_service.get_active_academic_period(db)}
    for column in (
        SubjectOffering.academic_period, AcademicGroup.academic_period, AcademicScheduleDraft.academic_period,
        TeacherAvailability.academic_period, Designation.academic_period,
    ):
        found.update(period for (period,) in db.query(column).distinct() if period)
    return sorted(found, key=_newest_first)
