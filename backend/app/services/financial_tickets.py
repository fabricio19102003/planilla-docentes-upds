"""Financial tickets: opening, resolving, assigning and the staff list (enrollment-order S5)."""
from __future__ import annotations

from datetime import datetime
from typing import Any, Literal, Optional, Union

from fastapi import HTTPException
from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.models.academic_records import Student
from app.models.financial_tickets import REASON_MAX, REASON_MIN, TICKET_KINDS, TICKET_STATUSES, FinancialTicket
from app.models.intensive_courses import IntensiveEnrollment
from app.models.student_portal import ReenrollmentRequest
from app.models.user import User
from app.services import reenrollment_tickets
from app.services.payment_concepts import Period

NOT_FOUND = "Ticket financiero no encontrado"
ALREADY_RESOLVED = "El ticket ya está resuelto"
BAD_REASON = f"El motivo debe tener entre {REASON_MIN} y {REASON_MAX} caracteres"
SOURCES = ("rematricula", "intensivo")
Assignee = Union[int, Literal["none"], None]


# ── Lifecycle ────────────────────────────────────────────────────────────────

def _open_one(db: Session, column: Any, source_id: int, kind: str) -> Optional[FinancialTicket]:
    return db.query(FinancialTicket).filter(
        column == source_id, FinancialTicket.kind == kind, FinancialTicket.status == "abierto"
    ).with_for_update().populate_existing().one_or_none()


def open_ticket(db: Session, *, kind: str, now: datetime, request: Optional[ReenrollmentRequest] = None,
                enrollment: Optional[IntensiveEnrollment] = None, period: Optional[Period] = None,
                expected: Optional[list[dict[str, Any]]] = None,
                assigned: Optional[list[dict[str, Any]]] = None) -> tuple[FinancialTicket, bool]:
    """The open ticket of this source and kind, created if there is none; an existing one takes the new facts.

    Exactly one source. Returns the ticket and whether it was created. Flushes only.
    """
    if (request is None) == (enrollment is None):
        raise ValueError("A financial ticket has exactly one source")
    source = request or enrollment
    column = (FinancialTicket.reenrollment_request_id if request is not None
              else FinancialTicket.intensive_enrollment_id)
    facts = _facts(period, expected, assigned)
    ticket = _open_one(db, column, source.id, kind)
    if ticket is None:
        ticket = _new(column, source, kind, now, facts)
        try:
            with db.begin_nested():
                db.add(ticket)
            return ticket, True
        except IntegrityError:  # opened by another transaction meanwhile
            ticket = _open_one(db, column, source.id, kind)
            if ticket is None:
                raise
    if _set_facts(ticket, facts, now):
        db.flush()
    return ticket, False


def _facts(period: Optional[Period], expected: Optional[list], assigned: Optional[list]) -> dict[str, Any]:
    return {"payment_year": period[0] if period else None, "payment_period": period[1] if period else None,
            "expected": list(expected or []), "assigned": list(assigned or [])}


def _new(column: Any, source: Any, kind: str, now: datetime, facts: dict[str, Any]) -> FinancialTicket:
    return FinancialTicket(student_id=source.student_id, kind=kind, status="abierto", opened_at=now,
                           updated_at=now, **{column.key: source.id}, **facts)


def _set_facts(ticket: FinancialTicket, facts: dict[str, Any], now: datetime) -> bool:
    if all(getattr(ticket, field) == value for field, value in facts.items()):
        return False
    for field, value in facts.items():
        setattr(ticket, field, value)
    ticket.updated_at = now
    return True


def put_for_request(db: Session, request: ReenrollmentRequest, open_ticket_: Optional[FinancialTicket], kind: str,
                    now: datetime, *, period: Period, expected: Optional[list] = None,
                    assigned: Optional[list] = None) -> tuple[FinancialTicket, bool]:
    """``open_ticket`` for batches: the caller holds the request's row lock (every opener of its tickets does) and
    passes the open ticket of this kind it already read, so nothing is queried and nothing is flushed here."""
    facts = _facts(period, expected, assigned)
    if open_ticket_ is not None:
        _set_facts(open_ticket_, facts, now)
        return open_ticket_, False
    ticket = _new(FinancialTicket.reenrollment_request_id, request, kind, now, facts)
    db.add(ticket)
    return ticket, True


def _close(ticket: FinancialTicket, via: str, now: datetime) -> None:
    ticket.status, ticket.resolved_via = "resuelto", via
    ticket.resolved_at = ticket.updated_at = now


def resolve_by_report(db: Session, ticket: FinancialTicket, now: datetime) -> None:
    """The portal report now agrees. The caller holds the row lock. Flushes only with the caller's flush."""
    if ticket.status == "abierto":
        _close(ticket, "reporte", now)


def resolve_by_choice(ticket: FinancialTicket, now: datetime) -> None:
    """The student changed the choice, so the ticket no longer applies. The caller holds the request's row lock."""
    if ticket.status == "abierto":
        _close(ticket, "eleccion", now)


def _locked(db: Session, ticket_id: int) -> FinancialTicket:
    ticket = db.query(FinancialTicket).filter(FinancialTicket.id == ticket_id).with_for_update() \
        .populate_existing().one_or_none()
    if ticket is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    return ticket


