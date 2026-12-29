"""UX wave 2, students and enrollment (S3, S5): inbox sort, bulk assignment, and the extra fields of the student list and detail."""
from __future__ import annotations

from datetime import datetime

import pytest

from app.models.activity_log import ActivityLog
from app.models.student_portal import ReenrollmentRequest, ReenrollmentRequestEvent
from tests.test_reenrollment_api import ADMIN
from tests.test_reenrollment_eligibility import II_2025, I_2026, _load
from tests.test_reenrollment_tickets import (  # noqa: F401  (the fixtures are used by name)
    _me, _send, _staff, _stop_being_al_dia, frozen_today, world,
)

RECORDS = "/api/admin/academic-records"
ROW_KEYS = {"released_at", 
    "id", "student_id", "document_number", "full_name", "is_foreign", "migration_regularizado", "target_semester",
    "main_group_code", "main_group_shift", "status", "recursado_count", "unscheduled_count", "pending_count",
    "scholarship_label", "review_required", "review_reason", "submitted_at", "payment", "assignee",
}
STUDENT_KEYS = {
    "id", "document_number", "full_name", "nationality", "is_foreign", "legacy_enrollment_status", "last_term",
    "record_count",
}


# These tests start from a request Finance has in order: the plantillas are not what they check.
pytestmark = pytest.mark.usefixtures("finance_in_order")


def _ids(client, **params):
    response = client.get(f"{ADMIN}/requests", params=params)
    assert response.status_code == 200, response.text
    return [row["id"] for row in response.json()["items"]]


@pytest.fixture
def two_requests(client, db_session, world):
    """The older request (semester 5) of GOOD-TKT and the newer one (semester 3) of OTHER-TKT."""
    older, _ = _send(client, world, "good")
    newer, _ = _send(client, world, "other")
    db_session.get(ReenrollmentRequest, older).submitted_at = datetime(2026, 12, 1, 9, 0)
    db_session.get(ReenrollmentRequest, older).target_semester = 5
    db_session.get(ReenrollmentRequest, newer).submitted_at = datetime(2026, 12, 2, 9, 0)
    db_session.flush()
    return older, newer


# ── A-2: sorting the inbox on the server ─────────────────────────────────────

def test_the_inbox_without_sort_keeps_the_oldest_first_order_and_its_row_shape(client, two_requests):
    older, newer = two_requests
    body = client.get(f"{ADMIN}/requests").json()
    assert [row["id"] for row in body["items"]] == [older, newer]
    assert set(body["items"][0]) == ROW_KEYS
    assert _ids(client, sort="submitted") == [older, newer]


def test_the_inbox_sorts_by_submission_date_in_both_directions(client, two_requests):
    older, newer = two_requests
    assert _ids(client, sort="submitted", dir="asc") == [older, newer]
    assert _ids(client, sort="submitted", dir="desc") == [newer, older]


def test_the_inbox_sorts_by_semester_with_the_submission_date_as_tiebreak(client, two_requests):
    older, newer = two_requests
    assert _ids(client, sort="semester", dir="asc") == [newer, older]
    assert _ids(client, sort="semester", dir="desc") == [older, newer]


def test_the_inbox_sorts_by_student_name(client, db_session, two_requests):
    older, newer = two_requests
    names = {i: db_session.get(ReenrollmentRequest, i).student.full_name for i in (older, newer)}
    expected = sorted(names, key=lambda i: names[i].lower())
    assert _ids(client, sort="student", dir="asc") == expected
    assert _ids(client, sort="student", dir="desc") == expected[::-1]


def test_the_inbox_sorts_by_payment_status_before_paginating(client, world, two_requests):
    older, newer = two_requests
    _stop_being_al_dia(client, world, "good")
    # al_dia < no_al_dia: the page boundary falls between the two rows, so the sort is global, not per page.
    assert _ids(client, sort="payment", dir="asc", page_size=1) == [newer]
    assert _ids(client, sort="payment", dir="asc", page_size=1, page=2) == [older]
    assert _ids(client, sort="payment", dir="desc") == [older, newer]
    body = client.get(f"{ADMIN}/requests", params={"sort": "payment", "dir": "desc"}).json()
    assert [row["payment"]["status"] for row in body["items"]] == ["no_al_dia", "al_dia"]
    assert body["total"] == 2


