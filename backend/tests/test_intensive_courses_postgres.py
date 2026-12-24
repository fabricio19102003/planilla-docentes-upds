"""PostgreSQL: what changes an intensive-course request at once waits its turn (enrollment-order S8, S12, S13, S21)."""
import hashlib
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from decimal import Decimal
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from fastapi import HTTPException
from sqlalchemy.orm import sessionmaker

from app.config import settings
from app.models.academic_management import AcademicSubject
from app.models.academic_records import Student
from app.models.financial_tickets import FinancialTicket
from app.models.intensive_courses import IntensiveCourse, IntensiveCourseSettings, IntensiveEnrollment
from app.models.migration_documents import StudentMigrationSubmission
from app.models.push_notifications import StudentNotification
from app.models.student_portal import StudentAccount
from app.models.teacher import Teacher
from app.models.user import User
from app.services import academic_history_import as importer
from app.services import (
    intensive_courses, intensive_tickets, migration_submissions, payment_cuts, subject_categories,
)
from tests.payments_support import row, xlsx
from tests.test_academic_history_import import _csv, _row
from tests.test_intensive_courses_api import give_document

URL_VARIABLE = "REENROLLMENT_TEST_POSTGRES_URL"
PLANTILLA = "VERANO RACE"


def _engine(monkeypatch):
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
    command.upgrade(config, "head")
    return engine


def _seed(Session, students=2, document="en_revision", **course_values):
    """A LIN 0130 course that two paid enrollments open, ``students`` students who failed it, and a staff user."""
    today = intensive_courses.bolivia_today()
    term = {"literal": "Primer Semestre", "year": "2026", "offer": "2026/1/1"}
    with Session.begin() as db:
        rows = []
        for n in range(students):
            number = f"RACE-{n}"
            student = {"EstudianteNroDocumento": number, "EstudianteTipoDocumento": "CI", "EstudianteNombre": "R",
                       "EstudianteApellidos": number, "EstudianteNacionalidad": "Boliviana"}
            rows.append(_row(student, 70_000 + n, "Inglés Técnico I LIN-0130", "Reprobado", 30, **term))
        content = _csv(rows)
        importer.apply(db, content, "race.csv", hashlib.sha256(content).hexdigest(), None)
        subject_categories.fill_missing(db.connection())  # the imported subjects start unclassified
        subject = db.query(AcademicSubject).filter_by(code="LIN 0130").one()
        db.add(Teacher(ci="RACE-T", full_name="Docente"))
        staff = User(ci="RACE-STAFF", full_name="Registro", role="admin", is_active=True, password_hash="x")
        db.add(staff)
        found = db.query(Student).order_by(Student.document_number).all()
        accounts = [StudentAccount(student_id=s.id, password_hash="x", must_change_password=False, is_active=True,
                                   token_version=0) for s in found]
        db.add_all(accounts)
        for student in found:
            give_document(db, student, document)
        configured = db.get(IntensiveCourseSettings, 1)  # created by the migration, without rates
        configured.theory_hourly_rate, configured.practice_hourly_rate = Decimal("100"), Decimal("60")
        values = {"enrollment_starts_on": today - timedelta(days=1), "enrollment_ends_on": today + timedelta(days=1),
                  "payment_ends_on": today + timedelta(days=4), **course_values}
        course = IntensiveCourse(
            term_code="VER/2027", subject_id=subject.id, teacher_ci="RACE-T", price=Decimal("1650"),
            theory_hours=33, practice_hours=0, status="open", payment_plantilla=PLANTILLA, **values)
        db.add(course)
        db.flush()
        return course.id, [a.student_id for a in accounts], staff.id


def _account(db, student_id):
    return db.query(StudentAccount).filter_by(student_id=student_id).one()


def _enroll(db, course_id, student_id):
    intensive_courses.enroll(db, _account(db, student_id), course_id)


def _cut(db, staff_id, *numbers):
    content = xlsx([row(plantilla=PLANTILLA, document=f"RACE-{n}", code=f"R-{n}") for n in numbers])
    payment_cuts.import_report(db, content, "corte.xlsx", db.get(User, staff_id))


