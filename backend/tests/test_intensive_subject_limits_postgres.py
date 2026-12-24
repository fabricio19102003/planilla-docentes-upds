"""PostgreSQL: one student cannot beat the troncal / complementaria limit with simultaneous enrollments in different
courses of a term (intensive-subject-limits S1, risk item 4), and the category migration on PostgreSQL (risk item 1)."""
import hashlib
import json
import threading
import time
from collections import Counter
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
from app.models.intensive_courses import IntensiveCourse, IntensiveCourseSettings, IntensiveEnrollment
from app.models.student_portal import StudentAccount
from app.models.teacher import Teacher
from app.services import academic_history_import as importer
from app.services import intensive_courses, subject_categories
from tests.test_academic_history_import import _csv, _row
from tests.test_intensive_courses_api import give_document
from tests.test_intensive_courses_postgres import URL_VARIABLE, _engine
from tests.test_intensive_subject_limits import ANATOMIA, EMBRIOLOGIA, INGLES, RULE, SALUD_MENTAL

import os

TERM = {"literal": "Primer Semestre", "year": "2026", "offer": "2026/1/1"}
ANATOMIA_THEN_EMBRIOLOGIA = RULE + f" Ya tienes inscrita la troncal {ANATOMIA} en VER/2027: no puedes sumar otra materia."
EMBRIOLOGIA_THEN_ANATOMIA = RULE + f" Ya tienes inscrita la troncal {EMBRIOLOGIA} en VER/2027: no puedes sumar otra materia."


def _seed(Session, subjects):
    """One student who failed every subject of ``subjects`` ({code: name}), with a VER/2027 course for each."""
    today = intensive_courses.bolivia_today()
    with Session.begin() as db:
        student = {"EstudianteNroDocumento": "LIMIT-1", "EstudianteTipoDocumento": "CI", "EstudianteNombre": "L",
                   "EstudianteApellidos": "Limit", "EstudianteNacionalidad": "Boliviana"}
        rows = [_row(student, 80_000 + n, f"{name} {code.replace(' ', '-')}", "Reprobado", 30, **TERM)
                for n, (code, name) in enumerate(subjects.items())]
        content = _csv(rows)
        importer.apply(db, content, "limits.csv", hashlib.sha256(content).hexdigest(), None)
        subject_categories.fill_missing(db.connection())
        db.add(Teacher(ci="LIMIT-T", full_name="Docente"))
        record = db.query(Student).filter_by(document_number="LIMIT-1").one()
        account = StudentAccount(student_id=record.id, password_hash="x", must_change_password=False, is_active=True,
                                 token_version=0)
        db.add(account)
        give_document(db, record)
        configured = db.get(IntensiveCourseSettings, 1)
        configured.theory_hourly_rate, configured.practice_hourly_rate = Decimal("100"), Decimal("60")
        courses = {}
        for code in subjects:
            course = IntensiveCourse(
                term_code="VER/2027", subject_id=db.query(AcademicSubject).filter_by(code=code).one().id,
                teacher_ci="LIMIT-T", price=Decimal("1650"), enrollment_starts_on=today - timedelta(days=1),
                enrollment_ends_on=today + timedelta(days=1), payment_ends_on=today + timedelta(days=4),
                theory_hours=40, practice_hours=0, status="open")
            db.add(course)
            db.flush()
            courses[code] = course.id
        db.flush()
        return account.id, record.id, courses


def _try(Session, account_id, course_id):
    with Session() as db:
        try:
            intensive_courses.enroll(db, db.get(StudentAccount, account_id), course_id)
            db.commit()
            return "ok"
        except HTTPException as exc:
            db.rollback()
            return (exc.status_code, exc.detail)


def test_a_student_cannot_hold_two_troncales_by_enrolling_in_two_courses_at_once(monkeypatch):
    engine = _engine(monkeypatch)
    Session = sessionmaker(bind=engine)
    account_id, student_id, courses = _seed(Session, {"MRF 0100": "Anatomía Humana I", "MRF 0110": "Embriología Humana I"})
    first_enrolled = threading.Event()

    def first():
        with Session() as db:
            intensive_courses.enroll(db, db.get(StudentAccount, account_id), courses["MRF 0100"])
            first_enrolled.set()
            time.sleep(1.5)  # the place is uncommitted while the second request arrives
            db.commit()
            return "ok"

    def second():
        first_enrolled.wait(10)
        return _try(Session, account_id, courses["MRF 0110"])

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = [pool.submit(first), pool.submit(second)]
        assert [f.result(timeout=30) for f in results] == ["ok", (409, ANATOMIA_THEN_EMBRIOLOGIA)]
    with Session() as db:
        held = db.query(IntensiveEnrollment).all()
        assert [(e.course_id, e.student_id, e.status) for e in held] == [(courses["MRF 0100"], student_id, "por_pagar")]


def test_simultaneous_enrollments_of_one_student_let_exactly_one_troncal_through(monkeypatch):
    engine = _engine(monkeypatch)
    Session = sessionmaker(bind=engine)
    account_id, student_id, courses = _seed(Session, {"MRF 0100": "Anatomía Humana I", "MRF 0110": "Embriología Humana I"})

    for attempt in range(8):
        barrier = threading.Barrier(2)

        def enroll(course_id):
            barrier.wait(10)
            return _try(Session, account_id, course_id)

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = [pool.submit(enroll, courses["MRF 0100"]), pool.submit(enroll, courses["MRF 0110"])]
            outcomes = [f.result(timeout=30) for f in results]
        refused = [o for o in outcomes if o != "ok"]
        assert outcomes.count("ok") == 1, (attempt, outcomes)
        assert refused[0][0] == 409 and refused[0][1] in (ANATOMIA_THEN_EMBRIOLOGIA, EMBRIOLOGIA_THEN_ANATOMIA)
        with Session.begin() as db:
            held = db.query(IntensiveEnrollment).filter(IntensiveEnrollment.status != "anulada").all()
            assert len(held) == 1, (attempt, [(e.course_id, e.status) for e in held])
            db.query(IntensiveEnrollment).update({"status": "anulada"})  # the next round starts empty


