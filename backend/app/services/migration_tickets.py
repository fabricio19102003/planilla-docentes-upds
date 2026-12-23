"""Tickets of the migration submissions Registro has to look at (ai-migratory-review S1)."""
from __future__ import annotations

from datetime import datetime
from typing import Any, Iterable, Optional

from sqlalchemy.orm import Session

from app.models.migration_documents import StudentMigrationTicket as Ticket
from app.services import migration_rules

OPEN, RESOLVED = "abierto", "resuelto"


def open_by_submission(db: Session, submission_ids: Iterable[int]) -> dict[int, Ticket]:
    ids = list(submission_ids)
    if not ids:
        return {}
    query = db.query(Ticket).filter(Ticket.submission_id.in_(ids), Ticket.status == OPEN)
    return {ticket.submission_id: ticket for ticket in query}


def open_ticket(db: Session, submission_id: int, *, origin: str, reasons: Iterable[str],
                note: Optional[str] = None, opened_by: Optional[int] = None) -> Ticket:
    """The caller holds the submission locked; the partial unique index keeps one open ticket."""
    ticket = Ticket(submission_id=submission_id, status=OPEN, origin=origin, reasons=list(reasons), note=note,
                    opened_by=opened_by, opened_at=datetime.utcnow())
    db.add(ticket)
    db.flush()
    return ticket


def resolve(db: Session, submission_id: int, resolved_by: Optional[int]) -> None:
    ticket = open_by_submission(db, [submission_id]).get(submission_id)
    if ticket is not None:
        ticket.status, ticket.resolved_by, ticket.resolved_at = RESOLVED, resolved_by, datetime.utcnow()


def payload(ticket: Optional[Ticket]) -> Optional[dict[str, Any]]:
    if ticket is None:
        return None
    return {"id": ticket.id, "origin": ticket.origin, "reasons": migration_rules.labelled(ticket.reasons),
            "note": ticket.note, "opened_at": ticket.opened_at}
