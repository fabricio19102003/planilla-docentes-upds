"""«No puedo entrar» (student-support H9, H10): a ticket without a session, followed with a code.

Nothing here reads the students: a known and an unknown document get the same work and the same answer, and nothing
returned was not written by the person, except the answers. Nothing personal is logged."""
from __future__ import annotations

from datetime import datetime
from typing import Any, Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models.support import SupportMessage, SupportTicket
from app.services import student_i18n, support_catalog, support_copy, support_rules, support_tickets
from app.services.chat_service import MAX_BODY_LENGTH
from app.services.payment_portal_report import normalize_document

SUBJECT = "No puedo entrar"


def _checked(value: str, maximum: int, message: str, required: bool = True) -> str:
    cleaned = support_rules.clean_text(value)
    if len(cleaned) > maximum or (required and not cleaned):
        raise HTTPException(status_code=422, detail=message.format(limit=maximum))
    return cleaned


def _of_document(key: str, now: datetime) -> tuple:
    """The recent questions of a document: the ones its limit counts."""
    return (SupportTicket.source == "public", SupportTicket.document_key == key,
            SupportTicket.created_at > now - support_rules.DOCUMENT_WINDOW)


def _refuse_flood(db: Session) -> None:
    support_tickets.refuse_over_limit(
        db, support_rules.PUBLIC_UNATTENDED_LIMIT, 429, support_copy.PUBLIC_FULL,
        SupportTicket.source == "public", SupportTicket.status == support_rules.NEW)


def _refuse_monologue(db: Session, ticket: SupportTicket) -> None:
    """Many messages in a row without an answer of staff only fill the board."""
    limit = support_rules.PUBLIC_MESSAGES_UNANSWERED
    last = db.query(SupportMessage.sender).filter(SupportMessage.ticket_id == ticket.id).order_by(
        SupportMessage.id.desc()).limit(limit).all()
    if len(last) == limit and all(sender == support_tickets.STUDENT for (sender,) in last):
        raise HTTPException(status_code=429, detail=support_copy.WAIT_FOR_ANSWER.format(limit=limit))


def open_ticket(db: Session, *, document_number: str, name: str, contact: Optional[str], body: str,
                website: str) -> str:
    """Returns the tracking code, shown this once. A filled honeypot gets one too and nothing is stored."""
    document = _checked(document_number, support_rules.DOCUMENT_MAX, support_copy.INVALID_DOCUMENT)
    key = normalize_document(document)
    if not key or len(key) > support_rules.DOCUMENT_MAX:
        raise HTTPException(status_code=422, detail=support_copy.INVALID_DOCUMENT.format(limit=support_rules.DOCUMENT_MAX))
    name = _checked(name, support_rules.NAME_MAX, support_copy.INVALID_NAME)
    contact = _checked(contact or "", support_rules.CONTACT_MAX, support_copy.INVALID_CONTACT, required=False) or None
    body = _checked(body, MAX_BODY_LENGTH, support_copy.INVALID_BODY)
    code = support_rules.new_code()
    if website.strip():
        return code
    now = datetime.utcnow()
    support_tickets.lock_owner(db, f"document:{key}")
    support_tickets.refuse_over_limit(
        db, support_rules.DOCUMENT_OPEN_LIMIT, 429, support_copy.DOCUMENT_LIMIT, *_of_document(key, now))
    _refuse_flood(db)
    ticket = SupportTicket(
        category_id=support_catalog.access_category(db).id, source="public", public_document=document,
        document_key=key, public_name=name, public_contact=contact, code_hash=support_rules.code_hash(code),
        subject=SUBJECT, status=support_rules.NEW, created_at=now, updated_at=now)
    db.add(ticket)
    db.flush()
    support_tickets.add_message(db, ticket, support_tickets.STUDENT, body, now, author_name=name)
    support_tickets.record_event(db, ticket, "opened", now=now, actor_name=name)
    db.commit()
    return code


def _by_code(db: Session, code: str) -> SupportTicket:
    ticket = db.query(SupportTicket).filter(SupportTicket.code_hash == support_rules.code_hash(code)).one_or_none()
    if ticket is None:
        raise HTTPException(status_code=404, detail=support_copy.WRONG_CODE)
    return ticket


def _view(db: Session, ticket: SupportTicket, language: str) -> dict[str, Any]:
    return {
        "status": ticket.status, "created_at": ticket.created_at,
        "can_reply": support_rules.can_reply(ticket.status, ticket.resolved_at, datetime.utcnow()),
        "messages": [
            {"from": m.sender, "created_at": m.created_at,
             "body": student_i18n.translate(m.body, language) if m.sender == support_tickets.SYSTEM else m.body}
            for m in support_tickets.messages_of(db, ticket.id)
        ],
    }


def lookup(db: Session, code: str, language: str) -> dict[str, Any]:
    return _view(db, _by_code(db, code), language)


def reply(db: Session, code: str, body: str, language: str) -> dict[str, Any]:
    body = _checked(body, MAX_BODY_LENGTH, support_copy.INVALID_BODY)
    found = _by_code(db, code)
    key = found.document_key
    support_tickets.lock_owner(db, f"document:{key}")
    ticket = support_tickets.locked(db, SupportTicket.id == found.id)
    _refuse_monologue(db, ticket)
    now = datetime.utcnow()
    support_tickets.answer_as_requester(
        db, ticket, body, now, author_name=ticket.public_name, limit=support_rules.DOCUMENT_OPEN_LIMIT,
        limit_status=429, limit_message=support_copy.DOCUMENT_LIMIT, owner=_of_document(key, now))
    db.commit()
    return _view(db, ticket, language)
