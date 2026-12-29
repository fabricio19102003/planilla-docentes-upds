"""Moving a chosen request forward (enrollment-order S16, S18, S19, S26-S30): plan check, financial tickets, seat term,
sending it to Registro and releasing the seat.

``advance_many`` is the only code that does it, is idempotent and works on requests whose rows the caller locked. It
reads everything once per batch, so its queries do not grow with the number of requests. What a choice owes and
whether Registro has to look at it come from ``reenrollment_situation``. Only a complete cut closes tickets by report,
tickets a missing charge or releases seats; money on a plan that was not chosen is ticketed as soon as it is known.
The system releases a seat by itself only when the request is clean; any other goes to Registro, who releases it or
gives more time (S48). Money never goes unnoticed: any «Cuota 1» of the period paid for an annulled choice, or for one its document keeps out
after the payment deadline, is ticketed unless Registro already decided about that very payment (S26, S30, S34).
Lock order: payment data, student, request, groups, tickets.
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
from app.models.financial_tickets import (
    CHANGE_ADJUSTMENT, DOCUMENT_LAPSED, EXPIRED_TERM, MONEY_KINDS, OUTCOME_KINDS, TERM_DECISIONS, FinancialTicket,
)
from app.models.payment_portal import PaymentPortalImport, PaymentPortalInstallment
from app.models.student_portal import (
    SUBJECT_CHANGE_REASON, WAITING_STATUS, ReenrollmentRequest, ReenrollmentWindow,
)
from app.models.user import User
from app.services import (
    financial_tickets, migration_rules, payment_concepts, payment_mapping, payment_plan_check, reenrollment_payments,
    reenrollment_plans, reenrollment_seat as seat, reenrollment_situation as situations, reenrollment_tickets,
    student_documents,
)
from app.services.payment_concepts import Period
from app.services.payment_portal_report import normalize_document, plantilla_key
from app.services.reenrollment_notices import Notices

PLAN_KINDS = (payment_plan_check.DIFFERENT_PLAN, payment_plan_check.MISSING_CHARGE)
LATE_PAYMENT = financial_tickets.LATE_PAYMENT
UNENROLLED = financial_tickets.UNENROLLED_PAYMENT
RELEASE = TERM_DECISIONS[0]
# What a choice that stops being one leaves nothing to decide about.
REVIEW_KINDS = (*PLAN_KINDS, EXPIRED_TERM, DOCUMENT_LAPSED)
BATCH = 500
SYSTEM_NAME = "UPDS Cobija"
# Everything the flow can change in a request.
PROGRESS_COLUMNS = (
    "status", "submitted_at", "handled_by", "handled_at", "released_at", "term_started_on", "term_ends_on",
    "term_restarted", "term_paused", "term_held_until", "observation_reason", "observation_message", "annulled_at",
    "mapping_review",
)
EFFECTS = (
    *(f"{kind}_{what}" for kind in PLAN_KINDS for what in ("abiertos", "resueltos")),
    f"{LATE_PAYMENT}_abiertos", f"{UNENROLLED}_abiertos", f"{DOCUMENT_LAPSED}_abiertos", "rematriculas_enviadas",
    "cupos_liberados", "cupos_a_registro",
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
    request.mapping_review = False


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
    tickets: dict[tuple[int, bool], list[FinancialTicket]] = {}
    for ticket, annulled_at in db.query(FinancialTicket, ReenrollmentRequest.annulled_at).join(
        ReenrollmentRequest, FinancialTicket.reenrollment_request_id == ReenrollmentRequest.id
    ).filter(
        ReenrollmentRequest.window_id == window_id, ReenrollmentRequest.status == "anulada",
        FinancialTicket.kind.in_(OUTCOME_KINDS)):
        tickets.setdefault((ticket.student_id, annulled_at is not None), []).append(ticket)
    return {student_id for (student_id, annulled), own in tickets.items()
            if financial_tickets.held(own, annulled)}


# ── What is known about a set of requests ────────────────────────────────────

class Facts:
    """The payments, mappings, prices and tickets of some requests, read once."""

    def __init__(self, db: Session, requests: list[ReenrollmentRequest], *, lock: bool = False):
        self.db = db
        self.cuotas = reenrollment_payments.cuotas_by_document(db, [r.student.document_number for r in requests])
        periods = sorted({p for r in requests if (p := reenrollment_payments.window_period(r.window))})
        self.mappings = payment_mapping.mappings(db, periods) if periods else {}
        self.concepts = {p: payment_concepts.for_period(db, p) for p in periods}
        # Both are read several times per request and do not change within one batch: tickets opened or closed here
        # decide nothing about a payment.
        self._cuotas: dict[int, list] = {}
        self._choices: dict[int, list] = {}
        self.tickets: dict[int, list[FinancialTicket]] = {}
        query = (db.query(FinancialTicket)
                 .filter(FinancialTicket.reenrollment_request_id.in_([r.id for r in requests]))
                 .order_by(FinancialTicket.id))
        for ticket in query.with_for_update().populate_existing() if lock else query:
            self.tickets.setdefault(ticket.reenrollment_request_id, []).append(ticket)

    def period_cuotas(self, request: ReenrollmentRequest) -> list:
        """The student's cuotas that count for this request: a payment Registro refused is not one (S34), nor a wrong
        plan Finance already annulled (S33)."""
        if request.id not in self._cuotas:
            self._cuotas[request.id] = self._counted_cuotas(request)
        return self._cuotas[request.id]

    def _counted_cuotas(self, request: ReenrollmentRequest) -> list:
        cuotas = self.cuotas.get(normalize_document(request.student.document_number), [])
        cuotas = reenrollment_payments.without_refused(
            cuotas, financial_tickets.refused_payments(self.tickets.get(request.id, [])))
        period = reenrollment_payments.window_period(request.window)
        if period is None:
            return cuotas
        chosen = [code for code, _label, _amount in self.choice(request, period)]
        return situations.counted(period, cuotas, _codes(self.mappings[period]), chosen)

    def choice(self, request: ReenrollmentRequest, period: Period) -> list:
        """The lines of the stored choice: its plans and every charge that applies to all, with the amounts the choice
        was made with. None stored (an old cancelled request), no lines."""
        if request.id not in self._choices:
            self._choices[request.id] = self._choice_lines(request, period)
        return self._choices[request.id]

    def _choice_lines(self, request: ReenrollmentRequest, period: Period) -> list:
        from app.services import reenrollment_receipt_pdf  # imports this module: loaded late

        plans = reenrollment_receipt_pdf.plans_of(request)
        if not plans:
            return []
        kept = {charge["code"]: charge for charge in (request.snapshot or {}).get("charges") or []}
        charges = [kept.get(c["code"], c) for c in reenrollment_plans.charges(self.concepts[period])]
        return situations.choice_lines(plans, charges)

    def open_tickets(self, request: ReenrollmentRequest) -> dict[str, FinancialTicket]:
        return {t.kind: t for t in self.tickets.get(request.id, []) if t.status == "abierto"}

    def choice_money(self, request: ReenrollmentRequest, period: Period) -> list:
        """The cuotas whose payment is money of the request."""
        return situations.money_of_choice(self.period_cuotas(request), _codes(self.mappings[period]))

    def money(self, request: ReenrollmentRequest) -> bool:
        """A «Cuota 1» of the period is paid: the student can no longer cancel (S26)."""
        period = reenrollment_payments.window_period(request.window)
        return period is not None and seat.money_paid(period, self.choice_money(request, period))

    def frozen(self, request: ReenrollmentRequest) -> bool:
        """The money paid fixes the choice, unless Registro asked for a change of subjects (S26)."""
        period = reenrollment_payments.window_period(request.window)
        return (period is not None and request.observation_reason != SUBJECT_CHANGE_REASON
                and seat.freezes_choice(period, self.choice_money(request, period), _codes(self.mappings[period])))

    def check(self, request: ReenrollmentRequest, period: Period) -> tuple[list[str], payment_plan_check.PlanCheck]:
        expected = [code for code, _label, _amount in self.choice(request, period)]
        own = [c for c in self.period_cuotas(request) if (c.anio, c.periodo) == period]
        return expected, payment_plan_check.check(expected, own, _codes(self.mappings[period]))

    def accepted(self, request: ReenrollmentRequest, expected: Iterable[str]) -> payment_plan_check.Accepted:
        """What Registro accepted closing the plan tickets about this choice of plans (S38)."""
        return payment_plan_check.Accepted.of(
            financial_tickets.accepted_differences(self.tickets.get(request.id, [])), expected)

    def situation(self, request: ReenrollmentRequest,
                  last_day: Optional[date] = None) -> Optional[situations.Situation]:
        """What the choice owes and whether its money fits; none without a payment period or a stored plan."""
        period = reenrollment_payments.window_period(request.window)
        choice = [] if period is None else self.choice(request, period)
        if not choice:
            return None
        return situations.situation(
            period, self.period_cuotas(request), _codes(self.mappings[period]), choice,
            accepted=self.accepted(request, [code for code, _label, _amount in choice]), last_day=last_day)

    def term_over(self, request: ReenrollmentRequest, today: date) -> bool:
        last_day = last_payment_day(request)
        in_time = None if last_day is None else self.situation(request, last_day)
        return seat.term_over(last_day, today, in_time is not None and in_time.complete)

    def review(self, request: ReenrollmentRequest, situation: Optional[situations.Situation]) -> Optional[str]:
        return situations.under_review(bool(self.open_tickets(request)), situation, request.mapping_review)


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
            # An expired term is counted as a seat that goes to Registro instead of free.
            self.counts["cupos_a_registro" if kind == EXPIRED_TERM else f"{kind}_abiertos"] += 1
        return created

    def reconcile(self, request: ReenrollmentRequest, period: Period, money: situations.Situation, chosen: bool,
                  full: bool, silent: bool) -> tuple[bool, bool]:
        """Compare the plan and keep its ticket current; ``full``: the data is the student's own action or a complete
        cut. Nothing is compared before the first complete cut, except money paid on a plan that was not chosen (S33).
        ``silent``: what a change of the mapping left different waits for the next cut (S42). Returns whether the
        report just resolved a ticket and whether something still differs."""
        compared, current = period in self.compared, self.open_tickets(request)
        wrong_money = money.wrong_money
        if not (self.mappings.get(period) or silent):
            return False, False
        if not (compared or wrong_money or any(kind in current for kind in PLAN_KINDS)):
            return False, False
        expected, found = self.check(request, period)
        result, missing = self.accepted(request, expected).left(found)
        differs = result != payment_plan_check.MATCHES
        # Money in a plantilla without a concept may be the missing charge: that waits for the mapping (S33).
        awaits_mapping = money.unplaced_money and not set(missing) & set(_codes(self.mappings[period]).values())
        resolved = False
        for kind in PLAN_KINDS:
            # What Registro reads, and accepts on closing, is the present situation, also after a partial cut.
            if kind in current and (differs or not full):
                self.put_ticket(request, kind, period, expected, found.assigned, current[kind])
            if kind == result:
                if kind in current or silent:
                    continue
                if not ((full and compared) or (wrong_money and kind == payment_plan_check.DIFFERENT_PLAN)):
                    continue
                if awaits_mapping and kind == payment_plan_check.MISSING_CHARGE:
                    continue
                if self.put_ticket(request, kind, period, expected, found.assigned):
                    self.event(request, "plan_ticket_opened", {"kind": kind})
                    self.notices.under_review(request)
            elif kind in current and full and not (silent and differs):
                if chosen:
                    financial_tickets.resolve_by_choice(current[kind], self.now)
                else:
                    financial_tickets.resolve_by_report(self.db, current[kind], self.now)
                    resolved = True
                self.counts[f"{kind}_resueltos"] += 1
                self.event(request, "plan_ticket_resolved", {"kind": kind, "via": current[kind].resolved_via})
        return resolved, differs

    def charges_plantilla(self, request: ReenrollmentRequest, period: Period, key: str) -> bool:
        """The report has a cuota of the period of the student in the plantilla of this key."""
        return any((c.anio, c.periodo) == period and plantilla_key(c.plantilla) == key
                   for c in self.cuotas.get(normalize_document(request.student.document_number), []))

    def mark_remapped(self, request: ReenrollmentRequest, period: Period, differs: bool, cut: Optional[Cut],
                      silent: bool, remap: Optional[str]) -> None:
        """S42: what differs only because of the mapping is not ticketed yet, so the request carries it until a cut
        looks at it or the student chooses again."""
        ticketed = any(kind in self.open_tickets(request) for kind in PLAN_KINDS)
        if silent:
            affected = request.mapping_review or (remap is not None and self.charges_plantilla(request, period, remap))
            request.mapping_review = differs and affected and not ticketed
        elif cut is None or period in cut.complete:
            request.mapping_review = False
        else:  # a partial cut cannot tell everything
            request.mapping_review = (request.mapping_review and not ticketed
                                      and (differs or not self.mappings[period]))

    def money_ticket_open(self, request: ReenrollmentRequest) -> bool:
        """A ticket that already asks Registro about the money of the request."""
        return any(kind in self.open_tickets(request) for kind in OUTCOME_KINDS)

    def undecided_money(self, request: ReenrollmentRequest, period: Period) -> bool:
        """A «Cuota 1» Registro has not decided about: paid after its tickets were closed, or never ticketed."""
        decided = financial_tickets.decided_payments(self.tickets.get(request.id, []))
        return any(c.numero_cuota == 1 and c.ever_paid and (c.anio, c.periodo) == period
                   and reenrollment_payments.payment_key(c) not in decided
                   for c in self.choice_money(request, period))

    def lapsed_ticket(self, request: ReenrollmentRequest, period: Period,
                      lapsed: student_documents.Lapsed) -> None:
        """Money waits for a document whose approval expired (enrollment-changes C18): one ticket per lapsed document,
        and none beside another that already says why the request waits."""
        if (self.open_tickets(request) or not self.money(request)
                or financial_tickets.lapse_told(self.tickets.get(request.id, []), lapsed)):
            return
        self.put_ticket(request, DOCUMENT_LAPSED, period, [], [])
        self.open_tickets(request)[DOCUMENT_LAPSED].lapsed_document = lapsed.record()
        self.event(request, "plan_ticket_opened", {"kind": DOCUMENT_LAPSED})
        self.notices.document_lapsed(
            request, lapsed.expires_on,
            in_review=self.documents[request.student_id].status == student_documents.EN_REVISION)

    def lapse_already_told(self, request: ReenrollmentRequest) -> bool:
        lapsed = self.documents[request.student_id].lapsed
        return lapsed is not None and financial_tickets.lapse_told(self.tickets.get(request.id, []), lapsed)

    def money_ticket(self, request: ReenrollmentRequest, period: Period, kind: str) -> None:
        expected, found = self.check(request, period)
        self.put_ticket(request, kind, period, expected, found.assigned, self.open_tickets(request).get(kind))

    def released_payment(self, request: ReenrollmentRequest, period: Period) -> None:
        """Money of a released seat: paid after the term, or in time but incomplete or reported late. Registro has to
        look at it, once per release and again for money paid after it decided."""
        if self.money_ticket_open(request) or not self.money(request):
            return
        ticketed = any(t.kind in MONEY_KINDS and t.opened_at >= request.released_at or t.decision == RELEASE
                       for t in self.tickets.get(request.id, []))
        if ticketed and not self.undecided_money(request, period):
            return
        late = seat.paid_late(period, self.choice_money(request, period), last_payment_day(request))
        self.money_ticket(request, period, LATE_PAYMENT if late else UNENROLLED)

    def unenrolled_payment(self, request: ReenrollmentRequest, period: Period) -> None:
        """Paid money without a place to go: Registro has to solve it."""
        if self.money(request):
            self.money_ticket(request, period, UNENROLLED)

    def cancelled_payment(self, request: ReenrollmentRequest, period: Period) -> None:
        """A later cut brought the payment of a choice cancelled or annulled: one ticket for it."""
        if not self.money_ticket_open(request) and self.undecided_money(request, period):
            self.money_ticket(request, period, UNENROLLED)

    def close_money_tickets(self, request: ReenrollmentRequest) -> None:
        for kind, ticket in self.open_tickets(request).items():
            if kind in MONEY_KINDS:
                financial_tickets.resolve_by_choice(ticket, self.now)

    def kept_out_by_document(self, request: ReenrollmentRequest, period: Period) -> bool:
        """Paid, past the payment deadline and the document does not let it be sent (S30): one ticket. Returns whether
        one is due now."""
        due = (self.today > deadline_of(request.window) and not self.money_ticket_open(request)
               and not self.lapse_already_told(request) and self.undecided_money(request, period))
        if due:
            self.money_ticket(request, period, UNENROLLED)
        return due

    def send(self, request: ReenrollmentRequest) -> None:
        request.status, request.term_paused, request.term_held_until = "pendiente", None, None
        request.observation_reason = request.observation_message = None
        request.submitted_at, request.handled_by, request.handled_at = self.now, None, None
        self.counts["rematriculas_enviadas"] += 1
        self.event(request, "payment_validated")
        self.notices.sent(request)

    def expire(self, request: ReenrollmentRequest, period: Period, last_day: date, document: str) -> None:
        """The term ran out without everything paid: the only way the system gets rid of a seat (S48)."""
        if situations.clean(period, self.cuotas.get(normalize_document(request.student.document_number), []),
                            bool(self.tickets.get(request.id) or request.reclassified_money)):
            self.release(request, last_day)
        else:
            self.hand_to_registro(request, period, last_day, document)

    def release(self, request: ReenrollmentRequest, last_day: date) -> None:
        owed = self.situation(request, last_day)
        missing = owed.missing() if owed else []
        request.status, request.released_at = "anulada", self.now
        request.observation_reason = request.observation_message = None
        request.handled_by = request.handled_at = None
        self.counts["cupos_liberados"] += 1
        self.released.add(request.id)
        self.event(request, "expired", {"last_payment_day": last_day.isoformat(), "missing": missing})
        self.notices.released(request, last_day, missing, closed=self.today > request.window.ends_on)

    def hand_to_registro(self, request: ReenrollmentRequest, period: Period, last_day: date, document: str) -> None:
        """The seat stays and the term stops until Registro decides; ``term_held_until`` keeps the day it ended."""
        expected, found = self.check(request, period)
        self.put_ticket(request, EXPIRED_TERM, period, expected, found.assigned)
        self.event(request, "plan_ticket_opened", {"kind": EXPIRED_TERM})
        self.pause_or_resume(request, situations.BY_TICKET, document, False, False)
        request.term_held_until = last_day
        self.notices.term_review(request, last_day)

    def completed_within_term(self, request: ReenrollmentRequest, chosen: bool) -> bool:
        """An expired term Registro has not decided about is complete by the day it ended: its ticket closes by
        itself and the term is that one again."""
        current = self.open_tickets(request)
        if set(current) != {EXPIRED_TERM} or request.mapping_review:
            return False
        in_time = self.situation(request, request.term_held_until)
        if in_time is None or not in_time.complete:
            return False
        if chosen:
            financial_tickets.resolve_by_choice(current[EXPIRED_TERM], self.now)
        else:
            financial_tickets.resolve_by_report(self.db, current[EXPIRED_TERM], self.now)
        self.event(request, "plan_ticket_resolved",
                   {"kind": EXPIRED_TERM, "via": current[EXPIRED_TERM].resolved_via})
        request.term_ends_on = request.term_held_until
        return True

    def pause_or_resume(self, request: ReenrollmentRequest, review: Optional[str], document: str, chosen: bool,
                        fresh: bool) -> Optional[str]:
        """S16, S33. A change of choice that stops a running term never extends it when the student goes back."""
        stopped = seat.pause_reason(review, request.student.is_foreign, document)
        if stopped:
            if request.term_ends_on is not None:
                request.term_held_until = request.term_ends_on if chosen and not fresh else None
            request.term_ends_on, request.term_paused = None, stopped
        elif request.term_ends_on is None:  # the pause ended: complete, unless the student's own choice ended it
            if chosen and request.term_held_until is not None:
                request.term_ends_on, request.term_paused = request.term_held_until, None
                request.term_held_until = None
            else:
                given = request.term_held_until  # a later day Registro gave is never shortened
                start_term(request, self.today, restarted=not chosen)
                if given is not None and given > request.term_ends_on:
                    request.term_ends_on = given
        return stopped

    def advance(self, request: ReenrollmentRequest, cut: Optional[Cut], chosen: bool, resolved: bool,
                fresh: bool, remap: Optional[str]) -> None:
        period = reenrollment_payments.window_period(request.window)
        complete_now = cut is not None and period in cut.complete
        if request.status != WAITING_STATUS:
            if request.status == "anulada" and complete_now:
                # A released seat has its own rule; the student or Registro annulled the others.
                (self.released_payment if request.released_at else self.cancelled_payment)(request, period)
            return
        found = self.documents[request.student_id]
        document = found.status
        allows = seat.document_allows_sending(request.student.is_foreign, document)
        if chosen or allows:  # the money has somewhere to go
            self.close_money_tickets(request)
        if allows and DOCUMENT_LAPSED in self.open_tickets(request):
            financial_tickets.resolve_by_document(self.open_tickets(request)[DOCUMENT_LAPSED], self.now)
            self.event(request, "plan_ticket_resolved", {"kind": DOCUMENT_LAPSED, "via": "documento"})
        now = self.situation(request)
        # A change of the mapping opens and announces nothing, and neither does what follows it until a cut or the
        # student's own choice (S42).
        silent = cut is None and not chosen and (remap is not None or request.mapping_review)
        paused, unannounced = request.term_paused, request.mapping_review
        if now is not None:
            just_resolved, differs = self.reconcile(
                request, period, now, chosen, full=cut is None or complete_now, silent=silent)
            resolved = resolved or just_resolved
            self.mark_remapped(request, period, differs, cut, silent, remap)
        if allows and self.completed_within_term(request, chosen):
            self.send(request)
            return
        # A change of the mapping opens nothing by itself (S42).
        if not allows and found.lapsed and remap is None and period is not None:
            self.lapsed_ticket(request, period, found.lapsed)
        review = self.review(request, now)
        was_unplaced = paused == situations.BY_MAPPING and not unannounced
        stopped = self.pause_or_resume(request, review, document, chosen, fresh)
        if (stopped == situations.BY_MAPPING and paused != situations.BY_MAPPING and remap is None
                and not request.mapping_review):
            self.notices.payment_review(request)
        last_day = last_payment_day(request)
        # With no day to count by, or nothing paid, the payments in time are the ones already looked at.
        dated = last_day is not None and any(c.ever_paid for c in self.period_cuotas(request))
        in_time = self.situation(request, last_day) if dated else now
        paid = in_time is not None and in_time.complete
        if paid and not review and allows:
            self.send(request)
            return
        if complete_now and not stopped and cut.evidence is not None and cut.evidence > last_day and not paid:
            self.expire(request, period, last_day, document)
            return
        if (resolved or was_unplaced) and not review and not paid:
            self.notices.plan_ready(request, last_day, over=self.term_over(request, self.today))
        if (period is not None and not allows and (cut is None or complete_now)
                and self.kept_out_by_document(request, period)):
            # The ticket stops the term at once.
            self.pause_or_resume(request, situations.BY_TICKET, document, False, fresh)


def advance_many(db: Session, requests: list[ReenrollmentRequest], now: datetime, *, today: Optional[date] = None,
                 cut: Optional[Cut] = None, chosen: bool = False, resolved: bool = False, fresh: bool = False,
                 released: Optional[set] = None, remap: Optional[str] = None) -> Counter:
    """Apply S16, S18 and S19 to locked requests; the counts by effect. ``chosen``: the student just changed the
    choice; ``fresh``: it took a new seat. ``resolved``: Registro just closed a plan ticket. ``remap``: the key of the
    plantilla whose concept just changed. The ids of the seats released are added to ``released``. Flushes only."""
    if not requests:
        return Counter({key: 0 for key in EFFECTS})
    batch = _Batch(db, requests, now, today or migration_rules.bolivia_date(now))
    for request in requests:
        batch.advance(request, cut, chosen, resolved, fresh, remap)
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

def _advance_waiting(db: Session, ids: list[int], condition: Any, now: datetime, **options: Any) -> Counter:
    total = Counter({key: 0 for key in EFFECTS})
    for start in range(0, len(ids), BATCH):
        rows = _locked_batch(db, and_(ReenrollmentRequest.id.in_(ids[start:start + BATCH]), condition))
        total.update(advance_many(db, rows, now, **options))
    return total


def _ids_of_periods(db: Session, periods: list[Period], condition: Any) -> list[int]:
    return [row_id for (row_id,) in (
        db.query(ReenrollmentRequest.id)
        .join(ReenrollmentWindow, ReenrollmentWindow.id == ReenrollmentRequest.window_id)
        .filter(condition, or_(*(
            and_(ReenrollmentWindow.payment_year == year, ReenrollmentWindow.payment_period == period)
            for year, period in periods)))
        .order_by(ReenrollmentRequest.id)
    )]


def waiting_for_mapping(db: Session, period: Period) -> int:
    """How many waiting requests of the period have money the mapping cannot place (S33)."""
    return len(_ids_of_periods(db, [period], and_(
        ReenrollmentRequest.status == WAITING_STATUS, ReenrollmentRequest.term_paused == situations.BY_MAPPING)))


def after_mapping_change(db: Session, period: Period, plantilla: str, now: datetime) -> None:
    """The plantilla got or lost its concept: what each waiting choice owes may have changed. Complete choices are
    sent; what differs is under review until the next cut tickets it (S42)."""
    waiting = ReenrollmentRequest.status == WAITING_STATUS
    _advance_waiting(db, _ids_of_periods(db, [period], waiting), waiting, now, remap=plantilla_key(plantilla))


def _waiting_in_plantilla(db: Session, plantilla: str, condition: Any,
                          period: Optional[Period] = None) -> list[int]:
    """The waiting requests whose student has, in their window's payment period (only ``period``, if given), a cuota of
    the plantilla that meets ``condition``."""
    cuota, key = PaymentPortalInstallment, plantilla_key(plantilla)
    names = [name for (name,) in db.query(cuota.plantilla).filter(condition).distinct() if plantilla_key(name) == key]
    if not names:
        return []
    found = {tuple(row) for row in db.query(cuota.documento_normalizado, cuota.anio, cuota.periodo).filter(
        condition, cuota.plantilla.in_(names)).distinct()}
    query = (db.query(ReenrollmentRequest.id, Student.document_number, ReenrollmentWindow.payment_year,
                      ReenrollmentWindow.payment_period)
             .join(Student, Student.id == ReenrollmentRequest.student_id)
             .join(ReenrollmentWindow, ReenrollmentWindow.id == ReenrollmentRequest.window_id)
             .filter(ReenrollmentRequest.status == WAITING_STATUS))
    return [request_id for request_id, document, year, term in query
            if (normalize_document(document), year, term) in found and period in (None, (year, term))]


def waiting_with_plantilla(db: Session, period: Period, plantilla: str) -> int:
    """How many waiting requests of the period have a live cuota in the plantilla."""
    cuota = PaymentPortalInstallment
    live = or_(cuota.ever_paid.is_(True), cuota.estado_reportado != payment_plan_check.ANNULLED)
    return len(_waiting_in_plantilla(db, plantilla, live, period))


class ReclassifiesPaidMoney(Exception):
    """A plantilla waiting students paid in would stop being money of their choice: it has to be confirmed (S50)."""

    def __init__(self, count: int):
        self.count = count
        who = ("1 estudiante en espera ya pagó" if count == 1
               else f"{count} estudiantes en espera ya pagaron")
        super().__init__(f"{who} en esta plantilla: confirma para guardar. Su lugar no se liberará solo: cuando venza "
                         "su plazo, lo decide Registro")


def paid_in_plantilla(db: Session, plantilla: str, confirmed: bool, period: Optional[Period] = None) -> list[int]:
    """Before a plantilla becomes «Otro cobro» (of ``period``) or a course's: the waiting requests that paid in it,
    refused until ``confirmed``."""
    ids = _waiting_in_plantilla(db, plantilla, PaymentPortalInstallment.ever_paid.is_(True), period)
    if ids and not confirmed:
        raise ReclassifiesPaidMoney(len(ids))
    return ids


def mark_reclassified(db: Session, request_ids: list[int], plantilla: str) -> None:
    """Their money left the enrollment because of this change: their seat is never released by itself (S50)."""
    name = " ".join(plantilla.split())
    for start in range(0, len(request_ids), BATCH):
        for request in _locked_batch(db, ReenrollmentRequest.id.in_(request_ids[start:start + BATCH])):
            request.reclassified_money = sorted({*(request.reclassified_money or []), name})
        db.flush()


def lock_waiting(db: Session) -> None:
    """Before a course row is locked by a change that reads every waiting choice again: requests come before courses,
    the order of a cut and of a document decision."""
    db.query(ReenrollmentRequest.id).filter(ReenrollmentRequest.status == WAITING_STATUS) \
        .order_by(ReenrollmentRequest.id).with_for_update().all()


def after_course_plantilla_change(db: Session, now: datetime, plantilla: str) -> None:
    """A course took or left ``plantilla``: its money stops or starts counting for every waiting choice. It is a
    change of mapping, so it opens no ticket by itself (S42)."""
    waiting = ReenrollmentRequest.status == WAITING_STATUS
    ids = [row_id for (row_id,) in db.query(ReenrollmentRequest.id).filter(waiting).order_by(ReenrollmentRequest.id)]
    _advance_waiting(db, ids, waiting, now, remap=plantilla_key(plantilla))


def after_foreign_documents_change(db: Session, now: datetime) -> None:
    waiting = ReenrollmentRequest.status == WAITING_STATUS
    ids = [row_id for (row_id,) in db.query(ReenrollmentRequest.id)
           .join(Student, Student.id == ReenrollmentRequest.student_id)
           .filter(waiting, Student.is_foreign.is_(True)).order_by(ReenrollmentRequest.id)]
    _advance_waiting(db, ids, waiting, now)


def after_cut(db: Session, batch: PaymentPortalImport, now: datetime, released: set) -> Counter:
    """The waiting and annulled requests of the cut's periods, in batches."""
    periods = [(p.payment_year, p.payment_period) for p in batch.periods]
    if not periods:
        return Counter({key: 0 for key in EFFECTS})
    cut = Cut(frozenset((p.payment_year, p.payment_period) for p in batch.periods if p.is_complete),
              reenrollment_payments.evidence_day(batch))
    affected = ReenrollmentRequest.status.in_((WAITING_STATUS, "anulada"))
    return _advance_waiting(db, _ids_of_periods(db, periods, affected), affected, now, cut=cut, released=released)


