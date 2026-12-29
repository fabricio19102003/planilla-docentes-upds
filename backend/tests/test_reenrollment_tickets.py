"""Re-enrollment requests as tickets: assignee, history, internal notes and period metrics (reenrollment-tickets S3-S6)."""
from __future__ import annotations

from datetime import datetime, timedelta

import pytest

from app.models.activity_log import ActivityLog
from app.models.student_portal import ReenrollmentRequest, ReenrollmentRequestEvent
from app.models.user import User
from app.services import reenrollment
from app.services.auth_service import auth_service
from tests.payments_support import pay, row, upload, xlsx
from tests.test_reenrollment_api import ADMIN, PORTAL, TODAY, _group, _ready, _student_token, _window
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as

# These tests start from a request Finance has in order: the plantillas are not what they check.
pytestmark = pytest.mark.usefixtures("finance_in_order")

OBSERVATION = {"reason": "pago_pendiente", "message": "Falta el pago de la primera cuota en caja."}


@pytest.fixture(autouse=True)
def frozen_today(monkeypatch):
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: TODAY)


@pytest.fixture
def world(client, db_session):
    good = _load(db_session, "GOOD-TKT", [
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    other = _load(db_session, "OTHER-TKT", [
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    group = _group(db_session, 3, "M-01")
    _ready(db_session, group)
    _window(client)
    return {"good": good, "other": other, "group": group}


# The history of a request whose student had already paid when choosing.
SENT = ["chosen", "payment_validated"]


def _staff(db_session, ci, name, role="admin", active=True) -> User:
    user = User(ci=ci, full_name=name, role=role, is_active=active, password_hash=auth_service.hash_password("x" * 12))
    db_session.add(user)
    db_session.flush()
    return user


def _me(client, db_session) -> User:
    return db_session.query(User).filter(User.ci == "TEST_ADMIN_9999").one()


def _send(client, world, student="good", paid=True):
    token = _student_token(client, world[student], paid=paid)
    sent = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token),
                       json={"main_group_id": world["group"].id, "items": []})
    assert sent.status_code == 200, sent.text
    return sent.json()["id"], token


def _stop_being_al_dia(client, world, student="good"):
    """A new plantilla with its cuota 1 unpaid: the student was al día to send, but completing is blocked now."""
    report = xlsx([row(plantilla="MED OTRA", document=world[student].document_number, code=f"UNPAID-{student}",
                       estado="PENDIENTE")])
    assert upload(client, report).status_code == 200


def _kinds(client, request_id):
    return [e["kind"] for e in client.get(f"{ADMIN}/requests/{request_id}/events").json()]


# ── Assignee ─────────────────────────────────────────────────────────────────

def test_staff_take_assign_and_unassign_a_request(client, db_session, world):
    request_id, _ = _send(client, world)
    me, colleague = _me(client, db_session), _staff(db_session, "COL-1", "Colega Registro")

    taken = client.put(f"{ADMIN}/requests/{request_id}/assignee", json={"user_id": me.id})
    assert (taken.status_code, taken.json()["assignee"]) == (200, {"id": me.id, "full_name": "Test Admin"})
    assert db_session.get(ReenrollmentRequest, request_id).assigned_to_id == me.id
    assert client.get(f"{ADMIN}/requests/{request_id}").json()["assignee"]["id"] == me.id

    moved = client.put(f"{ADMIN}/requests/{request_id}/assignee", json={"user_id": colleague.id})
    assert moved.json()["assignee"] == {"id": colleague.id, "full_name": "Colega Registro"}

    freed = client.put(f"{ADMIN}/requests/{request_id}/assignee", json={"user_id": None})
    assert (freed.status_code, freed.json()["assignee"]) == (200, None)
    assert db_session.get(ReenrollmentRequest, request_id).assigned_to_id is None


@pytest.mark.parametrize("make", [
    lambda db: _staff(db, "DOC-1", "Docente", role="docente").id,
    lambda db: _staff(db, "OFF-1", "Inactivo", active=False).id,
    lambda db: 987654,
])
def test_only_active_staff_can_be_assigned(client, db_session, world, make):
    request_id, _ = _send(client, world)

    refused = client.put(f"{ADMIN}/requests/{request_id}/assignee", json={"user_id": make(db_session)})

    assert refused.status_code == 422
    assert db_session.get(ReenrollmentRequest, request_id).assigned_to_id is None
    assert _kinds(client, request_id) == SENT


def test_assigning_an_unknown_request_is_a_404(client, world):
    assert client.put(f"{ADMIN}/requests/99999/assignee", json={"user_id": None}).status_code == 404


def test_the_staff_list_has_only_active_admins(client, db_session, world):
    _staff(db_session, "DOC-2", "Docente", role="docente")
    _staff(db_session, "OFF-2", "Inactivo", active=False)
    colleague = _staff(db_session, "COL-2", "Ana Registro")

    names = {(u["id"], u["full_name"]) for u in client.get(f"{ADMIN}/staff").json()}

    assert (colleague.id, "Ana Registro") in names
    assert not {n for _i, n in names} & {"Docente", "Inactivo"}


def test_the_inbox_filters_by_assignee(client, db_session, world):
    mine, _ = _send(client, world, "good")
    theirs, _ = _send(client, world, "other")
    me, colleague = _me(client, db_session), _staff(db_session, "COL-3", "Colega")
    client.put(f"{ADMIN}/requests/{mine}/assignee", json={"user_id": me.id})
    client.put(f"{ADMIN}/requests/{theirs}/assignee", json={"user_id": colleague.id})

    def ids(value):
        response = client.get(f"{ADMIN}/requests", params={"assignee": value})
        assert response.status_code == 200
        return [row["id"] for row in response.json()["items"]]

    assert ids("me") == [mine]
    assert ids(str(colleague.id)) == [theirs]
    client.put(f"{ADMIN}/requests/{mine}/assignee", json={"user_id": None})
    assert ids("none") == [mine]
    row = client.get(f"{ADMIN}/requests", params={"assignee": "none"}).json()["items"][0]
    assert row["assignee"] is None
    assert client.get(f"{ADMIN}/requests", params={"assignee": "x"}).status_code == 422
    # Non-ASCII digits pass str.isdigit() but are not ids.
    assert client.get(f"{ADMIN}/requests", params={"assignee": "²"}).status_code == 422
    assert client.get(f"{ADMIN}/requests/export.xlsx", params={"assignee": "²"}).status_code == 422


def test_assigning_is_logged_in_the_activity_log(client, db_session, world):
    request_id, _ = _send(client, world)
    me = _me(client, db_session)

    client.put(f"{ADMIN}/requests/{request_id}/assignee", json={"user_id": me.id})
    client.put(f"{ADMIN}/requests/{request_id}/assignee", json={"user_id": None})

    actions = [log.action for log in db_session.query(ActivityLog).filter(ActivityLog.category == "reenrollment")]
    assert actions[-2:] == ["assign_reenrollment_request", "unassign_reenrollment_request"]


# ── History ──────────────────────────────────────────────────────────────────

def test_the_student_submit_resubmit_and_cancel_are_recorded(client, db_session, world):
    request_id, token = _send(client, world)
    client.post(f"{ADMIN}/requests/{request_id}/observe", json=OBSERVATION)
    client.post(f"{PORTAL}/reenrollment/request", headers=_as(token),
                json={"main_group_id": world["group"].id, "items": []})
    unpaid_id, unpaid = _send(client, world, "other", paid=False)
    assert client.post(f"{PORTAL}/reenrollment/request/cancel", headers=_as(unpaid)).status_code == 200

    events = db_session.query(ReenrollmentRequestEvent).filter_by(request_id=request_id).order_by(
        ReenrollmentRequestEvent.id).all()

    assert [e.kind for e in events] == [*SENT, "observed", "assigned", "resubmitted"]
    student = events[0]
    assert (student.actor_user_id, student.actor_name) == (None, world["good"].full_name)
    cancelled = db_session.query(ReenrollmentRequestEvent).filter_by(request_id=unpaid_id).order_by(
        ReenrollmentRequestEvent.id).all()
    assert [e.kind for e in cancelled] == ["chosen", "cancelled"]
    assert (cancelled[1].actor_user_id, cancelled[1].actor_name) == (None, world["other"].full_name)


def test_staff_observe_complete_and_reopen_are_recorded_with_their_actor(client, db_session, world):
    request_id, _ = _send(client, world)
    me = _me(client, db_session)
    client.post(f"{ADMIN}/requests/{request_id}/observe", json=OBSERVATION)
    pay(client, request_id)
    client.post(f"{ADMIN}/requests/{request_id}/reopen")
    assert client.post(f"{ADMIN}/requests/{request_id}/complete").status_code == 200
    client.post(f"{ADMIN}/requests/{request_id}/reopen")

    events = client.get(f"{ADMIN}/requests/{request_id}/events").json()

    # The first action takes the request; the next ones find it already theirs (enrollment-changes C22).
    assert [e["kind"] for e in events] == [*SENT, "observed", "assigned", "reopened", "completed", "reopened"]
    observed = events[2]
    assert (observed["message"], observed["details"]["reason"], observed["actor_user_id"], observed["actor_name"]) == (
        OBSERVATION["message"], "pago_pendiente", me.id, "Test Admin")
    assert events[4]["actor_user_id"] == me.id


def test_a_blocked_move_records_nothing(client, db_session, world):
    request_id, _ = _send(client, world)
    _stop_being_al_dia(client, world)

    blocked = client.post(f"{ADMIN}/requests/{request_id}/complete")

    assert blocked.status_code == 409
    assert _kinds(client, request_id) == SENT


def test_assignments_are_recorded_in_the_history(client, db_session, world):
    request_id, _ = _send(client, world)
    me = _me(client, db_session)
    client.put(f"{ADMIN}/requests/{request_id}/assignee", json={"user_id": me.id})
    client.put(f"{ADMIN}/requests/{request_id}/assignee", json={"user_id": me.id})  # unchanged: nothing recorded
    client.put(f"{ADMIN}/requests/{request_id}/assignee", json={"user_id": None})

    events = client.get(f"{ADMIN}/requests/{request_id}/events").json()

    assert [e["kind"] for e in events] == [*SENT, "assigned", "unassigned"]
    assert events[2]["details"]["assignee_id"] == me.id and events[2]["details"]["assignee_name"] == "Test Admin"
    assert events[3]["details"]["previous_id"] == me.id


# ── Notes ────────────────────────────────────────────────────────────────────

def test_a_note_is_trimmed_stored_and_listed(client, db_session, world):
    request_id, _ = _send(client, world)

    created = client.post(f"{ADMIN}/requests/{request_id}/notes", json={"message": "  Llamar al estudiante  "})

    assert created.status_code == 201
    assert (created.json()["kind"], created.json()["message"], created.json()["actor_name"]) == (
        "note", "Llamar al estudiante", "Test Admin")
    stored = db_session.query(ReenrollmentRequestEvent).filter_by(request_id=request_id, kind="note").one()
    assert stored.message == "Llamar al estudiante" and stored.actor_user_id == _me(client, db_session).id
    assert _kinds(client, request_id) == [*SENT, "note"]


@pytest.mark.parametrize("message", ["", "   ", "x" * 2001, None])
def test_a_note_needs_between_one_and_2000_characters(client, db_session, world, message):
    request_id, _ = _send(client, world)

    refused = client.post(f"{ADMIN}/requests/{request_id}/notes", json={"message": message})

    assert refused.status_code == 422
    assert _kinds(client, request_id) == SENT
    assert client.post(f"{ADMIN}/requests/{request_id}/notes", json={"message": "x" * 2000}).status_code == 201


def test_notes_and_history_never_reach_the_student(client, db_session, world):
    request_id, token = _send(client, world)
    client.post(f"{ADMIN}/requests/{request_id}/notes", json={"message": "Secreto interno del equipo"})
    client.put(f"{ADMIN}/requests/{request_id}/assignee", json={"user_id": _me(client, db_session).id})

    view = client.get(f"{PORTAL}/reenrollment", headers=_as(token))
    resubmitted = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token),
                              json={"main_group_id": world["group"].id, "items": []})

    for body in (view.text, resubmitted.text):
        assert "Secreto interno" not in body and "events" not in body and "assignee" not in body
    assert client.get(f"{ADMIN}/requests/{request_id}/events", headers=_as(token)).status_code == 401


