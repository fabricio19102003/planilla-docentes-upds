"""UX wave 2, T4: the shared period context (`/api/periods`) and the global search of the top bar (`/api/search`)."""
from __future__ import annotations

from datetime import date, datetime, time
from decimal import Decimal

import pytest

from app.models.academic_management import (
    AcademicGroup, AcademicProgram, AcademicScheduleDraft, AcademicSubject, SubjectOffering, TeacherAvailability,
)
from app.models.attendance import AttendanceRecord
from app.models.designation import Designation
from app.models.academic_records import Student
from app.models.planilla import PlanillaOutput
from app.models.practice_planilla import PracticePlanillaOutput
from app.models.student_portal import ReenrollmentRequest, ReenrollmentWindow
from app.models.teacher import Teacher
from app.models.user import User
from app.services import app_settings_service
from app.services.auth_service import auth_service

SEARCH = "/api/search"
PERIODS = "/api/periods"


def _teacher(db, ci="7001001", name="Rosa Anatomía Quispe"):
    teacher = Teacher(ci=ci, full_name=name, email=f"{ci}@example.com")
    db.add(teacher)
    db.flush()
    return teacher


def _designation(db, teacher, *, subject="Anatomía Humana I", semester="PRIMERO", group="M-1", period=None):
    period = period or app_settings_service.get_active_academic_period(db)
    row = Designation(
        teacher_ci=teacher.ci, subject=subject, semester=semester, group_code=group, academic_period=period,
        schedule_json=[], weekly_hours=4, monthly_hours=16,
    )
    db.add(row)
    db.flush()
    return row


def _student(db, document, first, last):
    student = Student(document_number=document, document_type="CI", first_names=first, last_names=last,
                      is_foreign=False, birth_date=date(2001, 5, 5), phone="70000000",
                      personal_email=f"{document}@example.com", address="Calle Secreta 123")
    db.add(student)
    db.flush()
    return student


def _program(db):
    program = AcademicProgram(code="MED", name="Medicina")
    db.add(program)
    db.flush()
    return program


def _request(db, student, window, group, status="pendiente"):
    row = ReenrollmentRequest(student_id=student.id, window_id=window.id, target_semester=group.semester,
                              main_group_id=group.id, status=status, snapshot={},
                              submitted_at=datetime(2026, 12, 1, 9, 0))
    db.add(row)
    db.flush()
    return row


def _docente_headers(db):
    teacher = _teacher(db, ci="7009009", name="Docente Portal")
    user = User(ci="DOC-9009", full_name="Docente Portal", password_hash=auth_service.hash_password("x" * 12),
                role="docente", teacher_ci=teacher.ci, is_active=True)
    db.add(user)
    db.flush()
    token = auth_service.create_access_token(data={"sub": str(user.id), "role": "docente"})
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def world(db_session):
    teacher = _teacher(db_session)
    _designation(db_session, teacher)
    _designation(db_session, teacher, subject="Anatomía Humana II", semester="SEGUNDO", group="N-1")
    program = _program(db_session)
    group = AcademicGroup(program_id=program.id, academic_period="II/2026", semester=3, shift="M", code="M-01")
    db_session.add(group)
    window = ReenrollmentWindow(term_code="I/2027", starts_on=date(2026, 12, 1), ends_on=date(2026, 12, 20))
    db_session.add(window)
    db_session.flush()
    abreu = _student(db_session, "I-036323682", "Antonio Ericles", "Abreu Da Rocha")
    _student(db_session, "5550001", "Lucía", "Mamani Flores")
    _request(db_session, abreu, window, group)
    db_session.commit()
    return {"teacher": teacher, "student": abreu, "window": window}


# ── Global search ────────────────────────────────────────────────────────────

def test_search_still_answers_teachers_subjects_and_groups_to_clients_that_ignore_the_new_keys(client, world):
    body = client.get(SEARCH, params={"q": "Anatomía"}).json()

    assert body["teachers"] == [{"ci": "7001001", "full_name": "Rosa Anatomía Quispe", "email": "7001001@example.com"}]
    assert {item["subject"] for item in body["subjects"]} == {"Anatomía Humana I", "Anatomía Humana II"}
    assert {item["group_code"] for item in body["groups"]} == {"M-1", "N-1"}


