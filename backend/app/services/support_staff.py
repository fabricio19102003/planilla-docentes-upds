"""The staff board and what staff do with a ticket (student-support H4, H5, H11, H13). Every action locks the
ticket, records it in its history and in the activity log, never with the text of the conversation."""
from __future__ import annotations

from datetime import datetime
from typing import Any, Optional

from fastapi import HTTPException, Request, UploadFile
from sqlalchemy import func, or_
from sqlalchemy.orm import Session, joinedload

from app.models.academic_records import Student
from app.models.support import SupportEvent, SupportMessage, SupportTicket
from app.models.user import User
from app.services import (
    chat_service, reenrollment_tickets, student_accounts, support_catalog, support_copy, support_notices,
    support_rules, support_tickets,
)
from app.services.activity_logger import log_activity

CATEGORY = "support"
NOTE = "note"
NO_PUBLIC_FILES = "En una consulta sin sesión no se pueden enviar archivos: quien escribió no puede abrirlos."
NOTHING_TO_CONFIRM = "El documento de esta consulta no corresponde a un estudiante con teléfono registrado."
NOT_CONFIRMED = "Primero confirma la identidad llamando al teléfono registrado."
NOTE_LENGTH = "La nota debe tener entre 1 y {limit} caracteres"
UNREAD_ANSWER = "El estudiante acaba de responder: léelo antes de cerrar"
NOT_IN_A_GROUP = "Solo se resuelven en grupo las consultas sin sesión que siguen sin resolver."
RESOLVED_TICKET = ("Esta consulta está resuelta y la confirmación ya no sirve. Si la persona vuelve a escribir, "
                   "llámala de nuevo.")


def log(db: Session, request: Request, admin: User, action: str, description: str, details: dict) -> None:
    log_activity(db, action=action, category=CATEGORY, description=description, user=admin, details=details,
                 request=request)


def _log_ticket(db, request, admin, ticket, action: str, description: str, **details) -> None:
    log(db, request, admin, action, f"{description} (consulta {ticket.id})", {"ticket_id": ticket.id, **details})


# ── Reading ──────────────────────────────────────────────────────────────────

def _board_query(db: Session):
    return support_tickets.with_category(db).options(
        joinedload(SupportTicket.assignee), joinedload(SupportTicket.student))


def _requester(student: Optional[Student]) -> Optional[dict[str, Any]]:
    if student is None:
        return None
    return {"id": student.id, "full_name": student.full_name, "document_number": student.document_number}


def _row(ticket: SupportTicket, last_message_id: Optional[int]) -> dict[str, Any]:
    public = {"document_number": ticket.public_document, "name": ticket.public_name}
    return {
        "id": ticket.id, "category": support_catalog.category_ref(ticket.category), "subject": ticket.subject,
        "status": ticket.status, "source": ticket.source, "created_at": ticket.created_at,
        "updated_at": ticket.updated_at, "assignee": reenrollment_tickets.user_payload(ticket.assignee),
        "student": _requester(ticket.student), "public": public if ticket.source == "public" else None,
        "last_message_id": last_message_id,
    }


def _matching(term: str):
    escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    like = f"%{escaped}%"
    full_name = Student.first_names + " " + Student.last_names
    return or_(
        *(column.ilike(like, escape="\\")
          for column in (SupportTicket.subject, SupportTicket.public_name, SupportTicket.public_document,
                         SupportTicket.document_key)),
        SupportTicket.student.has(or_(
            Student.document_number.ilike(like, escape="\\"), full_name.ilike(like, escape="\\"))),
    )


