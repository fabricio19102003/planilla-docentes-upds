"""Random histories of choices, payments, cuts, documents and staff decisions, checked after every step
(enrollment-order S16-S48). Deterministic: a failure names its seed. Between two cuts the histories change choices,
mappings, prices, documents and what Finance charges (0 Bs included), annuls, returns and collects again with the same
code, and Registro resolves and corrects tickets, releases expired terms or gives them more time.

``ENROLLMENT_INVARIANT_SEQUENCES`` and ``ENROLLMENT_INVARIANT_FIRST`` widen the run; the default fits the suite.
Run wide with at least 5.000 sequences after changing these rules.
The oracles below restate the rules from the stored rows and do not call the functions they check.
"""
from __future__ import annotations

import hashlib
import itertools
import os
import random
from collections import Counter
from datetime import date, datetime, time, timedelta
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import func

from app.models.academic_management import AcademicSubject
from app.models.financial_tickets import EXPIRED_TERM, MONEY_KINDS, OUTCOME_KINDS, FinancialTicket
from app.models.intensive_courses import IntensiveCourse, IntensiveEnrollment
from app.models.payment_portal import PaymentPortalInstallment
from app.models.push_notifications import StudentNotification
from app.models.student_portal import ReenrollmentRequest, ReenrollmentRequestEvent, StudentAccount
from app.models.teacher import Teacher
from app.models.user import User
from app.services import (
    enrollment_progress, financial_tickets, intensive_courses, intensive_pricing, intensive_progress, intensive_tickets,
    migration_documents, payment_concepts, payment_cuts, payment_mapping, reenrollment, reenrollment_annulment,
    reenrollment_plans, reenrollment_progress, reenrollment_waiting,
)
from app.services.payment_portal_report import ReportRow, normalize_document, plantilla_key
from tests.test_reenrollment_api import _cedula, _group, _migratory, _ready
from tests.test_reenrollment_eligibility import I_2026, _load

SEQUENCES = int(os.environ.get("ENROLLMENT_INVARIANT_SEQUENCES", "9"))
FIRST = int(os.environ.get("ENROLLMENT_INVARIANT_FIRST", "0"))
STEPS = 24
PERIOD = (2027, 1)
FUND, DES, SIN, CARNET, ROT = "MED Beca Fundador", "MED Beca DESAFIO", "MED SIN BECA", "MED CARNET", "MEDICINAROT"
EXTRA, OLD, COURSE, INSURANCE = "MED EXTRA", "MED ANTERIOR", "VERANO MED", "MED SEGURO"
MAPPED = {FUND: "beca_fundador", DES: "beca_desafio", CARNET: "carnet_universitario", ROT: "rotacion"}
EXPECTED = {"beca_fundador", "carnet_universitario"}  # every student keeps a Beca Fundador
PLAN_CONCEPTS = {"beca_fundador", "beca_desafio", "sin_beca"}
NAMES = {**MAPPED, SIN: "sin_beca", INSURANCE: "otro"}
# What a mistaken mapping can turn a plantilla into.
MISTAKES = {CARNET: "rotacion", ROT: "carnet_universitario", INSURANCE: "carnet_universitario", DES: "sin_beca",
            FUND: "beca_desafio", SIN: "beca_desafio", EXTRA: "otro"}
# How ``to_pay`` names each concept.
LINES = {
    **{reenrollment_plans.DUE_SEMESTER.format(plan=payment_concepts.LABELS[c]): c for c in PLAN_CONCEPTS},
    **{payment_concepts.LABELS[c]: c for c in ("carnet_universitario", "rotacion")},
}
# Why Registro may be unable to reopen: it has to make room or enable the group first.
REOPEN_REFUSALS = ("ya no tiene cupos", "no está habilitado")
FIRST_DAY = date(2026, 12, 2)
# The first histories start along one path each, so that the sample of the suite reaches all of them without luck.
_CHOSEN = ("approved_upload", "subscribe", "pick")
SCRIPTS = {
    0: (*_CHOSEN, "annul", "reopen"),
    1: (*_CHOSEN, "pay_choice", "full_cut"),
    2: (*_CHOSEN, "expire", "full_cut"),
    3: (*_CHOSEN, "pay_choice", "full_cut", "annul", "resolve"),
    4: (*_CHOSEN, "pay_part", "full_cut", "expire", "full_cut", "extend"),
    5: (*_CHOSEN, "pay_part", "full_cut", "expire", "full_cut", "release"),
    # Money in «Otro cobro» keeps the seat in any order of mapping, import and choice (S55).
    6: ("map_insurance", *_CHOSEN, "pay_insurance", "full_cut", "expire", "full_cut"),
    7: ("unmap_insurance", *_CHOSEN, "pay_insurance", "full_cut", "map_insurance", "expire", "full_cut"),
    # The import comes before the choice.
    8: ("unmap_insurance", "subscribe", "pay_insurance", "full_cut", "approved_upload", "pick", "map_insurance",
        "expire", "full_cut", "release"),
}
# Paths to a second decision about the same money, which luck alone rarely reaches. A share of the histories follows one
# before going on at random: an expired term, a refund and a new payment, and what Registro decides in between.
_AGAIN = ("finance_returns", "full_cut", "clock", "finance_collects_again", "full_cut")
FOLLOW_UPS = (
    ("pay_part", "full_cut", "expire", "full_cut", "resolve", *_AGAIN, "expire", "full_cut", "resolve", "correct"),
    ("pay_choice", "annul", "resolve", "reopen", *_AGAIN, "annul", "resolve", "correct", "reopen"),
    ("pay_part", "annul", "resolve", "reopen", *_AGAIN, "expire", "full_cut", "resolve", "correct"),
)


