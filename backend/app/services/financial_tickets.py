"""Financial tickets: opening, resolving, assigning and the staff list (enrollment-order S5)."""
from __future__ import annotations

import hashlib
import json
from datetime import date, datetime, timedelta
from typing import Any, Iterable, Literal, Optional, Union

from fastapi import HTTPException
from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.models.academic_records import Student
from app.models.financial_tickets import (
    AMOUNT_CHOICES, CHANGE_ADJUSTMENT, DOCUMENT_LAPSED, EXPIRED_TERM, MAX_EXTENSION_DAYS, MONEY_KINDS, OUTCOME_KINDS, PAYMENT_OUTCOMES, REASON_MAX, REASON_MIN,
    TERM_DECISIONS, TICKET_KINDS, TICKET_STATUSES, FinancialTicket,
)
from app.models.intensive_courses import ENROLLED_STATUSES, IntensiveCourse, IntensiveEnrollment
from app.models.payment_portal import PaymentPortalInstallment
from app.models.student_portal import WAITING_STATUS, ReenrollmentRequest
from app.models.user import User
from app.services import (
    migration_rules, payment_mapping, payment_plan_check, reenrollment_payments, reenrollment_situation,
    reenrollment_tickets, student_documents,
)
from app.services.payment_concepts import Period
from app.services.payment_portal_report import normalize_document, plantilla_key

NOT_FOUND = "Ticket financiero no encontrado"
ALREADY_RESOLVED = "El ticket ya está resuelto"
BAD_REASON = f"El motivo debe tener entre {REASON_MIN} y {REASON_MAX} caracteres"
PAYMENT_REQUIRED = "Indica qué pasa con el pago: el estudiante puede usarlo o no"
PAYMENT_NOT_ASKED = "Este ticket no es sobre un pago: no indiques qué pasa con él"
PAYMENT_NOT_USABLE = ("Registro cerró ese pago como no utilizable: el estudiante no puede inscribirse con él. Si fue un "
                      "error, corrige el resultado en el ticket; si el estudiante paga de nuevo, cierra el ticket del "
                      "nuevo pago como utilizable")
NOT_CORRECTABLE = "Solo se puede corregir un ticket sobre un pago que Registro cerró"
SAME_OUTCOME = "El ticket ya tiene ese resultado"
PAYMENT_USED = "Una inscripción ya usó ese pago: no se puede marcar como no utilizable"
DECISION_REQUIRED = "Indica si se libera el lugar o se le da más plazo"
DECISION_NOT_ASKED = "Este ticket no pide liberar ni dar plazo"
LAST_DAY_REQUIRED = "Indica hasta qué día puede pagar: desde hoy en adelante"
LAST_DAY_NOT_ASKED = "Solo se indica un último día de pago al dar más plazo"
LAST_DAY_TOO_FAR = f"Puedes dar plazo hasta {MAX_EXTENSION_DAYS} días desde hoy"
AMOUNT_REQUIRED = "Indica qué monto se aplica: el nuevo o el anterior"
AMOUNT_NOT_ASKED = "Este ticket no pide elegir un monto"
CHANGED = ("Los pagos de este ticket cambiaron desde que lo abriste: están listados arriba, revísalos y decide "
           "de nuevo")
PLAN_CHANGED = ("La diferencia de este ticket cambió desde que lo abriste: se describe arriba, revísala y decide "
                "de nuevo")
RELEASE, EXTEND = TERM_DECISIONS
UNENROLLED_PAYMENT = "pago_sin_inscripcion"
LATE_PAYMENT = "pago_fuera_de_plazo"
PLAN_KINDS = (payment_plan_check.DIFFERENT_PLAN, payment_plan_check.MISSING_CHARGE)
USABLE, NOT_USABLE = PAYMENT_OUTCOMES
Assignee = Union[int, Literal["none", "any"], None]


class PaymentsChanged(Exception):
    """The ticket has other payments, or another difference, than its screen showed: nothing is decided (S49)."""


# ── Lifecycle ────────────────────────────────────────────────────────────────

def _open_one(db: Session, source: dict[str, int], kind: str) -> Optional[FinancialTicket]:
    return db.query(FinancialTicket).filter_by(**source, kind=kind, status="abierto") \
        .with_for_update().populate_existing().one_or_none()