def test_a_sorted_inbox_keeps_the_filters_and_the_total(client, two_requests):
    older, newer = two_requests
    body = client.get(f"{ADMIN}/requests", params={"sort": "semester", "dir": "desc", "semester": 5}).json()
    assert ([row["id"] for row in body["items"]], body["total"]) == ([older], 1)


@pytest.mark.parametrize("params", [{"sort": "nope"}, {"dir": "sideways"}, {"sort": "payment", "dir": "up"}])
def test_the_inbox_refuses_an_unknown_sort_or_direction(client, two_requests, params):
    assert client.get(f"{ADMIN}/requests", params=params).status_code == 422


# ── A-2: bulk assignment in one transaction ──────────────────────────────────

BULK = f"{ADMIN}/requests/bulk-assignee"


def _assignee_of(db_session, request_id):
    db_session.expire_all()
    return db_session.get(ReenrollmentRequest, request_id).assigned_to_id


def test_bulk_assignment_assigns_every_row_and_answers_one_result_per_row(client, db_session, two_requests):
    older, newer = two_requests
    me = _me(client, db_session)

    response = client.post(BULK, json={"request_ids": [older, newer], "user_id": me.id})

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["assignee"] == {"id": me.id, "full_name": "Test Admin"}
    assert (body["assigned"], body["unchanged"], body["failed"]) == (2, 0, 0)
    assert body["results"] == [
        {"id": older, "status": "assigned", "detail": None},
        {"id": newer, "status": "assigned", "detail": None},
    ]
    assert [_assignee_of(db_session, i) for i in (older, newer)] == [me.id, me.id]
    kinds = [e.kind for e in db_session.query(ReenrollmentRequestEvent).filter_by(request_id=older)]
    assert kinds[-1] == "assigned"


def test_bulk_assignment_to_a_colleague_and_back_to_nobody(client, db_session, two_requests):
    older, newer = two_requests
    colleague = _staff(db_session, "COL-BULK", "Colega Masivo")
    client.post(BULK, json={"request_ids": [older, newer], "user_id": colleague.id})
    assert [_assignee_of(db_session, i) for i in (older, newer)] == [colleague.id, colleague.id]

    freed = client.post(BULK, json={"request_ids": [older, newer], "user_id": None})

    assert freed.status_code == 200
    assert freed.json()["assignee"] is None
    assert [_assignee_of(db_session, i) for i in (older, newer)] == [None, None]
    assert [r["status"] for r in freed.json()["results"]] == ["assigned", "assigned"]


def test_bulk_assignment_reports_rows_that_already_had_that_person_as_unchanged_and_records_nothing_for_them(
    client, db_session, two_requests,
):
    older, newer = two_requests
    me = _me(client, db_session)
    client.put(f"{ADMIN}/requests/{older}/assignee", json={"user_id": me.id})
    before = db_session.query(ReenrollmentRequestEvent).filter_by(request_id=older).count()

    body = client.post(BULK, json={"request_ids": [older, newer], "user_id": me.id}).json()

    assert [r["status"] for r in body["results"]] == ["unchanged", "assigned"]
    assert (body["assigned"], body["unchanged"]) == (1, 1)
    assert db_session.query(ReenrollmentRequestEvent).filter_by(request_id=older).count() == before


def test_bulk_assignment_reports_an_unknown_request_and_still_assigns_the_rest(client, db_session, two_requests):
    older, _newer = two_requests
    me = _me(client, db_session)

    body = client.post(BULK, json={"request_ids": [999999, older], "user_id": me.id}).json()

    assert body["results"] == [
        {"id": 999999, "status": "not_found", "detail": "Solicitud de rematrícula no encontrada"},
        {"id": older, "status": "assigned", "detail": None},
    ]
    assert (body["assigned"], body["failed"]) == (1, 1)
    assert _assignee_of(db_session, older) == me.id