def after_lapsed_documents(db: Session, student_ids: set[int], now: datetime, today: date) -> None:
    """The daily look at the waiting requests of students whose documents expired (enrollment-changes C18)."""
    condition = and_(ReenrollmentRequest.status == WAITING_STATUS, ReenrollmentRequest.student_id.in_(student_ids))
    ids = [row_id for (row_id,) in db.query(ReenrollmentRequest.id).filter(condition).order_by(ReenrollmentRequest.id)]
    _advance_waiting(db, ids, condition, now, today=today)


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
    if ticket.reenrollment_request_id is None or ticket.kind == CHANGE_ADJUSTMENT:
        return  # an amount adjustment moves no waiting request (``reenrollment_change_amounts``)
    request = ticket.request
    if ticket.kind in REVIEW_KINDS and not ticket.outcome_history:
        db.add(reenrollment_tickets.new_event(
            request, "plan_ticket_resolved", actor=actor, details={"kind": ticket.kind, "via": ticket.resolved_via}))
        db.flush()
    if ticket.kind == EXPIRED_TERM and not ticket.outcome_history:  # a correction only restates the money
        decide = _release_by_registro if ticket.decision == RELEASE else _extend
        decide(db, request, ticket, actor, now)
        return
    if (ticket.payment_outcome == financial_tickets.NOT_USABLE and request.status == WAITING_STATUS
            and financial_tickets.refuses_current_money(db, ticket)):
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
    close_review_tickets(db, request, now)
    db.add(reenrollment_tickets.new_event(request, "annulled", actor=actor, message=ticket.resolution_reason))
    notices = Notices()
    notices.annulled(request, False)
    notices.send(db)


