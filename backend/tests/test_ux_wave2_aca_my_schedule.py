"""UX wave 2 / ACA H7: «Mi horario» of the teacher portal tells the classroom of each class."""
from __future__ import annotations

from datetime import date

import pytest

from app.models.academic_management import AcademicSchedulePublishedAssignment
from tests.test_classroom_reservations import (  # noqa: F401  (fixtures are registered by import)
    _publish_class, _theory, frozen_now, world,
)

SCHEDULE = "/api/portal/schedule"


@pytest.fixture(autouse=True)
def fixed_day(monkeypatch):
    monkeypatch.setattr("app.routers.docente_portal.active_period_effective_date", lambda _period: date(2027, 3, 1))


def _by_subject(client):
    response = client.get(SCHEDULE)
    assert response.status_code == 200, response.text
    return response.json(), {item["subject"]: item for item in response.json()["designations"]}


def test_every_class_carries_the_classroom_it_is_given_in(client, db_session, world):
    rooms = world["rooms"]
    _theory(db_session, rooms["a5"], teacher="RES-1", subject="ANATOMIA", day="lunes", start="08:00", end="09:30")
    _publish_class(db_session, rooms["lab"], start="11:00", end="12:30", subject="Histología", group="M-02", semester=2)
    db_session.query(AcademicSchedulePublishedAssignment).update({"teacher_ci": "RES-1"})
    db_session.flush()

    _body, by_subject = _by_subject(client)

    assert (by_subject["ANATOMIA"]["classroom_code"], by_subject["ANATOMIA"]["classroom_name"]) == (
        "COB-ANTIGUO-P1-A5", "Antiguo / Piso 1 / Aula 5")
    assert (by_subject["Histología"]["classroom_code"], by_subject["Histología"]["classroom_name"]) == (
        "LAB-ANAT", "Laboratorio de Anatomía")


def test_a_class_without_a_registered_room_has_no_classroom(client, db_session, world):
    _theory(db_session, None, teacher="RES-1", subject="FARMACOLOGIA")

    _body, by_subject = _by_subject(client)

    assert by_subject["FARMACOLOGIA"]["classroom_code"] is None
    assert by_subject["FARMACOLOGIA"]["classroom_name"] is None


def test_the_rest_of_the_schedule_response_is_unchanged(client, db_session, world):
    _theory(db_session, world["rooms"]["a5"], teacher="RES-1", subject="ANATOMIA", day="lunes", start="08:00",
            end="09:30")

    body, by_subject = _by_subject(client)

    assert (body["teacher_name"], body["designation_count"], body["subject_count"], body["group_count"],
            body["total_weekly_hours"]) == ("Docente Reserva", 1, 1, 1, 2)
    item = by_subject["ANATOMIA"]
    assert (item["semester"], item["group_code"], item["source_kind"], item["activity_kind"]) == (
        "PRIMERO", "M-1", "legacy", "theory")
    assert item["schedule"] == [{"dia": "Lunes", "hora_inicio": "08:00", "hora_fin": "09:30", "horas_academicas": 2}]
