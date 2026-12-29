"""What a student sees about where the request stands (enrollment-order S5, S14-S17, S20). Read only."""
from __future__ import annotations

from datetime import date
from typing import Any, Optional

from sqlalchemy.orm import Session

from app.models.financial_tickets import DOCUMENT_LAPSED, EXPIRED_TERM, FinancialTicket
from app.models.student_portal import (
    SUBJECT_CHANGE_REASON, WAITING_STATUS, ReenrollmentRequest, ReenrollmentRequestEvent,
)
from app.services import (
    financial_tickets, notification_copy, reenrollment_progress, reenrollment_seat as seat,
    reenrollment_situation as situations, student_documents,
)
from app.services.reenrollment_notices import registro_released_template, released_template, with_favour

# A request Registro has keeps its group and subjects, unless it was observed to change them.
LOCKED_STATUSES = ("pendiente", "observada")
IN_ORDER, IN_REVIEW = "en_orden", "en_revision"
# Neutral on purpose: never the plantillas, the reasons nor Registro's notes.
PLAN_IN_REVIEW_MESSAGE = ("Registro está revisando tu situación de pagos con Finanzas. No pagues todavía; "
                          "te avisaremos.")
TERM_IN_REVIEW_MESSAGE = ("Tu plazo para pagar terminó. Registro está revisando tu caso y tu lugar sigue reservado. "
                          "No pagues todavía; te avisaremos.")
DOCUMENT_LAPSED_MESSAGE = ("La aprobación de tu documento venció. Sube tu documento de nuevo. Tu pago está seguro y "
                           "tu lugar sigue reservado; no pagues nada más todavía.")
DOCUMENT_LAPSED_IN_REVIEW_MESSAGE = ("La aprobación de tu documento venció y estamos revisando el nuevo. Tu pago está "
                                     "seguro y tu lugar sigue reservado; no pagues nada más todavía.")
PAYMENT_IN_REVIEW_MESSAGE = "Recibimos tu pago y Registro lo está revisando. No pagues todavía; te avisaremos."
FINANCES_IN_REVIEW_MESSAGE = "Registro está revisando tu situación de pagos con Finanzas. Te avisaremos."
DOCUMENT_IN_REVIEW_MESSAGE = "No pagues todavía: Registro está revisando tu documento. Te avisaremos."
CHANGE_UNLOCKED_MESSAGE = "Registro habilitó el cambio: ya puedes cambiar tus materias."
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


def released_notice(db: Optional[Session], request: ReenrollmentRequest, today: date) -> Optional[str]:
    """Why the student has no seat: it was released, by the system for lack of payment or by Registro. None when they
    cancelled it themselves. The system names what was missing, unless Registro has the payment in its hands; money
    Registro left usable is named too."""
    if request.status != "anulada" or request.released_at is None:
        return None
    text = _released_text(db, request, today)
    if db is None:
        return text
    return with_favour(text, financial_tickets.amount_in_favour(db, request.student_id, request.id))


