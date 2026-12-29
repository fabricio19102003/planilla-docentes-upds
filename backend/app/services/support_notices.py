"""What a student is told about their tickets: one unread notice per ticket, portal and push (student-support H6)."""
from __future__ import annotations

from sqlalchemy.orm import Session

from app.models.student_portal import StudentAccount
from app.models.support import SupportTicket
from app.services import notification_copy as copy, push_notifications

ANSWERED, CLOSED = "support_answered", "support_closed"
_TEXTS = {
    ANSWERED: (copy.SUPPORT_ANSWERED_TITLE, copy.SUPPORT_ANSWERED),
    CLOSED: (copy.SUPPORT_CLOSED_TITLE, copy.SUPPORT_CLOSED),
}


def _account_id(db: Session, student_id: int):
    return db.query(StudentAccount.id).filter_by(student_id=student_id, is_active=True).scalar()


def tell(db: Session, ticket: SupportTicket, kind: str) -> None:
    """Replaces the unread notice of the ticket, if any. A public ticket has nobody to tell."""
    if ticket.student_id is None:
        return
    account_id = _account_id(db, ticket.student_id)
    if account_id is None:
        return
    url = copy.STUDENT_SUPPORT_URL.format(ticket_id=ticket.id)
    title, message = _TEXTS[kind]
    push_notifications.discard_unread_of_student(db, account_id, url)
    push_notifications.notify_student(
        db, ticket.student_id, title=title, message=message.format(subject=ticket.subject), notification_type=kind, url=url)


def seen(db: Session, account_id: int, ticket_id: int) -> None:
    url = copy.STUDENT_SUPPORT_URL.format(ticket_id=ticket_id)
    push_notifications.mark_student_url_read(db, account_id, url)
