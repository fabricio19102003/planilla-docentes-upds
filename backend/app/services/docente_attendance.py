"""Read-only «Mi asistencia» view for the logged-in teacher.

Everything here is keyed by the teacher CI the caller already resolved from the
session; there is no way to ask for another teacher. Theory attendance comes from
the processed ``AttendanceRecord`` rows (biometric), practice attendance from the
manual ``PracticeAttendanceLog`` rows. Raw biometric punches and the admin-only
``observation`` fields are never exposed.

``AttendanceRecord.month``/``year`` is the *billing* month: its cutoff window runs
from the 21st of the previous month to the 20th of the month. Practice logs have
no month column, so they are matched by date against the same window (the
published payroll's own period when there is one).

Attendance rows follow the teacher when a CI is corrected, so only published
billing snapshots (which are immutable) need the ``TeacherCiAlias`` lookup.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, time
from typing import Optional

from pydantic import BaseModel
from sqlalchemy.orm import Session, joinedload

from app.models.academic_management import AcademicSchedulePublishedAssignment
from app.models.attendance import AttendanceRecord
from app.models.billing_publication import BillingPublication
from app.models.practice_attendance import PracticeAttendanceLog
from app.routers.docente_portal import MONTH_NAMES, _snapshot_teacher_entry, _teacher_ci_aliases
from app.services.attendance_source_service import attendance_source_details
from app.services.practice_attendance_source_service import practice_attendance_source_details

CUTOFF_START_DAY = 21
CUTOFF_END_DAY = 20

_THEORY_PRESENT = ("ATTENDED", "LATE", "NO_EXIT")
_PRACTICE_PAID = ("ATTENDED", "LATE", "JUSTIFIED")
# Practice rows are generated with status ``absent`` and staff mark them afterwards, so
# an ``absent`` row is only trustworthy as a real absence in this publication mode.
_DISCOUNT_BY_ATTENDANCE = "attendance"
_DISCOUNT_FULL = "full"


# ------------------------------------------------------------------
# Response schemas
# ------------------------------------------------------------------


class TheoryAttendanceRecord(BaseModel):
    date: str
    scheduled_start: str
    scheduled_end: str
    subject: str
    group: str
    semester: str
    activity_type: str
    entry: Optional[str] = None
    exit: Optional[str] = None
    status: str  # ATTENDED | LATE | NO_EXIT | ABSENT
    late_minutes: int
    academic_hours: int


class TheoryAttendanceSummary(BaseModel):
    scheduled: int
    attended: int
    late: int
    late_minutes: int
    no_exit: int
    absent: int
    paid_hours: int


class PracticeAttendanceRecordView(BaseModel):
    date: str
    start: str
    end: str
    actual_start: Optional[str] = None
    actual_end: Optional[str] = None
    subject: str
    group: str
    semester: str
    status: str  # ATTENDED | LATE | JUSTIFIED | ABSENT | UNREGISTERED
    hours: int


class PracticeAttendanceSummaryView(BaseModel):
    scheduled: int
    attended: int
    late: int
    justified: int
    absent: int
    # Rows nobody has marked yet (or whose month was paid without attendance discount).
    unregistered: int
    # Hours of the published practice payroll when there is one, else an estimate from the marks.
    paid_hours: int


class TheoryAttendanceSection(BaseModel):
    processed: bool
    provisional: bool
    summary: TheoryAttendanceSummary
    records: list[TheoryAttendanceRecord]


class PracticeAttendanceSection(BaseModel):
    processed: bool
    provisional: bool
    # The published practice payroll ignored attendance (discount_mode=full).
    paid_without_attendance_discount: bool
    # The published practice payroll discounted attendance, so a class nobody marked was discounted in that payment.
    unregistered_discounted: bool = False
    summary: PracticeAttendanceSummaryView
    records: list[PracticeAttendanceRecordView]


class AttendanceMonthOption(BaseModel):
    month: int
    year: int
    month_name: str
    provisional: bool
    is_current: bool


class DocenteAttendanceResponse(BaseModel):
    month: int
    year: int
    month_name: str
    # Cutoff window of the billing month (payroll period when published, else 21 → 20).
    corte_start: str
    corte_end: str
    # True when a section the teacher has is not covered by a published payroll yet.
    provisional: bool
    # False when the teacher has no attendance of either type for the month.
    processed: bool
    theory: TheoryAttendanceSection
    practice: PracticeAttendanceSection
    months: list[AttendanceMonthOption]


# ------------------------------------------------------------------
# Billing-month helpers
# ------------------------------------------------------------------


def default_cutoff(month: int, year: int) -> tuple[date, date]:
    previous_year, previous_month = (year - 1, 12) if month == 1 else (year, month - 1)
    return date(previous_year, previous_month, CUTOFF_START_DAY), date(year, month, CUTOFF_END_DAY)


def billing_month_of(day: date) -> tuple[int, int]:
    """(month, year) of the billing month whose default cutoff window contains ``day``."""
    if day.day >= CUTOFF_START_DAY:
        return (1, day.year + 1) if day.month == 12 else (day.month + 1, day.year)
    return day.month, day.year


def _parse_day(value: object) -> Optional[date]:
    try:
        return date.fromisoformat(str(value))
    except (TypeError, ValueError):
        return None


@dataclass(frozen=True)
class _Publication:
    month: int
    year: int
    planilla_type: str
    start: Optional[date]
    end: Optional[date]
    lists_teacher: bool
    # Payroll is closed for the teacher: they are in its snapshot, or the (legacy)
    # publication has no snapshot to verify and the month is over anyway.
    closed: bool
    # Taken from the immutable snapshot; None when it does not say.
    discount_mode: Optional[str] = None
    teacher_hours: Optional[int] = None


def _load_publications(db: Session, teacher_ci: str) -> list[_Publication]:
    publications = db.query(BillingPublication).filter(BillingPublication.status == "published").all()
    aliases = _teacher_ci_aliases(db, teacher_ci)
    result: list[_Publication] = []
    for pub in publications:
        snapshot = pub.billing_snapshot
        discount_mode: Optional[str] = None
        teacher_hours: Optional[int] = None
        if snapshot:
            entry = _snapshot_teacher_entry(snapshot, pub, teacher_ci, aliases)
            lists_teacher = entry is not None
            closed = lists_teacher
            start, end = _parse_day(snapshot.get("start_date")), _parse_day(snapshot.get("end_date"))
            mode = snapshot.get("discount_mode")
            discount_mode = mode if isinstance(mode, str) else None
            if entry is not None:
                teacher_hours = int(entry.get("total_hours", 0) or 0)
        else:
            lists_teacher, closed, start, end = False, True, None, None
        result.append(_Publication(
            pub.month, pub.year, pub.planilla_type or "regular", start, end, lists_teacher, closed,
            discount_mode, teacher_hours,
        ))
    return result


def _period_for(
    publications: list[_Publication], month: int, year: int, preferred_type: str,
) -> tuple[date, date]:
    candidates = sorted(
        (p for p in publications if (p.month, p.year) == (month, year) and p.start and p.end),
        key=lambda p: p.planilla_type != preferred_type,
    )
    if candidates and candidates[0].start and candidates[0].end:
        return candidates[0].start, candidates[0].end
    return default_cutoff(month, year)


def _is_closed(publications: list[_Publication], planilla_type: str, month: int, year: int) -> bool:
    return any(
        p.closed and p.planilla_type == planilla_type and (p.month, p.year) == (month, year)
        for p in publications
    )


def _teacher_publication(
    publications: list[_Publication], planilla_type: str, month: int, year: int,
) -> Optional[_Publication]:
    """The published payroll of this type that lists the teacher for the month, if any."""
    return next(
        (p for p in publications
         if p.lists_teacher and p.planilla_type == planilla_type and (p.month, p.year) == (month, year)),
        None,
    )


def _practice_billing_month(publications: list[_Publication], day: date) -> tuple[int, int]:
    for pub in sorted(publications, key=lambda p: p.planilla_type != "practice"):
        if pub.start and pub.end and pub.start <= day <= pub.end:
            return pub.month, pub.year
    return billing_month_of(day)


# ------------------------------------------------------------------
# Section builders
# ------------------------------------------------------------------


def _hhmm(value: Optional[time]) -> Optional[str]:
    return value.strftime("%H:%M") if value else None


def _theory_section(
    db: Session, teacher_ci: str, month: int, year: int, closed: bool,
) -> TheoryAttendanceSection:
    rows = (
        db.query(AttendanceRecord)
        .options(
            joinedload(AttendanceRecord.designation),
            joinedload(AttendanceRecord.published_schedule_assignment).joinedload(
                AcademicSchedulePublishedAssignment.block
            ),
        )
        .filter(
            AttendanceRecord.teacher_ci == teacher_ci,
            AttendanceRecord.month == month,
            AttendanceRecord.year == year,
        )
        .order_by(AttendanceRecord.date, AttendanceRecord.scheduled_start)
        .all()
    )
    records: list[TheoryAttendanceRecord] = []
    for row in rows:
        source = attendance_source_details(row)
        records.append(TheoryAttendanceRecord(
            date=row.date.isoformat(),
            scheduled_start=_hhmm(row.scheduled_start) or "",
            scheduled_end=_hhmm(row.scheduled_end) or "",
            subject=source.subject,
            group=source.group_code,
            semester=source.semester,
            activity_type=source.activity_type,
            entry=_hhmm(row.actual_entry),
            exit=_hhmm(row.actual_exit),
            status=row.status,
            late_minutes=row.late_minutes or 0,
            academic_hours=row.academic_hours or 0,
        ))

    def count(status: str) -> int:
        return sum(1 for r in records if r.status == status)

    summary = TheoryAttendanceSummary(
        scheduled=len(records),
        attended=count("ATTENDED"),
        late=count("LATE"),
        late_minutes=sum(r.late_minutes for r in records),
        no_exit=count("NO_EXIT"),
        absent=count("ABSENT"),
        paid_hours=sum(r.academic_hours for r in records if r.status in _THEORY_PRESENT),
    )
    # A section the teacher has no classes of is neither processed nor provisional.
    has_records = bool(records)
    return TheoryAttendanceSection(
        processed=has_records, provisional=has_records and not closed, summary=summary, records=records,
    )


def _practice_section(
    db: Session,
    teacher_ci: str,
    start: date,
    end: date,
    closed: bool,
    publication: Optional[_Publication],
) -> PracticeAttendanceSection:
    rows = (
        db.query(PracticeAttendanceLog)
        .options(
            joinedload(PracticeAttendanceLog.designation),
            joinedload(PracticeAttendanceLog.published_schedule_assignment).joinedload(
                AcademicSchedulePublishedAssignment.block
            ),
        )
        .filter(
            PracticeAttendanceLog.teacher_ci == teacher_ci,
            PracticeAttendanceLog.date >= start,
            PracticeAttendanceLog.date <= end,
        )
        .order_by(PracticeAttendanceLog.date, PracticeAttendanceLog.scheduled_start)
        .all()
    )
    # The grid is generated with every row ``absent`` and staff mark it later; the log has
    # no reliable "marked" flag (registered_by/updated_at also change on generation or
    # unrelated edits, and marking ``absent`` again writes nothing). So ``absent`` only
    # counts as a real absence once the payroll was published *with* attendance discount.
    absences_are_real = (
        publication is not None and publication.discount_mode == _DISCOUNT_BY_ATTENDANCE
    )
    records: list[PracticeAttendanceRecordView] = []
    for row in rows:
        source = practice_attendance_source_details(row)
        status = (row.status or "").upper()
        if status == "PENDING" or (status == "ABSENT" and not absences_are_real):
            status = "UNREGISTERED"
        records.append(PracticeAttendanceRecordView(
            date=row.date.isoformat(),
            start=_hhmm(row.scheduled_start) or "",
            end=_hhmm(row.scheduled_end) or "",
            actual_start=_hhmm(row.actual_start),
            actual_end=_hhmm(row.actual_end),
            subject=source.subject,
            group=source.group_code,
            semester=source.semester,
            status=status,
            hours=row.academic_hours or 0,
        ))

    def count(status: str) -> int:
        return sum(1 for r in records if r.status == status)

    summary = PracticeAttendanceSummaryView(
        scheduled=len(records),
        attended=count("ATTENDED"),
        late=count("LATE"),
        justified=count("JUSTIFIED"),
        absent=count("ABSENT"),
        unregistered=count("UNREGISTERED"),
        paid_hours=(
            publication.teacher_hours
            if publication is not None and publication.teacher_hours is not None
            else sum(r.hours for r in records if r.status in _PRACTICE_PAID)
        ),
    )
    has_records = bool(records)
    return PracticeAttendanceSection(
        processed=has_records,
        provisional=has_records and not closed,
        paid_without_attendance_discount=(
            publication is not None and publication.discount_mode == _DISCOUNT_FULL
        ),
        unregistered_discounted=absences_are_real,
        summary=summary,
        records=records,
    )


# ------------------------------------------------------------------
# Entry point
# ------------------------------------------------------------------


def build_my_attendance(
    db: Session,
    teacher_ci: str,
    month: Optional[int],
    year: Optional[int],
    today: date,
) -> DocenteAttendanceResponse:
    publications = _load_publications(db, teacher_ci)
    current = billing_month_of(today)

    theory_months = {
        (m, y)
        for m, y in db.query(AttendanceRecord.month, AttendanceRecord.year)
        .filter(AttendanceRecord.teacher_ci == teacher_ci)
        .distinct()
        .all()
    }
    practice_months = {
        _practice_billing_month(publications, day)
        for (day,) in db.query(PracticeAttendanceLog.date)
        .filter(PracticeAttendanceLog.teacher_ci == teacher_ci)
        .distinct()
        .all()
    }
    published_months = {(p.month, p.year) for p in publications if p.lists_teacher}
    months_with_data = theory_months | practice_months | published_months

    if month is None or year is None:
        month, year = max(months_with_data, key=lambda key: (key[1], key[0]), default=current)

    def month_provisional(key: tuple[int, int]) -> bool:
        with_data = [
            planilla_type
            for planilla_type, months in (("regular", theory_months), ("practice", practice_months))
            if key in months
        ]
        if with_data:
            return any(not _is_closed(publications, t, *key) for t in with_data)
        # Without own data a past month has nothing that can still change; only the open month and later can.
        if (key[1], key[0]) < (current[1], current[0]):
            return False
        return not any(_is_closed(publications, t, *key) for t in ("regular", "practice"))

    options = sorted(months_with_data | {current, (month, year)}, key=lambda key: (key[1], key[0]), reverse=True)
    corte_start, corte_end = _period_for(publications, month, year, "regular")
    practice_start, practice_end = _period_for(publications, month, year, "practice")

    theory = _theory_section(db, teacher_ci, month, year, _is_closed(publications, "regular", month, year))
    practice = _practice_section(
        db, teacher_ci, practice_start, practice_end,
        _is_closed(publications, "practice", month, year),
        _teacher_publication(publications, "practice", month, year),
    )
    owned_sections = [section for section in (theory, practice) if section.processed]
    return DocenteAttendanceResponse(
        month=month,
        year=year,
        month_name=MONTH_NAMES.get(month, str(month)),
        corte_start=corte_start.isoformat(),
        corte_end=corte_end.isoformat(),
        provisional=(
            any(section.provisional for section in owned_sections)
            if owned_sections
            else month_provisional((month, year))
        ),
        processed=bool(owned_sections),
        theory=theory,
        practice=practice,
        months=[
            AttendanceMonthOption(
                month=m,
                year=y,
                month_name=MONTH_NAMES.get(m, str(m)),
                provisional=month_provisional((m, y)),
                is_current=(m, y) == current,
            )
            for m, y in options
        ],
    )