def _approve(db, staff_id, student_id):
    submission = db.query(StudentMigrationSubmission).filter_by(student_id=student_id).one()
    migration_submissions.approve(db, submission.id, None, intensive_courses.bolivia_today(),
                                  db.get(User, staff_id))


def _at_once(Session, first, second):
    """``second`` starts while ``first`` is done but not committed; the outcome of each."""
    held = threading.Event()

    def run(action, hold):
        with Session() as db:
            if not hold:
                held.wait(10)
            try:
                action(db)
                if hold:
                    held.set()
                    time.sleep(1.5)
                db.commit()
                return "ok"
            except HTTPException as exc:
                db.rollback()
                return (exc.status_code, exc.detail)

    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(run, first, True), pool.submit(run, second, False)]
        return [future.result(timeout=30) for future in futures]


def _statuses(Session):
    with Session() as db:
        return [e.status for e in db.query(IntensiveEnrollment).order_by(IntensiveEnrollment.student_id)]


def _notices(Session, kind):
    with Session() as db:
        return db.query(StudentNotification).filter_by(notification_type=kind).count()


@pytest.fixture
def Session(monkeypatch):
    engine = _engine(monkeypatch)
    yield sessionmaker(bind=engine)
    engine.dispose()


@pytest.mark.parametrize("approval_first", [False, True])
def test_a_cut_and_the_approval_of_the_document_at_once_enroll_the_request(Session, approval_first):
    course_id, (student, _other), staff = _seed(Session)
    with Session.begin() as db:
        _enroll(db, course_id, student)
    actions = [lambda db: _cut(db, staff, 0), lambda db: _approve(db, staff, student)]

    assert _at_once(Session, *(reversed(actions) if approval_first else actions)) == ["ok", "ok"]

    assert _statuses(Session) == ["pendiente"]
    assert _notices(Session, "intensive_enrollment_paid") == 1


def test_an_approval_during_the_request_still_enrolls_it(Session):
    course_id, (student, _other), staff = _seed(Session)
    with Session.begin() as db:
        _cut(db, staff, 0)  # paid before requesting

    assert _at_once(Session, lambda db: _enroll(db, course_id, student),
                    lambda db: _approve(db, staff, student)) == ["ok", "ok"]

    assert _statuses(Session) == ["pendiente"]


def test_two_enrollments_at_once_confirm_the_course_and_tell_everyone_once(Session):
    course_id, students, staff = _seed(Session)
    with Session.begin() as db:
        for student in students:
            _enroll(db, course_id, student)
        _cut(db, staff, 0, 1)

    assert _at_once(Session, lambda db: _approve(db, staff, students[0]),
                    lambda db: _approve(db, staff, students[1])) == ["ok", "ok"]

    assert _statuses(Session) == ["pendiente", "pendiente"]
    assert _notices(Session, "intensive_course_confirmed") == 2
    with Session() as db:
        assert db.get(IntensiveCourse, course_id).covered_at is not None


def test_a_cancellation_waits_for_the_cut_that_carries_its_payment(Session):
    course_id, (student, _other), staff = _seed(Session)
    with Session.begin() as db:
        _enroll(db, course_id, student)

    outcomes = _at_once(Session, lambda db: _cut(db, staff, 0),
                        lambda db: intensive_courses.cancel(db, _account(db, student), course_id))

    assert outcomes == ["ok", (409, intensive_courses.ALREADY_PAID)]
    assert _statuses(Session) == ["por_pagar"]


def test_closing_waits_for_the_cut_in_flight_and_tickets_its_payment(Session):
    today = intensive_courses.bolivia_today()
    course_id, (student, _other), staff = _seed(
        Session, enrollment_starts_on=today - timedelta(days=9), enrollment_ends_on=today - timedelta(days=5),
        payment_ends_on=today - timedelta(days=1))
    with Session.begin() as db:
        db.add(IntensiveEnrollment(course_id=course_id, student_id=student))

    outcomes = _at_once(Session, lambda db: _cut(db, staff, 0),
                        lambda db: intensive_courses.close_course(db, course_id, db.get(User, staff), "not_open"))

    assert outcomes == ["ok", "ok"]
    assert _statuses(Session) == ["anulada"]
    with Session() as db:
        assert [t.kind for t in db.query(FinancialTicket)] == ["curso_no_abierto"]