class Clock:
    def __init__(self):
        self.day, self.ticks = FIRST_DAY, itertools.count()

    def now(self) -> datetime:
        return datetime.combine(self.day, time(16)) + timedelta(microseconds=next(self.ticks))


@pytest.fixture
def clock(monkeypatch):
    current = Clock()

    class _Now(datetime):
        @classmethod
        def utcnow(cls):
            return current.now()

    for module in (reenrollment, intensive_courses, intensive_tickets):
        monkeypatch.setattr(module, "bolivia_today", lambda: current.day)
    for module in (reenrollment, payment_cuts, intensive_courses, intensive_tickets):
        monkeypatch.setattr(module, "datetime", _Now)
    monkeypatch.setattr(intensive_courses, "_eligible_codes", lambda db, account: {"INT 0001"})
    # The model reads the student view after every step; its list of groups has nothing to do with these rules.
    monkeypatch.setattr(reenrollment, "groups_for",
                        lambda db, window, semesters, *args: {semester: [] for semester in semesters})
    return current


class World:
    def __init__(self, db, clock):
        self.db, self.clock = db, clock
        self.admin = db.query(User).filter(User.ci == "TEST_ADMIN_9999").one()
        history = [("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
                   ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026)]
        self.students = [_load(db, f"INV-{n}", history) for n in range(3)]
        self.students[2].is_foreign = True
        self.accounts = [StudentAccount(student_id=s.id, password_hash="x", must_change_password=False,
                                        is_active=True, token_version=0) for s in self.students]
        db.add_all(self.accounts)
        self.groups = [_group(db, 3, "M-01", capacity=2), _group(db, 3, "N-01", shift="N", capacity=1)]
        _ready(db, *self.groups)
        self.window = reenrollment.create_window(db, "I/2027", date(2026, 12, 1), date(2026, 12, 20), self.admin)
        for name, concept in MAPPED.items():
            payment_mapping.save(db, PERIOD, name, concept, self.admin)
        subject = AcademicSubject(code="INT 0001", name="Intensiva", category="troncal")
        db.add_all([subject, Teacher(ci="T-INV", full_name="Docente")])
        settings = intensive_pricing.get_settings(db)
        settings.theory_hourly_rate, settings.practice_hourly_rate = 100, 60
        db.flush()
        self.course = IntensiveCourse(
            term_code="VER/2027", subject_id=subject.id, teacher_ci="T-INV", price=1650,
            enrollment_starts_on=date(2026, 12, 1), enrollment_ends_on=date(2026, 12, 14),
            payment_ends_on=date(2026, 12, 17), theory_hours=10, practice_hours=0, payment_plantilla=COURSE)
        db.add(self.course)
        db.flush()
        self.visa = migration_documents.create_type(db, "Visa", False)