def open_ticket(db: Session, *, kind: str, now: datetime, request: Optional[ReenrollmentRequest] = None,
                enrollment: Optional[IntensiveEnrollment] = None, course: Optional[IntensiveCourse] = None,
                student_id: Optional[int] = None, period: Optional[Period] = None,
                expected: Optional[list[dict[str, Any]]] = None,
                assigned: Optional[list[dict[str, Any]]] = None,
                lapsed_document: Optional[dict[str, Any]] = None) -> tuple[FinancialTicket, bool]:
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
        ticket = _new({**source, "student_id": student_id, "lapsed_document": lapsed_document}, kind, now, facts)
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


def lapse_told(tickets: Iterable[FinancialTicket], lapsed: student_documents.Lapsed) -> bool:
    """Whether Registro was already told about this lapsed document; a ticket that stopped applying with the choice or
    enrollment does not count."""
    key = lapsed.record()["key"]
    return any(t.kind == DOCUMENT_LAPSED and t.resolved_via != "eleccion" and t.lapsed_document["key"] == key
               for t in tickets)


def resolve_by_document(ticket: FinancialTicket, now: datetime) -> None:
    """A new document lets the request go ahead. The caller holds the source's row lock."""
    if ticket.status == "abierto":
        _close(ticket, "documento", now)


def close_document_tickets(db: Session, enrollment_ids: list[int], now: datetime) -> None:
    """The requests stopped waiting: their lapsed-document tickets no longer apply. The caller holds the course lock."""
    for ticket in db.query(FinancialTicket).filter(
        FinancialTicket.intensive_enrollment_id.in_(enrollment_ids), FinancialTicket.kind == DOCUMENT_LAPSED,
        FinancialTicket.status == "abierto",
    ).with_for_update().populate_existing():
        resolve_by_choice(ticket, now)
    db.flush()


def _money_tickets(db: Session, student_id: int, course_id: Optional[int], request_id: Optional[int]):
    """The tickets that may decide about money the student paid for an intensive course, or for the re-enrollment
    ``request_id``."""
    source = (FinancialTicket.reenrollment_request_id == request_id) if request_id is not None else or_(
        FinancialTicket.intensive_course_id == course_id,
        FinancialTicket.enrollment.has(IntensiveEnrollment.course_id == course_id))
    return db.query(FinancialTicket).filter(
        FinancialTicket.student_id == student_id, FinancialTicket.kind.in_(OUTCOME_KINDS), source)


def _closed_money(tickets: Iterable[FinancialTicket]) -> list[FinancialTicket]:
    """The tickets where Registro said what happens to money."""
    return [t for t in tickets if t.payment_outcome is not None]


def _rank(ticket: FinancialTicket) -> tuple[datetime, int]:
    """The place of a decision among those about the same money: when Registro first took it. A correction keeps it,
    so it never changes what a later decision covers (S45)."""
    history = ticket.outcome_history
    return (datetime.fromisoformat(history[0]["at"]) if history else ticket.resolved_at, ticket.id)


def _standing(tickets: Iterable[FinancialTicket]) -> dict[str, str]:
    """Payment («code|date») -> what the latest decision that covers it says: the only reading of the decisions about
    one payment (S45)."""
    return {key: t.payment_outcome for t in sorted(_closed_money(tickets), key=_rank)
            for key in t.covered_payments or []}


def refused_payments(tickets: Iterable[FinancialTicket]) -> set[str]:
    """The payments Registro said cannot be used (refunded or moved)."""
    return {key for key, outcome in _standing(tickets).items() if outcome == NOT_USABLE}


def decided_payments(tickets: Iterable[FinancialTicket]) -> set[str]:
    """The payments Registro already decided about, one way or the other."""
    return set(_standing(tickets))


def accepted_differences(tickets: Iterable[FinancialTicket]) -> list[dict[str, Any]]:
    """What Registro accepted closing the plan tickets of one request (S38)."""
    return [t.accepted for t in tickets if t.accepted and t.resolved_via == "registro"]


def held(tickets: Iterable[FinancialTicket], annulled_by_staff: bool) -> bool:
    """Whether the money of one source is not the student's to use: Registro's latest decision is that it cannot be
    used (a refund, for example), or it is looking at it after annulling the enrollment."""
    tickets = list(tickets)
    if annulled_by_staff and any(t.status == "abierto" and t.kind == UNENROLLED_PAYMENT for t in tickets):
        return True
    closed = _closed_money(tickets)
    return bool(closed) and max(closed, key=_rank).payment_outcome == NOT_USABLE


