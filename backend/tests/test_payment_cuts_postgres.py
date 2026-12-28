"""PostgreSQL: migration round trip, simultaneous confirms and tickets, and a large cut (enrollment-order S4, S5, S21).

Needs ``REENROLLMENT_TEST_POSTGRES_URL`` pointing at a throwaway database with «test» in its name.
"""
from __future__ import annotations

import io
import os
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from openpyxl import Workbook
from sqlalchemy.orm import sessionmaker

from app.config import settings
from app.models.academic_management import AcademicSubject
from app.models.academic_records import Student
from app.models.financial_tickets import FinancialTicket
from app.models.intensive_courses import IntensiveCourse, IntensiveEnrollment
from app.models.payment_portal import PaymentPortalImport, PaymentPortalInstallment
from app.models.teacher import Teacher
from app.models.user import User
from app.services import financial_tickets, payment_concepts, payment_cuts, payment_mapping, payment_plan_check
from tests.payments_support import HEADER, PAID_AT
from tests.test_payment_cuts_migration import (
    PREVIOUS, REVISION, assert_downgraded, assert_upgraded, schema_differences, seed_cuota, seed_receipt,
)

URL_VARIABLE = "REENROLLMENT_TEST_POSTGRES_URL"
PERIOD = (2027, 1)
NOW = datetime(2026, 12, 24, 12)
PLANTILLAS = (  # (name, concept, students, cuotas)
    ("MED SIN BECA", "sin_beca", range(0, 600), 5), ("MED Beca DESAFIO", "beca_desafio", range(600, 1200), 5),
    ("MED Beca Fundador", "beca_fundador", range(1200, 1800), 5),
    ("MEDICINA 20 OFF DIFERENCIADO", "dif_20", range(1800, 2400), 5),
    ("MEDICINA 50 OFF DIFERENCIADA", "dif_50", range(2400, 3000), 5),
    ("MEDICINA REPROBADA1", "reprobada_1", range(0, 1000), 5),
    ("MEDICINA REPROBADA2", "reprobada_2", range(1000, 1600), 5),
    ("MED CARNET", "carnet_universitario", range(0, 3000), 1), ("MEDICINAROT", "rotacion", range(0, 2000), 1),
)


@pytest.fixture
def database(monkeypatch):
    url = os.getenv(URL_VARIABLE)
    if not url:
        pytest.skip(f"{URL_VARIABLE} is not configured")
    parsed = sa.engine.make_url(url)
    if parsed.get_backend_name() != "postgresql" or "test" not in (parsed.database or ""):
        pytest.fail(f"{URL_VARIABLE} must target a dedicated PostgreSQL test database")
    engine = sa.create_engine(url)
    with engine.begin() as connection:
        connection.execute(sa.text("DROP SCHEMA public CASCADE"))
        connection.execute(sa.text("CREATE SCHEMA public"))
    backend = Path(__file__).parents[1]
    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))
    config.set_main_option("sqlalchemy.url", url)
    monkeypatch.setattr(settings, "DATABASE_URL", url)
    yield engine, config
    engine.dispose()


def test_the_migration_round_trip_with_rows_and_the_models_match_it(database):
    engine, config = database
    command.upgrade(config, PREVIOUS)
    with engine.begin() as connection:
        seed_receipt(connection)
        seed_cuota(connection)

    command.upgrade(config, REVISION)
    assert_upgraded(engine)
    command.upgrade(config, "head")  # the models also hold what later revisions added to these tables
    assert schema_differences(engine) == []
    command.downgrade(config, REVISION)
    command.downgrade(config, PREVIOUS)
    assert_downgraded(engine)
    command.upgrade(config, "head")
    assert_upgraded(engine)


def _workbook(plantilla, students, cuotas, estado="PENDIENTE") -> bytes:
    book = Workbook(write_only=True)
    sheet = book.create_sheet()
    sheet.append(HEADER)
    for student in students:
        for cuota in range(1, cuotas + 1):
            sheet.append([plantilla, "2027", "1", f"SYN-{student:05d}", "150.00", f"{plantilla}-{student}-{cuota}",
                          f"Cuota {cuota}", "PAGADO" if cuota == 1 else estado, PAID_AT if cuota == 1 else (
                              PAID_AT if estado == "PAGADO" else None)])
    buffer = io.BytesIO()
    book.save(buffer)
    return buffer.getvalue()


