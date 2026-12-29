"""What every writer of a ticket shares: locks, limits, messages, statuses, history and the payload of a
conversation. Who may call each thing is decided by the module of that caller."""
from __future__ import annotations

from datetime import datetime
from typing import Any, Optional

from fastapi import HTTPException
from sqlalchemy import func, text
from sqlalchemy.orm import Session, joinedload, selectinload

from app.models.support import SupportAttachment, SupportEvent, SupportMessage, SupportTicket
from app.models.user import User
from app.services import chat_service, support_copy, support_rules

STUDENT, STAFF, SYSTEM = "student", "staff", "system"


def lock_owner(db: Session, key: str) -> None:
    """Put in line, until the commit, whoever counts and adds open tickets of one owner, in every API process.

    An advisory lock: a row lock on the account would deadlock with the notices staff store for it."""
    if db.get_bind().dialect.name == "postgresql":
        db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:key))"), {"key": f"support:{key}"})


def refuse_over_limit(db: Session, limit: int, status_code: int, message: str, *owner) -> None:
    if open_count(db, *owner) >= limit:
        raise HTTPException(status_code=status_code, detail=message.format(limit=limit))


def open_count(db: Session, *owner) -> int:
    return db.query(func.count(SupportTicket.id)).filter(
        SupportTicket.status != support_rules.RESOLVED, *owner).scalar()


def locked(db: Session, *filters) -> Optional[SupportTicket]:
    """The ticket row, locked until the commit, with what it has now."""
    return db.query(SupportTicket).filter(*filters).with_for_update().populate_existing().one_or_none()


def set_status(ticket: SupportTicket, status: str, now: datetime) -> None:
    """The one place a status changes: the marks of waiting and of closing follow it."""
    ticket.status = status
    ticket.waiting_since = now if status == support_rules.WAITING else None
    ticket.resolved_at = now if status == support_rules.RESOLVED else None
    if status == support_rules.RESOLVED:  # a confirmation of identity never outlives the question it was made for
        ticket.identity_confirmed_by = ticket.identity_confirmed_name = None
        ticket.identity_confirmed_student_id = ticket.identity_confirmed_at = None
    ticket.updated_at = now


def record_event(db: Session, ticket: SupportTicket, kind: str, *, now: datetime, actor: Optional[User] = None,
                 actor_name: Optional[str] = None, message: Optional[str] = None,
                 details: Optional[dict[str, Any]] = None) -> None:
    db.add(SupportEvent(
        ticket_id=ticket.id, kind=kind, actor_user_id=actor.id if actor else None,
        actor_name=actor.full_name if actor else actor_name, message=message, details=details, created_at=now))


def add_message(db: Session, ticket: SupportTicket, sender: str, body: str, now: datetime, *,
                author_name: Optional[str] = None, user: Optional[User] = None,
                attachments: tuple = (), store=None) -> SupportMessage:
    """``store`` writes one attachment (``chat_service.attachment_writes``)."""
    message = SupportMessage(
        ticket_id=ticket.id, sender=sender, sender_user_id=user.id if user else None, author_name=author_name,
        body=body, created_at=now)
    for item in attachments:
        message.attachments.append(SupportAttachment(
            stored_filename=store(item), original_filename=item.original_filename, content_type=item.content_type,
            size_bytes=len(item.content)))
    db.add(message)
    db.flush()
    ticket.updated_at = now
    if sender != STUDENT:
        ticket.last_reply_message_id = message.id
    return message


def answer_as_requester(db: Session, ticket: SupportTicket, body: str, now: datetime, *, author_name: str,
                        limit: int, limit_status: int, limit_message: str, owner: tuple,
                        attachments: tuple = (), store=None) -> None:
    """An answer of whoever asked (portal or code): it moves the ticket back to staff, reopening a recent one.
    The caller locked the owner and then the ticket."""
    if not support_rules.can_reply(ticket.status, ticket.resolved_at, now):
        raise HTTPException(status_code=409, detail=support_copy.CLOSED)
    reopening = ticket.status == support_rules.RESOLVED
    if reopening:
        refuse_over_limit(db, limit, limit_status, limit_message, *owner)
    add_message(db, ticket, STUDENT, body, now, author_name=author_name, attachments=attachments, store=store)
    status = support_rules.after_student_answer(ticket.assigned_to_id is not None)
    if status != ticket.status:
        set_status(ticket, status, now)
    record_event(db, ticket, "reopened" if reopening else "replied", now=now, actor_name=author_name)


def last_message_ids(db: Session, ticket_ids: list[int]) -> dict[int, int]:
    """The newest message of each ticket, in one query."""
    return dict(db.query(SupportMessage.ticket_id, func.max(SupportMessage.id))
                .filter(SupportMessage.ticket_id.in_(ticket_ids)).group_by(SupportMessage.ticket_id).all())


def messages_of(db: Session, ticket_id: int) -> list[SupportMessage]:
    return db.query(SupportMessage).options(selectinload(SupportMessage.attachments)) \
        .filter(SupportMessage.ticket_id == ticket_id).order_by(SupportMessage.id).all()


def message_payload(message: SupportMessage, body: Optional[str] = None) -> dict[str, Any]:
    return {
        "id": message.id, "from": message.sender, "body": message.body if body is None else body,
        "created_at": message.created_at,
        "attachments": [{"id": a.id, "name": chat_service.shown_name(a), "content_type": a.content_type,
                         "size_bytes": a.size_bytes} for a in message.attachments],
    }


def with_category(db: Session):
    return db.query(SupportTicket).options(joinedload(SupportTicket.category))


def attachment(db: Session, attachment_id: int, *ticket_filters):
    """A stored file of a ticket the filters allow, served privately; the same 404 for any other."""
    row = db.query(SupportAttachment) \
        .join(SupportMessage, SupportMessage.id == SupportAttachment.message_id) \
        .join(SupportTicket, SupportTicket.id == SupportMessage.ticket_id) \
        .filter(SupportAttachment.id == attachment_id, *ticket_filters).one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail=chat_service.FILE_NOT_FOUND)
    return chat_service.private_file_response(row)
