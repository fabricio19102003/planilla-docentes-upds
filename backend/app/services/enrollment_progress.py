"""What a document decision moves forward in each enrollment flow (enrollment-order S12, S19)."""
from __future__ import annotations

from datetime import datetime

from sqlalchemy.orm import Session


def after_document_decision(db: Session, student_id: int, now: datetime) -> None:
    """Called once from the document decision. Each step checks the document itself, so any decision is safe."""
    # Imported late: the flows read documents, and the document services import this module's caller.
    from app.services import intensive_progress

    intensive_progress.on_document_approved(db, student_id, now)
