"""Moving a chosen request forward (enrollment-order S16, S18, S19, S26-S30): plan check, financial tickets, seat term,
sending it to Registro and releasing the seat.

``advance_many`` is the only code that does it, is idempotent and works on requests whose rows the caller locked. It
reads everything once per batch, so its queries do not grow with the number of requests. Only a complete cut opens
tickets as a cut, closes them by report or releases seats. Money never goes unnoticed: any «Cuota 1» of the period paid
for an annulled choice, or for one its document keeps out after the payment deadline, is ticketed (S26, S30).
Without a plantilla mapped in the period nothing is sent (S27). Lock order: payment data, student, request, groups,
tickets.
"""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Iterable, Optional

from sqlalchemy import and_, case, or_
from sqlalchemy.orm import Session, selectinload
from sqlalchemy.orm.attributes import flag_modified

from app.models.academic_records import Student
from app.models.financial_tickets import FinancialTicket
from app.models.payment_portal import PaymentPortalImport
from app.models.student_portal import (
    SUBJECT_CHANGE_REASON, WAITING_STATUS, ReenrollmentRequest, ReenrollmentWindow,
)
from app.models.user import User
from app.services import (
    financial_tickets, migration_rules, payment_concepts, payment_mapping, payment_plan_check, reenrollment_payments,
    reenrollment_dues as dues, reenrollment_plans, reenrollment_seat as seat, reenrollment_tickets, student_documents,
)
from app.services.payment_concepts import Period
from app.services.payment_portal_report import normalize_document
from app.services.reenrollment_notices import Notices

PLAN_KINDS = (payment_plan_check.DIFFERENT_PLAN, payment_plan_check.MISSING_CHARGE)
LATE_PAYMENT = financial_tickets.LATE_PAYMENT
UNENROLLED = financial_tickets.UNENROLLED_PAYMENT
MONEY_KINDS = (LATE_PAYMENT, UNENROLLED)
BATCH = 500
SYSTEM_NAME = "UPDS Cobija"
# Everything the flow can change in a request.
PROGRESS_COLUMNS = (
    "status", "submitted_at", "handled_by", "handled_at", "released_at", "term_started_on", "term_ends_on",
    "term_restarted", "term_paused", "term_held_until", "observation_reason", "observation_message", "annulled_at",
)
EFFECTS = (
    *(f"{kind}_{what}" for kind in PLAN_KINDS for what in ("abiertos", "resueltos")),
    f"{LATE_PAYMENT}_abiertos", f"{UNENROLLED}_abiertos", "rematriculas_enviadas", "cupos_liberados",
)


@dataclass(frozen=True)
class Cut:
    complete: frozenset  # periods the cut brought in full
    evidence: Optional[date]  # last day it tells about; None proves no missing payment


# ── Locks ────────────────────────────────────────────────────────────────────

def lock_student(db: Session, student_id: int) -> None:
    """Serializes a student's choice with the decision on their document."""
    db.query(Student.id).filter(Student.id == student_id).with_for_update(key_share=True).one()


def lock_request(db: Session, request_id: int) -> ReenrollmentRequest:
    return (db.query(ReenrollmentRequest).filter(ReenrollmentRequest.id == request_id)
            .with_for_update().populate_existing().one())


def _locked_batch(db: Session, condition: Any) -> list[ReenrollmentRequest]:
    return (
        db.query(ReenrollmentRequest)
        .options(selectinload(ReenrollmentRequest.window), selectinload(ReenrollmentRequest.student),
                 selectinload(ReenrollmentRequest.main_group))
        .filter(condition).order_by(ReenrollmentRequest.id)
        .with_for_update().populate_existing().all()
    )


# ── Facts about one request ──────────────────────────────────────────────────

def deadline_of(window: ReenrollmentWindow) -> date:
    return seat.payment_deadline(window.ends_on, window.payment_days)


def last_payment_day(request: ReenrollmentRequest) -> Optional[date]:
    return seat.last_payment_day(request.term_ends_on, request.term_restarted, deadline_of(request.window))