def test_simultaneous_complementarias_stop_at_two(monkeypatch):
    engine = _engine(monkeypatch)
    Session = sessionmaker(bind=engine)
    account_id, student_id, courses = _seed(Session, {
        "LIN 0130": "Inglés Técnico I", "PSI 0135": "Introducción a la Salud Mental I",
        "INF 0310": "Informática Biomédica I"})
    barrier = threading.Barrier(3)

    def enroll(course_id):
        barrier.wait(10)
        return _try(Session, account_id, course_id)

    with ThreadPoolExecutor(max_workers=3) as pool:
        outcomes = [f.result(timeout=30) for f in [pool.submit(enroll, c) for c in courses.values()]]

    assert outcomes.count("ok") == 2, outcomes
    refused = [o for o in outcomes if o != "ok"]
    assert len(refused) == 1 and refused[0][0] == 409 and refused[0][1].startswith(RULE + " Ya tienes inscritas")
    with Session() as db:
        assert db.query(IntensiveEnrollment).filter(IntensiveEnrollment.status != "anulada").count() == 2


# ── Migration on PostgreSQL ──────────────────────────────────────────────────

PREVIOUS = "b7d9f1a3c5e8"
REVISION = "c8e0a2b4d6f8"


def _config(url):
    backend = Path(__file__).parents[1]
    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))
    config.set_main_option("sqlalchemy.url", url)
    return config


def test_the_category_migration_classifies_on_upgrade_and_drops_the_column_on_downgrade(monkeypatch):
    url = os.getenv(URL_VARIABLE)
    if not url:
        pytest.skip(f"{URL_VARIABLE} is not configured")
    engine = _engine(monkeypatch)  # validates the target and builds the schema at head
    config = _config(url)
    command.downgrade(config, PREVIOUS)
    curriculum = json.loads((Path(__file__).parents[1] / "data" / "curricula" / "medicina-510-01.json").read_text())
    codes = [s["code"] for semester in curriculum["semesters"] for s in semester["subjects"] if s["code"]]
    with engine.begin() as connection:
        assert "category" not in {c["name"] for c in sa.inspect(connection).get_columns("academic_subjects")}
        for number, code in enumerate(codes + ["EXT 0001"], start=1):
            connection.execute(sa.text(
                "INSERT INTO academic_subjects (id, code, name, active, created_at, updated_at) "
                "VALUES (:id, :code, :name, true, now(), now())"), {"id": number, "code": code, "name": code})

    command.upgrade(config, REVISION)

    with engine.begin() as connection:
        stored = dict(connection.execute(sa.text("SELECT code, category FROM academic_subjects")).all())
        assert Counter(c for c in stored.values() if c) == {"troncal": 51, "complementaria": 25}
        assert stored["EXT 0001"] is None and stored["SCP 1000"] == "troncal" and stored["CVB 0800"] == "complementaria"
        with pytest.raises(sa.exc.IntegrityError):
            connection.execute(sa.text("UPDATE academic_subjects SET category = 'optativa' WHERE code = 'EXT 0001'"))
    with engine.begin() as connection:
        connection.execute(sa.text("UPDATE academic_subjects SET category = 'troncal' WHERE code = 'LIN 0130'"))
        assert subject_categories.fill_missing(connection) == 0  # nothing left to classify; the choice stays
        assert connection.scalar(sa.text("SELECT category FROM academic_subjects WHERE code = 'LIN 0130'")) == "troncal"

    command.downgrade(config, PREVIOUS)

    with engine.begin() as connection:
        assert "category" not in {c["name"] for c in sa.inspect(connection).get_columns("academic_subjects")}
        assert connection.scalar(sa.text("SELECT count(*) FROM academic_subjects")) == len(codes) + 1


def test_a_category_change_waits_for_an_enrollment_in_flight(monkeypatch):
    """The enrollment holds the course row; the admin check must wait for it and then see the new holder."""
    engine = _engine(monkeypatch)
    Session = sessionmaker(engine)
    account_id, _, courses = _seed(Session, {"LIN 0130": "Inglés Técnico I", "INF 0310": "Informática Biomédica I"})
    assert _try(Session, account_id, courses["LIN 0130"]) == "ok"
    in_flight = Session()
    intensive_courses.enroll(in_flight, in_flight.get(StudentAccount, account_id), courses["INF 0310"])
    outcome = {}

    def admin():
        with Session() as db:
            subject = db.query(AcademicSubject).filter_by(code="INF 0310").one()
            try:
                subject_categories.refuse_change_while_held(db, subject)
                subject.category = "troncal"
                db.commit()
                outcome["admin"] = "changed"
            except HTTPException as exc:
                outcome["admin"] = exc.status_code

    thread = threading.Thread(target=admin)
    thread.start()
    time.sleep(0.5)
    in_flight.commit()
    in_flight.close()
    thread.join(10)
    assert outcome["admin"] == 409