def usable(tickets: Iterable[FinancialTicket]) -> bool:
    """Registro's latest decision about the money of one source is that the student may use it."""
    tickets = list(tickets)
    return bool(_closed_money(tickets)) and not held(tickets, False)


def payment_is_usable(db: Session, student_id: int, course_id: Optional[int], *,
                      request_id: Optional[int] = None) -> bool:
    return usable(_money_tickets(db, student_id, course_id, request_id).all())


def payment_is_registros(db: Session, student_id: int, course_id: Optional[int], annulled_by_staff: bool, *,
                         request_id: Optional[int] = None) -> bool:
    """``held`` for the money of a student in a course, or in the re-enrollment ``request_id``."""
    return held(_money_tickets(db, student_id, course_id, request_id).all(), annulled_by_staff)


def amount_in_favour(db: Session, student_id: int, request_id: int) -> float:
    """What the student paid for the re-enrollment ``request_id`` and Registro's latest decision says they may use."""
    tickets = _money_tickets(db, student_id, None, request_id).all()
    keys = {key for key, outcome in _standing(tickets).items() if outcome == USABLE}
    if not keys:
        return 0
    return float(sum(c.monto for c in paid_cuotas(db, tickets[0]) if reenrollment_payments.payment_key(c) in keys))


def course_decisions(db: Session, student_ids: list[int]) -> tuple[set[str], set[str]]:
    """Every payment of these students Registro refused and every one it said may be used, however late it was made; a
    course reads only those of its own plantilla."""
    standing = _standing(db.query(FinancialTicket).filter(
        FinancialTicket.student_id.in_(student_ids), FinancialTicket.payment_outcome.isnot(None)))
    refused = {key for key, outcome in standing.items() if outcome == NOT_USABLE}
    return refused, set(standing) - refused


def _period_cuotas(db: Session, ticket: FinancialTicket) -> tuple[list[Any], dict[str, str]]:
    """The student's cuotas of the request's payment period and the mapping of that period."""
    period = reenrollment_payments.window_period(ticket.request.window)
    if period is None:
        return [], {}
    document = ticket.student.document_number
    mapping = {key: row.concept_code for key, row in payment_mapping.mappings(db, [period])[period].items()}
    cuotas = reenrollment_payments.cuotas_by_document(db, [document]).get(normalize_document(document), [])
    return [c for c in cuotas if (c.anio, c.periodo) == period], mapping


def other_cuotas(db: Session, ticket: FinancialTicket) -> list[Any]:
    """What an expired term shows as paid in «Otro cobro»: it keeps the seat (S55), but no closing decides about it."""
    if ticket.kind != EXPIRED_TERM:
        return []
    cuotas, mapping = _period_cuotas(db, ticket)
    return [c for c in reenrollment_situation.other_money(cuotas, mapping) if c.ever_paid]


def paid_cuotas(db: Session, ticket: FinancialTicket) -> list[Any]:
    """The cuotas whose payment this decision is about: the ones of the request's period that are money of the choice,
    or those of the course's plantilla."""
    document = ticket.student.document_number
    if ticket.reenrollment_request_id is not None:
        cuotas, mapping = _period_cuotas(db, ticket)
        return [c for c in reenrollment_situation.money_of_choice(cuotas, mapping) if c.ever_paid]
    course = ticket.course or ticket.enrollment.course
    key = plantilla_key(course.payment_plantilla or "")
    return [
        cuota for cuota in db.query(PaymentPortalInstallment)
        .filter(PaymentPortalInstallment.documento_normalizado == normalize_document(document),
                PaymentPortalInstallment.ever_paid.is_(True))
        if plantilla_key(cuota.plantilla) == key]


def _keys(cuotas: Iterable[Any]) -> list[str]:
    return sorted(reenrollment_payments.payment_key(c) for c in cuotas)


def paid_payments(db: Session, ticket: FinancialTicket) -> list[str]:
    """``paid_cuotas`` as payments («code|date»)."""
    return _keys(paid_cuotas(db, ticket))


