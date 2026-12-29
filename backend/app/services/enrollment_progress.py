"""What moves both enrollment flows forward when something they share changes: the student's document, the required
document types or a course plantilla (enrollment-order S12, S16, S19, S33).

Each flow checks the document itself, so any decision is safe. Flushes only.
"""
from __future__ import annotations

from datetime import date, datetime

from sqlalchemy.orm import Session

from app.services import intensive_progress, reenrollment_payments, reenrollment_progress


def after_document_decision(db: Session, student_id: int, now: datetime) -> None:
    """A document was approved or rejected: apply it to everything the student has waiting."""
    reenrollment_progress.after_document_change(db, student_id, now)
    intensive_progress.on_document_approved(db, student_id, now)


def after_document_upload(db: Session, student_id: int, now: datetime) -> None:
    """A document went to review (upload or reopening): the re-enrollment seat term may stop meanwhile."""
    reenrollment_progress.after_document_change(db, student_id, now)


def before_course_plantilla_change(db: Session) -> None:
    """Call before locking the course row: the data lock first, then the requests."""
    reenrollment_payments.data_lock(db, exclusive=True)
    reenrollment_progress.lock_waiting(db)


def before_course_takes(db: Session, plantilla: str, confirmed: bool) -> list[int]:
    """The waiting re-enrollments that paid in a plantilla a course is about to take, once confirmed (S50)."""
    return reenrollment_progress.paid_in_plantilla(db, plantilla, confirmed)


def after_course_plantilla_change(db: Session, now: datetime, reclassified: list[int],
                                  plantilla: str) -> None:
    """A course plantilla never counts for re-enrollment: waiting choices are read again. ``reclassified``: those that
    had paid in the ``plantilla`` it took (or, when it takes none, the one it left)."""
    reenrollment_progress.mark_reclassified(db, reclassified, plantilla)
    reenrollment_progress.after_course_plantilla_change(db, now, plantilla)


def after_document_types_change(db: Session, now: datetime) -> None:
    """A required document type changed: foreign students may now be regularized, or not any more."""
    reenrollment_progress.after_foreign_documents_change(db, now)
    intensive_progress.after_foreign_documents_change(db, now)


def after_lapsed_documents(db: Session, student_ids: set[int], now: datetime, today: date) -> None:
    """Approvals expire by the calendar, with no action to react to: the daily job looks at who waits (C18).
    Re-enrollments before courses, the order of a cut."""
    reenrollment_progress.after_lapsed_documents(db, student_ids, now, today)
    intensive_progress.after_lapsed_documents(db, student_ids, now, today)