class Run:
    """One random history over the world."""

    def __init__(self, world: World, seed: int, seen: Counter):
        self.world, self.db, self.clock, self.seed, self.seen = world, world.db, world.clock, seed, seen
        self.random = random.Random(seed)
        self.cuotas: dict[str, dict] = {}
        self.documents: dict[int, object] = {}
        self.recorded: set[int] = set()
        self.numbers = itertools.count(1)
        self.trace: list[str] = []
        self.clock.day = FIRST_DAY

    # ── Finance ──

    def cuota(self, index: int, plantilla: str, paid: bool, period=PERIOD, new: bool = False) -> dict:
        """The student's standing charge of a plantilla, made again once Finance annulled it (or when ``new``)."""
        own = self.cuotas.setdefault((plantilla, index), [])
        if new or not own or own[-1]["annulled"]:
            own.append({
                "code": f"{plantilla}-{index}-{len(own)}", "period": period, "annulled": False, "paid_on": None,
                "amount": Decimal(self.random.choice((0, 100, 100, 100, 250, 825))),
                "estado": "VENCIDO" if period != PERIOD else "PENDIENTE", "returned": False})
        found = own[-1]
        if paid and found["paid_on"] is None:  # a payment is never reverted
            found["paid_on"] = self.clock.day - timedelta(days=self.random.choice((0, 0, 0, 1, 2)))
        elif paid and found["returned"]:
            self.pay_again(found)
        return found

    def pay_again(self, item: dict) -> None:
        """The same code, another date: a new payment."""
        if self.clock.day > item["paid_on"]:
            item["paid_on"], item["returned"] = self.clock.day, False
            self.seen["paid_again"] += 1

    def rows(self, names: set[str], filler: tuple[str, ...]) -> list:
        files: dict[str, list[ReportRow]] = {}

        def add(plantilla, period, document, code, amount, paid_on, estado):
            rows = files.setdefault(plantilla, [])
            rows.append(ReportRow(
                len(rows) + 2, plantilla, period[0], period[1], 1, document, normalize_document(document), code,
                amount, estado, datetime.combine(paid_on, time(14)) if paid_on and estado == "PAGADO" else None))

        for (plantilla, index), own in self.cuotas.items():
            if plantilla in names:
                for item in own:
                    state = ("ANULADO" if item["annulled"]
                             else "PAGADO" if item["paid_on"] and not item["returned"] else item["estado"])
                    add(plantilla, item["period"], self.world.students[index].document_number, item["code"],
                        item["amount"], item["paid_on"], state)
        for plantilla in filler:
            add(plantilla, PERIOD, "NADIE", f"{plantilla}-NADIE", Decimal(100), None, "PENDIENTE")
        return [payment_cuts.ReadFile(f"{name}.xlsx", hashlib.sha256(repr(rows).encode()).hexdigest(), rows)
                for name, rows in sorted(files.items())]

    def mapping(self) -> dict[str, str]:
        return {key: row.concept_code for key, row in payment_mapping.mappings(self.db, [PERIOD])[PERIOD].items()}

    def cut(self, complete: bool, report) -> None:
        everything = {FUND, DES, SIN, CARNET, ROT, EXTRA, OLD, COURSE, INSURANCE}
        names = everything if complete else set(self.random.sample(sorted(everything), 3))
        mapped = self.mapping()
        filler = tuple(n for n in NAMES if plantilla_key(n) in mapped) if complete else (CARNET,)
        files = self.rows(names, filler)
        if not files:
            return
        previewed = payment_cuts.preview(self.db, files, self.world.admin, self.clock.now(), report)
        applied, _ = payment_cuts.confirm(self.db, files, previewed["digest"], self.world.admin, report)
        assert applied["effects"] == previewed["effects"], "the preview differs from what was applied"
        return files, applied

    # ── State and oracles ──

    def requests(self):
        self.db.expire_all()
        return self.db.query(ReenrollmentRequest).order_by(ReenrollmentRequest.id).all()

    def snapshot(self):
        self.db.expire_all()
        return (
            self.db.query(ReenrollmentRequest.id, ReenrollmentRequest.status, ReenrollmentRequest.term_ends_on,
                          ReenrollmentRequest.term_paused, ReenrollmentRequest.released_at,
                          ReenrollmentRequest.observation_reason).order_by(ReenrollmentRequest.id).all(),
            self.db.query(FinancialTicket.id, FinancialTicket.kind, FinancialTicket.status,
                          FinancialTicket.resolved_via).order_by(FinancialTicket.id).all(),
            self.db.query(IntensiveEnrollment.id, IntensiveEnrollment.status).order_by(IntensiveEnrollment.id).all(),
        )

    def stored(self, student):
        return self.db.query(PaymentPortalInstallment).filter(
            PaymentPortalInstallment.documento_normalizado == normalize_document(student.document_number),
            PaymentPortalInstallment.plantilla != COURSE).all()

    def tickets_of(self, request):
        return self.db.query(FinancialTicket).filter_by(reenrollment_request_id=request.id).all()

    @staticmethod
    def in_order(tickets):
        """The tickets with a decision about money, oldest decision first (a correction keeps its place)."""
        def first_taken(t):
            history = t.outcome_history
            return (datetime.fromisoformat(history[0]["at"]) if history else t.resolved_at, t.id)

        return sorted((t for t in tickets if t.payment_outcome), key=first_taken)

    @classmethod
    def decided(cls, tickets, outcome=None) -> set[str]:
        """The payments («code|date») Registro decided about (with ``outcome``: the latest about it says so)."""
        standing = {key: t.payment_outcome for t in cls.in_order(tickets) for key in t.covered_payments or []}
        return {key for key, said in standing.items() if outcome in (None, said)}

    @staticmethod
    def key(cuota) -> str:
        return f"{cuota.codigo_cuota}|{cuota.fecha_pago.isoformat()}"

    def money(self, request) -> set[str]:
        """The «Cuota 1» paid for the request that Registro did not refuse; what is not part of the enrollment is no
        money of it."""
        mapping = self.mapping()
        paid = {self.key(c) for c in self.stored(request.student)
                if (c.anio, c.periodo) == PERIOD and c.numero_cuota == 1 and c.ever_paid
                and mapping.get(plantilla_key(c.plantilla)) != "otro"}
        return paid - self.decided(self.tickets_of(request), "not_usable")

    def closed_plan_tickets(self, request, before=None):
        return [t for t in self.tickets_of(request)
                if t.resolved_via == "registro" and t.kind in ("plan_distinto", "cobro_faltante")
                and (before is None or t.id < before)]

    def accepted_plans(self, request) -> set[str]:
        """The plans not chosen that some ticket Registro closed showed."""
        return {a["concept"] for t in self.closed_plan_tickets(request) for a in t.assigned} & (PLAN_CONCEPTS - EXPECTED)

    def accepted(self, request) -> bool:
        return bool(self.closed_plan_tickets(request))

    def paid_in_time(self, request) -> bool:
        """Everything needed is charged and paid, each plantilla by the last day of the term."""
        cuotas, mapping = self.stored(request.student), self.mapping()
        refused = self.decided(self.tickets_of(request), "not_usable")
        deadline = request.window.ends_on + timedelta(days=request.window.payment_days)
        last = request.term_ends_on
        if last is not None and not request.term_restarted:
            last = min(last, deadline)
        live, standing = {}, set()
        for c in cuotas:
            if (c.anio, c.periodo) != PERIOD:
                continue
            if c.estado_reportado != "ANULADO":
                standing.add(plantilla_key(c.plantilla))
            if c.ever_paid or c.estado_reportado != "ANULADO":
                live.setdefault(plantilla_key(c.plantilla), []).append(c)
        if EXPECTED & PLAN_CONCEPTS <= {mapping.get(k) for k in standing}:  # the wrong plan was annulled for good
            live = {k: own for k, own in live.items()
                    if k in standing or mapping.get(k) not in PLAN_CONCEPTS - EXPECTED}
        found = {mapping.get(k) for k in live}
        missing = EXPECTED - found
        if found & self.accepted_plans(request):
            missing -= PLAN_CONCEPTS
        overdue = any((c.anio, c.periodo) < PERIOD and c.estado_reportado == "VENCIDO" and not c.ever_paid and c.monto
                      for c in cuotas)
        return not missing and not overdue and all(
            any((not c.monto and c.estado_reportado != "ANULADO")
                or (c.ever_paid and self.key(c) not in refused
                    and (last is None or (c.fecha_pago - timedelta(hours=4)).date() <= last)) for c in own)
            for own in live.values())

    def document_allows(self, student) -> bool:
        submission = self.documents.get(student.id)
        status = submission.status if submission is not None else None
        return (status == "aprobado" or student.id in self.recorded
                or (not student.is_foreign and status == "en_revision"))

    def check_sent(self, request):
        mapping = self.mapping()
        assert mapping, "sent with nothing mapped"
        assert self.paid_in_time(request), "sent without a valid payment"
        assert self.document_allows(request.student), "sent without the document"
        found = {mapping.get(plantilla_key(c.plantilla)) for c in self.stored(request.student)
                 if (c.anio, c.periodo) == PERIOD and c.estado_reportado != "ANULADO"}
        assert (found & PLAN_CONCEPTS) - EXPECTED <= self.accepted_plans(request), f"sent on plan {found}"

    def index_of(self, request) -> int:
        return next(i for i, s in enumerate(self.world.students) if s.id == request.student_id)

    def view(self, request):
        index = self.index_of(request)
        return reenrollment.student_view(self.db, self.world.accounts[index])

    def check_waiting(self) -> dict[int, bool]:
        """A waiting request with something unpaid shows an amount above 0 or is under review, and the portal, the
        waiting list and the quote say the same, except that a document hold hides the amount from the student only.
        Returns who is under review."""
        review = {}
        listed = {item["id"]: item for item in reenrollment_waiting.waiting_list(
            self.db, self.world.window.id, None, 1, 100)["items"]}
        for request in self.requests():
            if request.status != "por_pagar":
                continue
            view = self.view(request)
            to_pay = view["to_pay"]
            review[request.id] = view["financial_status"] == "en_revision"
            owed = listed[request.id]["to_pay"]
            if to_pay is None and request.term_paused == "documento":
                # Told not to pay because of the document: Registro still reads what will be owed.
                assert request.student.is_foreign and owed is not None and not owed["complete"], f"waiting list {owed}"
            else:
                assert owed == to_pay, f"waiting list {owed} != {to_pay}"
            if not self.repriced:  # a quote prices what is not charged yet as the period does today
                index = self.index_of(request)
                quoted = reenrollment.quote(self.db, self.world.accounts[index], None, None)
                assert quoted["to_pay"] == to_pay, f"quote {quoted['to_pay']} != {to_pay}"
            if to_pay is None:
                assert review[request.id], "nothing to pay shown and nobody looking at it"
            else:
                assert to_pay["complete"] or to_pay["amount"] > 0, f"unpaid with 0 to pay: {to_pay}"
            if review[request.id]:
                assert "No pagues" in view["financial_message"] and to_pay is None, view["financial_message"]
                assert request.term_ends_on is None and request.term_paused, "under review while the term runs"
        return review

    def check_no_ticket_for_the_mapping(self, last_ticket: int):
        """Paid money in a plantilla without a concept never opens a missing charge for a concept nothing is mapped
        to: the mapping is what is missing (S33)."""
        for ticket in self.db.query(FinancialTicket).filter(
                FinancialTicket.id > last_ticket, FinancialTicket.kind == "cobro_faltante",
                FinancialTicket.reenrollment_request_id.isnot(None)):
            request, mapping = self.db.get(ReenrollmentRequest, ticket.reenrollment_request_id), self.mapping()
            refused = self.decided(self.tickets_of(request), "not_usable")
            own = [c for c in self.stored(request.student) if (c.anio, c.periodo) == PERIOD]
            unplaced = any(c.ever_paid and c.numero_cuota == 1 and self.key(c) not in refused
                           and plantilla_key(c.plantilla) not in mapping for c in own)
            charged = {mapping.get(plantilla_key(c.plantilla)) for c in own
                       if c.ever_paid or c.estado_reportado != "ANULADO"}
            missing = EXPECTED - charged
            assert not unplaced or missing & set(mapping.values()), "a ticket for money that waits for the mapping"

    def check_only_new_differences(self, last_ticket: int):
        """A plan ticket opened after Registro accepted a difference shows something that was not accepted (S38)."""
        for ticket in self.db.query(FinancialTicket).filter(
                FinancialTicket.id > last_ticket, FinancialTicket.kind.in_(("plan_distinto", "cobro_faltante")),
                FinancialTicket.reenrollment_request_id.isnot(None)):
            request = self.db.get(ReenrollmentRequest, ticket.reenrollment_request_id)
            closed = self.closed_plan_tickets(request, before=ticket.id)
            if not closed:
                continue
            expected = {e["concept"] for e in ticket.expected}
            found = {a["concept"] for a in ticket.assigned}
            missing, plans, stand_ins, replaced = set(), set(), {}, set()
            for earlier in closed:
                was = {a["concept"] for a in earlier.assigned}
                gone = {e["concept"] for e in earlier.expected} - was
                missing |= gone
                for plan in (was & PLAN_CONCEPTS) - expected:
                    if gone & PLAN_CONCEPTS:
                        stand_ins[plan] = gone & PLAN_CONCEPTS
                        replaced |= gone & PLAN_CONCEPTS
                    else:
                        plans.add(plan)
            usable = plans | {plan for plan, chosen in stand_ins.items() if not chosen <= found}
            standing = {code for plan, chosen in stand_ins.items() if plan in found for code in chosen}
            missing = (missing - replaced) | standing
            new = ((found & PLAN_CONCEPTS) - expected - usable) | (expected - found - missing)
            assert new, f"a ticket about an accepted difference: {ticket.kind} {sorted(x for x in found if x)}"
            self.seen["new_difference"] += 1

    def check_no_silent_money(self, course_in_cut: bool):
        is_open = lambda tickets: any(t.kind in OUTCOME_KINDS and t.status == "abierto" for t in tickets)  # noqa: E731
        for request in self.requests():
            tickets = self.tickets_of(request)
            kept_out = (request.status == "por_pagar" and not self.document_allows(request.student)
                        and self.clock.day > request.window.ends_on + timedelta(days=request.window.payment_days))
            if request.status == "anulada" or kept_out:
                undecided = self.money(request) - self.decided(tickets)
                assert not undecided or is_open(tickets), f"money without a ticket ({request.status}): {undecided}"
        if not course_in_cut:
            return
        for index, student in enumerate(self.world.students):
            paid = {self.key(c) for c in self.db.query(PaymentPortalInstallment).filter(
                PaymentPortalInstallment.documento_normalizado == normalize_document(student.document_number),
                PaymentPortalInstallment.plantilla == COURSE, PaymentPortalInstallment.ever_paid.is_(True),
                PaymentPortalInstallment.monto > 0)}  # a charge of 0 Bs is no money (S46)
            if not paid:
                continue
            enrollment = self.db.query(IntensiveEnrollment).filter_by(student_id=student.id).one_or_none()
            tickets = [t for t in self.db.query(FinancialTicket).filter_by(student_id=student.id)
                       if t.reenrollment_request_id is None]
            kept_out = (enrollment is not None and enrollment.status == "por_pagar"
                        and self.clock.day > self.world.course.payment_ends_on
                        and self.world.course.status != "cancelled")
            if enrollment is None or enrollment.status == "anulada" or kept_out:
                assert not paid - self.decided(tickets) or is_open(tickets), "course money without enrollment or ticket"

    def check_ways_forward(self):
        """Registro is never stuck: a usable payment can be reopened, a refused one corrected."""
        for request in self.requests():
            tickets = self.tickets_of(request)
            closed = self.in_order(tickets)
            if request.status != "anulada" or not closed:
                continue
            latest = closed[-1]
            if latest.payment_outcome == "not_usable":
                assert financial_tickets.detail(self.db, latest.id)["correctable"], "refused money cannot be corrected"
            elif not any(t.kind == "pago_sin_inscripcion" and t.status == "abierto" for t in tickets):
                step = self.db.begin_nested()
                try:
                    reenrollment_annulment.restore(self.db, request.id, self.world.admin, self.clock.now())
                except HTTPException as exc:
                    assert any(text in exc.detail for text in REOPEN_REFUSALS), f"usable but stuck: {exc.detail}"
                else:
                    self.seen["could_reopen"] += 1
                finally:
                    step.rollback()
                    self.db.expire_all()

    def probe_payment(self):
        """Paying exactly the pending lines sends at the next complete cut, unless a ticket or the document says
        otherwise. Everything is rolled back."""
        candidates = [r.id for r in self.requests() if r.status == "por_pagar"]
        if not candidates:
            return
        self.probe_request(self.random.choice(candidates))

    def probe_request(self, request_id):
        step = self.db.begin_nested()
        kept = {key: [dict(c) for c in own] for key, own in self.cuotas.items()}
        try:
            # First the screen learns everything Finance already charged; without a report date nothing is released.
            if self.cut(True, None) is None:
                return
            self.db.expire_all()
            self.pay_what_is_shown(self.db.get(ReenrollmentRequest, request_id))
        finally:
            step.rollback()
            self.cuotas = kept
            self.db.expire_all()

    def pay_what_is_shown(self, request):
        if request.status != "por_pagar":
            return
        to_pay = self.view(request)["to_pay"]
        mapping = self.mapping()
        last = reenrollment_progress.last_payment_day(request)
        if (to_pay is None or to_pay["complete"] or not EXPECTED <= set(mapping.values())
                or (last is not None and last < self.clock.day)):
            return
        index = next(i for i, s in enumerate(self.world.students) if s.id == request.student_id)
        charged = {name: mapping.get(plantilla_key(name)) for (name, who), own in self.cuotas.items()
                   if who == index and name != COURSE
                   and any(c["period"] == PERIOD and (not c["annulled"] or c["paid_on"]) for c in own)}
        refused = self.decided(self.tickets_of(request), "not_usable")

        def pay(name, period=PERIOD):
            own = self.cuotas.get((name, index), [])
            last = own[-1] if own else None
            stale = bool(last) and bool(last["paid_on"]) and (
                f"{last['code']}|{datetime.combine(last['paid_on'], time(14)).isoformat()}" in refused)
            if stale and not last["annulled"] and self.clock.day <= last["paid_on"]:
                stale, last = True, None
            if stale and last is not None and not last["annulled"]:
                last["returned"] = True
                self.pay_again(last)
                return
            item = self.cuota(index, name, False, period, new=stale)
            item["paid_on"], item["returned"] = self.clock.day, False

        for line in to_pay["lines"]:
            if line["state"] != "pending":
                continue
            concept = LINES.get(line["label"])
            if "vencida" in line["label"]:
                pay(OLD, (2026, 2))
            elif concept is None:
                pay(line["label"])
            else:
                names = [n for n, c in charged.items() if c == concept]
                if not names and concept in PLAN_CONCEPTS:
                    names = [n for n, c in charged.items() if c in self.accepted_plans(request)]
                for name in names or [next(n for n in NAMES if mapping.get(plantilla_key(n)) == concept)]:
                    pay(name)
        self.cut(True, self.clock.day)
        self.db.expire_all()
        sent = self.db.get(ReenrollmentRequest, request.id).status == "pendiente"
        excused = (any(t.status == "abierto" for t in self.tickets_of(request))
                   or not self.document_allows(request.student))
        assert sent or excused, f"paid the pending lines and not sent: {to_pay['lines']}"
        self.seen["probe_sent" if sent else "probe_excused"] += 1

    def check_release(self, request, decided: bool):
        """Nobody with a payment or a ticket loses the seat without a decision of Registro (S48), «Otro cobro» payments
        included (S55); the system never releases who was told not to pay or paid everything in time."""
        if decided:
            self.seen["released_by_registro"] += 1
            return
        self.seen["released"] += 1
        assert not self.tickets_of(request), "released by itself with a ticket"
        paid = [c for c in self.stored(request.student) if (c.anio, c.periodo) == PERIOD and c.ever_paid]
        assert not paid, "released by itself with a payment"
        assert not self.paid_in_time(request), "released with everything paid in time"

    def check_always(self):
        held = {r.id: r.status for r in self.requests()}  # an expired term waiting for Registro keeps its seat
        for ticket in self.db.query(FinancialTicket).filter_by(kind=EXPIRED_TERM, status="abierto"):
            assert held[ticket.reenrollment_request_id] == "por_pagar", "an expired term without its seat"
        taken = reenrollment._taken(self.db, [g.id for g in self.world.groups])
        for group in self.world.groups:
            assert taken.get(group.id, 0) <= group.expected_size, "over capacity"
        repeated = (self.db.query(func.count()).select_from(FinancialTicket)
                    .filter(FinancialTicket.status == "abierto")
                    .group_by(FinancialTicket.student_id, FinancialTicket.reenrollment_request_id,
                              FinancialTicket.intensive_enrollment_id, FinancialTicket.intensive_course_id,
                              FinancialTicket.kind)
                    .having(func.count() > 1).first())
        assert repeated is None, "two open tickets of one source and kind"

    # ── Actions ──

    def student(self) -> int:
        return self.random.randrange(3) if self.who is None else self.who

    def request_of(self, index):
        return self.db.query(ReenrollmentRequest).filter_by(student_id=self.world.students[index].id).one_or_none()

    def act_choose(self):
        index = self.student()
        reenrollment.submit(self.db, self.world.accounts[index], self.random.choice(self.world.groups).id)

    act_pick = act_choose

    def act_subscribe(self):
        """Finance assigns the plantillas the student is expected to pay."""
        for name in (FUND, CARNET):
            self.cuota(self.student(), name, False)

    def act_upload(self):
        self.act_document()

    def act_approved_upload(self):
        self.act_document("aprobado")

    def act_full_cut(self):
        self.cut(True, self.clock.day)

    def act_expire(self):
        """The day after the longest seat term."""
        self.clock.day += timedelta(days=4)

    def act_cancel(self):
        reenrollment.cancel(self.db, self.world.accounts[self.student()])

    def act_pay_choice(self):
        index = self.student()
        for name in (FUND, CARNET):
            self.cuota(index, name, True)

    def act_pay_part(self):
        """Only the carnet: money that does not fix the choice."""
        self.cuota(self.student(), FUND, False)
        self.cuota(self.student(), CARNET, True)

    def act_finance(self):
        index = self.student()
        name = self.random.choice((FUND, DES, SIN, CARNET, ROT, EXTRA, INSURANCE, COURSE, COURSE))
        self.cuota(index, name, self.random.random() < 0.6)

    def paid_items(self, returned: bool):
        index = self.student()
        return [own[-1] for (name, who), own in self.cuotas.items()
                if who == index and own[-1]["paid_on"] and not own[-1]["annulled"] and own[-1]["returned"] == returned]

    def act_finance_returns(self):
        """A paid cuota is reported unpaid again (refunded, for example)."""
        found = self.paid_items(returned=False)
        if found:
            self.random.choice(found)["returned"] = True

    def act_finance_collects_again(self):
        found = self.paid_items(returned=True)
        if found:
            self.pay_again(self.random.choice(found))

    def act_finance_annuls(self):
        index = self.student()
        standing = [own[-1] for (name, who), own in self.cuotas.items()
                    if who == index and name != COURSE and not own[-1]["annulled"]]
        if standing:
            self.random.choice(standing)["annulled"] = True

    def act_old_debt(self):
        self.cuota(self.student(), OLD, self.random.random() < 0.4, period=(2026, 2))

    def act_document(self, status=None):
        index = self.student()
        student = self.world.students[index]
        status = status or self.random.choice(("en_revision", "aprobado", "aprobado", "rechazado"))
        submission = self.documents.get(student.id)
        if submission is None:
            make = _migratory if student.is_foreign else _cedula
            submission = self.documents[student.id] = make(self.db, student, status)
        submission.status = status
        self.db.flush()
        now = self.clock.now()
        reenrollment_progress.after_document_change(self.db, student.id, now)
        if status == "aprobado":
            intensive_progress.on_document_approved(self.db, student.id, now)

    def act_record_by_hand(self):
        student = self.world.students[2]
        migration_documents.save_document(
            self.db, student.id, self.world.visa.id, None, None, self.world.admin)
        self.recorded.add(student.id)
        enrollment_progress.after_document_decision(self.db, student.id, self.clock.now())

    def act_cut(self):
        report = self.clock.day if self.random.random() < 0.85 else None
        done = self.cut(self.random.random() < 0.8, report)
        if done is None:
            return
        files, applied = done
        before = self.snapshot()
        again = payment_cuts.preview(self.db, files, self.world.admin, self.clock.now(), report)
        assert not any(again["effects"].values()), f"a repeated cut has effects: {again['effects']}"
        payment_cuts.confirm(self.db, files, again["digest"], self.world.admin, report)
        assert self.snapshot() == before, "a repeated cut changes something"
        if any(p["is_complete"] for p in applied["periods"]):
            self.seen["complete_cut"] += 1
            self.check_no_silent_money(any(f.rows[0].plantilla == COURSE for f in files))

    def act_clock(self):
        self.clock.day = min(self.clock.day + timedelta(days=self.random.choice((1, 1, 2, 4))), date(2026, 12, 31))

    def act_annul(self):
        request = self.request_of(self.student())
        if request is not None:
            reenrollment_annulment.annul(self.db, request.id, self.world.admin, "Lo pidió", self.clock.now())

    def act_reopen(self):
        request = self.request_of(self.student())
        if request is not None:
            reenrollment_annulment.restore(self.db, request.id, self.world.admin, self.clock.now())
            self.seen["reopened"] += 1

    def act_observe(self):
        request = self.request_of(self.student())
        if request is not None:
            reenrollment.handle(self.db, request, self.world.admin, "observada", "cambio_materias", "Cambia")

    def decide(self, ticket_id: int, apply) -> None:
        """What the router does around a decision on a ticket."""
        now = self.clock.now()
        reenrollment_progress.lock_ticket_request(self.db, ticket_id)
        intensive_progress.lock_ticket_enrollment(self.db, ticket_id)
        ticket = apply(now)
        reenrollment_progress.after_ticket_resolved(self.db, ticket, self.world.admin, now)
        intensive_progress.after_ticket_resolved(self.db, ticket, self.world.admin, now)

    def act_extend(self):
        self.act_resolve(EXPIRED_TERM, "extend")

    def act_release(self):
        self.act_resolve(EXPIRED_TERM, "release")

    def act_resolve(self, kind=None, decided=None):
        query = self.db.query(FinancialTicket.id).filter_by(status="abierto", **({"kind": kind} if kind else {}))
        open_ids = [row for (row,) in query.order_by(FinancialTicket.id)]
        if not open_ids:
            return
        ticket_id = self.random.choice(open_ids)
        ticket = self.db.get(FinancialTicket, ticket_id)
        money, decision, last_day = ticket.kind in MONEY_KINDS, None, None
        if ticket.kind == EXPIRED_TERM:
            decision = decided or self.random.choice(("release", "extend"))
            money = decision == "release" and bool(financial_tickets.paid_payments(self.db, ticket))
            if decision == "extend":
                last_day = self.clock.day + timedelta(days=self.random.choice((0, 1, 3, 8)))
        payment = self.random.choice(("usable", "not_usable")) if money else None
        seen = financial_tickets.detail(self.db, ticket_id)["seen"]  # what Registro reads before deciding
        self.decide(ticket_id, lambda now: financial_tickets.resolve_by_registro(
            self.db, ticket_id, self.world.admin, "Se revisó", now, payment, decision, last_day, seen))
        self.seen[f"resolved_{decision or payment}"] += 1

    def act_correct(self):
        closed = [row for (row,) in self.db.query(FinancialTicket.id)
                  .filter(FinancialTicket.payment_outcome.isnot(None)).order_by(FinancialTicket.id)]
        if not closed:
            return
        ticket_id = self.random.choice(closed)
        payment = "usable" if self.db.get(FinancialTicket, ticket_id).payment_outcome == "not_usable" else "not_usable"
        self.decide(ticket_id, lambda now: financial_tickets.correct_payment(
            self.db, ticket_id, self.world.admin, "Se corrigió", payment, now))
        self.seen["corrected"] += 1

    def act_mapping(self):
        name = self.random.choice((SIN, SIN, FUND, DES, CARNET, ROT, INSURANCE, EXTRA))
        current = self.mapping().get(plantilla_key(name))
        right, wrong = NAMES.get(name), MISTAKES.get(name)
        concept = self.random.choice([c for c in (right, right, wrong, None) if c != current] or [None])
        self.save_mapping(name, concept)

    def act_map_insurance(self):
        self.save_mapping(INSURANCE, "otro")

    def act_unmap_insurance(self):
        self.save_mapping(INSURANCE, None)

    def act_pay_insurance(self):
        self.cuota(self.student(), INSURANCE, True)

    def note_kept_by_otro(self):
        """The run reaches a seat that only «Otro cobro» money keeps (S55)."""
        mapping = self.mapping()
        for request in self.requests():
            if any(t.kind == EXPIRED_TERM and t.status == "abierto" for t in self.tickets_of(request)):
                paid = [c for c in self.stored(request.student) if (c.anio, c.periodo) == PERIOD and c.ever_paid]
                if paid and all(mapping.get(plantilla_key(c.plantilla)) == "otro" for c in paid):
                    self.seen["kept_by_otro"] += 1

    def save_mapping(self, name, concept):
        tickets = self.db.query(func.count(FinancialTicket.id)).scalar()
        told = self.told()
        payment_mapping.save(self.db, PERIOD, name, concept, self.world.admin)
        reenrollment_progress.after_mapping_change(self.db, PERIOD, name, self.clock.now())  # as the router does
        assert self.db.query(func.count(FinancialTicket.id)).scalar() == tickets, "a mapping change opened a ticket"
        assert self.told() == told, "a mapping change told a student to stop"
        self.seen["mapping_changes"] += 1

    def told(self) -> int:
        """Notices that stop or take something from a student."""
        return self.db.query(func.count(StudentNotification.id)).filter(StudentNotification.notification_type.in_(
            ("reenrollment_plan_review", "reenrollment_payment_review", "reenrollment_seat_released"))).scalar()

    def act_price(self):
        code = self.random.choice(("beca_fundador", "carnet_universitario"))
        payment_concepts.update(
            self.db, PERIOD, code, amount=Decimal(self.random.choice((250, 825, 900))), cuotas=None, active=None,
            applies_to=None)
        self.repriced = True

    def act_enroll(self):
        intensive_courses.enroll(self.db, self.world.accounts[self.student()], self.world.course.id)

    def act_leave_course(self):
        intensive_courses.cancel(self.db, self.world.accounts[self.student()], self.world.course.id)

    def enrollment_of(self, index):
        return self.db.query(IntensiveEnrollment).filter_by(student_id=self.world.students[index].id).one_or_none()

    def act_annul_enrollment(self):
        enrollment = self.enrollment_of(self.student())
        if enrollment is not None:
            intensive_courses.annul_request(self.db, enrollment.id, self.world.admin, "Lo pidió")

    def act_reopen_enrollment(self):
        enrollment = self.enrollment_of(self.student())
        if enrollment is not None:
            intensive_courses.restore(self.db, enrollment.id, self.world.admin)

    def act_close_course(self):
        intensive_courses.close_course(
            self.db, self.world.course.id, self.world.admin, self.random.choice(("confirm", "confirm", "not_open")))

    ACTIONS = {
        "choose": 16, "cancel": 3, "pay_choice": 9, "finance": 14, "old_debt": 2, "document": 14, "cut": 18,
        "clock": 15, "annul": 4, "reopen": 6, "observe": 3, "resolve": 14, "mapping": 2, "enroll": 5,
        "leave_course": 1, "annul_enrollment": 2, "reopen_enrollment": 3, "close_course": 1, "finance_annuls": 5,
        "price": 1, "correct": 7, "record_by_hand": 1, "finance_returns": 8, "finance_collects_again": 9,
        "map_insurance": 1, "pay_insurance": 2,
    }

    def play(self):
        self.repriced = False
        if self.random.random() < 0.5:
            payment_mapping.save(self.db, PERIOD, SIN, "sin_beca", self.world.admin)
        if self.random.random() < 0.5:
            payment_mapping.save(self.db, PERIOD, INSURANCE, "otro", self.world.admin)
        if self.random.random() < 0.1 and self.seed not in SCRIPTS:  # the launch: nothing mapped yet
            for name in (FUND, DES, CARNET, ROT):
                payment_mapping.save(self.db, PERIOD, name, None, self.world.admin)
        events = 0
        # Most histories start with documents on file and a choice or two, so that they reach payments and releases.
        opening = [(name, index) for index in range(3) if self.random.random() < 0.8
                   for name in ("subscribe", "upload", "pick")[self.random.random() < 0.3:]]
        opening = [(name, 0) for name in SCRIPTS.get(self.seed, ())] + opening
        if self.seed not in SCRIPTS and self.random.random() < 0.4:
            index = self.random.randrange(3)
            start = ("subscribe", "approved_upload", "pick", *self.random.choice(FOLLOW_UPS))
            opening = [(name, index) for name in start] + opening
        waiting = self.check_waiting()
        for turn in range(len(opening) + STEPS):
            name, self.who = (opening[turn] if turn < len(opening)
                              else (self.random.choices(list(self.ACTIONS), weights=self.ACTIONS.values())[0], None))
            self.trace.append(f"{self.clock.day.day}:{name}")
            released = {r.id: r.released_at for r in self.requests()}
            last_ticket = self.db.query(func.max(FinancialTicket.id)).scalar() or 0
            step = self.db.begin_nested()
            try:
                getattr(self, f"act_{name}")()
                self.db.flush()
                step.commit()
            except HTTPException:
                step.rollback()
                self.seen["refused"] += 1
                continue
            for request in self.requests():
                if request.released_at and released.get(request.id) != request.released_at:
                    if request.handled_by is None:
                        assert not waiting.get(request.id), "released while told not to pay"
                    self.check_release(request, request.handled_by is not None)
                    if request.handled_by is not None:
                        assert name in ("resolve", "release"), f"a release of Registro without a decision: {name}"
            sent = (self.db.query(ReenrollmentRequestEvent.request_id)
                    .filter_by(kind="payment_validated").order_by(ReenrollmentRequestEvent.id).offset(events).all())
            events += len(sent)
            for (request_id,) in sent:
                self.seen["sent"] += 1
                self.check_sent(self.db.get(ReenrollmentRequest, request_id))
            self.check_always()
            self.note_kept_by_otro()
            self.check_no_ticket_for_the_mapping(last_ticket)
            self.check_only_new_differences(last_ticket)
            waiting = self.check_waiting()
            if self.random.random() < 0.12:
                self.probe_payment()
                self.check_ways_forward()