def last_payment_day_sql(deadline: date):
    """``last_payment_day`` of the requests of one window, for queries."""
    return case(
        (ReenrollmentRequest.term_restarted.is_(True), ReenrollmentRequest.term_ends_on),
        (ReenrollmentRequest.term_ends_on > deadline, deadline),
        else_=ReenrollmentRequest.term_ends_on)


def start_term(request: ReenrollmentRequest, today: date, *, restarted: bool) -> None:
    request.term_started_on = today
    request.term_ends_on = seat.term_end(today, request.window.seat_days)
    request.term_restarted, request.term_paused, request.term_held_until = restarted, None, None


def _expected(request: ReenrollmentRequest, concepts: dict) -> list[str]:
    from app.services import reenrollment_receipt_pdf  # imports this module: loaded late

    plans = reenrollment_receipt_pdf.plans_of(request)  # an old cancelled request may have none stored
    return payment_plan_check.expected_concepts(plans, concepts) if plans else []


def _codes(mapping: dict) -> dict[str, str]:
    return {key: row.concept_code for key, row in mapping.items()}


def payment_is_registros(db: Session, request: Optional[ReenrollmentRequest]) -> bool:
    """An annulled request whose payment Registro holds or decided it cannot be used: the student cannot choose
    again."""
    return request is not None and request.status == "anulada" and financial_tickets.payment_is_registros(
        db, request.student_id, None, request.annulled_at is not None, request_id=request.id)


def payment_is_not_usable(db: Session, request: ReenrollmentRequest) -> bool:
    return financial_tickets.payment_is_registros(db, request.student_id, None, False, request_id=request.id)


def blocked_student_ids(db: Session, window_id: int) -> set[int]:
    """The students of the window who cannot choose again for that reason (``payment_is_registros``), in one query."""
    return {student_id for (student_id,) in db.query(ReenrollmentRequest.student_id).join(
        FinancialTicket, FinancialTicket.reenrollment_request_id == ReenrollmentRequest.id
    ).filter(
        ReenrollmentRequest.window_id == window_id, ReenrollmentRequest.status == "anulada",
        financial_tickets.registro_has_payment(ReenrollmentRequest.annulled_at.isnot(None)))}


def _fingerprint(kind: str, expected: Iterable[dict], assigned: Iterable[dict]) -> tuple:
    """What Registro accepted when it closed a plan ticket; a different situation is a new ticket."""
    return (kind, tuple(sorted(e["concept"] for e in expected)),
            tuple(sorted(a["concept"] or a["plantilla"] for a in assigned)))


# ── What is known about a set of requests ────────────────────────────────────

