"""PostgreSQL: the choose → pay → send flow under concurrency, its migration and a large cut (enrollment-order S21).

Needs ``REENROLLMENT_TEST_POSTGRES_URL`` pointing at a throwaway database with «test» in its name.
"""
from __future__ import annotations

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from fastapi import HTTPException
from sqlalchemy.orm import sessionmaker

from app.config import settings
from app.models.academic_management import AcademicGroup, AcademicSubject
from app.models.academic_records import CurriculumPlan, Student
from app.models.financial_tickets import FinancialTicket
from app.models.intensive_courses import IntensiveCourse, IntensiveEnrollment
from app.models.migration_documents import StudentMigrationSubmission
from app.models.push_notifications import StudentNotification
from app.models.student_portal import (
    ReenrollmentRequest, ReenrollmentRequestEvent, ReenrollmentWindow, StudentAccount,
)
from app.models.teacher import Teacher
from app.models.user import User
from app.services import (
    financial_tickets, intensive_courses, intensive_pricing, intensive_progress, migration_submissions,
    notification_scheduler, payment_concepts, payment_cuts, payment_mapping, reenrollment, reenrollment_annulment, reenrollment_progress,
)
from tests import test_reenrollment_payment_flow_migration as flow_migration
from tests.payments_support import row, xlsx
from tests.test_reenrollment_api import _migratory, _ready
from tests.test_reenrollment_postgres import _engine, _seed

FUND, CARNET, DES = "MED Beca Fundador", "MED CARNET", "MED Beca DESAFIO"
PERIOD = (2027, 1)


@pytest.fixture
def database(monkeypatch):
    engine = _engine(monkeypatch)
    yield engine
    engine.dispose()


def _setup(engine):
    """Two students, one group of one place, the window of 2027/1 with its plantillas mapped and an admin."""
    Session = sessionmaker(bind=engine, autoflush=False)
    group_id, account_ids = _seed(Session)
    with Session.begin() as db:
        staff = User(ci="FLOW-STAFF", full_name="Registro", role="admin", is_active=True, password_hash="x")
        db.add(staff)
        window = db.query(ReenrollmentWindow).one()
        window.payment_year, window.payment_period = PERIOD
        payment_concepts.for_period(db, PERIOD)
        db.flush()
        for plantilla, concept in ((FUND, "beca_fundador"), (CARNET, "carnet_universitario")):
            payment_mapping.save(db, PERIOD, plantilla, concept, staff)
        other = db.query(AcademicGroup).one()
        second = AcademicGroup(program_id=other.program_id, academic_period="I/2027", semester=3, shift="N",
                               code="N-01", expected_size=1)
        db.add(second)
        db.flush()
        _ready(db, second)
        return Session, group_id, second.id, account_ids, staff.id


def _cut_files(db, account_id, *, paid=False, plantillas=(FUND, CARNET)):
    document = db.get(StudentAccount, account_id).student.document_number
    estado = "PAGADO" if paid else "PENDIENTE"
    paid_at = f"{reenrollment.bolivia_today():%d/%m/%Y} 10:00:00 a. m." if paid else None
    files = [(f"{name}.xlsx", xlsx([row(plantilla=name, document=document, code=f"{name}-{account_id}",
                                        estado=estado, paid_at=paid_at)])) for name in plantillas]
    if CARNET not in plantillas:
        files.append(("carnet.xlsx", xlsx([row(plantilla=CARNET, document="NADIE", code="CARNET-NADIE")])))
    if FUND not in plantillas:
        files.append(("fund.xlsx", xlsx([row(plantilla=FUND, document="NADIE", code="FUND-NADIE")])))
    return payment_cuts.read_files(files)


def _confirm(db, files, staff_id):
    staff, exported = db.get(User, staff_id), reenrollment.bolivia_today()  # a release needs the report's date
    previewed = payment_cuts.preview(db, files, staff, datetime.utcnow(), exported)
    return payment_cuts.confirm(db, files, previewed["digest"], staff, exported)[0]


def _expire(Session, request_id):
    with Session.begin() as db:
        request = db.get(ReenrollmentRequest, request_id)
        request.term_ends_on = reenrollment.bolivia_today() - timedelta(days=2)


def _choose(Session, account_id, group_id):
    with Session.begin() as db:
        return reenrollment.submit(db, db.get(StudentAccount, account_id), group_id).id


