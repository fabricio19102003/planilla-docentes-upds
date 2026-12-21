"""UX wave 2 / ACA H4: the administration cancels a reservation and reserves on behalf of a teacher, both audited."""
from __future__ import annotations

from datetime import date

import pytest

from app.models.activity_log import ActivityLog
from app.models.classroom_reservation import ClassroomReservation
from tests.test_classroom_reservations import (  # noqa: F401  (fixtures are registered by import)
    ADMIN, ALREADY_CANCELLED, NOT_FOUND, PAST, PORTAL, STARTED, _post, _publish_class, _reserve_as, _stored,
    frozen_now, world,
)

CANCEL_ACTION = "cancel_classroom_reservation"
CREATE_ACTION = "create_classroom_reservation_for_teacher"


def _as_admin(client, admin_token):
    client.headers["Authorization"] = f"Bearer {admin_token}"


def _audit(db_session, action):
    return db_session.query(ActivityLog).filter(ActivityLog.action == action).all()


def _admin_post(client, room, teacher_ci, *, day="2027-03-01", start="10:00", periods=2):
    return client.post(ADMIN, json={
        "classroom_id": room.id, "date": day, "start_time": start, "periods": periods, "teacher_ci": teacher_ci,
    })


def test_admin_cancels_a_teachers_future_reservation_frees_the_room_and_leaves_an_audit_entry(
        client, db_session, world, admin_token):
    room, other = world["rooms"]["a5"], world["other"]
    row = _reserve_as(db_session, other, room, start="10:00", end="10:45")
    _as_admin(client, admin_token)

    response = client.post(f"{ADMIN}/{row.id}/cancel")

    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["id"], body["status"], body["teacher_ci"]) == (row.id, "cancelled", "RES-2")
    db_session.refresh(row)
    assert row.status == "cancelled" and row.cancelled_at is not None
    log = _audit(db_session, CANCEL_ACTION)
    assert len(log) == 1
    assert (log[0].category, log[0].user_ci, log[0].user_role) == ("classroom_reservation", "TEST_ADMIN_9999", "admin")
    assert "Docente Otra" in log[0].description and "COB-ANTIGUO-P1-A5" in log[0].description
    assert log[0].details == {
        "reservation_id": row.id, "teacher_ci": "RES-2", "classroom_code": "COB-ANTIGUO-P1-A5",
        "date": "2027-03-01", "start_time": "10:00", "end_time": "10:45",
    }
    listed = client.get(ADMIN, params={"date_from": "2027-03-01", "date_to": "2027-03-01"}).json()["reservations"]
    assert listed == []
    assert _admin_post(client, room, "RES-1", start="10:00", periods=1).status_code == 201  # the room is free again


@pytest.mark.parametrize(("day", "start", "status", "code", "message"), [
    (date(2027, 3, 1), "06:30", "confirmed", 422, STARTED),
    (date(2027, 3, 2), "10:00", "cancelled", 409, ALREADY_CANCELLED),
])
def test_admin_cannot_cancel_a_started_or_cancelled_reservation_and_nothing_is_logged(
        client, db_session, world, admin_token, day, start, status, code, message):
    row = _reserve_as(db_session, world["other"], world["rooms"]["a5"], day=day, start=start, end="11:00", status=status)
    _as_admin(client, admin_token)

    response = client.post(f"{ADMIN}/{row.id}/cancel")

    assert response.status_code == code
    assert response.json()["detail"] == message
    db_session.refresh(row)
    assert row.status == status
    assert _audit(db_session, CANCEL_ACTION) == []


def test_admin_cancelling_an_unknown_reservation_is_a_404_without_audit(client, db_session, world, admin_token):
    _as_admin(client, admin_token)

    response = client.post(f"{ADMIN}/9999/cancel")

    assert (response.status_code, response.json()["detail"]) == (404, NOT_FOUND)
    assert _audit(db_session, CANCEL_ACTION) == []


def test_a_teacher_cannot_use_the_admin_cancel_endpoint(client, db_session, world):
    row = _reserve_as(db_session, world["teacher"], world["rooms"]["a5"])

    response = client.post(f"{ADMIN}/{row.id}/cancel")

    assert response.status_code == 403
    db_session.refresh(row)
    assert row.status == "confirmed"
    assert _audit(db_session, CANCEL_ACTION) == []


