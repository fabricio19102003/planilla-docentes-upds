"""Student history: semester studied per term and the average of the period before the window (S6, S7)."""
from __future__ import annotations

from datetime import date

from app.models.student_portal import ReenrollmentWindow
from app.services import student_history
from tests.test_reenrollment_eligibility import I_2025, I_2026, II_2025, II_2026, INV_2026, _load

SEM1 = "Anatomía Humana I MRF-0100"
SEM1B = "Salud Pública Comunidad I SPC-0100"
SEM2 = "Anatomía Humana II MRF-0200"
SEM2B = "Bioquímica y Biología Molecular II FUN-0200"


def _window(db_session, term_code):
    db_session.add(ReenrollmentWindow(term_code=term_code, starts_on=date(2000, 1, 1), ends_on=date(2099, 1, 1)))
    db_session.commit()


def _semesters(payload):
    return {item["term"]["code"]: item["studied_semester"] for item in payload["history"]}


def test_each_regular_term_shows_the_semester_with_most_subjects_and_ties_go_higher(db_session):
    student = _load(db_session, "HS-1", [
        (SEM1, "Aprobado", 80, II_2025), (SEM1B, "Aprobado", 70, II_2025), (SEM2, "Aprobado", 60, II_2025),
        (SEM1, "Aprobado", 80, I_2026), (SEM2, "Aprobado", 70, I_2026),  # 1 + 1: the tie goes to semester 2
    ])

    assert _semesters(student_history.student_history(db_session, student)) == {"II/2025": 1, "I/2026": 2}


def test_an_intensive_term_has_no_studied_semester(db_session):
    student = _load(db_session, "HS-2", [(SEM1, "Aprobado", 80, I_2026), (SEM2, "Aprobado", 70, INV_2026)])

    assert _semesters(student_history.student_history(db_session, student)) == {"I/2026": 1, "INV/2026": None}


def test_the_period_average_is_the_one_before_the_window_term(db_session):
    student = _load(db_session, "HS-3", [
        (SEM1, "Aprobado", 80, I_2026), (SEM1B, "Aprobado", 71, I_2026), (SEM2, "Retirado", 0, I_2026),
        (SEM2, "Aprobado", 50, II_2026),
    ])
    _window(db_session, "II/2026")

    # I/2026 is the concluded period; II/2026 (60 would differ) and the withdrawn record do not count.
    assert student_history.student_history(db_session, student)["period_average"] == {
        "term_code": "I/2026", "average": 75.5, "subjects": 2,
    }


def test_a_window_for_the_first_semester_looks_at_the_second_semester_of_the_year_before(db_session):
    student = _load(db_session, "HS-4", [(SEM1, "Aprobado", 60, I_2026), (SEM2, "Reprobado", 40, II_2026)])
    _window(db_session, "I/2027")

    assert student_history.student_history(db_session, student)["period_average"] == {
        "term_code": "II/2026", "average": 40.0, "subjects": 1,
    }


def test_without_a_window_the_last_regular_term_with_final_grades_counts(db_session):
    student = _load(db_session, "HS-5", [
        (SEM1, "Aprobado", 70, I_2025), (SEM2, "Aprobado", 90, I_2026), (SEM2B, "Pendiente", None, II_2026),
        (SEM1, "Aprobado", 10, INV_2026),
    ])

    assert student_history.student_history(db_session, student)["period_average"] == {
        "term_code": "I/2026", "average": 90.0, "subjects": 1,
    }


def test_no_final_grades_in_the_period_means_no_average(db_session):
    student = _load(db_session, "HS-6", [(SEM1, "Aprobado", 80, I_2025), (SEM2, "Pendiente", None, II_2026)])
    _window(db_session, "I/2027")

    assert student_history.student_history(db_session, student)["period_average"] is None