def _both(first, second):
    """``first`` does its work and holds its transaction open while ``second`` runs into the same rows."""
    started = threading.Event()

    def holder(Session):
        with Session.begin() as db:
            result = first(db)
            db.flush()
            started.set()
            time.sleep(1.5)
            return result

    def waiter(Session):
        assert started.wait(20)
        with Session.begin() as db:
            return second(db)

    def run(Session):
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(holder, Session), pool.submit(waiter, Session)]
            return [future.result(timeout=60) for future in futures]

    return run


def _events(db, request_id):
    return [e.kind for e in db.query(ReenrollmentRequestEvent).filter_by(request_id=request_id)
            .order_by(ReenrollmentRequestEvent.id)]


def test_a_choice_made_while_a_cut_releases_the_seat_starts_over(database):
    Session, first_group, second_group, accounts, staff_id = _setup(database)
    request_id = _choose(Session, accounts[0], first_group)
    _expire(Session, request_id)

    _both(
        lambda db: _confirm(db, _cut_files(db, accounts[0]), staff_id),
        lambda db: reenrollment.submit(db, db.get(StudentAccount, accounts[0]), second_group).id,
    )(Session)

    with Session() as db:
        request = db.get(ReenrollmentRequest, request_id)
        assert (request.status, request.main_group_id, request.released_at) == ("por_pagar", second_group, None)
        assert request.term_ends_on == reenrollment.bolivia_today() + timedelta(days=3)  # a new term
        assert _events(db, request_id) == ["chosen", "expired", "chosen"]


def test_a_cut_that_waits_for_a_choice_still_releases_the_expired_seat(database):
    Session, first_group, second_group, accounts, staff_id = _setup(database)
    request_id = _choose(Session, accounts[0], first_group)
    _expire(Session, request_id)
    with Session() as db:
        files = _cut_files(db, accounts[0])

    _both(
        lambda db: reenrollment.submit(db, db.get(StudentAccount, accounts[0]), second_group).id,
        lambda db: _confirm(db, files, staff_id),
    )(Session)

    with Session() as db:
        assert db.get(ReenrollmentRequest, request_id).status == "anulada"
        assert reenrollment._taken(db, [first_group, second_group]) == {}


def test_a_released_seat_is_free_for_another_student_once_the_cut_commits(database):
    Session, first_group, _second, accounts, staff_id = _setup(database)
    _expire(Session, _choose(Session, accounts[0], first_group))

    def take(db):
        try:
            return reenrollment.submit(db, db.get(StudentAccount, accounts[1]), first_group).status
        except HTTPException as exc:
            return exc.detail

    during = _both(lambda db: _confirm(db, _cut_files(db, accounts[0]), staff_id), take)(Session)[1]
    with Session.begin() as db:
        after = during if during == "por_pagar" else take(db)

    assert during in ("por_pagar", "El grupo M-01 ya no tiene cupos") and after == "por_pagar"
    with Session() as db:
        assert reenrollment._taken(db, [first_group]) == {first_group: 1}


def test_a_document_approved_while_the_student_chooses_is_not_lost(database):
    Session, first_group, _second, accounts, staff_id = _setup(database)
    with Session.begin() as db:
        student = db.get(StudentAccount, accounts[0]).student
        db.query(StudentMigrationSubmission).filter_by(student_id=student.id).delete()
        student.is_foreign = True  # only a foreign student's review stops the term
        submission_id = _migratory(db, student, status="en_revision").id

    def approve(db):
        migration_submissions.approve(db, submission_id, None, date.today(), db.get(User, staff_id))

    _both(lambda db: reenrollment.submit(db, db.get(StudentAccount, accounts[0]), first_group).id, approve)(Session)

    with Session() as db:
        request = db.query(ReenrollmentRequest).one()
        assert (request.status, request.term_paused, request.term_restarted) == ("por_pagar", None, True)