def test_bulk_assignment_to_someone_who_cannot_take_requests_changes_nothing(client, db_session, two_requests):
    older, newer = two_requests
    teacher = _staff(db_session, "DOC-BULK", "Docente", role="docente")
    inactive = _staff(db_session, "OFF-BULK", "Colega de baja", active=False)

    for target in (teacher.id, inactive.id, 987654):
        response = client.post(BULK, json={"request_ids": [older, newer], "user_id": target})
        assert response.status_code == 422
        assert response.json()["detail"] == "Solo se puede asignar a personal de Registro activo"
    assert [_assignee_of(db_session, i) for i in (older, newer)] == [None, None]
    # Even when none of the rows exists, a target that cannot take requests is refused.
    assert client.post(BULK, json={"request_ids": [999999], "user_id": teacher.id}).status_code == 422


def test_bulk_assignment_commits_once_and_writes_one_log_entry(client, db_session, monkeypatch, two_requests):
    older, newer = two_requests
    me = _me(client, db_session)
    commits = []
    real_commit = db_session.commit
    monkeypatch.setattr(db_session, "commit", lambda: (commits.append(1), real_commit())[1])
    before = db_session.query(ActivityLog).filter(ActivityLog.category == "reenrollment").count()

    assert client.post(BULK, json={"request_ids": [older, newer], "user_id": me.id}).status_code == 200

    assert len(commits) == 1
    logs = db_session.query(ActivityLog).filter(ActivityLog.category == "reenrollment").all()
    assert len(logs) == before + 1
    assert (logs[-1].action, logs[-1].details["request_ids"], logs[-1].details["assignee_id"]) == (
        "bulk_assign_reenrollment_requests", [older, newer], me.id)


def test_bulk_assignment_ignores_repeated_ids(client, db_session, two_requests):
    older, _newer = two_requests
    me = _me(client, db_session)
    body = client.post(BULK, json={"request_ids": [older, older], "user_id": me.id}).json()
    assert [r["id"] for r in body["results"]] == [older]


@pytest.mark.parametrize("ids", [[], list(range(1, 102))])
def test_bulk_assignment_takes_between_one_and_one_hundred_requests(client, db_session, ids):
    me = _me(client, db_session)
    assert client.post(BULK, json={"request_ids": ids, "user_id": me.id}).status_code == 422


def test_the_single_assignment_endpoint_still_works_for_clients_that_do_not_use_the_bulk_one(client, db_session, two_requests):
    older, _ = two_requests
    me = _me(client, db_session)
    taken = client.put(f"{ADMIN}/requests/{older}/assignee", json={"user_id": me.id})
    assert (taken.status_code, taken.json()) == (200, {"id": older, "assignee": {"id": me.id, "full_name": "Test Admin"}})


# ── M-5: student list ────────────────────────────────────────────────────────

def _list(client, **params):
    response = client.get(f"{RECORDS}/students", params=params)
    assert response.status_code == 200, response.text
    return response.json()


def test_the_student_list_without_options_keeps_its_order_and_old_fields(client, world):
    body = _list(client)
    assert STUDENT_KEYS <= set(body["items"][0])
    assert {"total", "page", "page_size"} <= set(body)
    assert [i["document_number"] for i in _list(client, sort="name", dir="asc")["items"]] == [
        i["document_number"] for i in body["items"]]


def test_the_student_list_sorts_by_document_in_both_directions(client, world):
    ascending = [i["document_number"] for i in _list(client, sort="document", dir="asc")["items"]]
    descending = [i["document_number"] for i in _list(client, sort="document", dir="desc")["items"]]
    assert ascending == sorted(ascending) and descending == ascending[::-1]