class Facts:
    """The payments, mappings, prices and tickets of some requests, read once."""

    def __init__(self, db: Session, requests: list[ReenrollmentRequest], *, lock: bool = False):
        self.db = db
        self.cuotas = reenrollment_payments.cuotas_by_document(db, [r.student.document_number for r in requests])
        periods = sorted({p for r in requests if (p := reenrollment_payments.window_period(r.window))})
        self.mappings = payment_mapping.mappings(db, periods) if periods else {}
        self.concepts = {p: payment_concepts.for_period(db, p) for p in periods}
        self.tickets: dict[int, list[FinancialTicket]] = {}
        query = (db.query(FinancialTicket)
                 .filter(FinancialTicket.reenrollment_request_id.in_([r.id for r in requests]))
                 .order_by(FinancialTicket.id))
        for ticket in query.with_for_update().populate_existing() if lock else query:
            self.tickets.setdefault(ticket.reenrollment_request_id, []).append(ticket)

    def own_cuotas(self, request: ReenrollmentRequest) -> list:
        return self.cuotas.get(normalize_document(request.student.document_number), [])

    def open_tickets(self, request: ReenrollmentRequest) -> dict[str, FinancialTicket]:
        return {t.kind: t for t in self.tickets.get(request.id, []) if t.status == "abierto"}

    def money(self, request: ReenrollmentRequest) -> bool:
        """A «Cuota 1» of the period is paid: the student can no longer cancel (S26)."""
        period = reenrollment_payments.window_period(request.window)
        return period is not None and seat.money_paid(period, self.own_cuotas(request))

    def frozen(self, request: ReenrollmentRequest) -> bool:
        """The money paid fixes the choice, unless Registro asked for a change of subjects (S26)."""
        period = reenrollment_payments.window_period(request.window)
        return (period is not None and request.observation_reason != SUBJECT_CHANGE_REASON
                and seat.freezes_choice(period, self.own_cuotas(request), _codes(self.mappings[period])))

    def check(self, request: ReenrollmentRequest, period: Period) -> tuple[list[str], payment_plan_check.PlanCheck]:
        expected = _expected(request, self.concepts[period])
        own = [c for c in self.own_cuotas(request) if (c.anio, c.periodo) == period]
        return expected, payment_plan_check.check(expected, own, _codes(self.mappings[period]))

    def accepted_by_registro(self, request: ReenrollmentRequest, period: Period) -> bool:
        """Registro closed a plan ticket about this very situation."""
        closed = {_fingerprint(t.kind, t.expected, t.assigned)
                  for t in self.tickets.get(request.id, []) if t.resolved_via == "registro" and t.kind in PLAN_KINDS}
        if not closed:
            return False
        expected, found = self.check(request, period)
        described = payment_plan_check.describe(expected, self.concepts[period])
        return _fingerprint(found.result, described, found.assigned) in closed

    def due(self, request: ReenrollmentRequest, last_day: Optional[date] = None) -> Optional[dues.Due]:
        """What the choice still has to pay (S29); none without a payment period or a stored plan."""
        from app.services import reenrollment_receipt_pdf  # imports this module: loaded late

        period = reenrollment_payments.window_period(request.window)
        plans = reenrollment_receipt_pdf.plans_of(request)
        if period is None or not plans:
            return None
        charges = (request.snapshot or {}).get("charges")
        if charges is None:
            charges = reenrollment_plans.charges(self.concepts[period])
        return dues.to_pay(period, self.own_cuotas(request), _codes(self.mappings[period]),
                           dues.choice_lines(plans, charges),
                           accepted=self.accepted_by_registro(request, period), last_day=last_day)


# ── One batch ────────────────────────────────────────────────────────────────