def test_adding_a_note_is_logged(client, db_session, world):
    request_id, _ = _send(client, world)

    client.post(f"{ADMIN}/requests/{request_id}/notes", json={"message": "Nota"})

    last = db_session.query(ActivityLog).filter(ActivityLog.category == "reenrollment").order_by(ActivityLog.id).all()[-1]
    assert last.action == "note_reenrollment_request"


# ── Metrics ──────────────────────────────────────────────────────────────────

def test_metrics_summarize_the_window(client, db_session, world):
    window_id = client.get(f"{ADMIN}/windows").json()[0]["id"]
    empty = client.get(f"{ADMIN}/windows/{window_id}/metrics").json()
    assert empty["by_status"] == {"pendiente": 0, "realizada": 0, "observada": 0, "anulada": 0}
    assert (empty["median_hours_to_handle"], empty["completed_per_day"], empty["by_semester"]) == (None, [], [])

    done, _ = _send(client, world, "good")
    open_one, _ = _send(client, world, "other")
    me = _me(client, db_session)
    _stop_being_al_dia(client, world, "other")
    client.post(f"{ADMIN}/requests/{done}/complete")
    client.put(f"{ADMIN}/requests/{open_one}/assignee", json={"user_id": me.id})
    done_row = db_session.get(ReenrollmentRequest, done)
    done_row.submitted_at = datetime(2026, 12, 10, 12, 0)
    done_row.handled_at = datetime(2026, 12, 10, 15, 0)  # three hours later, 11:00 in Bolivia
    db_session.flush()

    metrics = client.get(f"{ADMIN}/windows/{window_id}/metrics").json()

    assert metrics["by_status"] == {"pendiente": 1, "realizada": 1, "observada": 0, "anulada": 0}
    assert metrics["pending_by_payment"] == {"al_dia": 0, "no_al_dia": 1, "sin_configurar": 0}
    assert metrics["pending_unassigned"] == 0
    assert metrics["open_by_assignee"] == [{"user_id": me.id, "full_name": "Test Admin", "pendiente": 1, "observada": 0}]
    assert metrics["completed_per_day"] == [{"date": "2026-12-10", "count": 1}]
    assert metrics["median_hours_to_handle"] == 3.0
    assert metrics["by_semester"] == [{"semester": 3, "pendiente": 1, "observada": 0, "realizada": 1, "anulada": 0}]


def test_metrics_count_unassigned_pending_and_observed_load(client, db_session, world):
    window_id = client.get(f"{ADMIN}/windows").json()[0]["id"]
    first, _ = _send(client, world, "good")
    second, _ = _send(client, world, "other")
    client.post(f"{ADMIN}/requests/{second}/observe", json=OBSERVATION)

    metrics = client.get(f"{ADMIN}/windows/{window_id}/metrics").json()

    assert (metrics["pending_unassigned"], metrics["by_status"]["observada"]) == (1, 1)
    me = _me(client, db_session)  # who observed it has it (enrollment-changes C22)
    assert metrics["open_by_assignee"] == [
        {"user_id": me.id, "full_name": me.full_name, "pendiente": 0, "observada": 1},
        {"user_id": None, "full_name": None, "pendiente": 1, "observada": 0},
    ]
    assert isinstance(metrics["median_hours_to_handle"], float)


def test_metrics_of_an_unknown_window_are_a_404(client, world):
    assert client.get(f"{ADMIN}/windows/99999/metrics").status_code == 404
