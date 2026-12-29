"""The admin fixes one subject per elective slot of a re-enrollment window (reenrollment-launch-readiness S8)."""
from __future__ import annotations

from datetime import time

import pytest

from app.models.academic_management import AcademicSubject
from app.models.academic_records import CurriculumPlan, CurriculumSubject
from app.models.activity_log import ActivityLog
from app.models.student_portal import ReenrollmentRequest, ReenrollmentWindowElective
from app.services import reenrollment
from app.services import reenrollment_eligibility as eligibility
from tests.payments_support import pay
from tests.test_reenrollment_api import ADMIN, PORTAL, TODAY, _group, _ready, _student_token, _window
from tests.test_reenrollment_clashes import _add_block
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as

# These tests start from a request Finance has in order: the plantillas are not what they check.
pytestmark = pytest.mark.usefixtures("finance_in_order")

T = time
DEFAULT_ELECTIVES = [("Electiva I", 8), ("Electiva 3", 10), ("Electiva 4", 10), ("Electiva 2", 10)]


@pytest.fixture(autouse=True)
def frozen_today(monkeypatch):
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: TODAY)


@pytest.fixture
def world(client, db_session):
    good = _load(db_session, "ELE-GOOD", [
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    plan = db_session.query(CurriculumPlan).one()
    slot = CurriculumSubject(plan_id=plan.id, semester=3, position=99, slot_name="Electiva Test", theory_hours=2,
                             practice_hours=0, credits=2, is_elective=True)
    db_session.add(slot)
    subjects = {code: AcademicSubject(code=code, name=name) for code, name in (
        ("ELE 7001", "Medicina del Deporte"), ("ELE 7002", "Nutrición Clínica"))}
    db_session.add_all(subjects.values())
    main = _group(db_session, 3, "M-01", capacity=30)
    _ready(db_session, main)
    db_session.flush()
    plain = db_session.query(CurriculumSubject).filter_by(plan_id=plan.id, slot_name="Fisiología I").one()
    return {"good": good, "slot": slot, "plain": plain, "subjects": subjects, "main": main}


def _put(client, window, slot_id, subject_id):
    return client.put(f"{ADMIN}/windows/{window['id']}/electives", json={"slot_id": slot_id, "subject_id": subject_id})


def _view(client, student):
    token = _student_token(client, student)
    return token, client.get(f"{PORTAL}/reenrollment", headers=_as(token)).json()


def _elective(regular):
    return next(item for item in regular if item["is_elective"])


def _rows(db_session):
    db_session.expire_all()
    return db_session.query(ReenrollmentWindowElective).count()


# ── The admin endpoints ──────────────────────────────────────────────────────

def test_the_admin_lists_the_elective_slots_with_no_subject_assigned(client, world):
    window = _window(client)

    response = client.get(f"{ADMIN}/windows/{window['id']}/electives")

    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["window_id"], body["term_code"]) == (window["id"], "I/2027")
    assert [(s["name"], s["semester"], s["subject"]) for s in body["slots"]] == [
        ("Electiva Test", 3, None), *[(name, semester, None) for name, semester in DEFAULT_ELECTIVES],
    ]
    assert body["slots"][0]["slot_id"] == world["slot"].id


def test_assigning_a_subject_shows_it_in_the_list_and_is_logged(client, db_session, world):
    window = _window(client)
    ele = world["subjects"]["ELE 7001"]

    response = _put(client, window, world["slot"].id, ele.id)

    assert response.status_code == 200, response.text
    slot = next(s for s in response.json()["slots"] if s["slot_id"] == world["slot"].id)
    assert slot["subject"] == {"id": ele.id, "code": "ELE 7001", "name": "Medicina del Deporte"}
    again = client.get(f"{ADMIN}/windows/{window['id']}/electives").json()
    assert next(s for s in again["slots"] if s["slot_id"] == world["slot"].id)["subject"]["code"] == "ELE 7001"
    log = db_session.query(ActivityLog).filter(ActivityLog.action == "assign_reenrollment_elective").one()
    assert (log.category, log.details["window_id"], log.details["slot_id"], log.details["subject_code"]) == (
        "reenrollment", window["id"], world["slot"].id, "ELE 7001")


def test_assigning_again_replaces_the_subject_and_clearing_removes_it(client, db_session, world):
    window = _window(client)
    slot_id = world["slot"].id
    _put(client, window, slot_id, world["subjects"]["ELE 7001"].id)

    replaced = _put(client, window, slot_id, world["subjects"]["ELE 7002"].id)
    assert next(s for s in replaced.json()["slots"] if s["slot_id"] == slot_id)["subject"]["code"] == "ELE 7002"
    assert _rows(db_session) == 1

    cleared = _put(client, window, slot_id, None)

    assert cleared.status_code == 200, cleared.text
    assert next(s for s in cleared.json()["slots"] if s["slot_id"] == slot_id)["subject"] is None
    assert _rows(db_session) == 0
    assert db_session.query(ActivityLog).filter(ActivityLog.action == "clear_reenrollment_elective").count() == 1
    assert _put(client, window, slot_id, None).status_code == 200  # clearing an empty slot is harmless


def test_one_subject_cannot_fill_two_elective_slots_of_the_same_window(client, db_session, world):
    window = _window(client)
    ele = world["subjects"]["ELE 7001"]
    other = db_session.query(CurriculumSubject).filter_by(slot_name="Electiva I").one()
    _put(client, window, world["slot"].id, ele.id)

    duplicated = _put(client, window, other.id, ele.id)

    assert (duplicated.status_code, duplicated.json()["detail"]) == (
        422, "La materia ELE 7001 ya está asignada a Electiva Test en esta ventana")
    assert _rows(db_session) == 1
    assert db_session.query(ActivityLog).filter(ActivityLog.action == "assign_reenrollment_elective").count() == 1
    assert _put(client, window, world["slot"].id, ele.id).status_code == 200  # same slot again is fine
    assert _put(client, window, world["slot"].id, None).status_code == 200
    assert _put(client, window, other.id, ele.id).status_code == 200  # free again once the first slot is cleared


def test_the_same_subject_can_fill_one_slot_in_each_of_two_windows(client, db_session, world):
    _ready(db_session, _group(db_session, 3, "M-01", capacity=30, period="II/2027"))  # a window needs a ready group
    first = _window(client)
    second = _window(client, starts="2027-06-01", ends="2027-06-20", term="II/2027")
    ele = world["subjects"]["ELE 7001"]

    assert _put(client, first, world["slot"].id, ele.id).status_code == 200
    assert _put(client, second, world["slot"].id, ele.id).status_code == 200
    assert _rows(db_session) == 2


def test_a_slot_that_is_not_an_elective_is_refused_and_stores_nothing(client, db_session, world):
    window = _window(client)

    response = _put(client, window, world["plain"].id, world["subjects"]["ELE 7001"].id)

    assert (response.status_code, response.json()["detail"]) == (422, "Fisiología I no es una electiva")
    assert _rows(db_session) == 0
    assert db_session.query(ActivityLog).filter(ActivityLog.action == "assign_reenrollment_elective").count() == 0


def test_an_unknown_subject_slot_or_window_is_404_and_stores_nothing(client, db_session, world):
    window = _window(client)

    subject = _put(client, window, world["slot"].id, 999_999)
    slot = _put(client, window, 999_999, world["subjects"]["ELE 7001"].id)
    no_window = client.put(f"{ADMIN}/windows/9999/electives",
                           json={"slot_id": world["slot"].id, "subject_id": world["subjects"]["ELE 7001"].id})
    listing = client.get(f"{ADMIN}/windows/9999/electives")

    assert [(r.status_code, r.json()["detail"]) for r in (subject, slot, no_window, listing)] == [
        (404, "Materia no encontrada"), (404, "Espacio de electiva no encontrado"),
        (404, "Ventana de rematrícula no encontrada"), (404, "Ventana de rematrícula no encontrada"),
    ]
    assert _rows(db_session) == 0


def test_an_assignment_belongs_to_its_window_only(client, db_session, world):
    _ready(db_session, _group(db_session, 3, "M-01", capacity=30, period="II/2027"))  # a window needs a ready group
    first = _window(client)
    second = _window(client, starts="2027-06-01", ends="2027-06-20", term="II/2027")
    _put(client, first, world["slot"].id, world["subjects"]["ELE 7001"].id)

    other = client.get(f"{ADMIN}/windows/{second['id']}/electives").json()

    assert next(s for s in other["slots"] if s["slot_id"] == world["slot"].id)["subject"] is None


def test_the_elective_endpoints_need_an_admin(client, world):
    window = _window(client)
    token = _student_token(client, world["good"])

    assert client.get(f"{ADMIN}/windows/{window['id']}/electives", headers=_as(token)).status_code in (401, 403)
    assert client.put(f"{ADMIN}/windows/{window['id']}/electives", headers=_as(token),
                      json={"slot_id": world["slot"].id, "subject_id": None}).status_code in (401, 403)


# ── What the student sees ────────────────────────────────────────────────────

def test_an_unassigned_elective_slot_keeps_showing_the_slot_name(client, world):
    _window(client)

    _, body = _view(client, world["good"])

    assert _elective(body["eligibility"]["regular"]) == {
        "code": None, "name": "Electiva Test", "semester": 3, "is_elective": True,
    }


def test_the_assigned_subject_replaces_the_slot_in_the_regular_list(client, world):
    window = _window(client)
    _put(client, window, world["slot"].id, world["subjects"]["ELE 7001"].id)

    _, body = _view(client, world["good"])

    assert _elective(body["eligibility"]["regular"]) == {
        "code": "ELE 7001", "name": "Medicina del Deporte", "semester": 3, "is_elective": True,
    }
    assert [i["code"] for i in body["eligibility"]["regular"]][-1] == "ELE 7001"


def test_evaluate_without_a_window_keeps_the_slot_unassigned(client, db_session, world):
    window = _window(client)
    _put(client, window, world["slot"].id, world["subjects"]["ELE 7001"].id)

    plain = eligibility.evaluate(db_session, world["good"])
    with_window = eligibility.evaluate(db_session, world["good"], reenrollment.get_window(db_session, window["id"]))

    assert _elective(plain["regular"])["code"] is None
    assert _elective(with_window["regular"])["code"] == "ELE 7001"


def test_the_assigned_code_counts_for_the_clash_check(client, db_session, world):
    _put(client, _window(client), world["slot"].id, world["subjects"]["ELE 7001"].id)
    _add_block(db_session, world["main"], "FUN 0300", "Farmacología", "monday", T(8, 0), T(10, 0))
    _add_block(db_session, world["main"], "ELE 7001", "Medicina del Deporte", "monday", T(9, 0), T(11, 0))
    token = _student_token(client, world["good"])

    response = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token),
                           json={"main_group_id": world["main"].id, "items": []})

    assert (response.status_code, response.json()["detail"]) == (
        422, "Choque de horario: Farmacología (M-01) y Medicina del Deporte (M-01) el lunes de 09:00 a 10:00",
    )