def list_tickets(db: Session, *, status: Optional[str], category_id: Optional[int], assignee, source: Optional[str],
                 search: Optional[str], page: int, page_size: int) -> dict[str, Any]:
    """``assignee``: a user id, ``"none"`` or ``None`` for no filter. Most recently active first."""
    filters = []
    if status:
        filters.append(SupportTicket.status == status)
    if category_id is not None:
        filters.append(SupportTicket.category_id == category_id)
    if assignee == "none":
        filters.append(SupportTicket.assigned_to_id.is_(None))
    elif assignee is not None:
        filters.append(SupportTicket.assigned_to_id == assignee)
    if source:
        filters.append(SupportTicket.source == source)
    term = support_rules.clean_text(search or "")
    if term:
        filters.append(_matching(term))
    total = db.query(func.count(SupportTicket.id)).filter(*filters).scalar()
    rows = _board_query(db).filter(*filters) \
        .order_by(SupportTicket.updated_at.desc(), SupportTicket.id.desc()) \
        .offset((page - 1) * page_size).limit(page_size).all()
    last = support_tickets.last_message_ids(db, [t.id for t in rows])
    return {"items": [_row(t, last.get(t.id)) for t in rows], "total": total, "page": page, "page_size": page_size}


def new_count(db: Session) -> int:
    return db.query(func.count(SupportTicket.id)).filter(SupportTicket.status == support_rules.NEW).scalar()


def _student_of(db: Session, ticket: SupportTicket) -> Optional[Student]:
    """The owner of a portal ticket; for a public one, whose document is the one typed, matched as a login does."""
    if ticket.source == "portal":
        return ticket.student
    found = student_accounts.student_by_document(db, ticket.public_document)
    return db.get(Student, found.id) if found else None


def _account_state(db: Session, student: Student) -> str:
    account = student_accounts.get_account(db, student)
    if account is None:
        return "never_entered"
    if not account.is_active:
        return "disabled"
    return "pending" if account.must_change_password else "active"


def _confirmed(ticket: SupportTicket, student: Optional[Student], now: datetime) -> bool:
    """A confirmation holds only for the student who was called."""
    return (student is not None and ticket.identity_confirmed_student_id == student.id
            and support_rules.identity_holds(ticket.identity_confirmed_at, ticket.status, now))


def detail(db: Session, ticket_id: int) -> dict[str, Any]:
    ticket = _board_query(db).filter(SupportTicket.id == ticket_id).one_or_none()
    if ticket is None:
        raise HTTPException(status_code=404, detail=support_copy.NOT_FOUND)
    student = _student_of(db, ticket)
    now = datetime.utcnow()
    events = db.query(SupportEvent).filter(SupportEvent.ticket_id == ticket.id).order_by(SupportEvent.id).all()
    messages = support_tickets.messages_of(db, ticket.id)
    row = _row(ticket, messages[-1].id if messages else None)
    if row["public"] is not None:
        row["public"]["contact"] = ticket.public_contact
    row["student"] = None if student is None else {
        **_requester(student), "phone": student.phone, "account_state": _account_state(db, student)}
    return {
        **row,
        "can_reply": support_rules.can_reply(ticket.status, ticket.resolved_at, now),
        "can_reopen": support_rules.can_reopen(ticket.status, ticket.resolved_at, now),
        "messages": [{**support_tickets.message_payload(m), "author_name": m.author_name}
                     for m in messages],
        "identity_confirmed": {"by": ticket.identity_confirmed_name, "at": ticket.identity_confirmed_at}
        if _confirmed(ticket, student, now) else None,
        "events": [{"id": e.id, "kind": e.kind, "actor_name": e.actor_name, "message": e.message,
                    "created_at": e.created_at} for e in events if e.kind != NOTE],
        "notes": [{"id": e.id, "message": e.message, "actor_name": e.actor_name, "created_at": e.created_at}
                  for e in events if e.kind == NOTE],
    }


def attachment(db: Session, attachment_id: int):
    return support_tickets.attachment(db, attachment_id)


# ── Actions ──────────────────────────────────────────────────────────────────

