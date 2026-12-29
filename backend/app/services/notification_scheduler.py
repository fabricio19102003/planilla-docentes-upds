"""The daily jobs: window opened, the 3-days / last-day reminders (push-notifications S3, S4), the tickets of
lapsed documents and the closing of support tickets.

``run_scheduled`` is idempotent: each notice of a window or course is recorded in ``notification_markers`` in the same
transaction that stores the notifications, so a second run (or a restart) of the worker never repeats it. The day is
the Bolivia date (``reenrollment.bolivia_today``) unless the caller fixes it.
"""
from __future__ import annotations

import logging
from datetime import date, datetime, timedelta
from typing import Any, Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.models.intensive_courses import IntensiveCourse, IntensiveEnrollment
from app.models.push_notifications import NotificationMarker
from app.models.student_portal import WAITING_STATUS, ReenrollmentRequest, ReenrollmentWindow, StudentAccount
from app.models.financial_tickets import DOCUMENT_LAPSED, FinancialTicket
from app.services import (
    enrollment_progress, intensive_courses, notification_copy as copy, push_notifications, reenrollment,
    reenrollment_progress, student_documents, support_closing,
)
from app.services.reenrollment_notices import Notices

logger = logging.getLogger(__name__)

REMINDER_DAYS = 3

WINDOW_OPENED = "window_opened"
WINDOW_REMINDER_3D = "window_reminder_3d"
WINDOW_REMINDER_LAST = "window_reminder_last"
INTENSIVE_REMINDER_3D = "intensive_reminder_3d"
INTENSIVE_REMINDER_LAST = "intensive_reminder_last"
LAPSED_DOCUMENTS = "lapsed_documents:{day}"  # one look per day
TERM_ENDING = "term_ending:{day}"  # one per request and end date: a new term is warned again


def _claim(db: Session, kind: str, subject_id: int) -> bool:
    """Record the notice as sent; false when an earlier run (or another worker) already did."""
    if db.query(NotificationMarker).filter_by(kind=kind, subject_id=subject_id).first() is not None:
        return False
    try:
        with db.begin_nested():
            db.add(NotificationMarker(kind=kind, subject_id=subject_id))
            db.flush()
    except IntegrityError:
        return False
    return True


def _active_accounts(db: Session) -> list[StudentAccount]:
    return db.query(StudentAccount).filter(StudentAccount.is_active == True).order_by(StudentAccount.id).all()  # noqa: E712


def _window_notice(kind: str, window: ReenrollmentWindow) -> tuple[str, str, str]:
    fields = {"term_code": window.term_code, "starts_on": copy.day(window.starts_on), "ends_on": copy.day(window.ends_on)}
    titles = {
        WINDOW_OPENED: (copy.WINDOW_OPENED_TITLE, copy.WINDOW_OPENED, "reenrollment_window_opened"),
        WINDOW_REMINDER_3D: (copy.WINDOW_REMINDER_3D_TITLE, copy.WINDOW_REMINDER_3D, "reenrollment_reminder_3d"),
        WINDOW_REMINDER_LAST: (copy.WINDOW_REMINDER_LAST_TITLE, copy.WINDOW_REMINDER_LAST, "reenrollment_reminder_last"),
    }
    title, message, notification_type = titles[kind]
    return title, message.format(**fields), notification_type


def _notify_window(db: Session, kind: str, window: ReenrollmentWindow, accounts: list[StudentAccount]) -> int:
    if not _claim(db, kind, window.id):
        return 0
    title, message, notification_type = _window_notice(kind, window)
    push_notifications.notify_accounts(
        db, accounts, title=title, message=message, notification_type=notification_type,
        url=copy.STUDENT_REENROLLMENT_URL)
    return len(accounts)


def _without_request(db: Session, window: ReenrollmentWindow) -> list[StudentAccount]:
    """Active accounts that can still choose and have not: no request for the window, or an annulled one (which counts
    as none) unless Registro holds or closed its payment."""
    sent = {
        student_id for (student_id,) in db.query(ReenrollmentRequest.student_id).filter(
            ReenrollmentRequest.window_id == window.id, ReenrollmentRequest.status != "anulada")
    }
    skipped = sent | reenrollment_progress.blocked_student_ids(db, window.id)
    return [account for account in _active_accounts(db) if account.student_id not in skipped]


def _window_notices(db: Session, today: date) -> dict[str, int]:
    opened = reminders = 0
    windows = db.query(ReenrollmentWindow).filter(
        ReenrollmentWindow.starts_on <= today, ReenrollmentWindow.ends_on >= today
    ).order_by(ReenrollmentWindow.id).all()
    for window in windows:
        opened += _notify_window(db, WINDOW_OPENED, window, _active_accounts(db))
        if today == window.ends_on - timedelta(days=REMINDER_DAYS):
            kind = WINDOW_REMINDER_3D
        elif today == window.ends_on:
            kind = WINDOW_REMINDER_LAST
        else:
            continue
        if db.query(NotificationMarker).filter_by(kind=kind, subject_id=window.id).first() is None:
            reminders += _notify_window(db, kind, window, _without_request(db, window))
    return {"window_opened": opened, "window_reminders": reminders}


