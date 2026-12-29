"""Tickets that waited for their requester too long close by themselves (student-support H7). The daily job."""
from __future__ import annotations

from datetime import datetime

from sqlalchemy.orm import Session

from app.models.support import SupportTicket
from app.services import support_copy, support_notices, support_rules, support_tickets

SYSTEM_NAME = "Sistema"
BATCH = 200  # the worker runs again in seconds


def close_waiting(db: Session, now: datetime) -> int:
    """Close and commit what waited 7 days; running it again finds nothing. A row somebody is writing is left for the
    next run, and the conditions are checked under the lock."""
    tickets = db.query(SupportTicket).filter(
        SupportTicket.status == support_rules.WAITING,
        SupportTicket.waiting_since <= support_rules.waiting_cutoff(now),
    ).order_by(SupportTicket.id).limit(BATCH).with_for_update(skip_locked=True).populate_existing().all()
    for ticket in tickets:
        support_tickets.add_message(db, ticket, support_tickets.SYSTEM, support_copy.AUTO_CLOSED, now)
        support_tickets.set_status(ticket, support_rules.RESOLVED, now)
        support_tickets.record_event(db, ticket, "closed", now=now, actor_name=SYSTEM_NAME)
        support_notices.tell(db, ticket, support_notices.CLOSED)
    db.commit()
    return len(tickets)