def test_registro_resolving_a_ticket_while_a_cut_runs_does_not_deadlock(database):
    Session, first_group, _second, accounts, staff_id = _setup(database)
    with Session.begin() as db:
        _confirm(db, _cut_files(db, accounts[0], plantillas=(CARNET,)), staff_id)
    request_id = _choose(Session, accounts[0], first_group)
    with Session() as db:
        ticket_id = db.query(FinancialTicket.id).filter_by(status="abierto").scalar()
        files = _cut_files(db, accounts[0], paid=True)

    def resolve(db):
        reenrollment_progress.lock_ticket_request(db, ticket_id)
        ticket = db.get(FinancialTicket, ticket_id)
        if ticket.status == "abierto":
            actor = db.get(User, staff_id)
            seen = financial_tickets.seen_mark(db, db.get(FinancialTicket, ticket_id))
            ticket = financial_tickets.resolve_by_registro(
                db, ticket_id, actor, "Acordado", datetime.utcnow(), seen=seen)
            reenrollment_progress.after_ticket_resolved(db, ticket, actor, datetime.utcnow())
        return ticket.resolved_via

    results = _both(lambda db: _confirm(db, files, staff_id), resolve)(Session)

    assert results[1] == "reporte"
    with Session() as db:
        assert db.get(ReenrollmentRequest, request_id).status == "pendiente"
        assert _events(db, request_id).count("payment_validated") == 1


def test_the_migration_round_trip_with_rows(monkeypatch, database):
    from pathlib import Path

    with database.begin() as connection:
        connection.execute(sa.text("DROP SCHEMA public CASCADE"))
        connection.execute(sa.text("CREATE SCHEMA public"))
        connection.execute(sa.text("CREATE EXTENSION IF NOT EXISTS pg_trgm"))
    url = database.url.render_as_string(hide_password=False)
    backend = Path(__file__).parents[1]
    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))
    config.set_main_option("sqlalchemy.url", url)
    monkeypatch.setattr(settings, "DATABASE_URL", url)

    flow_migration.round_trip(database, config)

    command.upgrade(config, "head")  # the models also hold what later revisions added to these tables
    assert flow_migration.schema_differences(database) == []
    command.downgrade(config, flow_migration.REVISION)
    flow_migration.refuses_to_lose_a_waiting_request(database, config)


def test_a_choice_saved_while_a_cut_is_applied_is_advanced_with_its_data(database):
    Session, first_group, _second, accounts, staff_id = _setup(database)
    with Session() as db:
        files = _cut_files(db, accounts[0], paid=True)

    started = time.monotonic()
    _both(
        lambda db: _confirm(db, files, staff_id),
        lambda db: reenrollment.submit(db, db.get(StudentAccount, accounts[0]), first_group).id,
    )(Session)

    with Session() as db:
        assert db.query(ReenrollmentRequest.status).scalar() == "pendiente"
    assert time.monotonic() - started >= 1.5  # the choice waited for the cut


def test_a_new_choice_does_not_wait_for_a_preview(database):
    Session, first_group, _second, accounts, staff_id = _setup(database)
    with Session() as db:
        files = _cut_files(db, accounts[0], paid=True)
    previewing, chosen = threading.Event(), threading.Event()

    def holder():
        with Session.begin() as db:
            payment_cuts.preview(db, files, db.get(User, staff_id), datetime.utcnow(), reenrollment.bolivia_today())
            previewing.set()
            return chosen.wait(10)  # the preview's transaction stays open until the choice is saved

    def choose():
        assert previewing.wait(20)
        _choose(Session, accounts[0], first_group)
        chosen.set()

    with ThreadPoolExecutor(max_workers=2) as pool:
        held, other = pool.submit(holder), pool.submit(choose)
        other.result(timeout=30)
        assert held.result(timeout=30) is True


# ── Registro annuls (S25) against a cut, the student and another choice ──────

BLOCKED = "Registro tiene a cargo el pago de tu solicitud anulada: no puedes volver a elegir. Acércate a Registro."


def _annul(db, request_id, staff_id):
    return reenrollment_annulment.annul(db, request_id, db.get(User, staff_id), "Duplicado", datetime.utcnow()).status


def _money_tickets(db):
    return [t.status for t in db.query(FinancialTicket).filter_by(kind="pago_sin_inscripcion")]


@pytest.mark.parametrize("first", ["annulment", "cut"])
def test_annulling_while_a_cut_brings_the_payment_never_loses_it(database, first):
    Session, first_group, _second, accounts, staff_id = _setup(database)
    request_id = _choose(Session, accounts[0], first_group)
    with Session() as db:
        files = _cut_files(db, accounts[0], paid=True)
    steps = [lambda db: _annul(db, request_id, staff_id), lambda db: _confirm(db, files, staff_id)]

    _both(*(steps if first == "annulment" else steps[::-1]))(Session)

    with Session() as db:
        assert db.get(ReenrollmentRequest, request_id).status == "anulada"
        assert _money_tickets(db) == ["abierto"]
        assert reenrollment._taken(db, [first_group]) == {}
        assert _events(db, request_id).count("annulled") == 1