def test_the_assigned_code_reaches_the_snapshot_and_my_schedule(client, db_session, world):
    window = _window(client)
    _put(client, window, world["slot"].id, world["subjects"]["ELE 7001"].id)
    _add_block(db_session, world["main"], "ELE 7001", "Medicina del Deporte", "friday", T(14, 0), T(16, 0))
    token = _student_token(client, world["good"])
    sent = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token),
                       json={"main_group_id": world["main"].id, "items": []})
    assert sent.status_code == 200, sent.text
    pay(client, sent.json()["id"])
    client.post(f"{ADMIN}/requests/{sent.json()['id']}/complete")

    schedule = client.get(f"{PORTAL}/schedule", headers=_as(token)).json()

    assert [(e["source"], e["subject_code"], e["weekday"], e["start_time"]) for e in schedule["entries"]
            if e["subject_code"] == "ELE 7001"] == [("grupo", "ELE 7001", "friday", "14:00")]
    stored = db_session.query(ReenrollmentRequest).one()
    assert "ELE 7001" in [item["code"] for item in stored.snapshot["regular"]]


# ── Readiness ────────────────────────────────────────────────────────────────

def test_readiness_lists_the_elective_slots_without_a_subject(client, world):
    window = _window(client)

    before = client.get(f"{ADMIN}/windows/{window['id']}/readiness").json()["unassigned_electives"]
    _put(client, window, world["slot"].id, world["subjects"]["ELE 7001"].id)
    after = client.get(f"{ADMIN}/windows/{window['id']}/readiness").json()["unassigned_electives"]

    assert [(e["name"], e["semester"]) for e in before] == [("Electiva Test", 3), *DEFAULT_ELECTIVES]
    assert all(set(e) == {"slot_id", "name", "semester"} for e in before)
    assert before[0]["slot_id"] == world["slot"].id
    assert [e["name"] for e in after] == [name for name, _ in DEFAULT_ELECTIVES]