def _lock(db: Session, ticket_id: int) -> SupportTicket:
    ticket = support_tickets.locked(db, SupportTicket.id == ticket_id)
    if ticket is None:
        raise HTTPException(status_code=404, detail=support_copy.NOT_FOUND)
    return ticket


def _give_to(db: Session, ticket: SupportTicket, target: Optional[User], actor: User, now: datetime):
    """Change hands through the shared ``reassign``, keeping who had it in the history."""

    def record(kind: str, *, actor: User, details: dict) -> None:
        support_tickets.record_event(
            db, ticket, kind, now=now, actor=actor, details=details,
            message=details.get("assignee_name") or details.get("previous_name"))

    return reenrollment_tickets.reassign(db, ticket, target, actor, record)


def _refuse_unread(db: Session, ticket: SupportTicket, shown_id: int) -> None:
    """Nobody closes over an answer they have not seen. Asked with the ticket locked."""
    newer = db.query(SupportMessage.id).filter(
        SupportMessage.ticket_id == ticket.id, SupportMessage.sender == support_tickets.STUDENT,
        SupportMessage.id > shown_id).first()
    if newer is not None:
        raise HTTPException(status_code=409, detail=UNREAD_ANSWER)


def answer(db: Session, ticket_id: int, admin: User, body: str, files: list[UploadFile], resolve: bool,
           request: Request, last_message_id: int = 0, *, in_group: bool = False) -> None:
    """``last_message_id``: the newest message the screen showed, checked before resolving."""
    message, prepared = chat_service.prepare_message(support_rules.clean_text(body), files)
    ticket = _lock(db, ticket_id)
    if in_group and (ticket.source != "public" or ticket.status == support_rules.RESOLVED):
        raise HTTPException(status_code=409, detail=NOT_IN_A_GROUP)
    if resolve:
        _refuse_unread(db, ticket, last_message_id)
    if prepared and ticket.source == "public":
        raise HTTPException(status_code=422, detail=NO_PUBLIC_FILES)
    now = datetime.utcnow()
    with chat_service.attachment_writes(db) as store:
        support_tickets.add_message(db, ticket, support_tickets.STAFF, message, now, author_name=admin.full_name,
                                    user=admin, attachments=prepared, store=store)
        support_tickets.set_status(ticket, support_rules.after_staff_answer(resolve), now)
        _give_to(db, ticket, admin, admin, now)
        support_tickets.record_event(db, ticket, "resolved" if resolve else "answered", now=now, actor=admin)
        support_notices.tell(db, ticket, support_notices.CLOSED if resolve else support_notices.ANSWERED)
        _log_ticket(db, request, admin, ticket, "answer_support_ticket",
                    "Respondió y resolvió" if resolve else "Respondió", resolved=resolve, attachments=len(prepared))
        db.commit()


def resolve_group(db: Session, admin: User, body: str, tickets: list[tuple[int, int]],
                  request: Request) -> dict[str, Any]:
    """Resolve several public tickets with one text: each through ``answer``, in its own transaction, so that one
    refused does not stop the others. ``tickets``: ``(id, last message the table showed)``."""
    chat_service.prepare_message(support_rules.clean_text(body), [])  # a wrong text refuses the whole group
    resolved, refused = [], []
    for ticket_id, last_message_id in dict(tickets).items():
        try:
            answer(db, ticket_id, admin, body, [], True, request, last_message_id, in_group=True)
        except HTTPException as exc:
            db.rollback()  # releases the lock of the refused one
            refused.append({"id": ticket_id, "detail": exc.detail})
        else:
            resolved.append(ticket_id)
    return {"resolved": resolved, "refused": refused}


def move(db: Session, ticket_id: int, admin: User, status: str, request: Request) -> None:
    """A drop on ``nuevo`` frees the ticket; on ``en_atencion`` who drops takes it."""
    ticket = _lock(db, ticket_id)
    now = datetime.utcnow()
    before = ticket.status
    _give_to(db, ticket, admin if status == support_rules.IN_PROGRESS else None, admin, now)
    if status != before:
        support_tickets.set_status(ticket, status, now)
        support_tickets.record_event(db, ticket, "moved", now=now, actor=admin, message=status)
    _log_ticket(db, request, admin, ticket, "move_support_ticket", "Cambió el estado", before=before, after=status)
    db.commit()


