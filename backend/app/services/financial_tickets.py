"""Financial tickets: opening, resolving, assigning and the staff list (enrollment-order S5)."""
from __future__ import annotations

from datetime import datetime
from typing import Any, Literal, Optional, Union

from fastapi import HTTPException
from sqlalchemy import and_, false, func, or_, true
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.models.academic_records import Student
from app.models.financial_tickets import (
    MONEY_KINDS, PAYMENT_OUTCOMES, REASON_MAX, REASON_MIN, TICKET_KINDS, TICKET_STATUSES, FinancialTicket,
)
from app.models.intensive_courses import IntensiveCourse, IntensiveEnrollment
from app.models.student_portal import ReenrollmentRequest
from app.models.user import User
from app.services import reenrollment_tickets
from app.services.payment_concepts import Period

NOT_FOUND = "Ticket financiero no encontrado"
ALREADY_RESOLVED = "El ticket ya está resuelto"
BAD_REASON = f"El motivo debe tener entre {REASON_MIN} y {REASON_MAX} caracteres"
PAYMENT_REQUIRED = "Indica qué pasa con el pago: el estudiante puede usarlo o no"
PAYMENT_NOT_ASKED = "Este ticket no es sobre un pago: no indiques qué pasa con él"
PAYMENT_NOT_USABLE = "Registro cerró ese pago como no utilizable: el estudiante no puede inscribirse con él"
UNENROLLED_PAYMENT = "pago_sin_inscripcion"
LATE_PAYMENT = "pago_fuera_de_plazo"
USABLE, NOT_USABLE = PAYMENT_OUTCOMES
Assignee = Union[int, Literal["none"], None]


# ── Lifecycle ────────────────────────────────────────────────────────────────

def _open_one(db: Session, source: dict[str, int], kind: str) -> Optional[FinancialTicket]:
    return db.query(FinancialTicket).filter_by(**source, kind=kind, status="abierto") \
        .with_for_update().populate_existing().one_or_none()


def open_ticket(db: Session, *, kind: str, now: datetime, request: Optional[ReenrollmentRequest] = None,
                enrollment: Optional[IntensiveEnrollment] = None, course: Optional[IntensiveCourse] = None,
                student_id: Optional[int] = None, period: Optional[Period] = None,
                expected: Optional[list[dict[str, Any]]] = None,
                assigned: Optional[list[dict[str, Any]]] = None) -> tuple[FinancialTicket, bool]:
    """The open ticket of this source and kind, created if there is none; an existing one takes the new facts.

    Exactly one source; a ``course`` never requested also needs its ``student_id``. Returns the ticket and whether
    it was created. Flushes only.
    """
    if [request, enrollment, course].count(None) != 2 or (course is None) != (student_id is None):
        raise ValueError("A financial ticket has exactly one source")
    if course is not None:
        source = {"intensive_course_id": course.id, "student_id": student_id}
    elif request is not None:
        source, student_id = {"reenrollment_request_id": request.id}, request.student_id
    else:
        source, student_id = {"intensive_enrollment_id": enrollment.id}, enrollment.student_id
    facts = _facts(period, expected, assigned)
    ticket = _open_one(db, source, kind)
    if ticket is None:
        ticket = _new({**source, "student_id": student_id}, kind, now, facts)
        try:
            with db.begin_nested():
                db.add(ticket)
            return ticket, True
        except IntegrityError:  # opened by another transaction meanwhile
            ticket = _open_one(db, source, kind)
            if ticket is None:
                raise
    if _set_facts(ticket, facts, now):
        db.flush()
    return ticket, False


def _facts(period: Optional[Period], expected: Optional[list], assigned: Optional[list]) -> dict[str, Any]:
    return {"payment_year": period[0] if period else None, "payment_period": period[1] if period else None,
            "expected": list(expected or []), "assigned": list(assigned or [])}


def _new(source: dict[str, int], kind: str, now: datetime, facts: dict[str, Any]) -> FinancialTicket:
    return FinancialTicket(kind=kind, status="abierto", opened_at=now, updated_at=now, **source, **facts)


def open_ticket_of(db: Session, enrollment: IntensiveEnrollment, kind: str) -> FinancialTicket:
    """The open ticket of this kind of an enrollment whose course the caller locked."""
    return _open_one(db, {"intensive_enrollment_id": enrollment.id}, kind)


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
    ticket = _new({"reenrollment_request_id": request.id, "student_id": request.student_id}, kind, now, facts)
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
    """The choice or enrollment changed (chosen again, cancelled, annulled or reopened), so the ticket no longer
    applies. The caller holds the request's row lock (the
    course's for an intensive course)."""
    if ticket.status == "abierto":
        _close(ticket, "eleccion", now)


