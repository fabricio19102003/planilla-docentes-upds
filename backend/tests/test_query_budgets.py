"""SQL statement budgets of the student portal and the staff re-enrollment inbox (phase0-hardening S5).

Each budget is checked through the public endpoint, counting every statement the request sends to the database
(authentication included). The audit measured 81 / 116 / 58 / 40 / 33 statements for these endpoints: one query
per curriculum subject (``academic_subjects``) or per student (``students``).
"""
from __future__ import annotations

from collections import Counter
from contextlib import contextmanager
from datetime import date, datetime
from typing import Iterator

import pytest
from sqlalchemy import event

from app.models.academic_records import CurriculumSubject
from app.models.teacher import Teacher
from app.models.student_portal import ReenrollmentRequest
from app.services import academic_records_service, intensive_courses, reenrollment, subject_categories
from tests.test_intensive_courses_api import _create as _create_course
from tests.test_intensive_courses_api import _settings as _course_settings
from tests.test_reenrollment_api import ADMIN, PORTAL, _group, _ready, _student_token, _window
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as

# These tests start from a request Finance has in order: the plantillas are not what they check.
pytestmark = pytest.mark.usefixtures("finance_in_order")

TODAY = date(2026, 12, 10)
INBOX_EXTRA_STUDENTS = 14
BUDGETS = {"me": 10, "history": 6, "reenrollment": 20, "intensive_courses": 15, "inbox": 12}
_BOOKKEEPING = ("SAVEPOINT", "RELEASE SAVEPOINT", "ROLLBACK TO SAVEPOINT")


@pytest.fixture(autouse=True)
def frozen_today(monkeypatch):
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: TODAY)
    monkeypatch.setattr(intensive_courses, "bolivia_today", lambda: TODAY)


@contextmanager
def count_queries(db_session) -> Iterator[list[str]]:
    """Every statement the database receives while the block runs (test savepoint bookkeeping left out)."""
    statements: list[str] = []
    engine = db_session.get_bind().engine

    def record(conn, cursor, statement, parameters, context, executemany):
        if not statement.lstrip().upper().startswith(_BOOKKEEPING):
            statements.append(statement)

    event.listen(engine, "before_cursor_execute", record)
    try:
        yield statements
    finally:
        event.remove(engine, "before_cursor_execute", record)


def build_world(client, db_session) -> dict:
    """A failing student with a submitted request and an intensive course to take, plus a busy staff inbox."""
    academic_records_service.load_default_curriculum(db_session)
    db_session.add(Teacher(ci="T-100", full_name="Docente Cien"))
    db_session.flush()
    subject_categories.fill_missing(db_session.connection())  # the intensive course needs a classified subject
    assert _course_settings(client).status_code == 200
    _create_course(client)

    failing = _load(db_session, "BUD-FAIL", [
        ("Inglés Técnico I LIN-0130", "Reprobado", 40, I_2026),
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    group = _group(db_session, 3, "M-01", capacity=100)
    _ready(db_session, group)
    window = _window(client)
    token = _student_token(client, failing)
    submitted = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token), json={"main_group_id": group.id})
    assert submitted.status_code == 200, submitted.text
    request_id = submitted.json()["id"]

    for index in range(INBOX_EXTRA_STUDENTS):
        student = _load(db_session, f"BUD-{index:02d}", [("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026)])
        db_session.add(ReenrollmentRequest(
            student_id=student.id, window_id=window["id"], target_semester=3, main_group_id=group.id,
            snapshot={"scholarship": {"label": "Sin beca"}}, submitted_at=datetime(2026, 12, 2, 9, index),
        ))
    db_session.flush()
    assert db_session.query(CurriculumSubject).count() > 60  # the bundled plan: one slot per subject
    return {"token": token, "student_id": failing.id, "request_id": request_id, "main_group": group}


@pytest.fixture
def world(client, db_session):
    return build_world(client, db_session)


def _statements_for(client, db_session, path: str, headers=None) -> list[str]:
    """The statements one GET sends, from a session that has not seen any of the rows before (as in production)."""
    db_session.flush()
    db_session.expunge_all()
    with count_queries(db_session) as statements:
        response = client.get(path, headers=headers)
    assert response.status_code == 200, response.text
    return statements


def _assert_within(budget: int, statements: list[str]) -> None:
    repeated = Counter(" ".join(s.split())[:110] for s in statements)
    assert len(statements) <= budget, f"{len(statements)} statements, budget {budget}:\n" + "\n".join(
        f"  x{count:<3} {sql}" for sql, count in repeated.most_common(6))


def test_me_stays_within_its_budget_and_does_not_build_the_history(client, db_session, world):
    statements = _statements_for(client, db_session, f"{PORTAL}/me", _as(world["token"]))

    _assert_within(BUDGETS["me"], statements)
    assert not any("student_subject_records" in s for s in statements)


def test_history_stays_within_its_budget(client, db_session, world):
    _assert_within(BUDGETS["history"], _statements_for(client, db_session, f"{PORTAL}/history", _as(world["token"])))


def test_history_without_a_plan_stays_within_its_budget(client, db_session, world):
    from app.models.academic_records import Student

    db_session.get(Student, world["student_id"]).curriculum_plan_id = None
    db_session.flush()
    _assert_within(7, _statements_for(client, db_session, f"{PORTAL}/history", _as(world["token"])))


def test_history_reads_the_plan_and_the_records_once(client, db_session, world):
    statements = _statements_for(client, db_session, f"{PORTAL}/history", _as(world["token"]))

    for table in ("FROM student_subject_records", "FROM curriculum_plans", "FROM curriculum_subjects"):
        assert sum(table in s for s in statements) == 1, table


def test_reenrollment_stays_within_its_budget(client, db_session, world):
    _assert_within(
        BUDGETS["reenrollment"], _statements_for(client, db_session, f"{PORTAL}/reenrollment", _as(world["token"])))


def test_intensive_courses_stay_within_their_budget(client, db_session, world):
    _assert_within(BUDGETS["intensive_courses"],
                   _statements_for(client, db_session, f"{PORTAL}/intensive-courses", _as(world["token"])))


def test_the_staff_inbox_stays_within_its_budget_for_a_full_page(client, db_session, world):
    statements = _statements_for(client, db_session, f"{ADMIN}/requests")
    assert client.get(f"{ADMIN}/requests").json()["total"] == INBOX_EXTRA_STUDENTS + 1

    _assert_within(BUDGETS["inbox"], statements)


def test_the_inbox_statement_count_does_not_grow_with_the_page(client, db_session, world):
    """Not one query per student: a fuller page costs the same statements."""
    first = len(_statements_for(client, db_session, f"{ADMIN}/requests"))
    group = _group(db_session, 3, "N-01", shift="N", capacity=100)
    window_id = db_session.query(ReenrollmentRequest).first().window_id
    for index in range(10):
        student = _load(db_session, f"BUD-X{index:02d}", [("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026)])
        db_session.add(ReenrollmentRequest(
            student_id=student.id, window_id=window_id, target_semester=3, main_group_id=group.id,
            snapshot={}, submitted_at=datetime(2026, 12, 3, 10, index),
        ))
    db_session.flush()
    second = len(_statements_for(client, db_session, f"{ADMIN}/requests"))

    assert second == first