class _Batch(Facts):
    """Everything a batch needs, read once, and what it changed."""

    def __init__(self, db: Session, requests: list[ReenrollmentRequest], now: datetime, today: date):
        super().__init__(db, requests, lock=True)
        self.now, self.today = now, today
        self.counts: Counter = Counter({key: 0 for key in EFFECTS})
        self.released: set[int] = set()
        self.notices = Notices()
        self.compared = {p for p in self.concepts if reenrollment_payments.latest_complete_cut(db, p)}
        self.documents = student_documents.statuses(db, [r.student for r in requests], today)

    def event(self, request: ReenrollmentRequest, kind: str, details: Optional[dict] = None,
              actor: Optional[User] = None) -> None:
        self.db.add(reenrollment_tickets.new_event(
            request, kind, actor=actor, actor_name=SYSTEM_NAME, details=details))

    def put_ticket(self, request: ReenrollmentRequest, kind: str, period: Period, expected: list[str],
                   assigned: list[dict], current: Optional[FinancialTicket] = None) -> bool:
        ticket, created = financial_tickets.put_for_request(
            self.db, request, current, kind, self.now, period=period,
            expected=payment_plan_check.describe(expected, self.concepts[period]), assigned=assigned)
        if created:
            self.tickets.setdefault(request.id, []).append(ticket)
            self.counts[f"{kind}_abiertos"] += 1
        return created

    def reconcile(self, request: ReenrollmentRequest, period: Period, chosen: bool, write: bool) -> tuple[bool, bool]:
        """Compare the plan and keep its ticket current. Returns whether the situation is accepted (it matches, or
        Registro closed this same one) and whether a ticket was just resolved by the report."""
        expected, found = self.check(request, period)
        closed = {_fingerprint(t.kind, t.expected, t.assigned)
                  for t in self.tickets.get(request.id, []) if t.resolved_via == "registro"}
        described = payment_plan_check.describe(expected, self.concepts[period])
        accepted = (found.result == payment_plan_check.MATCHES
                    or _fingerprint(found.result, described, found.assigned) in closed)
        resolved = False
        if not write:
            return accepted, resolved
        current = self.open_tickets(request)
        for kind in PLAN_KINDS:
            if kind == found.result and not accepted:
                if self.put_ticket(request, kind, period, expected, found.assigned, current.get(kind)):
                    self.event(request, "plan_ticket_opened", {"kind": kind})
                    self.notices.under_review(request)
            elif kind in current:
                if chosen:
                    financial_tickets.resolve_by_choice(current[kind], self.now)
                else:
                    financial_tickets.resolve_by_report(self.db, current[kind], self.now)
                    resolved = True
                self.counts[f"{kind}_resueltos"] += 1
                self.event(request, "plan_ticket_resolved", {"kind": kind, "via": current[kind].resolved_via})
        return accepted, resolved

    def plan_state(self, request: ReenrollmentRequest, period: Optional[Period], chosen: bool,
                   write: bool) -> tuple[bool, bool]:
        """Whether Finance's plantillas let the request be sent, and whether the report just resolved a ticket."""
        if not self.mappings.get(period):
            return False, False  # nothing mapped, nothing sent (S27)
        if period in self.compared:
            return self.reconcile(request, period, chosen, write)
        # Before the first complete cut nothing is ticketed, but only a plan that already matches is sent: a partial
        # file (the carnet alone) must not send a request whose plan is not there yet.
        return self.check(request, period)[1].result == payment_plan_check.MATCHES, False

    def released_payment(self, request: ReenrollmentRequest, period: Period) -> None:
        """Money of a released seat: paid after the term, or in time but incomplete or reported late. Registro has to
        look at it, once per release."""
        if any(t.kind in MONEY_KINDS and t.opened_at >= request.released_at
               for t in self.tickets.get(request.id, [])):
            return
        if not seat.paid_late(period, self.own_cuotas(request), last_payment_day(request)):
            self.unenrolled_payment(request, period)
            return
        expected, found = self.check(request, period)
        self.put_ticket(request, LATE_PAYMENT, period, expected, found.assigned)

    def unenrolled_payment(self, request: ReenrollmentRequest, period: Period) -> None:
        """Paid money without a place to go: Registro has to solve it."""
        if not self.money(request):
            return
        expected, found = self.check(request, period)
        self.put_ticket(request, UNENROLLED, period, expected, found.assigned, self.open_tickets(request).get(UNENROLLED))

    def cancelled_payment(self, request: ReenrollmentRequest, period: Period) -> None:
        """A later cut brought the payment of a choice cancelled or annulled: one ticket, never a resolved one
        again."""
        if not any(t.kind == UNENROLLED and t.resolved_via != "eleccion" for t in self.tickets.get(request.id, [])):
            self.unenrolled_payment(request, period)

    def close_money_tickets(self, request: ReenrollmentRequest) -> None:
        for kind, ticket in self.open_tickets(request).items():
            if kind in MONEY_KINDS:
                financial_tickets.resolve_by_choice(ticket, self.now)

    def kept_out_by_document(self, request: ReenrollmentRequest, period: Period) -> bool:
        """Paid, past the payment deadline and the document does not let it be sent (S30): one ticket. Returns whether
        one is due now."""
        due = (self.today > deadline_of(request.window) and self.money(request)
               and not any(t.kind in MONEY_KINDS and t.resolved_via != "eleccion"
                           for t in self.tickets.get(request.id, [])))
        if due:
            self.unenrolled_payment(request, period)
        return due

    def send(self, request: ReenrollmentRequest) -> None:
        request.status, request.term_paused, request.term_held_until = "pendiente", None, None
        request.observation_reason = request.observation_message = None
        request.submitted_at, request.handled_by, request.handled_at = self.now, None, None
        self.counts["rematriculas_enviadas"] += 1
        self.event(request, "payment_validated")
        self.notices.sent(request)

    def release(self, request: ReenrollmentRequest, period: Period) -> None:
        last_day = last_payment_day(request)
        due = self.due(request, last_day)
        missing = due.missing() if due else []
        request.status, request.released_at = "anulada", self.now
        request.observation_reason = request.observation_message = None
        self.counts["cupos_liberados"] += 1
        self.released.add(request.id)
        self.event(request, "expired", {"last_payment_day": last_day.isoformat(), "missing": missing})
        self.notices.released(request, last_day, missing)
        self.released_payment(request, period)

    def pause_or_resume(self, request: ReenrollmentRequest, document: str, chosen: bool, fresh: bool) -> Optional[str]:
        """S16. A change of choice that stops a running term never extends it when the student goes back."""
        stopped = seat.pause_reason(bool(self.open_tickets(request)), request.student.is_foreign, document)
        if stopped:
            if request.term_ends_on is not None:
                request.term_held_until = request.term_ends_on if chosen and not fresh else None
            request.term_ends_on, request.term_paused = None, stopped
        elif request.term_ends_on is None:  # the pause ended: complete, unless the student's own choice ended it
            if chosen and request.term_held_until is not None:
                request.term_ends_on, request.term_paused = request.term_held_until, None
                request.term_held_until = None
            else:
                start_term(request, self.today, restarted=not chosen)
        return stopped

    def advance(self, request: ReenrollmentRequest, cut: Optional[Cut], chosen: bool, resolved: bool,
                fresh: bool) -> None:
        period = reenrollment_payments.window_period(request.window)
        complete_now = cut is not None and period in cut.complete
        if request.status != WAITING_STATUS:
            if request.status == "anulada" and complete_now:
                # A released seat has its own rule; the student or Registro annulled the others.
                (self.released_payment if request.released_at else self.cancelled_payment)(request, period)
            return
        document = self.documents[request.student_id].status
        allows = seat.document_allows_sending(request.student.is_foreign, document)
        if chosen or allows:  # the money has somewhere to go
            self.close_money_tickets(request)
        accepted, by_report = self.plan_state(request, period, chosen, write=cut is None or complete_now)
        resolved = resolved or by_report
        stopped = self.pause_or_resume(request, document, chosen, fresh)
        last_day = last_payment_day(request)
        paid = period is not None and seat.valid_payment(period, self.own_cuotas(request), last_day)
        plan_open = any(kind in PLAN_KINDS for kind in self.open_tickets(request))
        if accepted and not plan_open and paid and allows:
            self.send(request)
            return
        if (complete_now and not stopped and cut.evidence is not None and cut.evidence > last_day and not paid):
            self.release(request, period)
            return
        if resolved and not self.open_tickets(request) and not paid:
            self.notices.plan_ready(request, last_day)
        if (period is not None and not allows and (cut is None or complete_now)
                and self.kept_out_by_document(request, period)):
            self.pause_or_resume(request, document, False, fresh)  # the ticket stops the term at once