def _term_ending_notices(db: Session, today: date) -> dict[str, int]:
    """Waiting requests whose seat term ends tomorrow and whose first payment is still missing."""
    tomorrow = today + timedelta(days=1)
    kind = TERM_ENDING.format(day=tomorrow.isoformat())
    warned = db.query(NotificationMarker.subject_id).filter(NotificationMarker.kind == kind)
    due: list[ReenrollmentRequest] = []
    for window in db.query(ReenrollmentWindow).filter(ReenrollmentWindow.payment_year.isnot(None)):
        last_day = reenrollment_progress.last_payment_day_sql(reenrollment_progress.deadline_of(window))
        due += db.query(ReenrollmentRequest).options(
            joinedload(ReenrollmentRequest.window), joinedload(ReenrollmentRequest.student),
            joinedload(ReenrollmentRequest.main_group),
        ).filter(
            ReenrollmentRequest.window_id == window.id, ReenrollmentRequest.status == WAITING_STATUS,
            last_day == tomorrow, ReenrollmentRequest.id.notin_(warned),
        ).order_by(ReenrollmentRequest.id).all()
    if not due:
        return {"term_ending": 0}
    facts = reenrollment_progress.Facts(db, due)
    unpaid = []
    for request in due:
        owed = facts.situation(request, tomorrow)
        if owed is None or not owed.complete:
            unpaid.append(request)
    try:
        with db.begin_nested():
            # The paid ones are marked too: they are not read again on every cycle of the day.
            db.add_all(NotificationMarker(kind=kind, subject_id=request.id) for request in due)
            db.flush()
    except IntegrityError:  # another worker is sending them
        return {"term_ending": 0}
    notices = Notices()
    for request in unpaid:
        notices.ending(request, tomorrow)
    notices.send(db)
    return {"term_ending": len(unpaid)}


def _lapsed_documents(db: Session, today: date) -> dict[str, int]:
    """Once a day: the paid requests whose document approval expired get their ticket (enrollment-changes C18). The
    mark and the tickets are one transaction, so a failed run is retried and a second process does nothing."""
    students = student_documents.lapse_candidates(db, today)
    if not students or not _claim(db, LAPSED_DOCUMENTS.format(day=today.isoformat()), 0):
        return {"lapsed_documents": 0}
    opened = db.query(FinancialTicket.id).filter(FinancialTicket.kind == DOCUMENT_LAPSED)
    before = opened.count()
    enrollment_progress.after_lapsed_documents(db, students, datetime.utcnow(), today)
    return {"lapsed_documents": opened.count() - before}


def _tickets_of_lapsed_documents(db: Session, today: date) -> dict[str, int]:
    """``_lapsed_documents`` in its own transaction: a failure is logged and retried by the next cycle, and never
    holds the notices."""
    try:
        counts = _lapsed_documents(db, today)
        db.commit()
        return counts
    except Exception:
        db.rollback()
        logger.exception("The tickets of lapsed documents failed; the next cycle retries")
        return {"lapsed_documents": 0}


def _closed_support_tickets(db: Session) -> dict[str, int]:
    """Support tickets that waited too long, in their own transaction: a failure never holds the other jobs."""
    try:
        return {"support_closed": support_closing.close_waiting(db, push_notifications.utcnow())}
    except Exception:
        db.rollback()
        logger.exception("Closing the waiting support tickets failed; the next cycle retries")
        return {"support_closed": 0}


def _intensive_notices(db: Session, today: date) -> dict[str, int]:
    courses = db.query(IntensiveCourse).options(joinedload(IntensiveCourse.subject)).filter(
        IntensiveCourse.status == "open", IntensiveCourse.enrollment_starts_on <= today,
        IntensiveCourse.enrollment_ends_on >= today,
    ).order_by(IntensiveCourse.id).all()
    sent = 0
    eligible: dict[int, set[str]] = {}  # per account, shared by every course due today (eligibility is the slow part)
    for course in courses:
        if today == course.enrollment_ends_on - timedelta(days=REMINDER_DAYS):
            kind, title, template = INTENSIVE_REMINDER_3D, copy.INTENSIVE_REMINDER_3D_TITLE, copy.INTENSIVE_REMINDER_3D
        elif today == course.enrollment_ends_on:
            kind, title, template = (
                INTENSIVE_REMINDER_LAST, copy.INTENSIVE_REMINDER_LAST_TITLE, copy.INTENSIVE_REMINDER_LAST)
        else:
            continue
        if db.query(NotificationMarker).filter_by(kind=kind, subject_id=course.id).first() is not None:
            continue
        held = {
            student_id for (student_id,) in db.query(IntensiveEnrollment.student_id).filter(
                IntensiveEnrollment.course_id == course.id, IntensiveEnrollment.status != "anulada")
        }
        # The audience is the one the student portal offers the course to: an eligible subject and no seat held.
        accounts = [
            account for account in _active_accounts(db)
            if account.student_id not in held and course.subject.code in _codes(db, account, eligible)
        ]
        if not _claim(db, kind, course.id):
            continue
        message = template.format(subject=copy.subject_label(course.subject), ends_on=copy.day(course.enrollment_ends_on))
        push_notifications.notify_accounts(
            db, accounts, title=title, message=message, notification_type=kind,
            url=copy.STUDENT_INTENSIVE_URL)
        db.commit()  # one course per transaction: its pushes go out without waiting for the next course
        sent += len(accounts)
    return {"intensive_reminders": sent}


def _codes(db: Session, account: StudentAccount, cache: dict[int, set[str]]) -> set[str]:
    if account.id not in cache:
        cache[account.id] = intensive_courses._eligible_codes(db, account)
    return cache[account.id]


def run_scheduled(db: Session, today: Optional[date] = None) -> dict[str, Any]:
    """Store (and queue the push of) every notice due today, then commit; returns how many each kind sent."""
    today = today or reenrollment.bolivia_today()
    try:
        counts = _tickets_of_lapsed_documents(db, today)  # first: a stopped term is not warned as ending
        counts.update(_closed_support_tickets(db))
        counts.update(_window_notices(db, today))
        counts.update(_term_ending_notices(db, today))
        db.commit()  # these never wait for the slower intensive reminders
        counts.update(_intensive_notices(db, today))
        db.commit()
    except Exception:
        db.rollback()
        raise
    return counts