def _released_text(db: Optional[Session], request: ReenrollmentRequest, today: date) -> str:
    facts = {"code": request.main_group.code,
             "ends_on": notification_copy.day(reenrollment_progress.last_payment_day(request))}
    closed = today > request.window.ends_on
    if request.handled_by is not None:  # Registro released it: it is not about a payment nobody saw
        blocked = db is not None and reenrollment_progress.payment_is_registros(db, request)
        return registro_released_template(closed, blocked).format(**facts)
    if db is None:
        return released_template([], closed).format(**facts)
    if reenrollment_progress.payment_is_registros(db, request):
        return notification_copy.SEAT_RELEASED_BLOCKED.format(**facts)
    missing = [] if reenrollment_progress.has_open_ticket(db, request.id) else _missing_at_release(db, request)
    return released_template(missing, closed).format(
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


def review_message(status: Optional[str], review: Optional[str], ticket_kinds: set[str],
                   received: bool = False, document_in_review: bool = False) -> Optional[str]:
    """What the student reads while Registro looks at their payments; neutral, never the reasons. ``received``: a
    payment of theirs is what waits to be placed."""
    if status == WAITING_STATUS:
        if review is None:
            return None
        if EXPIRED_TERM in ticket_kinds:
            return TERM_IN_REVIEW_MESSAGE
        if ticket_kinds == {DOCUMENT_LAPSED}:
            return DOCUMENT_LAPSED_IN_REVIEW_MESSAGE if document_in_review else DOCUMENT_LAPSED_MESSAGE
        return PAYMENT_IN_REVIEW_MESSAGE if review == situations.BY_MAPPING and received else PLAN_IN_REVIEW_MESSAGE
    if not ticket_kinds:
        return None
    plan_open = bool(ticket_kinds & set(reenrollment_progress.PLAN_KINDS))
    return PLAN_IN_REVIEW_MESSAGE if plan_open else FINANCES_IN_REVIEW_MESSAGE


def with_choice(financial: dict[str, Any], due: Optional[situations.Situation]) -> dict[str, Any]:
    """``financial`` once a choice that is not the stored one is looked at, ``due`` being what it owes: the same
    predicate and texts as for a saved choice (S33)."""
    review = situations.under_review(False, due)
    if review is None or financial["financial_status"] == IN_REVIEW:
        return financial
    return {"financial_status": IN_REVIEW,
            "financial_message": review_message(WAITING_STATUS, review, set(), due.unplaced_money)}


def step(status: Optional[str], document_status: str, is_foreign: bool, under_review: bool,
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
    return "revision_pago" if under_review else "pago"


def _lapsed_turn(review: Optional[str], ticket_kinds: set[str], document_status: str) -> Optional[str]:
    """Who has to act while only a lapsed document holds a paid request: the student (``subir``) or Registro
    (``revision``). None when something else, or nothing, holds it."""
    if review is None or ticket_kinds != {DOCUMENT_LAPSED}:
        return None
    return "revision" if document_status == student_documents.EN_REVISION else "subir"


def student_progress(
        db: Session, request: Optional[ReenrollmentRequest], document_status: str, is_foreign: bool,
        window_open: bool, today: date,
) -> tuple[dict[str, Any], dict[str, Any], Optional[situations.Situation], bool]:
    """The keys of ``gates`` about the order of the steps, the neutral financial status and, for a waiting choice,
    what it still has to pay and whether its term ran out."""
    kinds = set()
    if request is not None:
        kinds = {kind for (kind,) in db.query(FinancialTicket.kind).filter(
            FinancialTicket.reenrollment_request_id == request.id, FinancialTicket.status == "abierto")}
    status = request.status if request is not None else None
    money = frozen = over = False
    due = None
    if status == WAITING_STATUS:
        facts = reenrollment_progress.Facts(db, [request])
        money, frozen, due = facts.money(request), facts.frozen(request), facts.situation(request)
        over = facts.term_over(request, today)
    review = (situations.under_review(bool(kinds), due, request.mapping_review)
              if status == WAITING_STATUS else None)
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
        "step": "anulada" if blocked else step(status, document_status, is_foreign, review is not None, window_open),
        "can_edit": can_edit,
        "can_cancel": window_open and status == WAITING_STATUS and not money,
        "payment_registered": due is not None and due.complete,
        "document_lapsed": _lapsed_turn(review, kinds, document_status),
    }
    message = review_message(status, review, kinds, due is not None and due.unplaced_money,
                             document_status == student_documents.EN_REVISION)
    if message and can_edit and request is not None and request.observation_reason == SUBJECT_CHANGE_REASON:
        message = f"{message} {CHANGE_UNLOCKED_MESSAGE}"
    # The document stops the term (S16): nothing still owed is asked for meanwhile (S33).
    held_by_document = seat.pause_reason(None, is_foreign, document_status) is not None
    if not message and held_by_document and due is not None and not due.complete:
        message = DOCUMENT_IN_REVIEW_MESSAGE
    financial = IN_REVIEW if message else IN_ORDER
    return gates, {"financial_status": financial, "financial_message": message}, due, over