def _release_by_registro(db: Session, request: ReenrollmentRequest, ticket: FinancialTicket, actor: User,
                         now: datetime) -> None:
    """Registro frees the seat of an expired term (S48); what it said about the money is on the ticket."""
    last_day = request.term_held_until
    owed = Facts(db, [request]).situation(request, last_day)
    missing = owed.missing() if owed else []
    request.status, request.released_at = "anulada", now
    request.term_ends_on, request.term_paused, request.term_held_until = last_day, None, None
    request.observation_reason = request.observation_message = None
    request.handled_by, request.handled_at = actor.id, now
    db.flush()
    close_review_tickets(db, request, now)
    db.add(reenrollment_tickets.new_event(
        request, "expired", actor=actor, details={"last_payment_day": last_day.isoformat(), "missing": missing}))
    notices = Notices()
    notices.released_by_registro(request, last_day, closed=migration_rules.bolivia_date(now) > request.window.ends_on,
                                 blocked=payment_is_registros(db, request),
                                 favour=financial_tickets.amount_in_favour(db, request.student_id, request.id))
    notices.send(db)


def _extend(db: Session, request: ReenrollmentRequest, ticket: FinancialTicket, actor: User,
            now: datetime) -> None:
    """Registro gives an expired term until another day, which may pass the window's payment deadline (S48): payments
    made by then count, so a complete choice is sent at once."""
    day = ticket.extended_until
    request.term_ends_on, request.term_restarted = day, True
    request.term_paused = request.term_held_until = None
    db.add(reenrollment_tickets.new_event(
        request, "term_extended", actor=actor, details={"last_payment_day": day.isoformat()}))
    advance(db, request, now)
    if request.status != WAITING_STATUS:
        return
    stopped = request.term_ends_on is None  # something else is still under review
    if stopped:
        request.term_held_until = day
        db.flush()
    notices = Notices()
    notices.term_extended(request, day, stopped)
    notices.send(db)