def test_a_choice_that_waits_for_the_annulment_of_a_paid_request_is_refused(database):
    Session, first_group, second_group, accounts, staff_id = _setup(database)
    with Session.begin() as db:
        _confirm(db, _cut_files(db, accounts[0], paid=True), staff_id)
    request_id = _choose(Session, accounts[0], first_group)

    def choose(db):
        try:
            return reenrollment.submit(db, db.get(StudentAccount, accounts[0]), second_group).status
        except HTTPException as exc:
            return exc.detail

    assert _both(lambda db: _annul(db, request_id, staff_id), choose)(Session)[1] == BLOCKED

    with Session() as db:
        request = db.get(ReenrollmentRequest, request_id)
        assert (request.status, request.main_group_id) == ("anulada", first_group)
        assert _money_tickets(db) == ["abierto"]


def test_an_annulment_that_waits_for_a_change_of_choice_releases_the_new_seat(database):
    Session, first_group, second_group, accounts, staff_id = _setup(database)
    request_id = _choose(Session, accounts[0], first_group)

    _both(
        lambda db: reenrollment.submit(db, db.get(StudentAccount, accounts[0]), second_group).id,
        lambda db: _annul(db, request_id, staff_id),
    )(Session)

    with Session() as db:
        request = db.get(ReenrollmentRequest, request_id)
        assert (request.status, request.main_group_id) == ("anulada", second_group)
        assert reenrollment._taken(db, [first_group, second_group]) == {}


def test_reopening_and_another_choice_never_share_the_last_seat(database):
    Session, first_group, _second, accounts, staff_id = _setup(database)
    request_id = _choose(Session, accounts[0], first_group)
    with Session.begin() as db:
        _annul(db, request_id, staff_id)

    def take(db):
        try:
            return reenrollment.submit(db, db.get(StudentAccount, accounts[1]), first_group).status
        except HTTPException as exc:
            return exc.detail

    def restore(db):
        return reenrollment_annulment.restore(db, request_id, db.get(User, staff_id), datetime.utcnow()).status

    assert _both(restore, take)(Session) == ["por_pagar", "El grupo M-01 ya no tiene cupos"]

    with Session() as db:
        assert reenrollment._taken(db, [first_group]) == {first_group: 1}


# ── The cut takes its data lock after writing the cuotas (S31) ──────────────

def test_a_choice_saved_while_a_cut_is_writing_is_advanced_with_its_data(database, monkeypatch):
    Session, first_group, _second, accounts, staff_id = _setup(database)
    exported = reenrollment.bolivia_today()
    with Session() as db:
        files = _cut_files(db, accounts[0], paid=True)
        digest = payment_cuts.preview(db, files, db.get(User, staff_id), datetime.utcnow(), exported)["digest"]
        db.rollback()
    written, chosen = threading.Event(), threading.Event()
    write = payment_cuts._write

    def write_then_wait(*args, **kwargs):
        result = write(*args, **kwargs)
        written.set()
        assert chosen.wait(20), "the choice waited for the cut while it was only writing the cuotas"
        return result

    monkeypatch.setattr(payment_cuts, "_write", write_then_wait)

    def confirm():
        with Session.begin() as db:
            return payment_cuts.confirm(db, files, digest, db.get(User, staff_id), exported)[0]["effects"]

    def choose():
        assert written.wait(20)
        _choose(Session, accounts[0], first_group)
        chosen.set()

    with ThreadPoolExecutor(max_workers=2) as pool:
        cut, choice = pool.submit(confirm), pool.submit(choose)
        choice.result(timeout=60)
        effects = cut.result(timeout=60)

    assert effects["rematriculas_enviadas"] == 1
    with Session() as db:
        assert db.query(ReenrollmentRequest.status).scalar() == "pendiente"


WRITTEN_BY_A_CUT = (
    "payment_portal_installments", "payment_portal_imports", "payment_portal_cut_periods", "financial_tickets",
    "reenrollment_requests", "reenrollment_request_events", "student_notifications",
)


def _rows_of(engine):
    with engine.connect() as connection:
        return {table: sorted(repr(tuple(row)) for row in connection.execute(sa.text(f"SELECT * FROM {table}")))
                for table in WRITTEN_BY_A_CUT}


