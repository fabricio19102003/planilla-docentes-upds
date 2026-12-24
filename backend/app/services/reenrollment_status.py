"""What a student sees about where the request stands (enrollment-order S5, S14-S17, S20). Read only."""
from __future__ import annotations

from typing import Any, Optional

from sqlalchemy.orm import Session

from app.models.financial_tickets import FinancialTicket
from app.models.student_portal import SUBJECT_CHANGE_REASON, WAITING_STATUS, ReenrollmentRequest
from app.services import notification_copy, reenrollment_progress, reenrollment_seat as seat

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


def released_notice(request: ReenrollmentRequest) -> Optional[str]:
    """Why the student has no seat: it was released for lack of payment. None when they cancelled it themselves."""
    if request.status != "anulada" or request.released_at is None:
        return None
    return notification_copy.SEAT_RELEASED.format(
        code=request.main_group.code, ends_on=notification_copy.day(reenrollment_progress.last_payment_day(request)))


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
                     window_open: bool) -> tuple[dict[str, Any], dict[str, Any]]:
    """The keys of ``gates`` about the order of the steps, and the neutral financial status."""
    kinds = set()
    if request is not None:
        kinds = {kind for (kind,) in db.query(FinancialTicket.kind).filter(
            FinancialTicket.reenrollment_request_id == request.id, FinancialTicket.status == "abierto")}
    plan_open = bool(kinds & set(reenrollment_progress.PLAN_KINDS))
    status = request.status if request is not None else None
    paid = status == WAITING_STATUS and reenrollment_progress.choice_is_paid(db, request)
    blocked = reenrollment_progress.payment_is_registros(db, request)
    if blocked:
        can_edit = False
    elif status is None or status == "anulada":
        can_edit = window_open and seat.may_choose(document_status)
    elif status == WAITING_STATUS:
        can_edit = window_open and seat.may_choose(document_status) and not paid
    else:
        can_edit = window_open and status == "observada" and not is_locked(request)
    gates = {
        "document_status": document_status,
        "step": "anulada" if blocked else step(status, document_status, is_foreign, plan_open, window_open),
        "can_edit": can_edit,
        "can_cancel": window_open and status == WAITING_STATUS and not paid,
        "payment_registered": paid,
    }
    message = None
    if kinds:
        message = PLAN_IN_REVIEW_MESSAGE if plan_open else FINANCES_IN_REVIEW_MESSAGE
    return gates, {"financial_status": IN_REVIEW if kinds else IN_ORDER, "financial_message": message}