def resolve_by_registro(db: Session, ticket_id: int, actor: User, reason: str, now: datetime) -> FinancialTicket:
    """Registro closes the ticket with a reason, even if the plantillas still differ. Flushes only."""
    ticket = _locked(db, ticket_id)
    if ticket.status != "abierto":
        raise HTTPException(status_code=409, detail=ALREADY_RESOLVED)
    text = reason.strip()
    if not REASON_MIN <= len(text) <= REASON_MAX:
        raise HTTPException(status_code=422, detail=BAD_REASON)
    ticket.resolution_reason, ticket.resolved_by_id = text, actor.id
    _close(ticket, "registro", now)
    db.flush()
    return ticket


def assign(db: Session, ticket_id: int, actor: User, user_id: Optional[int]) -> FinancialTicket:
    """Give the ticket to an active staff user, or free it with ``None``. Flushes only."""
    ticket = _locked(db, ticket_id)
    reenrollment_tickets.staff_target(db, user_id)
    ticket.assigned_to_id = user_id
    db.flush()
    db.expire(ticket, ["assignee"])
    return ticket


# ── Queries ──────────────────────────────────────────────────────────────────

def _query(db: Session):
    return db.query(FinancialTicket).options(
        joinedload(FinancialTicket.student), joinedload(FinancialTicket.assignee),
        joinedload(FinancialTicket.resolved_by),
        joinedload(FinancialTicket.request).joinedload(ReenrollmentRequest.window),
        joinedload(FinancialTicket.enrollment).joinedload(IntensiveEnrollment.course))


def _item(ticket: FinancialTicket) -> dict[str, Any]:
    if ticket.reenrollment_request_id is not None:
        source = {"type": "rematricula", "id": ticket.reenrollment_request_id}
        term_code = ticket.request.window.term_code
    else:
        source = {"type": "intensivo", "id": ticket.intensive_enrollment_id}
        term_code = ticket.enrollment.course.term_code
    return {
        "id": ticket.id, "kind": ticket.kind, "status": ticket.status, "source": source, "term_code": term_code,
        "student": {"id": ticket.student.id, "full_name": ticket.student.full_name,
                    "document_number": ticket.student.document_number},
        "assignee": reenrollment_tickets.user_payload(ticket.assignee), "opened_at": ticket.opened_at,
        "resolved_at": ticket.resolved_at, "resolved_via": ticket.resolved_via,
    }


def detail(db: Session, ticket_id: int) -> dict[str, Any]:
    ticket = _query(db).filter(FinancialTicket.id == ticket_id).one_or_none()
    if ticket is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    period = None if ticket.payment_year is None else {"year": ticket.payment_year, "period": ticket.payment_period}
    return {**_item(ticket), "expected": ticket.expected, "assigned": ticket.assigned, "payment_period": period,
            "reason": ticket.resolution_reason,
            "resolved_by": reenrollment_tickets.user_payload(ticket.resolved_by)}


def counters(db: Session) -> dict[str, Any]:
    """Totals of every ticket, whatever the list is filtered by, from one grouped query."""
    totals = {status: 0 for status in TICKET_STATUSES}
    by_kind = {kind: 0 for kind in TICKET_KINDS}
    unassigned = 0
    for status, kind, free, count in db.query(
        FinancialTicket.status, FinancialTicket.kind, FinancialTicket.assigned_to_id.is_(None), func.count()
    ).group_by(FinancialTicket.status, FinancialTicket.kind, FinancialTicket.assigned_to_id.is_(None)):
        totals[status] += count
        if status == "abierto":
            by_kind[kind] += count
            unassigned += count if free else 0
    return {**totals, "sin_responsable": unassigned, "abiertos_por_tipo": by_kind}


def list_tickets(db: Session, *, status: Optional[str] = None, kind: Optional[str] = None,
                 source: Optional[str] = None, assignee: Assignee = None, search: Optional[str] = None,
                 page: int = 1, page_size: int = 25) -> dict[str, Any]:
    """One page, oldest first, with the counters."""
    filters = []
    if status:
        filters.append(FinancialTicket.status == status)
    if kind:
        filters.append(FinancialTicket.kind == kind)
    if source == "rematricula":
        filters.append(FinancialTicket.reenrollment_request_id.isnot(None))
    elif source == "intensivo":
        filters.append(FinancialTicket.intensive_enrollment_id.isnot(None))
    if assignee == "none":
        filters.append(FinancialTicket.assigned_to_id.is_(None))
    elif assignee is not None:
        filters.append(FinancialTicket.assigned_to_id == assignee)
    if search and search.strip():
        like = f"%{search.strip()}%"
        filters.append(FinancialTicket.student.has(or_(
            Student.document_number.ilike(like), Student.first_names.ilike(like), Student.last_names.ilike(like))))
    total = db.query(func.count(FinancialTicket.id)).filter(*filters).scalar()
    rows = _query(db).filter(*filters).order_by(FinancialTicket.opened_at, FinancialTicket.id) \
        .offset((page - 1) * page_size).limit(page_size).all()
    return {"items": [_item(ticket) for ticket in rows], "total": total, "page": page, "page_size": page_size,
            "counters": counters(db)}