def test_random_histories_keep_the_money_seat_and_sending_rules(client, db_session, clock):
    world = World(db_session, clock)
    db_session.flush()
    seen: Counter = Counter()
    failures: list[str] = []
    for seed in range(FIRST, FIRST + SEQUENCES):
        outer = db_session.begin_nested()
        run = Run(world, seed, seen)
        try:
            run.play()
        except Exception as exc:  # every failing seed of a wide run is reported, not only the first
            failures.append(f"seed {seed}: {type(exc).__name__}: {exc}\n{' '.join(run.trace)}")
        finally:
            outer.rollback()
            db_session.expire_all()
    print(f"\n{SEQUENCES} sequences from {FIRST} on {db_session.get_bind().dialect.name}: {dict(sorted(seen.items()))}")
    assert not failures, f"{len(failures)} failing seeds\n" + "\n".join(failures)
    if SEQUENCES >= 8 and FIRST == 0:  # the run reaches what it is meant to check
        for key in ("sent", "released", "complete_cut", "reopened", "probe_sent", "resolved_extend",
                    "released_by_registro"):
            assert seen[key], key
        if SEQUENCES >= 9:
            assert seen["kept_by_otro"], "no seat was kept by «Otro cobro» money alone"
        assert seen["resolved_usable"] + seen["resolved_not_usable"], "no money ticket was closed"