def _mark(ticket: FinancialTicket, cuotas: Iterable[Any]) -> str:
    """The opaque value of what a closing accepts or decides about, as the ticket's screen shows it: closing sends it
    back (S49). ``cuotas``: the payments shown; a plan ticket is about its difference instead."""
    if ticket.kind in PLAN_KINDS:
        shown = [json.dumps(payment_plan_check.difference(
            [entry["concept"] for entry in ticket.expected], ticket.assigned), sort_keys=True)]
    else:
        shown = sorted(f"{reenrollment_payments.payment_key(c)}|{float(c.monto):.2f}" for c in cuotas)
    return hashlib.sha256("\n".join(shown).encode()).hexdigest()[:32]


def seen_mark(db: Session, ticket: FinancialTicket) -> str:
    """The mark of what the ticket has now, for a closing that is not made from its screen. The caller holds the
    source's row lock."""
    return _mark(ticket, [*paid_cuotas(db, ticket), *other_cuotas(db, ticket)])


def payment_lines(cuotas: Iterable[Any]) -> list[dict[str, Any]]:
    """The paid cuotas as staff reads them."""
    return [{"plantilla": c.plantilla.strip(), "installment": c.numero_cuota,
             "amount": reenrollment_situation.number_of(float(c.monto)),
             "paid_on": None if c.fecha_pago is None else migration_rules.bolivia_date(c.fecha_pago)}
            for c in sorted(cuotas, key=lambda c: (c.plantilla, c.numero_cuota or 0))]


def refuses_current_money(db: Session, ticket: FinancialTicket) -> bool:
    """Whether ``not_usable`` on this ticket refuses money its request or enrollment holds now: a payment of the
    ticket that no later decision covers (S45). An open ticket would be the latest decision."""
    current = set(paid_payments(db, ticket))
    if ticket.payment_outcome is None:
        return bool(current)
    course_id = None if ticket.reenrollment_request_id is not None else (ticket.course or ticket.enrollment.course).id
    later = [t for t in _closed_money(_money_tickets(
        db, ticket.student_id, course_id, ticket.reenrollment_request_id)) if _rank(t) > _rank(ticket)]
    return bool((set(ticket.covered_payments or []) - set(_standing(later))) & current)


def would_annul(db: Session, ticket: FinancialTicket) -> bool:
    """Whether saying now that the money of this ticket cannot be used annuls a live request (S45)."""
    if ticket.kind not in OUTCOME_KINDS or ticket.payment_outcome == NOT_USABLE:
        return False
    if ticket.kind == EXPIRED_TERM and ticket.decision != RELEASE:
        return False
    live = ticket.request if ticket.reenrollment_request_id is not None else ticket.enrollment
    waiting = live is not None and live.status == WAITING_STATUS
    return waiting and refuses_current_money(db, ticket)


def close_money_tickets(db: Session, student_id: int, course_id: Optional[int], now: datetime, *,
                        request_id: Optional[int] = None, kinds: tuple[str, ...] = (UNENROLLED_PAYMENT,)) -> None:
    """The student has an active enrollment again: the payment has somewhere to go. Flushes."""
    for ticket in _money_tickets(db, student_id, course_id, request_id).filter(
        FinancialTicket.status == "abierto", FinancialTicket.kind.in_(kinds)
    ).with_for_update().populate_existing():
        resolve_by_choice(ticket, now)
    db.flush()


def _locked(db: Session, ticket_id: int) -> FinancialTicket:
    ticket = db.query(FinancialTicket).filter(FinancialTicket.id == ticket_id).with_for_update() \
        .populate_existing().one_or_none()
    if ticket is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    return ticket


def lock_assignee(db: Session, ticket_id: int) -> Optional[int]:
    """Who has the ticket, locking it, for the log of an action that moves it to whoever acts."""
    return _locked(db, ticket_id).assigned_to_id


