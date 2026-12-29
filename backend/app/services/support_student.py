"""Tickets of a student with a session (student-support H2, H5, H12). Public tickets have no student, and every
query here filters by the account's: they can never show."""
from __future__ import annotations

from datetime import datetime
from typing import Any, Optional

from fastapi import HTTPException, UploadFile
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.student_portal import StudentAccount
from app.models.support import SupportTicket
from app.services import (
    chat_service, student_i18n, support_catalog, support_copy, support_notices, support_rules, support_tickets,
)

LISTED = 100  # most recently active; at most five are open


def _own(account: StudentAccount) -> tuple:
    return (SupportTicket.student_id == account.student_id, SupportTicket.source == "portal")


def _find(db: Session, account: StudentAccount, ticket_id: int) -> SupportTicket:
    ticket = support_tickets.with_category(db).filter(SupportTicket.id == ticket_id, *_own(account)).one_or_none()
    if ticket is None:
        raise HTTPException(status_code=404, detail=support_copy.NOT_FOUND)
    return ticket


def _unread(ticket: SupportTicket) -> bool:
    return (ticket.last_reply_message_id or 0) > (ticket.student_read_message_id or 0)


def _row(ticket: SupportTicket, language: str) -> dict[str, Any]:
    return {"id": ticket.id, "category": support_catalog.category_ref(ticket.category, language),
            "subject": ticket.subject, "status": ticket.status, "updated_at": ticket.updated_at,
            "unread": _unread(ticket)}


def _lock_own(db: Session, account: StudentAccount, ticket_id: int) -> SupportTicket:
    support_tickets.lock_owner(db, f"student:{account.student_id}")
    ticket = support_tickets.locked(db, SupportTicket.id == ticket_id, *_own(account))
    if ticket is None:
        raise HTTPException(status_code=404, detail=support_copy.NOT_FOUND)
    return ticket


def detail(db: Session, account: StudentAccount, ticket_id: int, language: str) -> dict[str, Any]:
    ticket = _find(db, account, ticket_id)
    now = datetime.utcnow()

    def body(message) -> Optional[str]:
        # Only what the system wrote is translated; what a person wrote is stored data.
        return student_i18n.translate(message.body, language) if message.sender == support_tickets.SYSTEM else None

    return {
        **_row(ticket, language), "created_at": ticket.created_at,
        "can_reply": support_rules.can_reply(ticket.status, ticket.resolved_at, now),
        "can_reopen": support_rules.can_reopen(ticket.status, ticket.resolved_at, now),
        "messages": [support_tickets.message_payload(m, body(m))
                     for m in support_tickets.messages_of(db, ticket.id)],
    }


def list_tickets(db: Session, account: StudentAccount, language: str) -> dict[str, Any]:
    rows = support_tickets.with_category(db).filter(*_own(account)) \
        .order_by(SupportTicket.updated_at.desc(), SupportTicket.id.desc()).limit(LISTED).all()
    reached = support_tickets.open_count(db, *_own(account)) >= support_rules.STUDENT_OPEN_LIMIT
    return {"items": [_row(ticket, language) for ticket in rows], "open_limit_reached": reached}


def open_ticket(db: Session, account: StudentAccount, category_id: int, subject: str, body: str,
                files: list[UploadFile]) -> int:
    subject = " ".join(support_rules.clean_text(subject).split())
    if not subject or len(subject) > support_rules.SUBJECT_MAX:
        raise HTTPException(status_code=422, detail=support_copy.SUBJECT_REQUIRED.format(limit=support_rules.SUBJECT_MAX))
    message, prepared = chat_service.prepare_message(support_rules.clean_text(body), files)
    author = account.student.full_name
    category = support_catalog.open_category(db, category_id)
    support_tickets.lock_owner(db, f"student:{account.student_id}")
    support_tickets.refuse_over_limit(db, support_rules.STUDENT_OPEN_LIMIT, 409, support_copy.STUDENT_LIMIT, *_own(account))
    now = datetime.utcnow()
    with chat_service.attachment_writes(db) as store:
        ticket = SupportTicket(
            category_id=category.id, source="portal", student_id=account.student_id, subject=subject,
            status=support_rules.NEW, created_at=now, updated_at=now)
        db.add(ticket)
        db.flush()
        support_tickets.add_message(db, ticket, support_tickets.STUDENT, message, now, author_name=author,
                                    attachments=prepared, store=store)
        support_tickets.record_event(db, ticket, "opened", now=now, actor_name=author)
        db.commit()
    return ticket.id


def reply(db: Session, account: StudentAccount, ticket_id: int, body: str, files: list[UploadFile]) -> None:
    message, prepared = chat_service.prepare_message(support_rules.clean_text(body), files)
    author = account.student.full_name
    owner = _own(account)
    ticket = _lock_own(db, account, ticket_id)
    with chat_service.attachment_writes(db) as store:
        support_tickets.answer_as_requester(
            db, ticket, message, datetime.utcnow(), author_name=author, limit=support_rules.STUDENT_OPEN_LIMIT,
            limit_status=409, limit_message=support_copy.STUDENT_LIMIT, owner=owner, attachments=prepared, store=store)
        ticket.student_read_message_id = ticket.last_reply_message_id  # answering means having read
        support_notices.seen(db, account.id, ticket.id)
        db.commit()


def mark_read(db: Session, account: StudentAccount, ticket_id: int) -> None:
    ticket = _lock_own(db, account, ticket_id)
    ticket.student_read_message_id = ticket.last_reply_message_id
    support_notices.seen(db, account.id, ticket.id)
    db.commit()


def unread_count(db: Session, account: StudentAccount) -> int:
    return db.query(func.count(SupportTicket.id)).filter(
        *_own(account),
        SupportTicket.last_reply_message_id > func.coalesce(SupportTicket.student_read_message_id, 0)).scalar()


def attachment(db: Session, account: StudentAccount, attachment_id: int):
    return support_tickets.attachment(db, attachment_id, *_own(account))