def _money_tickets(db: Session, student_id: int, course_id: Optional[int], request_id: Optional[int]):
    """The tickets about money the student paid for an intensive course, or for the re-enrollment ``request_id``."""
    source = (FinancialTicket.reenrollment_request_id == request_id) if request_id is not None else or_(
        FinancialTicket.intensive_course_id == course_id,
        FinancialTicket.enrollment.has(IntensiveEnrollment.course_id == course_id))
    return db.query(FinancialTicket).filter(
        FinancialTicket.student_id == student_id, FinancialTicket.kind.in_(MONEY_KINDS), source)


def payment_is_registros(db: Session, student_id: int, course_id: Optional[int], annulled_by_staff: bool, *,
                         request_id: Optional[int] = None) -> bool:
    """Whether the money paid is not the student's to use: Registro decided so (a refund, for example) or is looking at
    it after annulling the enrollment."""
    held = registro_has_payment(true() if annulled_by_staff else false())
    return _money_tickets(db, student_id, course_id, request_id).filter(held).first() is not None


def registro_has_payment(annulled_by_staff):
    """SQL condition on a ticket of money: Registro decided it cannot be used, or has it. The argument is the SQL
    condition «Registro annulled it»."""
    return or_(
        FinancialTicket.payment_outcome == NOT_USABLE,
        and_(FinancialTicket.status == "abierto", FinancialTicket.kind == UNENROLLED_PAYMENT, annulled_by_staff))


def close_money_tickets(db: Session, student_id: int, course_id: Optional[int], now: datetime, *,
                        request_id: Optional[int] = None, kinds: tuple[str, ...] = (UNENROLLED_PAYMENT,)) -> None:
    """The student has an active enrollment again: the payment has somewhere to go. Flushes."""
    for ticket in _money_tickets(db, student_id, course_id, request_id).filter(
        FinancialTicket.status == "abierto", FinancialTicket.kind.in_(kinds)
    ).with_for_update().populate_existing():
        resolve_by_choice(ticket, now)
    db.flush()


def usable_course_payments(db: Session, student_ids: list[int]) -> set[tuple[int, int]]:
    """(student, course) pairs whose money Registro said the student may use, however late it was paid."""
    course_id = func.coalesce(FinancialTicket.intensive_course_id, IntensiveEnrollment.course_id)
    return {
        (student_id, course) for student_id, course in db.query(FinancialTicket.student_id, course_id)
        .outerjoin(IntensiveEnrollment, IntensiveEnrollment.id == FinancialTicket.intensive_enrollment_id)
        .filter(FinancialTicket.student_id.in_(student_ids), FinancialTicket.payment_outcome == USABLE)
        if course is not None
    }


def _locked(db: Session, ticket_id: int) -> FinancialTicket:
    ticket = db.query(FinancialTicket).filter(FinancialTicket.id == ticket_id).with_for_update() \
        .populate_existing().one_or_none()
    if ticket is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    return ticket


def resolve_by_registro(db: Session, ticket_id: int, actor: User, reason: str, now: datetime,
                        payment: Optional[str] = None) -> FinancialTicket:
    """Registro closes the ticket with a reason, even if the plantillas still differ. A ticket about money also says
    what happens to it (S28). Flushes only."""
    ticket = _locked(db, ticket_id)
    if ticket.status != "abierto":
        raise HTTPException(status_code=409, detail=ALREADY_RESOLVED)
    text = reason.strip()
    if not REASON_MIN <= len(text) <= REASON_MAX:
        raise HTTPException(status_code=422, detail=BAD_REASON)
    if ticket.kind in MONEY_KINDS and payment not in PAYMENT_OUTCOMES:
        raise HTTPException(status_code=422, detail=PAYMENT_REQUIRED)
    if ticket.kind not in MONEY_KINDS and payment is not None:
        raise HTTPException(status_code=422, detail=PAYMENT_NOT_ASKED)
    ticket.resolution_reason, ticket.resolved_by_id, ticket.payment_outcome = text, actor.id, payment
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
        joinedload(FinancialTicket.enrollment).joinedload(IntensiveEnrollment.course),
        joinedload(FinancialTicket.course))


def _item(ticket: FinancialTicket) -> dict[str, Any]:
    if ticket.reenrollment_request_id is not None:
        source = {"type": "rematricula", "id": ticket.reenrollment_request_id}
        term_code = ticket.request.window.term_code
    else:
        course = ticket.course or ticket.enrollment.course
        # ``id`` is the enrollment; none when the student never requested the course.
        source = {"type": "intensivo", "id": ticket.intensive_enrollment_id, "course_id": course.id}
        term_code = course.term_code
    return {
        "id": ticket.id, "kind": ticket.kind, "status": ticket.status, "source": source, "term_code": term_code,
        "student": {"id": ticket.student.id, "full_name": ticket.student.full_name,
                    "document_number": ticket.student.document_number},
        "assignee": reenrollment_tickets.user_payload(ticket.assignee), "opened_at": ticket.opened_at,
        "resolved_at": ticket.resolved_at, "resolved_via": ticket.resolved_via, "payment": ticket.payment_outcome,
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
        filters.append(FinancialTicket.reenrollment_request_id.is_(None))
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