def _check_decision(db: Session, ticket: FinancialTicket, today: date, payment: Optional[str],
                    decision: Optional[str], last_day: Optional[date], seen: Optional[str],
                    amount: Optional[str]) -> Optional[list[str]]:
    """Refuse what this ticket does not take and ask for what it needs. A closing about money or a plan difference is
    refused when what the ticket has is not what ``seen`` marks (S49). Returns the payments it decides about, or None when it says
    nothing about money."""
    def refuse(detail: str) -> None:
        raise HTTPException(status_code=422, detail=detail)

    if ticket.kind == CHANGE_ADJUSTMENT:
        if amount not in AMOUNT_CHOICES:
            refuse(AMOUNT_REQUIRED)
    elif amount is not None:
        refuse(AMOUNT_NOT_ASKED)
    if ticket.kind == EXPIRED_TERM:
        if decision not in TERM_DECISIONS:
            refuse(DECISION_REQUIRED)
        if decision == EXTEND and (last_day is None or last_day < today):
            refuse(LAST_DAY_REQUIRED)
        if decision == EXTEND and last_day > today + timedelta(days=MAX_EXTENSION_DAYS):
            refuse(LAST_DAY_TOO_FAR)
        if decision == RELEASE and last_day is not None:
            refuse(LAST_DAY_NOT_ASKED)
        about_money = decision == RELEASE
    else:
        if decision is not None or last_day is not None:
            refuse(DECISION_NOT_ASKED)
        about_money = ticket.kind in MONEY_KINDS
    if (about_money or ticket.kind in PLAN_KINDS) and seen != seen_mark(db, ticket):
        raise PaymentsChanged(PLAN_CHANGED if ticket.kind in PLAN_KINDS else CHANGED)
    payments = paid_payments(db, ticket) if about_money else []
    # A release decides about the money of the choice, so it gets no second ticket (S48).
    money = about_money and (ticket.kind != EXPIRED_TERM or bool(payments))
    if money and payment not in PAYMENT_OUTCOMES:
        refuse(PAYMENT_REQUIRED)
    if not money and payment is not None:
        refuse(PAYMENT_NOT_ASKED)
    return payments if money else None


def resolve_by_registro(db: Session, ticket_id: int, actor: User, reason: str, now: datetime,
                        payment: Optional[str] = None, decision: Optional[str] = None,
                        last_day: Optional[date] = None, seen: Optional[str] = None,
                        amount: Optional[str] = None) -> FinancialTicket:
    """Registro closes the ticket with a reason, even if the plantillas still differ. A ticket about money also says
    what happens to it (S28); an expired term, whether the seat is released or until when it may be paid (S48).
    Flushes only."""
    ticket = _locked(db, ticket_id)
    if ticket.status != "abierto":
        raise HTTPException(status_code=409, detail=ALREADY_RESOLVED)
    text = reason.strip()
    if not REASON_MIN <= len(text) <= REASON_MAX:
        raise HTTPException(status_code=422, detail=BAD_REASON)
    covered = _check_decision(db, ticket, migration_rules.bolivia_date(now), payment, decision, last_day, seen, amount)
    ticket.resolution_reason, ticket.resolved_by_id, ticket.payment_outcome = text, actor.id, payment
    ticket.decision, ticket.extended_until, ticket.amount_choice = decision, last_day, amount
    if covered is not None:
        ticket.covered_payments = covered
    if ticket.kind in PLAN_KINDS:
        ticket.accepted = payment_plan_check.difference(
            [entry["concept"] for entry in ticket.expected], ticket.assigned)
    _close(ticket, "registro", now)
    db.flush()
    reenrollment_tickets.reassign(db, ticket, actor, actor)
    return ticket


def _used(db: Session, ticket: FinancialTicket) -> bool:
    """An enrollment already went ahead with the payment Registro said could be used."""
    if ticket.payment_outcome != USABLE:
        return False
    if ticket.reenrollment_request_id is not None:
        return ticket.request.status in ("pendiente", "observada", "realizada")
    course = ticket.course or ticket.enrollment.course
    return db.query(IntensiveEnrollment.id).filter(
        IntensiveEnrollment.course_id == course.id, IntensiveEnrollment.student_id == ticket.student_id,
        IntensiveEnrollment.status.in_(ENROLLED_STATUSES)).first() is not None


def _correctable(ticket: FinancialTicket) -> bool:
    return ticket.payment_outcome is not None


