"""The money of a withdrawal (enrollment-changes C7, C10): what the period costs before and after, what is paid, and
the financial ticket where Finance says which amount applies.

The amounts of the request move only when the change is completed; when they differ, only once Registro decides
``nuevo`` on the ticket.
"""
from __future__ import annotations

from datetime import datetime
from typing import Any, Iterable

from sqlalchemy.orm import Session

from app.models.financial_tickets import CHANGE_ADJUSTMENT, FinancialTicket
from app.models.payment_concepts import CHARGE_CODES
from app.models.reenrollment_changes import ReenrollmentChange, ReenrollmentChangeEvent
from app.models.student_portal import ReenrollmentRequest
from app.models.user import User
from app.services import (
    financial_tickets, notification_copy, push_notifications, reenrollment, reenrollment_change_rules as rules,
    reenrollment_payments, reenrollment_plans, reenrollment_progress, reenrollment_situation as situations,
)
from app.services.payment_portal_report import plantilla_key

NEW_AMOUNT = "nuevo"


def paid_amount(db: Session, request: ReenrollmentRequest) -> Any:
    """What the report shows paid of the period for the plans of the choice (charges are not part of them)."""
    period = reenrollment_payments.window_period(request.window)
    if period is None:
        return 0
    facts = reenrollment_progress.Facts(db, [request])
    mapping = facts.mappings[period]
    total = sum(
        float(cuota.monto) for cuota in facts.choice_money(request, period)
        if cuota.ever_paid and (cuota.anio, cuota.periodo) == period
        and getattr(mapping.get(plantilla_key(cuota.plantilla)), "concept_code", None) not in CHARGE_CODES)
    return situations.number_of(total)


def _subjects_left(request: ReenrollmentRequest, codes: Iterable[str]) -> tuple[int, int]:
    """How many regular and recursado subjects stay once ``codes`` are withdrawn."""
    gone, snapshot = set(codes), request.snapshot or {}
    regular = sum(1 for s in snapshot.get("regular") or [] if s.get("code") not in gone)
    recursado = sum(1 for i in request.items if i.kind == "recursado" and i.subject_code not in gone)
    return regular, recursado


def withdrawal(db: Session, request: ReenrollmentRequest,
               codes: Iterable[str]) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """(amounts, plans before and after) of withdrawing ``codes``; none for a request without a plan to compare."""
    from app.services import reenrollment_receipt_pdf  # reaches student_i18n, which reads this flow's messages

    stored = reenrollment_receipt_pdf.plans_of(request)
    if not stored:
        return None, None
    regular, recursado = _subjects_left(request, codes)
    computed = reenrollment_plans.plans_for(
        (request.snapshot or {})["scholarship"], regular, recursado, stored["semester"]["total_subjects"],
        reenrollment._prices(db, request.window))
    after = rules.adjusted_plans(stored, computed)
    amounts = {"before": situations.number_of(rules.period_total(stored)),
               "after": situations.number_of(rules.period_total(after)), "paid": paid_amount(db, request)}
    return amounts, {"before": stored, "after": after}


def differ(amounts: dict[str, Any] | None) -> bool:
    return amounts is not None and amounts["before"] != amounts["after"]


def apply_plans(db: Session, request: ReenrollmentRequest, plans: dict[str, Any]) -> None:
    """The request charges ``plans`` from now on."""
    snapshot = dict(request.snapshot or {})
    snapshot["plans"] = plans
    if "first_payment" in snapshot:
        snapshot["first_payment"] = reenrollment_plans.first_payment(plans, snapshot.get("charges") or [])
    if "recursado_fee" in snapshot:
        count = plans["reprobadas"]["subjects"] if plans["reprobadas"] else 0
        snapshot["recursado_fee"] = reenrollment_plans.recursado_fee(count, reenrollment._prices(db, request.window))
    request.snapshot = snapshot
    db.flush()


def open_adjustment(db: Session, request: ReenrollmentRequest, change: ReenrollmentChange, now: datetime) -> None:
    """The caller holds the request's row lock and made sure no other adjustment is open."""
    ticket, _created = financial_tickets.open_ticket(
        db, kind=CHANGE_ADJUSTMENT, now=now, request=request,
        period=reenrollment_payments.window_period(request.window))
    ticket.reenrollment_change_id = change.id
    db.flush()


def has_open_adjustment(db: Session, request_id: int) -> bool:
    return db.query(FinancialTicket.id).filter(
        FinancialTicket.reenrollment_request_id == request_id, FinancialTicket.kind == CHANGE_ADJUSTMENT,
        FinancialTicket.status == "abierto").first() is not None


def after_ticket_resolved(db: Session, ticket: FinancialTicket, actor: User, now: datetime) -> None:
    """Registro said which amount applies. The request's row is locked (``lock_ticket_request``)."""
    if ticket.kind != CHANGE_ADJUSTMENT:
        return
    from app.services import reenrollment_receipt_pdf  # reaches student_i18n, which reads this flow's messages

    change, request = ticket.change, ticket.request
    # A request chosen again since the change has other plans: there is nothing left to replace.
    if ticket.amount_choice == NEW_AMOUNT and (request.snapshot or {}).get("plans") == change.plan_change["before"]:
        apply_plans(db, request, change.plan_change["after"])
    new = ticket.amount_choice == NEW_AMOUNT
    amount = change.amounts["after" if new else "before"]
    db.add(ReenrollmentChangeEvent(
        change_id=change.id, kind="amount_decided", actor_user_id=actor.id, actor_name=actor.full_name,
        message=ticket.resolution_reason, details={"choice": ticket.amount_choice, "amount": amount}, created_at=now))
    push_notifications.notify_student(
        db, request.student_id, title=notification_copy.CHANGE_AMOUNT_TITLE,
        message=(notification_copy.CHANGE_AMOUNT_NEW if new else notification_copy.CHANGE_AMOUNT_KEPT).format(
            term_code=request.window.term_code, amount=reenrollment_receipt_pdf.format_bs(amount)),
        notification_type="reenrollment_change_completed", url=notification_copy.STUDENT_REENROLLMENT_URL)
    db.flush()