def term_details(db: Session, ticket: FinancialTicket, paid: list, other: list) -> dict[str, Any]:
    """What was paid and what is missing of an expired term, and what Registro decided before about the request.
    ``paid``: the cuotas the decision is about; ``other``: those paid in «Otro cobro», only shown (S55)."""
    request = ticket.request
    facts = Facts(db, [request])
    owed = facts.situation(request)
    return {
        "last_day": request.term_held_until if ticket.status == "abierto" else None,
        "money": bool(paid),
        "paid": financial_tickets.payment_lines(paid) + [
            {**line, "other": True} for line in financial_tickets.payment_lines(other)],
        "reclassified": request.reclassified_money or [],
        "missing": [{"label": line.label, "amount": line.amount}
                    for line in (owed.lines if owed else ()) if line.state == situations.PENDING],
        "decisions": [
            {"id": t.id, "kind": t.kind, "resolved_via": t.resolved_via, "decision": t.decision,
             "extended_until": t.extended_until, "payment": t.payment_outcome, "reason": t.resolution_reason,
             "resolved_at": t.resolved_at, "resolved_by": reenrollment_tickets.user_payload(t.resolved_by)}
            for t in facts.tickets.get(request.id, []) if t.id != ticket.id and t.status != "abierto"
        ],
    }


def close_review_tickets(db: Session, request: ReenrollmentRequest, now: datetime) -> None:
    """A cancelled, annulled or released choice leaves nothing to check. The caller holds the request's row lock."""
    for ticket in db.query(FinancialTicket).filter(
        FinancialTicket.reenrollment_request_id == request.id, FinancialTicket.status == "abierto",
        FinancialTicket.kind.in_(REVIEW_KINDS),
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
        FinancialTicket.reenrollment_request_id == request_id, FinancialTicket.status == "abierto",
        FinancialTicket.kind != CHANGE_ADJUSTMENT,  # it never blocks the request (enrollment-changes C10)
    ).first() is not None