def test_a_preview_writes_nothing_and_its_confirm_applies_what_it_showed(database):
    Session, group_id, _second, _accounts, staff_id = _setup(database)
    with Session.begin() as db:
        payment_mapping.save(db, PERIOD, DES, "beca_desafio", db.get(User, staff_id))
    files = _crowd(Session, group_id, 8)  # two paid, two expired, two on another plan, two running
    exported = reenrollment.bolivia_today()
    before = _rows_of(database)

    with Session.begin() as db:  # committed on purpose: whatever the preview left would stay
        previewed = payment_cuts.preview(db, files, db.get(User, staff_id), datetime.utcnow(), exported)

    assert _rows_of(database) == before
    effects = previewed["effects"]
    assert (effects["rematriculas_enviadas"], effects["cupos_liberados"], effects["plan_distinto_abiertos"]) == (2, 2, 2)
    with Session.begin() as db:
        applied, _ = payment_cuts.confirm(db, files, previewed["digest"], db.get(User, staff_id), exported)
    assert applied["effects"] == effects and applied["periods"] == previewed["periods"]


def test_a_course_plantilla_set_while_a_document_is_approved_does_not_deadlock(database, monkeypatch):
    Session, first_group, _second, accounts, staff_id = _setup(database)
    with Session.begin() as db:
        staff = db.get(User, staff_id)
        student = db.get(StudentAccount, accounts[0]).student
        db.query(StudentMigrationSubmission).filter_by(student_id=student.id).delete()
        student.is_foreign = True
        submission_id = _migratory(db, student, status="en_revision").id
        subject = AcademicSubject(code="INT 0001", name="Intensiva", category="troncal")
        db.add_all([subject, Teacher(ci="T-INV", full_name="Docente")])
        config = intensive_pricing.get_settings(db)
        config.theory_hourly_rate, config.practice_hourly_rate = 100, 60
        db.flush()
        course = IntensiveCourse(
            term_code="VER/2027", subject_id=subject.id, teacher_ci="T-INV", price=1650,
            enrollment_starts_on=date.today(), enrollment_ends_on=date.today() + timedelta(days=10),
            payment_ends_on=date.today() + timedelta(days=13), theory_hours=10, practice_hours=0)
        db.add(course)
        db.flush()
        db.add(IntensiveEnrollment(course_id=course.id, student_id=student.id, status="por_pagar"))
        course_id, staff_id = course.id, staff.id
    _choose(Session, accounts[0], first_group)
    holding, started = threading.Event(), threading.Event()
    advance_courses = intensive_progress.on_document_approved

    def pause_between_requests_and_courses(db, *args):
        holding.set()  # the decision holds the request row and has not reached the course yet
        assert started.wait(20)
        time.sleep(1.5)
        return advance_courses(db, *args)

    monkeypatch.setattr(intensive_progress, "on_document_approved", pause_between_requests_and_courses)

    def approve():
        with Session.begin() as db:
            migration_submissions.approve(db, submission_id, None, date.today(), db.get(User, staff_id))

    def set_plantilla():
        assert holding.wait(20)
        with Session.begin() as db:
            started.set()
            intensive_courses.update_course(db, course_id, {"payment_plantilla": "VERANO MED"})

    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(approve), pool.submit(set_plantilla)]
        for future in futures:
            future.result(timeout=60)


# ── A cut with thousands of waiting requests ─────────────────────────────────