def test_search_finds_a_student_by_surname_and_by_document(client, world):
    by_name = client.get(SEARCH, params={"q": "Abreu"}).json()["students"]
    by_document = client.get(SEARCH, params={"q": "036323"}).json()["students"]

    expected = [{"id": world["student"].id, "full_name": "Antonio Ericles Abreu Da Rocha",
                 "document_number": "I-036323682"}]
    assert by_name == expected
    assert by_document == expected


def test_search_students_expose_only_what_the_staff_list_already_shows(client, world):
    student = client.get(SEARCH, params={"q": "Abreu"}).json()["students"][0]

    assert set(student) == {"id", "full_name", "document_number"}
    assert "Secreta" not in str(client.get(SEARCH, params={"q": "Abreu"}).json())


def test_search_finds_the_reenrollment_request_of_a_student(client, world):
    requests = client.get(SEARCH, params={"q": "Abreu"}).json()["requests"]

    assert len(requests) == 1
    assert requests[0]["full_name"] == "Antonio Ericles Abreu Da Rocha"
    assert requests[0]["document_number"] == "I-036323682"
    assert (requests[0]["status"], requests[0]["term_code"]) == ("pendiente", "I/2027")
    assert set(requests[0]) == {"id", "full_name", "document_number", "status", "term_code"}


def test_search_without_a_match_returns_empty_groups(client, world):
    body = client.get(SEARCH, params={"q": "Zzzzzz"}).json()

    assert body["students"] == [] and body["requests"] == []
    assert body["teachers"] == [] and body["subjects"] == [] and body["groups"] == []


def test_search_groups_and_subjects_carry_what_is_needed_to_open_their_schedule(client, db_session, world):
    body = client.get(SEARCH, params={"q": "Anatomía"}).json()

    assert {(item["group_code"], item["semester"]) for item in body["groups"]} == {("M-1", 1), ("N-1", 2)}
    assert {(item["subject"], item["semester"]) for item in body["subjects"]} == {
        ("Anatomía Humana I", "PRIMERO"), ("Anatomía Humana II", "SEGUNDO"),
    }
    assert body["academic_period"] == app_settings_service.get_active_academic_period(db_session)


def test_search_caps_every_group_at_five_results(client, db_session):
    program = _program(db_session)
    group = AcademicGroup(program_id=program.id, academic_period="II/2026", semester=1, shift="M", code="M-01")
    window = ReenrollmentWindow(term_code="I/2027", starts_on=date(2026, 12, 1), ends_on=date(2026, 12, 20))
    db_session.add_all([group, window])
    db_session.flush()
    for index in range(8):
        student = _student(db_session, f"900{index}", f"Zeta{index}", "Cupo")
        _request(db_session, student, window, group)
        _teacher(db_session, ci=f"800{index}", name=f"Zeta Docente {index}")
    db_session.commit()

    body = client.get(SEARCH, params={"q": "Zeta"}).json()

    assert (len(body["students"]), len(body["requests"]), len(body["teachers"])) == (5, 5, 5)


def test_search_treats_wildcards_of_the_term_as_text(client, world):
    body = client.get(SEARCH, params={"q": "%%"}).json()

    assert body["students"] == [] and body["requests"] == []


def test_search_treats_wildcards_of_the_term_as_text_for_teachers_too(client, db_session, world):
    _teacher(db_session, ci="7002002", name="Ana_Prueba Rojas")
    _teacher(db_session, ci="7003003", name="Anaxprueba Rojas")
    _teacher(db_session, ci="7004004", name="Carlos 100% Soto")
    db_session.commit()

    for term in ("__", "%%", "\\\\"):
        assert client.get(SEARCH, params={"q": term}).json()["teachers"] == []
    assert [t["ci"] for t in client.get(SEARCH, params={"q": "a_p"}).json()["teachers"]] == ["7002002"]
    assert [t["ci"] for t in client.get(SEARCH, params={"q": "100%"}).json()["teachers"]] == ["7004004"]
    assert [t["ci"] for t in client.get(SEARCH, params={"q": "Rosa"}).json()["teachers"]] == ["7001001"]


