"""What moves both enrollment flows forward when something they share changes: the student's document, the required
document types or a course plantilla (enrollment-order S12, S16, S19, S33).

Each flow checks the document itself, so any decision is safe. Flushes only.
"""
from __future__ import annotations

from datetime import datetime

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


def after_course_plantilla_change(db: Session, now: datetime) -> None:
    """A course plantilla never counts for re-enrollment: waiting choices are read again."""
    reenrollment_progress.after_course_plantilla_change(db, now)


def after_document_types_change(db: Session, now: datetime) -> None:
    """A required document type changed: foreign students may now be regularized, or not any more."""
    reenrollment_progress.after_foreign_documents_change(db, now)
    intensive_progress.after_foreign_documents_change(db, now)
