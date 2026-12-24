"""What moves an enrollment forward when the student's document changes (enrollment-order S12, S16, S19).

Each flow checks the document itself, so any decision is safe. Flushes only.
"""
from __future__ import annotations

from datetime import datetime

from sqlalchemy.orm import Session

from app.services import intensive_progress, reenrollment_progress


def after_document_decision(db: Session, student_id: int, now: datetime) -> None:
    """A document was approved or rejected: apply it to everything the student has waiting."""
    reenrollment_progress.after_document_change(db, student_id, now)
    intensive_progress.on_document_approved(db, student_id, now)


def after_document_upload(db: Session, student_id: int, now: datetime) -> None:
    """A document went to review (upload or reopening): the re-enrollment seat term may stop meanwhile."""
    reenrollment_progress.after_document_change(db, student_id, now)