def _setup(engine, config, students=0, tickets=0):
    command.upgrade(config, "head")
    Session = sessionmaker(bind=engine, autoflush=False)
    with Session.begin() as db:
        db.add(User(ci="PG-ADMIN", full_name="Admin", password_hash="x", role="admin", is_active=True))
        actor_rows = [Student(document_number=f"SYN-{n:05d}", document_type="CI", first_names="Sintetico", last_names=f"N{n}",
                              is_foreign=False)
                      for n in range(students)]
        db.add_all(actor_rows)
        db.flush()
        actor = db.query(User).filter_by(ci="PG-ADMIN").one()
        for name, concept, _students, _cuotas in PLANTILLAS:
            payment_mapping.save(db, PERIOD, name, concept, actor)
        if tickets:
            subject = AcademicSubject(code="PG 0001", name="Sintetica")
            teacher = Teacher(ci="T-PG", full_name="Docente")
            db.add_all([subject, teacher])
            db.flush()
            course = IntensiveCourse(
                term_code="VER/2027", subject_id=subject.id, teacher_ci=teacher.ci, price=1650,
                enrollment_starts_on=date(2027, 1, 4), enrollment_ends_on=date(2027, 1, 10),
                payment_ends_on=date(2027, 1, 13), theory_hours=1, practice_hours=0)
            db.add(course)
            db.flush()
            concepts = payment_concepts.for_period(db, PERIOD)
            expected = payment_plan_check.describe(["sin_beca", "reprobada_1", "carnet_universitario"], concepts)
            for student in actor_rows[:tickets]:
                enrollment = IntensiveEnrollment(course_id=course.id, student_id=student.id)
                db.add(enrollment)
                db.flush()
                financial_tickets.open_ticket(db, kind="plan_distinto", enrollment=enrollment, period=PERIOD,
                                              expected=expected, now=NOW)
    return Session


def test_two_simultaneous_confirms_apply_the_cut_once(database):
    engine, config = database
    Session = _setup(engine, config)
    read = payment_cuts.read_files([(f"{name}.xlsx", _workbook(name, range(20), cuotas))
                                    for name, _concept, _students, cuotas in PLANTILLAS])
    with Session() as db:
        digest = payment_cuts.preview(db, read, db.query(User).one(), NOW)["digest"]
        db.commit()

    def confirm(_):
        with Session() as db:
            result, applied = payment_cuts.confirm(db, read, digest, db.query(User).one(), None)
            time.sleep(0.5)  # hold the lock so the other one has to wait for this transaction
            db.commit()
            return applied, result["batch_id"], result["new"]

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(confirm, range(2)))

    assert sorted(applied for applied, _batch, _new in results) == [False, True]
    assert len({(batch, new) for _applied, batch, new in results}) == 1
    with Session() as db:
        assert db.query(PaymentPortalImport).count() == 1
        assert db.query(PaymentPortalInstallment).count() == results[0][2]


def test_two_simultaneous_openings_give_one_open_ticket(database):
    engine, config = database
    Session = _setup(engine, config, students=1, tickets=1)
    with Session.begin() as db:
        enrollment_id = db.query(IntensiveEnrollment.id).scalar()

    def open_one(_):
        with Session() as db:
            enrollment = db.get(IntensiveEnrollment, enrollment_id)
            ticket, created = financial_tickets.open_ticket(
                db, kind="cobro_faltante", enrollment=enrollment, now=NOW)
            time.sleep(0.5)
            db.commit()
            return ticket.id, created

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(open_one, range(2)))

    assert sorted(created for _id, created in results) == [False, True]
    assert len({ticket_id for ticket_id, _created in results}) == 1


def test_a_cut_of_28000_rows_in_nine_files(database):
    engine, config = database
    Session = _setup(engine, config, students=3000, tickets=300)
    files = {estado: [(f"{name}.xlsx", _workbook(name, students, cuotas, estado))
                      for name, _concept, students, cuotas in PLANTILLAS]
             for estado in ("PENDIENTE", "PAGADO")}
    statements: list[str] = []
    sa.event.listen(engine, "before_cursor_execute", lambda *args: statements.append(args[2]))
    measured = {}

    def timed(label, action):
        statements.clear()
        started = time.perf_counter()
        result = action()
        measured[label] = (round(time.perf_counter() - started, 2), len(statements))
        return result

    with Session() as db:
        actor = db.query(User).one()
        for label, estado in (("new", "PENDIENTE"), ("updates", "PAGADO")):
            read = timed(f"{label} read", lambda: payment_cuts.read_files(files[estado]))
            previewed = timed(f"{label} preview", lambda: payment_cuts.preview(db, read, actor, NOW))
            db.commit()
            result, applied = timed(f"{label} confirm", lambda: payment_cuts.confirm(
                db, read, previewed["digest"], actor, None))
            db.commit()
            assert applied and result["rows"] == 28000 and result["periods"][0]["is_complete"]
            assert result["effects"] == previewed["effects"]
            if label == "new":
                assert (result["new"], result["updated"], result["unknown_documents_count"]) == (28000, 0, 0)
                assert result["effects"]["plan_distinto_resueltos"] == 300
            else:
                assert (result["new"], result["updated"], result["newly_paid"]) == (0, 18400, 18400)

    print("\nSeconds and statements:", measured)
    with Session() as db:
        assert db.query(FinancialTicket).filter_by(status="resuelto").count() == 300
    assert all(measured[f"{label} {step}"][1] <= 60 for label in ("new", "updates") for step in ("preview", "confirm"))
