"""Reading the changes of a completed re-enrollment (enrollment-changes C10-C13): payloads, the student's block, and
the completed ones the receipt and its verification need. ``reenrollment_changes`` writes them.

It stays below ``reenrollment``, which shows them on the student's page.
"""
from __future__ import annotations

from datetime import date
from typing import Any, Optional

from sqlalchemy.orm import Session

from app.models.financial_tickets import CHANGE_ADJUSTMENT, NEW_AMOUNT, FinancialTicket
from app.models.reenrollment_changes import DONE, PENDING, ReenrollmentChange
from app.models.student_portal import ReenrollmentRequest, ReenrollmentWindow
from app.services import reenrollment_change_rules as rules


def last_completed(db: Session, request_id: int, *criteria) -> Optional[ReenrollmentChange]:
    return (
        db.query(ReenrollmentChange)
        .filter(ReenrollmentChange.request_id == request_id, ReenrollmentChange.status == DONE, *criteria)
        .order_by(ReenrollmentChange.resolved_at.desc(), ReenrollmentChange.id.desc()).first()
    )


def last_main_group_move(db: Session, request_id: int) -> Optional[ReenrollmentChange]:
    return last_completed(db, request_id, ReenrollmentChange.scope == "main")


def has_open_adjustment(db: Session, request_id: int) -> bool:
    return db.query(FinancialTicket.id).filter(
        FinancialTicket.reenrollment_request_id == request_id, FinancialTicket.kind == CHANGE_ADJUSTMENT,
        FinancialTicket.status == "abierto").first() is not None


def last_new_amount(db: Session, request_id: int) -> Optional[FinancialTicket]:
    """The adjustment that last made a request charge a new amount."""
    return (
        db.query(FinancialTicket)
        .filter(FinancialTicket.reenrollment_request_id == request_id, FinancialTicket.kind == CHANGE_ADJUSTMENT,
                FinancialTicket.amount_choice == NEW_AMOUNT)
        .order_by(FinancialTicket.resolved_at.desc(), FinancialTicket.id.desc()).first()
    )


def adjustments(db: Session, changes: list[ReenrollmentChange]) -> dict[int, FinancialTicket]:
    """Change id -> its amount adjustment ticket."""
    ids = [c.id for c in changes]
    rows = db.query(FinancialTicket).filter(FinancialTicket.reenrollment_change_id.in_(ids)) if ids else []
    return {ticket.reenrollment_change_id: ticket for ticket in rows}


def payload(change: ReenrollmentChange, ticket: Optional[FinancialTicket], *, student: bool = False) -> dict[str, Any]:
    """A change as both portals read it. The student reads amounts only once Finance decided which one applies, and
    otherwise whether a completed withdrawal left them as they were."""
    decided = ticket is not None and ticket.amount_choice is not None
    return {
        "id": change.id, "kind": change.kind, "status": change.status, "reason": change.reason,
        "created_at": change.created_at, "created_by_staff": change.created_by_staff,
        "before": change.before, "after": change.after,
        "amounts": change.amounts if decided or not student else None,
        "under_review": ticket is not None and ticket.status == "abierto",
        "applied_amount": ticket.amount_choice if ticket else None,
        "amount_unchanged": (change.status == DONE and change.amounts is not None
                             and change.amounts["before"] == change.amounts["after"]),
        "resolution_reason": change.resolution_reason, "resolved_at": change.resolved_at,
    }


def _latest_first(db: Session, changes: list[ReenrollmentChange], *, student: bool) -> list[dict[str, Any]]:
    tickets = adjustments(db, changes)
    return [payload(c, tickets.get(c.id), student=student)
            for c in sorted(changes, key=lambda c: (c.created_at, c.id), reverse=True)]


def of_request(db: Session, request_id: int) -> list[dict[str, Any]]:
    """Every change of a request, the latest first, as staff read them."""
    rows = db.query(ReenrollmentChange).filter(ReenrollmentChange.request_id == request_id).all()
    return _latest_first(db, rows, student=False)


def student_block(db: Session, window: Optional[ReenrollmentWindow], request: Optional[ReenrollmentRequest],
                  today: date) -> dict[str, Any]:
    """The ``changes`` of the student's page: what they can ask for, the pending change and the past ones."""
    changes = _latest_first(db, request.changes, student=True) if request else []
    current = next((c for c in changes if c["status"] == PENDING), None)
    group_until = window.group_changes_until if window else None
    withdraw_until = window.withdrawals_until if window else None
    can_group, can_withdraw, blocked = rules.portal_flags(
        request.status if request else None, current is not None, group_until, withdraw_until, today)
    return {
        "can_change_group": can_group, "can_withdraw": can_withdraw, "group_until": group_until,
        "withdraw_until": withdraw_until, "blocked_reason": blocked, "current": current,
        "history": [c for c in changes if c is not current],
    }