def test_the_student_list_sorts_by_subjects_taken_and_last_term_before_paginating(client, db_session, world):
    # AAA-OLD sorts first alphabetically but studied one subject, long ago; ZZZ-REC sorts last with the most subjects.
    _load(db_session, "AAA-OLD", [("Anatomía Humana I MRF-0100", "Aprobado", 80, II_2025)])
    _load(db_session, "ZZZ-REC", [
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
        ("Salud Pública Comunidad I SPC-0100", "Aprobado", 75, I_2026),
    ])
    docs = lambda **p: [i["document_number"] for i in _list(client, **p)["items"]]  # noqa: E731
    assert docs()[0] == "AAA-OLD" and docs()[-1] == "ZZZ-REC"

    assert docs(sort="records", dir="desc", page_size=1) == ["ZZZ-REC"]
    assert docs(sort="records", dir="asc", page_size=1) == ["AAA-OLD"]
    assert docs(sort="records", dir="desc", page_size=1, page=2) not in (["ZZZ-REC"], ["AAA-OLD"])
    assert docs(sort="last_term", dir="asc")[0] == "AAA-OLD"
    assert docs(sort="last_term", dir="desc")[-1] == "AAA-OLD"
    assert docs(sort="name", dir="desc")[0] == "ZZZ-REC"
    assert docs(sort="status", dir="asc")  # students without a status are listed too
    assert _list(client, sort="records")["total"] == _list(client)["total"] == 4


def test_the_student_list_refuses_an_unknown_sort(client, world):
    assert client.get(f"{RECORDS}/students", params={"sort": "nope"}).status_code == 422
    assert client.get(f"{RECORDS}/students", params={"dir": "up"}).status_code == 422


def test_the_student_list_keeps_its_rows_unless_the_overview_is_asked_for(client, db_session, world):
    _send(client, world, "good")
    assert {frozenset(item) for item in _list(client)["items"]} == {frozenset(STUDENT_KEYS)}
    assert {frozenset(item) for item in _list(client, overview="false")["items"]} == {frozenset(STUDENT_KEYS)}


def test_the_student_list_overview_says_whether_each_student_has_a_portal_account_and_a_request(client, db_session, world):
    sent, _ = _send(client, world, "good")  # also creates the portal account of GOOD-TKT
    by_document = {i["document_number"]: i for i in _list(client, overview="true")["items"]}
    good, other = by_document["GOOD-TKT"], by_document["OTHER-TKT"]

    assert good["account"]["is_active"] is True and "must_change_password" in good["account"]
    assert good["reenrollment"] == {"request_id": sent, "status": "pendiente", "term_code": "I/2027"}
    assert other["account"] is None
    assert other["reenrollment"] is None


def test_the_student_list_shows_the_request_status_of_the_current_window(client, db_session, world):
    sent, _ = _send(client, world, "good")
    client.post(f"{ADMIN}/requests/{sent}/observe", json={"reason": "otro", "message": "Falta una firma."})
    good = next(i for i in _list(client, overview="true")["items"] if i["document_number"] == "GOOD-TKT")
    assert good["reenrollment"]["status"] == "observada"


# ── M-8: student detail ──────────────────────────────────────────────────────

def test_the_student_detail_keeps_its_answer_unless_the_overview_is_asked_for(client, db_session, world):
    _send(client, world, "good")
    detail = client.get(f"{RECORDS}/students/{world['good'].id}").json()
    assert set(detail) == {"student", "history", "account"}


def test_the_student_detail_overview_links_the_request_of_the_current_window(client, db_session, world):
    sent, _ = _send(client, world, "good")
    good = world["good"]
    detail = client.get(f"{RECORDS}/students/{good.id}", params={"overview": "true"}).json()
    assert detail["reenrollment"] == {
        "request_id": sent, "status": "pendiente", "term_code": "I/2027", "target_semester": 3,
        "window_id": detail["reenrollment"]["window_id"],
    }
    assert {"student", "history", "account"} <= set(detail)


def test_the_student_detail_without_a_request_has_no_reenrollment(client, world):
    detail = client.get(f"{RECORDS}/students/{world['other'].id}", params={"overview": "true"}).json()
    assert detail["reenrollment"] is None
    assert {"student", "history", "account"} <= set(detail)
