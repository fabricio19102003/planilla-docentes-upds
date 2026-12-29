"""Staff API of the financial tickets (enrollment-order S5)."""
from __future__ import annotations

from datetime import date, datetime
from typing import Literal, Optional

from fastapi import APIRouter, Depends, Query, Request
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User
from app.routers.reenrollment_admin import assignee_filter
from app.services import financial_tickets, intensive_progress, reenrollment_change_amounts, reenrollment_progress
from app.services.activity_logger import log_activity
from app.utils.auth import require_admin

router = APIRouter(prefix="/api/admin/financial-tickets", tags=["financial-tickets"])

CATEGORY = "payments"


class Resolution(BaseModel):
    reason: str  # validated by the service, so every refusal is a plain-text 422
    payment: Optional[str] = None  # usable | not_usable, for tickets about money
    decision: Optional[str] = None  # release | extend, for an expired term
    last_day: Optional[date] = None  # the last day to pay, when extending
    amount: Optional[str] = None  # nuevo | anterior, for an amount adjustment
    seen: Optional[str] = None  # the ticket's ``seen``, required to close about money


class Correction(BaseModel):
    reason: str
    payment: str  # usable | not_usable


class AssigneeChange(BaseModel):
    user_id: Optional[int] = None  # none frees the ticket
    # Sent when taking: who the screen showed. Left out when somebody is chosen on purpose.
    expected_user_id: Optional[int] = None

    def taking(self) -> Optional[tuple[Optional[int]]]:
        return (self.expected_user_id,) if "expected_user_id" in self.model_fields_set else None


@router.get("")
def list_tickets(
    status: Optional[Literal["abierto", "resuelto"]] = None,
    kind: Optional[Literal["plan_distinto", "cobro_faltante", "pago_fuera_de_plazo", "curso_no_abierto",
                           "pago_sin_inscripcion", "plazo_vencido", "ajuste_por_cambio",
                           "documento_vencido"]] = None,
    source: Optional[Literal["rematricula", "intensivo"]] = None,
    assignee: Optional[str] = Query(None, max_length=10),
    search: Optional[str] = Query(None, max_length=120),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    return financial_tickets.list_tickets(
        db, status=status, kind=kind, source=source,
        assignee="any" if assignee == "any" else assignee_filter(assignee, admin), search=search,
        page=page, page_size=page_size)


@router.get("/{ticket_id}")
def get_ticket(ticket_id: int, db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    return financial_tickets.detail(db, ticket_id)


def _reassigned(previous_id: Optional[int], admin: User) -> dict:
    """Financial tickets have no history of their own: the activity log says from whom the ticket was taken."""
    return {} if previous_id == admin.id else {"previous_assignee_id": previous_id, "assignee_id": admin.id}


@router.post("/{ticket_id}/resolve")
def resolve_ticket(ticket_id: int, payload: Resolution, request: Request, db: Session = Depends(get_db),
                   admin: User = Depends(require_admin)):
    now = datetime.utcnow()
    # The source first (request or course), then the ticket: the order every path takes.
    reenrollment_progress.lock_ticket_request(db, ticket_id)
    intensive_progress.lock_ticket_enrollment(db, ticket_id)
    previous_id = financial_tickets.lock_assignee(db, ticket_id)
    try:
        ticket = financial_tickets.resolve_by_registro(
            db, ticket_id, admin, payload.reason, now, payload.payment, payload.decision, payload.last_day,
            payload.seen, payload.amount)
    except financial_tickets.PaymentsChanged as exc:  # nothing was written
        db.rollback()
        return JSONResponse(status_code=409, content=jsonable_encoder(
            {"detail": str(exc), "ticket": financial_tickets.detail(db, ticket_id)}))
    reenrollment_progress.after_ticket_resolved(db, ticket, admin, now)
    intensive_progress.after_ticket_resolved(db, ticket, admin, now)
    reenrollment_change_amounts.after_ticket_resolved(db, ticket, admin, now)
    log_activity(db, action="resolve_financial_ticket", category=CATEGORY, description="Resolvió un ticket financiero",
                 user=admin, request=request,
                 details={"ticket_id": ticket.id, "student_id": ticket.student_id, "kind": ticket.kind,
                          "reason": ticket.resolution_reason, "payment": ticket.payment_outcome,
                          "decision": ticket.decision, "amount": ticket.amount_choice,
                          "last_day": ticket.extended_until and ticket.extended_until.isoformat(),
                          **_reassigned(previous_id, admin)})
    db.commit()
    return financial_tickets.detail(db, ticket_id)


@router.post("/{ticket_id}/correct")
def correct_ticket(ticket_id: int, payload: Correction, request: Request, db: Session = Depends(get_db),
                   admin: User = Depends(require_admin)):
    now = datetime.utcnow()
    reenrollment_progress.lock_ticket_request(db, ticket_id)
    intensive_progress.lock_ticket_enrollment(db, ticket_id)
    previous_id = financial_tickets.lock_assignee(db, ticket_id)
    ticket = financial_tickets.correct_payment(db, ticket_id, admin, payload.reason, payload.payment, now)
    reenrollment_progress.after_ticket_resolved(db, ticket, admin, now)
    intensive_progress.after_ticket_resolved(db, ticket, admin, now)
    log_activity(db, action="correct_financial_ticket", category=CATEGORY,
                 description="Corrigió el resultado del pago de un ticket financiero", user=admin, request=request,
                 details={"ticket_id": ticket.id, "student_id": ticket.student_id,
                          "reason": ticket.resolution_reason, "payment": ticket.payment_outcome,
                          **_reassigned(previous_id, admin)})
    db.commit()
    return financial_tickets.detail(db, ticket_id)


@router.put("/{ticket_id}/assignee")
def change_assignee(ticket_id: int, payload: AssigneeChange, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_admin)):
    ticket = financial_tickets.assign(db, ticket_id, admin, payload.user_id, taking=payload.taking())
    log_activity(db, action="assign_financial_ticket", category=CATEGORY,
                 description="Cambió el responsable de un ticket financiero", user=admin, request=request,
                 details={"ticket_id": ticket.id, "student_id": ticket.student_id, "assignee_id": payload.user_id})
    db.commit()
    return financial_tickets.detail(db, ticket_id)