def assign(db: Session, ticket_id: int, admin: User, user_id: Optional[int], expected: Optional[tuple],
           request: Request) -> None:
    ticket = _lock(db, ticket_id)
    target = reenrollment_tickets.staff_target(db, user_id)
    if expected is not None:
        reenrollment_tickets.refuse_if_taken(ticket.assignee, expected[0], user_id)
    now = datetime.utcnow()
    moved = _give_to(db, ticket, target, admin, now)
    status = support_rules.after_assignment(ticket.status, target is not None)
    if status != ticket.status:
        support_tickets.set_status(ticket, status, now)
    ticket.updated_at = now
    _log_ticket(db, request, admin, ticket, "assign_support_ticket", "Cambió el responsable", assignee_id=user_id,
                previous_assignee_id=moved["previous_id"] if moved else user_id)
    db.commit()


def add_note(db: Session, ticket_id: int, admin: User, message: str, request: Request) -> None:
    note = support_rules.clean_text(message)
    limit = reenrollment_tickets.NOTE_MAX_LENGTH
    if not note or len(note) > limit:
        raise HTTPException(status_code=422, detail=NOTE_LENGTH.format(limit=limit))
    ticket = _lock(db, ticket_id)
    support_tickets.record_event(db, ticket, NOTE, now=datetime.utcnow(), actor=admin, message=note)
    _log_ticket(db, request, admin, ticket, "add_support_note", "Agregó una nota interna")
    db.commit()


def _callable_student(db: Session, ticket: SupportTicket) -> Student:
    student = _student_of(db, ticket) if ticket.source == "public" else None
    if student is None or not (student.phone or "").strip():
        raise HTTPException(status_code=409, detail=NOTHING_TO_CONFIRM)
    return student


def _lock_open(db: Session, ticket_id: int) -> SupportTicket:
    ticket = _lock(db, ticket_id)
    if ticket.status == support_rules.RESOLVED:
        raise HTTPException(status_code=409, detail=RESOLVED_TICKET)
    return ticket


def confirm_identity(db: Session, ticket_id: int, admin: User, request: Request) -> None:
    ticket = _lock_open(db, ticket_id)
    student = _callable_student(db, ticket)
    now = datetime.utcnow()
    ticket.identity_confirmed_by = admin.id
    ticket.identity_confirmed_name = admin.full_name
    ticket.identity_confirmed_student_id = student.id
    ticket.identity_confirmed_at = ticket.updated_at = now
    support_tickets.record_event(db, ticket, "identity_confirmed", now=now, actor=admin)
    _log_ticket(db, request, admin, ticket, "confirm_support_identity",
                "Confirmó la identidad llamando al teléfono registrado", student_id=student.id)
    db.commit()


def reset_access(db: Session, ticket_id: int, admin: User, request: Request) -> None:
    ticket = _lock_open(db, ticket_id)
    student = _callable_student(db, ticket)
    now = datetime.utcnow()
    if not _confirmed(ticket, student, now):
        raise HTTPException(status_code=409, detail=NOT_CONFIRMED)
    student_accounts.reset_to_birth_date(db, student)
    # One call, one reset.
    ticket.identity_confirmed_by = ticket.identity_confirmed_name = None
    ticket.identity_confirmed_student_id = ticket.identity_confirmed_at = None
    ticket.updated_at = now
    support_tickets.record_event(db, ticket, "access_reset", now=now, actor=admin)
    _log_ticket(db, request, admin, ticket, "reset_support_access",
                "Restableció el acceso a la fecha de nacimiento", student_id=student.id)
    db.commit()