def test_two_registro_users_closing_at_once_ticket_the_payment_once(Session, monkeypatch):
    today = intensive_courses.bolivia_today()
    course_id, (student, _other), staff = _seed(
        Session, document="aprobado", enrollment_starts_on=today, enrollment_ends_on=today, payment_ends_on=today)
    with Session.begin() as db:
        _enroll(db, course_id, student)
        _cut(db, staff, 0)
    monkeypatch.setattr(intensive_courses, "bolivia_today", lambda: today + timedelta(days=1))

    def close(db):
        intensive_courses.close_course(db, course_id, db.get(User, staff), "not_open")

    assert _at_once(Session, close, close) == ["ok", (409, intensive_courses.CANCELLED)]

    with Session() as db:
        assert [t.kind for t in db.query(FinancialTicket)] == ["curso_no_abierto"]


def test_registro_annulling_waits_for_the_cut_that_carries_the_payment(Session):
    course_id, (student, _other), staff = _seed(Session)
    with Session.begin() as db:
        _enroll(db, course_id, student)
        enrollment_id = db.query(IntensiveEnrollment.id).scalar()

    outcomes = _at_once(
        Session, lambda db: _cut(db, staff, 0),
        lambda db: intensive_courses.annul_request(db, enrollment_id, db.get(User, staff), "Solicitud duplicada"))

    assert outcomes == ["ok", "ok"]
    assert _statuses(Session) == ["anulada"]
    assert _ticket_kinds(Session) == ["pago_sin_inscripcion"]  # the annulment saw the payment
    with Session() as db:  # the locked read of a ticket action runs on PostgreSQL too
        found = intensive_tickets.get_enrollment(db, enrollment_id, lock=True)
        assert found.status == "anulada"


def _ticket_kinds(Session):
    with Session() as db:
        return [t.kind for t in db.query(FinancialTicket).order_by(FinancialTicket.id)]


def test_a_cut_waits_for_the_cancellation_and_tickets_its_payment(Session):
    course_id, (student, _other), staff = _seed(Session)
    with Session.begin() as db:
        _enroll(db, course_id, student)

    outcomes = _at_once(Session, lambda db: intensive_courses.cancel(db, _account(db, student), course_id),
                        lambda db: _cut(db, staff, 0))

    assert outcomes == ["ok", "ok"]
    assert _statuses(Session) == ["anulada"]
    assert _ticket_kinds(Session) == ["pago_sin_inscripcion"]


def test_a_request_during_the_cut_that_tickets_its_payment_closes_the_ticket(Session):
    course_id, (student, _other), staff = _seed(Session, document="aprobado")

    outcomes = _at_once(Session, lambda db: _cut(db, staff, 0), lambda db: _enroll(db, course_id, student))

    assert outcomes == ["ok", "ok"]
    assert _statuses(Session) == ["pendiente"]
    with Session() as db:
        assert [(t.kind, t.resolved_via) for t in db.query(FinancialTicket)] == [("pago_sin_inscripcion", "eleccion")]


@pytest.mark.parametrize("new_course", [False, True])
def test_two_courses_taking_the_same_plantilla_at_once_get_it_once(Session, new_course):
    first_id, _students, staff = _seed(Session)
    today = intensive_courses.bolivia_today()

    def create(term):
        def action(db):
            intensive_courses.create_course(db, {
                "term_code": term, "subject_code": "LIN 0130", "teacher_ci": "RACE-T", "theory_hours": 33,
                "practice_hours": 0, "enrollment_starts_on": today, "enrollment_ends_on": today,
                "payment_plantilla": "Verano NUEVO"}, db.get(User, staff))
        return action

    def take(db):
        intensive_courses.update_course(db, first_id, {"payment_plantilla": "VERANO NUEVO"})

    outcomes = _at_once(Session, create("INV/2027"), create("INV/2028") if new_course else take)

    assert outcomes[0] == "ok"
    assert outcomes[1][0] == 409 and "cada curso necesita su propia plantilla" in outcomes[1][1]
    with Session() as db:
        keys = [c.payment_plantilla_key for c in db.query(IntensiveCourse)]
        assert keys.count("verano nuevo") == 1