def _crowd(Session, group_id, total):
    """``total`` waiting requests: a quarter paid, a quarter expired, a quarter on another plan, a quarter running."""
    today = reenrollment.bolivia_today()
    rows: dict[str, list] = {FUND: [], CARNET: [], DES: []}
    stamp = f"{today:%d/%m/%Y} 10:00:00 a. m."
    with Session.begin() as db:
        window = db.query(ReenrollmentWindow).one()
        db.get(AcademicGroup, group_id).expected_size = total + 1
        program_id = db.query(CurriculumPlan).one().program_id
        students = [Student(document_number=f"CUT-{n}", document_type="CI", first_names="N", last_names=f"A{n}",
                            program_id=program_id, is_foreign=False) for n in range(total)]
        db.add_all(students)
        db.flush()
        db.add_all(StudentAccount(student_id=s.id, password_hash="x", must_change_password=False, is_active=True,
                                  token_version=0) for s in students)
        db.add_all(StudentMigrationSubmission(
            student_id=s.id, alternative="cedula_identidad", status="aprobado", file_path="x", original_name="x",
            content_type="image/png", size_bytes=1, back_file_path="x", back_original_name="x",
            back_content_type="image/png", back_size_bytes=1) for s in students)
        snapshot = {"plans": {"semester": {"category": "fundador", "label": "Beca Fundador", "cuota": 825},
                              "reprobadas": None},
                    "regular": [], "recursado": []}
        for n, student in enumerate(students):
            group = n % 4  # 0 paid, 1 expired, 2 another plan, 3 running
            ends = today - timedelta(days=1) if group == 1 else today + timedelta(days=1)
            db.add(ReenrollmentRequest(
                student_id=student.id, window_id=window.id, target_semester=3, main_group_id=group_id,
                status="por_pagar", snapshot=snapshot, submitted_at=datetime.utcnow(),
                term_started_on=today - timedelta(days=3), term_ends_on=ends, term_restarted=True))
            plan = DES if group == 2 else FUND
            for name in (plan, CARNET):
                rows[name].append(row(plantilla=name, document=student.document_number, code=f"{name}-{n}",
                                      estado="PAGADO" if group == 0 else "PENDIENTE",
                                      paid_at=stamp if group == 0 else None))
    return payment_cuts.read_files([(f"{name}.xlsx", xlsx(values)) for name, values in rows.items()])


def test_a_cut_with_three_thousand_waiting_requests(database, capsys):
    Session, group_id, _second, _accounts, staff_id = _setup(database)
    with Session.begin() as db:
        payment_mapping.save(db, PERIOD, DES, "beca_desafio", db.get(User, staff_id))
    files = _crowd(Session, group_id, 3000)
    statements: list[str] = []
    sa.event.listen(database, "before_cursor_execute", lambda *args: statements.append(args[2]))

    measured = {}
    with Session.begin() as db:
        started = time.monotonic()
        previewed = payment_cuts.preview(
            db, files, db.get(User, staff_id), datetime.utcnow(), reenrollment.bolivia_today())
        measured["preview"] = (time.monotonic() - started, len(statements))
    statements.clear()
    with Session.begin() as db:
        started = time.monotonic()
        applied, _ = payment_cuts.confirm(
            db, files, previewed["digest"], db.get(User, staff_id), reenrollment.bolivia_today())
    measured["confirm"] = (time.monotonic() - started, len(statements))

    with capsys.disabled():
        print("\n3000 waiting requests:", {k: (round(s, 2), n) for k, (s, n) in measured.items()}, applied["effects"])
    effects = applied["effects"]
    assert effects == previewed["effects"]
    assert (effects["rematriculas_enviadas"], effects["cupos_liberados"], effects["plan_distinto_abiertos"]) == (
        750, 750, 750)
    # Queries grow with the batches of 500, not with the requests.
    assert measured["confirm"][1] < 200 and measured["preview"][1] < 200
    with Session() as db:
        assert db.query(StudentNotification).count() == 3 * 750


def test_two_processes_running_the_daily_job_open_one_lapsed_document_ticket(database):
    Session, first_group, _second, accounts, staff_id = _setup(database)
    with Session.begin() as db:
        student = db.get(StudentAccount, accounts[0]).student
        db.query(StudentMigrationSubmission).filter_by(student_id=student.id).delete()
        student.is_foreign = True
        submission_id = _migratory(db, student, status="en_revision").id
    request_id = _choose(Session, accounts[0], first_group)
    with Session.begin() as db:
        _confirm(db, _cut_files(db, accounts[0], paid=True), staff_id)
    today = reenrollment.bolivia_today()
    with Session.begin() as db:  # approved and expired since, with nothing to react to
        submission = db.get(StudentMigrationSubmission, submission_id)
        submission.status, submission.expires_on = "aprobado", today - timedelta(days=1)

    def job(_index):
        with Session() as db:
            return notification_scheduler.run_scheduled(db, today=today)["lapsed_documents"]

    with ThreadPoolExecutor(max_workers=2) as pool:
        opened = sorted(pool.map(job, range(2)))

    assert opened == [0, 1]
    with Session() as db:
        assert [(t.kind, t.status) for t in db.query(FinancialTicket)] == [("documento_vencido", "abierto")]
        assert db.get(ReenrollmentRequest, request_id).status == "por_pagar"
