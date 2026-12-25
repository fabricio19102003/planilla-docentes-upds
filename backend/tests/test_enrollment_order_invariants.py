"""Random histories of choices, payments, cuts, documents and staff decisions, checked after every step
(enrollment-order S16-S31). Deterministic: a failure names its seed.

``ENROLLMENT_INVARIANT_SEQUENCES`` and ``ENROLLMENT_INVARIANT_FIRST`` widen the run; the default fits the suite.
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
from app.models.financial_tickets import MONEY_KINDS, FinancialTicket
from app.models.intensive_courses import IntensiveCourse, IntensiveEnrollment
from app.models.payment_portal import PaymentPortalInstallment
from app.models.student_portal import ReenrollmentRequest, ReenrollmentRequestEvent, StudentAccount
from app.models.teacher import Teacher
from app.models.user import User
from app.services import (
    financial_tickets, intensive_courses, intensive_pricing, intensive_progress, intensive_tickets, payment_cuts,
    payment_mapping, reenrollment, reenrollment_annulment, reenrollment_progress,
)
from app.services.payment_portal_report import ReportRow, normalize_document, plantilla_key
from tests.test_reenrollment_api import _cedula, _group, _migratory, _ready
from tests.test_reenrollment_eligibility import I_2026, _load

SEQUENCES = int(os.environ.get("ENROLLMENT_INVARIANT_SEQUENCES", "20"))
FIRST = int(os.environ.get("ENROLLMENT_INVARIANT_FIRST", "0"))
STEPS = 24
PERIOD = (2027, 1)
FUND, DES, SIN, CARNET, ROT = "MED Beca Fundador", "MED Beca DESAFIO", "MED SIN BECA", "MED CARNET", "MEDICINAROT"
EXTRA, OLD, COURSE = "MED EXTRA", "MED ANTERIOR", "VERANO MED"
MAPPED = {FUND: "beca_fundador", DES: "beca_desafio", CARNET: "carnet_universitario", ROT: "rotacion"}
EXPECTED = {"beca_fundador", "carnet_universitario"}  # every student keeps a Beca Fundador
PLAN_CONCEPTS = {"beca_fundador", "beca_desafio", "sin_beca"}
FIRST_DAY = date(2026, 12, 2)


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


class Run:
    """One random history over the world."""

    def __init__(self, world: World, seed: int, seen: Counter):
        self.world, self.db, self.clock, self.seed, self.seen = world, world.db, world.clock, seed, seen
        self.random = random.Random(seed)
        self.cuotas: dict[str, dict] = {}
        self.documents: dict[int, object] = {}
        self.numbers = itertools.count(1)
        self.trace: list[str] = []
        self.clock.day = FIRST_DAY

    # ── Finance ──

    def cuota(self, index: int, plantilla: str, paid: bool, period=PERIOD):
        key = f"{plantilla}-{index}"
        found = self.cuotas.get(key)
        if found is None:
            found = self.cuotas[key] = {
                "code": key, "plantilla": plantilla, "period": period, "student": index, "paid_on": None,
                "estado": "VENCIDO" if period != PERIOD else "PENDIENTE"}
        if paid and found["paid_on"] is None:  # a payment is never reverted
            found["paid_on"] = self.clock.day - timedelta(days=self.random.choice((0, 0, 0, 1, 2)))
        return found

    def rows(self, names: set[str], filler: tuple[str, ...]) -> list:
        files: dict[str, list[ReportRow]] = {}

        def add(plantilla, period, document, code, paid_on, estado):
            rows = files.setdefault(plantilla, [])
            rows.append(ReportRow(
                len(rows) + 2, plantilla, period[0], period[1], 1, document, normalize_document(document), code,
                Decimal("100.00"), "PAGADO" if paid_on else estado,
                datetime.combine(paid_on, time(14)) if paid_on else None))

        for item in self.cuotas.values():
            if item["plantilla"] in names:
                add(item["plantilla"], item["period"], self.world.students[item["student"]].document_number,
                    item["code"], item["paid_on"], item["estado"])
        for plantilla in filler:
            add(plantilla, PERIOD, "NADIE", f"{plantilla}-NADIE", None, "PENDIENTE")
        return [payment_cuts.ReadFile(f"{name}.xlsx", hashlib.sha256(repr(rows).encode()).hexdigest(), rows)
                for name, rows in sorted(files.items())]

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

    def money(self, student) -> bool:
        return any((c.anio, c.periodo) == PERIOD and c.numero_cuota == 1 and c.ever_paid for c in self.stored(student))

    def paid_in_time(self, request) -> bool:
        """Everything needed is paid, each «Cuota 1» by the last day of the term."""
        cuotas = self.stored(request.student)
        deadline = request.window.ends_on + timedelta(days=request.window.payment_days)
        last = request.term_ends_on
        if last is not None and not request.term_restarted:
            last = min(last, deadline)
        live = [c for c in cuotas if (c.anio, c.periodo) == PERIOD]
        overdue = any((c.anio, c.periodo) < PERIOD and c.estado_reportado == "VENCIDO" and not c.ever_paid
                      for c in cuotas)
        return bool(live) and not overdue and all(
            c.ever_paid and (last is None or (c.fecha_pago - timedelta(hours=4)).date() <= last) for c in live)

    def document_allows(self, student) -> bool:
        submission = self.documents.get(student.id)
        status = submission.status if submission is not None else None
        return status == "aprobado" or (not student.is_foreign and status == "en_revision")

    def tickets_of(self, request):
        return self.db.query(FinancialTicket).filter_by(reenrollment_request_id=request.id).all()

    def check_sent(self, request):
        mapping = {key: row.concept_code for key, row in payment_mapping.mappings(self.db, [PERIOD])[PERIOD].items()}
        assert mapping, "sent with nothing mapped"
        assert self.paid_in_time(request), "sent without a valid payment"
        assert self.document_allows(request.student), "sent without the document"
        found = {mapping.get(plantilla_key(c.plantilla)) for c in self.stored(request.student)
                 if (c.anio, c.periodo) == PERIOD}
        accepted = any(t.resolved_via == "registro" and t.kind in ("plan_distinto", "cobro_faltante")
                       for t in self.tickets_of(request))
        assert accepted or (EXPECTED <= found and not (found & PLAN_CONCEPTS) - EXPECTED), f"sent on plan {found}"
        assert not any(t.payment_outcome == "not_usable" for t in self.tickets_of(request)), "sent with refused money"

    def check_no_silent_money(self, course_in_cut: bool):
        held = lambda t: t.kind in MONEY_KINDS and (t.status == "abierto" or t.resolved_via == "registro")  # noqa: E731
        for request in self.requests():
            if not self.money(request.student):
                continue
            tickets = self.tickets_of(request)
            if request.status == "anulada":
                if request.released_at:
                    tickets = [t for t in tickets if t.opened_at >= request.released_at]
                    assert any(t.kind in MONEY_KINDS for t in tickets), "released money without a ticket"
                else:
                    assert any(map(held, tickets)), "annulled money without a ticket"
            elif (request.status == "por_pagar" and not self.document_allows(request.student)
                  and self.clock.day > request.window.ends_on + timedelta(days=request.window.payment_days)):
                assert any(map(held, tickets)), "money kept out by the document without a ticket"
        if not course_in_cut:
            return
        for index, student in enumerate(self.world.students):
            if not (self.cuotas.get(f"{COURSE}-{index}") or {}).get("paid_on"):
                continue
            enrollment = self.db.query(IntensiveEnrollment).filter_by(student_id=student.id).one_or_none()
            tickets = [t for t in self.db.query(FinancialTicket).filter_by(student_id=student.id)
                       if t.reenrollment_request_id is None and held(t)]
            if enrollment is None or enrollment.status == "anulada":
                assert tickets, "course money without a live enrollment or a ticket"
            elif (enrollment.status == "por_pagar" and self.clock.day > self.world.course.payment_ends_on
                  and self.world.course.status != "cancelled"):
                assert tickets, "course money kept out without a ticket"

    def check_always(self):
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

    def act_cancel(self):
        reenrollment.cancel(self.db, self.world.accounts[self.student()])

    def act_pay_choice(self):
        index = self.student()
        for name in (FUND, CARNET):
            self.cuota(index, name, True)

    def act_finance(self):
        index, name = self.student(), self.random.choice((FUND, DES, SIN, CARNET, ROT, EXTRA, COURSE, COURSE))
        self.cuota(index, name, self.random.random() < 0.6)

    def act_old_debt(self):
        self.cuota(self.student(), OLD, self.random.random() < 0.4, period=(2026, 2))

    def act_document(self):
        index = self.student()
        student = self.world.students[index]
        status = self.random.choice(("en_revision", "aprobado", "aprobado", "rechazado"))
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

    def act_cut(self):
        complete = self.random.random() < 0.8
        everything = {FUND, DES, SIN, CARNET, ROT, EXTRA, OLD, COURSE}
        names = everything if complete else set(self.random.sample(sorted(everything), 3))
        filler = tuple({FUND, DES, CARNET, ROT} | ({SIN} if self.sin_mapped else set())) if complete else (CARNET,)
        files = self.rows(names, filler)
        report = self.clock.day if self.random.random() < 0.85 else None
        previewed = payment_cuts.preview(self.db, files, self.world.admin, self.clock.now(), report)
        applied, _ = payment_cuts.confirm(self.db, files, previewed["digest"], self.world.admin, report)
        assert applied["effects"] == previewed["effects"], "the preview differs from what was applied"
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

    def act_resolve(self):
        open_ids = [row for (row,) in self.db.query(FinancialTicket.id).filter_by(status="abierto")
                    .order_by(FinancialTicket.id)]
        if not open_ids:
            return
        ticket_id, now = self.random.choice(open_ids), self.clock.now()
        money = self.db.get(FinancialTicket, ticket_id).kind in MONEY_KINDS
        payment = self.random.choice(("usable", "not_usable")) if money else None
        reenrollment_progress.lock_ticket_request(self.db, ticket_id)
        intensive_progress.lock_ticket_enrollment(self.db, ticket_id)
        ticket = financial_tickets.resolve_by_registro(
            self.db, ticket_id, self.world.admin, "Se revisó", now, payment)
        reenrollment_progress.after_ticket_resolved(self.db, ticket, self.world.admin, now)
        intensive_progress.after_ticket_resolved(self.db, ticket, self.world.admin, now)
        self.seen[f"resolved_{payment}"] += 1

    def act_mapping(self):
        self.sin_mapped = not self.sin_mapped
        payment_mapping.save(self.db, PERIOD, SIN, "sin_beca" if self.sin_mapped else None, self.world.admin)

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
        "clock": 15, "annul": 4, "reopen": 6, "observe": 3, "resolve": 9, "mapping": 1, "enroll": 5,
        "leave_course": 1, "annul_enrollment": 2, "reopen_enrollment": 3, "close_course": 1,
    }

    def play(self):
        self.sin_mapped = self.random.random() < 0.5
        if self.sin_mapped:
            payment_mapping.save(self.db, PERIOD, SIN, "sin_beca", self.world.admin)
        events = 0
        # Most histories start with documents on file and a choice or two, so that they reach payments and releases.
        opening = [(name, index) for index in range(3) if self.random.random() < 0.8
                   for name in ("subscribe", "upload", "pick")[self.random.random() < 0.3:]]
        for turn in range(len(opening) + STEPS):
            name, self.who = (opening[turn] if turn < len(opening)
                              else (self.random.choices(list(self.ACTIONS), weights=self.ACTIONS.values())[0], None))
            self.trace.append(f"{self.clock.day.day}:{name}")
            released = {r.id: r.released_at for r in self.requests()}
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
                    self.seen["released"] += 1
                    assert not self.paid_in_time(request), "released with everything paid in time"
            sent = (self.db.query(ReenrollmentRequestEvent.request_id)
                    .filter_by(kind="payment_validated").order_by(ReenrollmentRequestEvent.id).offset(events).all())
            events += len(sent)
            for (request_id,) in sent:
                self.seen["sent"] += 1
                self.check_sent(self.db.get(ReenrollmentRequest, request_id))
            self.check_always()


def test_random_histories_keep_the_money_seat_and_sending_rules(client, db_session, clock):
    world = World(db_session, clock)
    db_session.flush()
    seen: Counter = Counter()
    for seed in range(FIRST, FIRST + SEQUENCES):
        outer = db_session.begin_nested()
        run = Run(world, seed, seen)
        try:
            run.play()
        except Exception as exc:
            raise AssertionError(f"seed {seed}: {exc}\n{' '.join(run.trace)}") from exc
        finally:
            outer.rollback()
            db_session.expire_all()
    print(f"\n{SEQUENCES} sequences from {FIRST}: {dict(sorted(seen.items()))}")
    if SEQUENCES >= 20:  # the run reaches what it is meant to check
        for key in ("sent", "released", "complete_cut", "reopened"):
            assert seen[key], key
        assert seen["resolved_usable"] + seen["resolved_not_usable"], "no money ticket was closed"