def test_search_finds_a_teacher_by_a_fragment_with_a_backslash(client, db_session, world):
    _teacher(db_session, ci="7005005", name="Back\\slash Rojas")
    db_session.commit()

    assert [t["ci"] for t in client.get(SEARCH, params={"q": "k\\s"}).json()["teachers"]] == ["7005005"]
    assert client.get(SEARCH, params={"q": "\\\\"}).json()["teachers"] == []


def test_search_rejects_a_term_shorter_than_two_characters(client, world):
    assert client.get(SEARCH, params={"q": "A"}).status_code == 422


def test_search_is_for_administrators_only(client, db_session, world):
    headers = _docente_headers(db_session)

    assert client.get(SEARCH, params={"q": "Abreu"}, headers=headers).status_code == 403
    client.headers.pop("Authorization")
    assert client.get(SEARCH, params={"q": "Abreu"}).status_code == 401


# ── Period context ───────────────────────────────────────────────────────────

def test_periods_billing_period_is_the_latest_attendance_month(client, db_session):
    teacher = _teacher(db_session)
    designation = _designation(db_session, teacher)
    for month, year in ((10, 2026), (11, 2026)):
        db_session.add(AttendanceRecord(
            teacher_ci=teacher.ci, designation_id=designation.id, date=date(year, month, 5), scheduled_start=time(8, 0), scheduled_end=time(9, 30),
            status="ATTENDED", academic_hours=2, month=month, year=year,
        ))
    db_session.add(PlanillaOutput(month=12, year=2026, total_payment=Decimal("1")))
    db_session.commit()

    assert client.get(PERIODS).json()["billing"] == {"month": 11, "year": 2026}


def test_periods_billing_period_falls_back_to_the_latest_planilla_and_matches_the_dashboard(client, db_session):
    db_session.add(PlanillaOutput(month=9, year=2026, total_payment=Decimal("1")))
    db_session.add(PracticePlanillaOutput(month=10, year=2026, total_payment=Decimal("1")))
    db_session.commit()

    summary = client.get("/api/dashboard/summary").json()
    billing = client.get(PERIODS).json()["billing"]

    assert billing == {"month": 10, "year": 2026}
    assert (summary["billing_period_month"], summary["billing_period_year"]) == (10, 2026)


def test_periods_billing_period_is_null_without_data(client):
    summary = client.get("/api/dashboard/summary").json()

    assert client.get(PERIODS).json()["billing"] is None
    assert (summary["billing_period_month"], summary["billing_period_year"]) == (None, None)


def test_periods_lists_the_academic_periods_that_exist_newest_first_with_the_active_one(client, db_session):
    program = _program(db_session)
    subject = AcademicSubject(code="ANA-1", name="Anatomía I")
    db_session.add(subject)
    db_session.flush()
    teacher = _teacher(db_session)
    db_session.add_all([
        SubjectOffering(subject_id=subject.id, program_id=program.id, academic_period="II/2026", semester=1,
                        theory_hours=4),
        AcademicGroup(program_id=program.id, academic_period="I/2026", semester=1, shift="M", code="M-01"),
        AcademicScheduleDraft(program_id=program.id, academic_period="I/2027", name="Borrador", normalized_name="b"),
        TeacherAvailability(teacher_ci=teacher.ci, academic_period="II/2026", weekday="monday",
                            start_time=time(8, 0), end_time=time(10, 0)),
    ])
    _designation(db_session, teacher, period="II/2025")
    app_settings_service.update_setting(db_session, app_settings_service.KEY_ACTIVE_ACADEMIC_PERIOD, "II/2026")
    db_session.commit()

    academic = client.get(PERIODS).json()["academic"]

    assert academic["active"] == "II/2026"
    assert academic["periods"] == ["I/2027", "II/2026", "I/2026", "II/2025"]


def test_periods_always_offers_the_active_period_even_when_nothing_uses_it_yet(client, db_session):
    app_settings_service.update_setting(db_session, app_settings_service.KEY_ACTIVE_ACADEMIC_PERIOD, "I/2027")
    db_session.commit()

    academic = client.get(PERIODS).json()["academic"]

    assert academic == {"active": "I/2027", "periods": ["I/2027"]}


def test_periods_is_for_administrators_only(client, db_session):
    headers = _docente_headers(db_session)

    assert client.get(PERIODS, headers=headers).status_code == 403
    client.headers.pop("Authorization")
    assert client.get(PERIODS).status_code == 401
