"""What moves an enrollment forward when something outside it happens (enrollment-order S19)."""
from __future__ import annotations

from datetime import datetime

from sqlalchemy.orm import Session

from app.services import reenrollment_progress


def after_document_decision(db: Session, student_id: int, now: datetime) -> None:
    """A document was approved or rejected: apply it to the student's waiting enrollments. Flushes only."""
    reenrollment_progress.after_document_change(db, student_id, now)


def after_document_upload(db: Session, student_id: int, now: datetime) -> None:
    """A document went to review (upload or reopening): the seat term stops meanwhile. Flushes only."""
    reenrollment_progress.after_document_change(db, student_id, now)