def advance_many(db: Session, requests: list[ReenrollmentRequest], now: datetime, *, today: Optional[date] = None,
                 cut: Optional[Cut] = None, chosen: bool = False, resolved: bool = False, fresh: bool = False,
                 released: Optional[set] = None) -> Counter:
    """Apply S16, S18 and S19 to locked requests; the counts by effect. ``chosen``: the student just changed the
    choice; ``fresh``: it took a new seat. ``resolved``: Registro just closed a plan ticket. The ids of the seats
    released are added to ``released``. Flushes only."""
    if not requests:
        return Counter({key: 0 for key in EFFECTS})
    batch = _Batch(db, requests, now, today or migration_rules.bolivia_date(now))
    for request in requests:
        batch.advance(request, cut, chosen, resolved, fresh)
    if released is not None:
        released.update(batch.released)
    for request in requests:
        if db.is_modified(request):
            # The same columns for every changed row, so the updates go as one batch; the rows are locked.
            for column in PROGRESS_COLUMNS:
                flag_modified(request, column)
    db.flush()
    batch.notices.send(db)
    return batch.counts


def advance(db: Session, request: ReenrollmentRequest, now: datetime, **options: Any) -> Counter:
    return advance_many(db, [request], now, **options)


# ── Triggers ─────────────────────────────────────────────────────────────────

