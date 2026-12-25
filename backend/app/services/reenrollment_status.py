"""What a student sees about where the request stands (enrollment-order S5, S14-S17, S20). Read only."""
from __future__ import annotations

from typing import Any, Optional

from sqlalchemy.orm import Session

from app.models.financial_tickets import FinancialTicket
from app.models.student_portal import (
    SUBJECT_CHANGE_REASON, WAITING_STATUS, ReenrollmentRequest, ReenrollmentRequestEvent,
)
from app.services import notification_copy, reenrollment_dues, reenrollment_progress, reenrollment_seat as seat

# A request Registro has keeps its group and subjects, unless it was observed to change them.
LOCKED_STATUSES = ("pendiente", "observada")
IN_ORDER, IN_REVIEW = "en_orden", "en_revision"
# Neutral on purpose: never the plantillas, the reasons nor Registro's notes.
PLAN_IN_REVIEW_MESSAGE = ("Registro está revisando tu situación de pagos con Finanzas. No pagues todavía; "
                          "te avisaremos.")
FINANCES_IN_REVIEW_MESSAGE = "Registro está revisando tu situación de pagos con Finanzas. Te avisaremos."
_SENT_STEPS = {"pendiente": "enviada", "observada": "observada", "realizada": "realizada"}


def is_locked(request: ReenrollmentRequest) -> bool:
    return request.status in LOCKED_STATUSES and not (
        request.status == "observada" and request.observation_reason == SUBJECT_CHANGE_REASON)


def seat_payload(request: ReenrollmentRequest) -> Optional[dict[str, Any]]:
    """The seat term of a waiting request; none once Registro has it."""
    if request.status != WAITING_STATUS:
        return None
    return {
        "term_ends_on": reenrollment_progress.last_payment_day(request), "paused": request.term_paused is not None,
        "payment_deadline": reenrollment_progress.deadline_of(request.window),
        "first_payment": (request.snapshot or {}).get("first_payment"),
    }


def released_notice(db: Optional[Session], request: ReenrollmentRequest) -> Optional[str]:
    """Why the student has no seat: it was released for lack of payment. None when they cancelled it themselves.
    What was missing is named, unless Registro has the payment in its hands."""
    if request.status != "anulada" or request.released_at is None:
        return None
    facts = {"code": request.main_group.code,
             "ends_on": notification_copy.day(reenrollment_progress.last_payment_day(request))}
    if db is None:
        return notification_copy.SEAT_RELEASED.format(**facts)
    if reenrollment_progress.payment_is_registros(db, request):
        return notification_copy.SEAT_RELEASED_BLOCKED.format(**facts)
    missing = [] if reenrollment_progress.has_open_ticket(db, request.id) else _missing_at_release(db, request)
    if not missing:
        return notification_copy.SEAT_RELEASED.format(**facts)
    return notification_copy.SEAT_RELEASED_MISSING.format(
        **facts, missing=notification_copy.MISSING_SEPARATOR.join(missing))


def _missing_at_release(db: Session, request: ReenrollmentRequest) -> list[str]:
    event = (db.query(ReenrollmentRequestEvent.details)
             .filter(ReenrollmentRequestEvent.request_id == request.id, ReenrollmentRequestEvent.kind == "expired")
             .order_by(ReenrollmentRequestEvent.id.desc()).first())
    return ((event.details or {}).get("missing") or []) if event else []


def annulled_notice(request: Optional[ReenrollmentRequest], blocked: bool) -> Optional[str]:
    """What the student reads when Registro annulled the request, or holds the money of an annulled one. Never the
    reason."""
    if blocked:
        return notification_copy.ANNULLED_CHOICE_BLOCKED
    if request is None or request.status != "anulada" or request.annulled_at is None:
        return None
    return notification_copy.ANNULLED_NOTICE


def step(status: Optional[str], document_status: str, is_foreign: bool, plan_ticket_open: bool,
         window_open: bool) -> str:
    """The one thing the portal shows next: ``documento``, ``eleccion``, ``cerrada``, ``pago``, ``revision_pago``,
    ``enviada``, ``observada`` or ``realizada`` (``anulada`` is ``student_progress``'s, when the student cannot choose
    again)."""
    if status is None or status == "anulada":
        if not window_open:
            return "cerrada"
        return "eleccion" if seat.may_choose(document_status) else "documento"
    if status != WAITING_STATUS:
        return _SENT_STEPS[status]
    if not seat.document_allows_sending(is_foreign, document_status):
        return "documento"
    return "revision_pago" if plan_ticket_open else "pago"


def student_progress(db: Session, request: Optional[ReenrollmentRequest], document_status: str, is_foreign: bool,
                     window_open: bool) -> tuple[dict[str, Any], dict[str, Any], Optional[reenrollment_dues.Due]]:
    """The keys of ``gates`` about the order of the steps, the neutral financial status and, for a waiting choice,
    what it still has to pay."""
    kinds = set()
    if request is not None:
        kinds = {kind for (kind,) in db.query(FinancialTicket.kind).filter(
            FinancialTicket.reenrollment_request_id == request.id, FinancialTicket.status == "abierto")}
    plan_open = bool(kinds & set(reenrollment_progress.PLAN_KINDS))
    status = request.status if request is not None else None
    money = frozen = False
    due = None
    if status == WAITING_STATUS:
        facts = reenrollment_progress.Facts(db, [request])
        money, frozen, due = facts.money(request), facts.frozen(request), facts.due(request)
    unclear = due is not None and due.unclear
    blocked = reenrollment_progress.payment_is_registros(db, request)
    if blocked:
        can_edit = False
    elif status is None or status == "anulada":
        can_edit = window_open and seat.may_choose(document_status)
    elif status == WAITING_STATUS:
        can_edit = window_open and seat.may_choose(document_status) and not frozen
    else:
        can_edit = window_open and status == "observada" and not is_locked(request)
    gates = {
        "document_status": document_status,
        "step": "anulada" if blocked else step(
            status, document_status, is_foreign, plan_open or unclear, window_open),
        "can_edit": can_edit,
        "can_cancel": window_open and status == WAITING_STATUS and not money,
        "payment_registered": due is not None and due.complete,
    }
    message = None
    if kinds or unclear:
        message = PLAN_IN_REVIEW_MESSAGE if plan_open or unclear else FINANCES_IN_REVIEW_MESSAGE
    return gates, {"financial_status": IN_REVIEW if message else IN_ORDER, "financial_message": message}, due