def test_admin_reserves_on_behalf_of_a_teacher_and_the_reservation_belongs_to_them(
        client, db_session, world, admin_token):
    room, teacher = world["rooms"]["a5"], world["other"]
    _as_admin(client, admin_token)

    response = _admin_post(client, room, teacher.ci, start="10:00", periods=2)

    assert response.status_code == 201, response.text
    body = response.json()
    assert (body["teacher_ci"], body["teacher_name"], body["start_time"], body["end_time"], body["status"]) == (
        "RES-2", "Docente Otra", "10:00", "11:30", "confirmed")
    stored = db_session.query(ClassroomReservation).one()
    assert (stored.teacher_ci, stored.classroom_id) == ("RES-2", room.id)
    assert stored.created_by_user_id is not None
    log = _audit(db_session, CREATE_ACTION)
    assert len(log) == 1
    assert (log[0].category, log[0].user_ci) == ("classroom_reservation", "TEST_ADMIN_9999")
    assert log[0].details == {
        "reservation_id": stored.id, "teacher_ci": "RES-2", "classroom_code": "COB-ANTIGUO-P1-A5",
        "date": "2027-03-01", "start_time": "10:00", "end_time": "11:30", "academic_periods": 2,
    }
    mine = client.get(f"{ADMIN}", params={"date_from": "2027-03-01", "date_to": "2027-03-01"}).json()["reservations"]
    assert [item["id"] for item in mine] == [stored.id]


@pytest.mark.parametrize(("setup", "day", "start", "code", "message"), [
    ("class", "2027-03-01", "09:00", 409, "El aula está ocupada por una clase de 08:00 a 09:30."),
    ("reservation", "2027-03-01", "10:30", 409, "El aula ya está reservada de 10:00 a 10:45."),
    (None, "2027-02-26", "10:00", 422, PAST),
    (None, "2027-03-02", "10:03", 422, "La hora de inicio debe ser múltiplo de 5 minutos."),
])
def test_admin_reservation_keeps_the_rules_of_the_portal_and_stores_nothing_when_refused(
        client, db_session, world, admin_token, setup, day, start, code, message):
    room = world["rooms"]["a5"]
    if setup == "class":
        _publish_class(db_session, room, start="08:00", end="09:30")
    if setup == "reservation":
        _reserve_as(db_session, world["teacher"], room, start="10:00", end="10:45")
    before = _stored(db_session)
    _as_admin(client, admin_token)

    response = _admin_post(client, room, "RES-2", day=day, start=start, periods=1)

    assert (response.status_code, response.json()["detail"]) == (code, message)
    assert _stored(db_session) == before
    assert _audit(db_session, CREATE_ACTION) == []


def test_admin_reservation_needs_an_existing_active_teacher(client, db_session, world, admin_token):
    room = world["rooms"]["a5"]
    world["other"].is_active = False
    db_session.flush()
    _as_admin(client, admin_token)

    unknown = _admin_post(client, room, "NO-SUCH-CI")
    baja = _admin_post(client, room, "RES-2")

    assert (unknown.status_code, unknown.json()["detail"]) == (404, "Docente no encontrado.")
    assert (baja.status_code, baja.json()["detail"]) == (422, "El docente está dado de baja y no puede recibir reservas.")
    assert _stored(db_session) == 0
    assert _audit(db_session, CREATE_ACTION) == []


def test_a_teacher_cannot_reserve_through_the_admin_endpoint(client, db_session, world):
    response = _admin_post(client, world["rooms"]["a5"], "RES-2")

    assert response.status_code == 403
    assert _stored(db_session) == 0


def test_the_portal_still_reserves_and_cancels_for_the_signed_in_teacher_without_an_audit_entry(
        client, db_session, world):
    room = world["rooms"]["a5"]

    created = _post(client, room, start="10:00", periods=1)
    assert created.status_code == 201, created.text
    assert created.json()["teacher_ci"] == "RES-1"
    cancelled = client.post(f"{PORTAL}/{created.json()['id']}/cancel")

    assert (cancelled.status_code, cancelled.json()["status"]) == (200, "cancelled")
    assert _audit(db_session, CREATE_ACTION) == [] and _audit(db_session, CANCEL_ACTION) == []