def after_cut(db: Session, batch: PaymentPortalImport, now: datetime, released: set) -> Counter:
    """The waiting and annulled requests of the cut's periods, in batches."""
    total = Counter({key: 0 for key in EFFECTS})
    periods = [(p.payment_year, p.payment_period) for p in batch.periods]
    if not periods:
        return total
    cut = Cut(frozenset((p.payment_year, p.payment_period) for p in batch.periods if p.is_complete),
              reenrollment_payments.evidence_day(batch))
    affected = ReenrollmentRequest.status.in_((WAITING_STATUS, "anulada"))
    ids = [row_id for (row_id,) in (
        db.query(ReenrollmentRequest.id)
        .join(ReenrollmentWindow, ReenrollmentWindow.id == ReenrollmentRequest.window_id)
        .filter(affected, or_(*(
            and_(ReenrollmentWindow.payment_year == year, ReenrollmentWindow.payment_period == period)
            for year, period in periods)))
        .order_by(ReenrollmentRequest.id)
    )]
    for start in range(0, len(ids), BATCH):
        rows = _locked_batch(db, and_(ReenrollmentRequest.id.in_(ids[start:start + BATCH]), affected))
        total.update(advance_many(db, rows, now, cut=cut, released=released))
    return total


def after_document_change(db: Session, student_id: int, now: datetime) -> None:
    """The student's document was uploaded, reopened or decided."""
    lock_student(db, student_id)
    advance_many(db, _locked_batch(db, and_(
        ReenrollmentRequest.student_id == student_id, ReenrollmentRequest.status == WAITING_STATUS)), now)


def lock_ticket_request(db: Session, ticket_id: int) -> None:
    """Before resolving a ticket: its request is locked first, the order every path takes."""
    request_id = db.query(FinancialTicket.reenrollment_request_id).filter(FinancialTicket.id == ticket_id).scalar()
    if request_id is not None:
        lock_request(db, request_id)


def after_ticket_resolved(db: Session, ticket: FinancialTicket, actor: User, now: datetime) -> None:
    """Registro closed a financial ticket of a request whose row ``lock_ticket_request`` locked."""
    if ticket.reenrollment_request_id is None:
        return
    request = ticket.request
    if ticket.kind in PLAN_KINDS:
        db.add(reenrollment_tickets.new_event(
            request, "plan_ticket_resolved", actor=actor, details={"kind": ticket.kind, "via": ticket.resolved_via}))
        db.flush()
    if ticket.payment_outcome == financial_tickets.NOT_USABLE and request.status == WAITING_STATUS:
        _annul_refused(db, request, ticket, actor, now)
        return
    advance(db, request, now, resolved=ticket.kind in PLAN_KINDS)


def _annul_refused(db: Session, request: ReenrollmentRequest, ticket: FinancialTicket, actor: User,
                   now: datetime) -> None:
    """A waiting choice whose money cannot be used loses its seat (S28)."""
    request.status = "anulada"
    request.term_started_on = request.term_ends_on = request.term_paused = request.term_held_until = None
    request.observation_reason = request.observation_message = None
    request.annulled_at = request.handled_at = now
    request.handled_by = actor.id
    db.flush()
    close_plan_tickets(db, request, now)
    db.add(reenrollment_tickets.new_event(request, "annulled", actor=actor, message=ticket.resolution_reason))
    notices = Notices()
    notices.annulled(request, False)
    notices.send(db)


def close_plan_tickets(db: Session, request: ReenrollmentRequest, now: datetime) -> None:
    """A cancelled choice leaves nothing to check. The caller holds the request's row lock."""
    for ticket in db.query(FinancialTicket).filter(
        FinancialTicket.reenrollment_request_id == request.id, FinancialTicket.status == "abierto",
        FinancialTicket.kind.in_(PLAN_KINDS),
    ).with_for_update().populate_existing():
        financial_tickets.resolve_by_choice(ticket, now)
    db.flush()


def open_unenrolled_ticket(db: Session, request: ReenrollmentRequest, now: datetime) -> None:
    """Registro annulled a paid choice. The caller holds the request's row lock. Flushes."""
    period = reenrollment_payments.window_period(request.window)
    _Batch(db, [request], now, migration_rules.bolivia_date(now)).unenrolled_payment(request, period)
    db.flush()


def has_open_ticket(db: Session, request_id: int) -> bool:
    return db.query(FinancialTicket.id).filter(
        FinancialTicket.reenrollment_request_id == request_id, FinancialTicket.status == "abierto"
    ).first() is not None
