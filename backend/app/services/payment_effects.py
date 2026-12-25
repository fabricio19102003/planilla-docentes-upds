"""What an applied cut changes besides the cuotas (enrollment-order S4, S18).

``apply`` runs after the cut's data is written, in the same transaction; ``preview`` runs that same code and rolls it
back, so both can never differ. Each effect is an explicit call in ``apply`` that returns its counts.
"""
from __future__ import annotations

from collections import Counter
from datetime import datetime

from sqlalchemy import and_, or_
from sqlalchemy.orm import Session, selectinload

from app.models.financial_tickets import FinancialTicket
from app.models.payment_portal import PaymentPortalImport
from app.models.student_portal import WAITING_STATUS, ReenrollmentRequest
from app.services import (
    financial_tickets, intensive_progress, payment_mapping, payment_plan_check, reenrollment_payments,
    reenrollment_progress,
)
from app.services.payment_portal_report import normalize_document

PLAN_KINDS = (payment_plan_check.DIFFERENT_PLAN, payment_plan_check.MISSING_CHARGE)


def _close_matching_tickets(db: Session, batch: PaymentPortalImport, now: datetime) -> dict[str, int]:
    """A complete cut that matches closes the plan and missing-charge tickets of its periods."""
    counts = {f"{kind}_resueltos": 0 for kind in PLAN_KINDS}
    periods = [(p.payment_year, p.payment_period) for p in batch.periods if p.is_complete]
    if not periods:
        return counts
    tickets = (
        db.query(FinancialTicket).options(selectinload(FinancialTicket.student))
        # A waiting request's tickets follow its current choice (``reenrollment_progress``), not the stored one.
        .filter(~FinancialTicket.request.has(ReenrollmentRequest.status == WAITING_STATUS))
        .filter(FinancialTicket.status == "abierto", FinancialTicket.kind.in_(PLAN_KINDS), or_(*(
            and_(FinancialTicket.payment_year == year, FinancialTicket.payment_period == period)
            for year, period in periods)))
        .with_for_update().all()
    )
    if not tickets:
        return counts
    mappings = payment_mapping.mappings(db, periods)
    cuotas = reenrollment_payments.cuotas_by_document(db, [t.student.document_number for t in tickets])
    for ticket in tickets:
        if not ticket.expected:
            continue
        period = (ticket.payment_year, ticket.payment_period)
        own = [c for c in cuotas.get(normalize_document(ticket.student.document_number), [])
               if (c.anio, c.periodo) == period]
        mapping = {key: row.concept_code for key, row in mappings[period].items()}
        found = payment_plan_check.check([e["concept"] for e in ticket.expected], own, mapping)
        if found.result == payment_plan_check.MATCHES:
            financial_tickets.resolve_by_report(db, ticket, now)
            counts[f"{ticket.kind}_resueltos"] += 1
    db.flush()
    return counts


def apply(db: Session, batch: PaymentPortalImport, now: datetime, lost: set) -> dict[str, int]:
    """Every effect of ``batch`` (flushed, with its periods); the counts by effect. ``lost`` collects who loses a place
    (``("rematricula" | "intensivo", id)``). Flushes only."""
    counts = Counter(_close_matching_tickets(db, batch, now))
    released: set[int] = set()
    counts.update(reenrollment_progress.after_cut(db, batch, now, released))
    lost.update(("rematricula", request_id) for request_id in released)
    annulled: set[int] = set()
    counts.update(intensive_progress.after_cut(db, batch, now, annulled))
    lost.update(("intensivo", enrollment_id) for enrollment_id in annulled)
    return dict(counts)


def preview(db: Session, batch: PaymentPortalImport, now: datetime, lost: set) -> dict[str, int]:
    """The counts ``apply`` would give, leaving nothing changed."""
    savepoint = db.begin_nested()
    try:
        return apply(db, batch, now, lost)
    finally:
        savepoint.rollback()