def correct_payment(db: Session, ticket_id: int, actor: User, reason: str, payment: str,
                    now: datetime) -> FinancialTicket:
    """Registro corrects what it decided about the money, keeping the earlier decision in the history (S34).
    Flushes only."""
    ticket = _locked(db, ticket_id)
    if not _correctable(ticket):
        raise HTTPException(status_code=409, detail=NOT_CORRECTABLE)
    text = reason.strip()
    if not REASON_MIN <= len(text) <= REASON_MAX:
        raise HTTPException(status_code=422, detail=BAD_REASON)
    if payment not in PAYMENT_OUTCOMES:
        raise HTTPException(status_code=422, detail=PAYMENT_REQUIRED)
    if payment == ticket.payment_outcome:
        raise HTTPException(status_code=409, detail=SAME_OUTCOME)
    if _used(db, ticket):
        raise HTTPException(status_code=409, detail=PAYMENT_USED)
    ticket.outcome_history = [*(ticket.outcome_history or []), {
        "payment": ticket.payment_outcome, "reason": ticket.resolution_reason,
        "by": reenrollment_tickets.user_payload(ticket.resolved_by), "at": ticket.resolved_at.isoformat()}]
    ticket.resolution_reason, ticket.resolved_by_id, ticket.payment_outcome = text, actor.id, payment
    ticket.resolved_at = ticket.updated_at = now
    db.flush()
    db.expire(ticket, ["resolved_by"])
    reenrollment_tickets.reassign(db, ticket, actor, actor)
    return ticket


def assign(db: Session, ticket_id: int, actor: User, user_id: Optional[int],
           taking: Optional[tuple[Optional[int]]] = None) -> FinancialTicket:
    """Give the ticket to an active staff user, or free it with ``None``. ``taking``: who the screen showed, when
    taking it. Flushes only."""
    ticket = _locked(db, ticket_id)
    target = reenrollment_tickets.staff_target(db, user_id)
    if taking is not None and user_id is not None:
        reenrollment_tickets.refuse_if_taken(ticket.assignee, taking[0], user_id)
    reenrollment_tickets.reassign(db, ticket, target, actor)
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
        "decision": ticket.decision, "extended_until": ticket.extended_until, "amount": ticket.amount_choice,
    }


def detail(db: Session, ticket_id: int) -> dict[str, Any]:
    ticket = _query(db).filter(FinancialTicket.id == ticket_id).one_or_none()
    if ticket is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    period = None if ticket.payment_year is None else {"year": ticket.payment_year, "period": ticket.payment_period}
    cuotas = paid_cuotas(db, ticket) if ticket.kind in OUTCOME_KINDS else []
    other = other_cuotas(db, ticket)
    return {**_item(ticket), "expected": ticket.expected, "assigned": ticket.assigned, "payment_period": period,
            "payments": payment_lines(cuotas), "seen": _mark(ticket, [*cuotas, *other]),
            "reason": ticket.resolution_reason,
            "resolved_by": reenrollment_tickets.user_payload(ticket.resolved_by),
            "history": ticket.outcome_history or [], "correctable": _correctable(ticket) and not _used(db, ticket),
            "not_usable_annuls": would_annul(db, ticket), "term": _term(db, ticket, cuotas, other),
            "adjustment": _adjustment(db, ticket), "lapsed": _lapsed(db, ticket)}


def _lapsed(db: Session, ticket: FinancialTicket) -> Optional[dict[str, Any]]:
    """The document that lapsed and the upload to review now; none for the other tickets."""
    if ticket.kind != DOCUMENT_LAPSED:
        return None
    record = ticket.lapsed_document
    current = student_documents.summary(db, ticket.student, migration_rules.bolivia_date(datetime.utcnow()))
    return {"label": record["label"], "expires_on": record["expires_on"], "student_id": ticket.student_id,
            "status": current["status"], "submission_id": current["submission_id"]}


def _adjustment(db: Session, ticket: FinancialTicket) -> Optional[dict[str, Any]]:
    """The amounts of the change behind the ticket, with what is paid now; none for the other tickets."""
    if ticket.change is None:
        return None
    from app.services import reenrollment_change_amounts  # imports this module: loaded late

    return {**ticket.change.amounts, "paid": reenrollment_change_amounts.paid_amount(db, ticket.request),
            "change_id": ticket.change.id}


def _term(db: Session, ticket: FinancialTicket, cuotas: list[Any], other: list[Any]) -> Optional[dict[str, Any]]:
    """What Registro reads to decide about an expired term; none for the other tickets."""
    if ticket.kind != EXPIRED_TERM:
        return None
    from app.services import reenrollment_progress  # imports this module: loaded late

    return reenrollment_progress.term_details(db, ticket, cuotas, other)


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
    elif assignee == "any":
        filters.append(FinancialTicket.assigned_to_id.isnot(None))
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
