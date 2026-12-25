"""Schedule clashes block the re-enrollment submission and the view returns the blocks (reenrollment-launch-readiness S2)."""
from __future__ import annotations

from datetime import time
from itertools import count

import pytest

from app.models.academic_management import AcademicSchedulePublication, AcademicSchedulePublishedBlock
from app.models.student_portal import ReenrollmentRequest
from app.services import reenrollment
from app.services.reenrollment_clashes import Block, clash_message, first_clash
from tests.test_reenrollment_api import ADMIN, PORTAL, TODAY, _group, _ready, _student_token, _window
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as

# These tests start from a request Finance has in order: the plantillas are not what they check.
pytestmark = pytest.mark.usefixtures("finance_in_order")

T = time


def block(subject="FUN 0300", group="N-01", weekday="monday", start=T(8, 0), end=T(10, 0), name=None):
    return Block(subject_code=subject, subject_name=name or f"Materia {subject}", group_code=group,
                 weekday=weekday, start_time=start, end_time=end)


# ── The helper ───────────────────────────────────────────────────────────────

def test_overlapping_blocks_of_the_same_day_clash_on_the_overlapping_interval():
    clash = first_clash([block("AAA 0100", "M-01", start=T(8, 0), end=T(10, 0)),
                         block("BBB 0100", "N-01", start=T(9, 0), end=T(11, 30))])

    assert clash is not None
    assert clash_message(clash) == (
        "Choque de horario: Materia AAA 0100 (M-01) y Materia BBB 0100 (N-01) el lunes de 09:00 a 10:00"
    )


def test_a_block_inside_another_clashes_on_the_inner_one():
    clash = first_clash([block("AAA 0100", "M-01", start=T(8, 0), end=T(12, 0)),
                         block("BBB 0100", "N-01", start=T(9, 0), end=T(10, 0))])

    assert clash_message(clash).endswith("el lunes de 09:00 a 10:00")


def test_blocks_that_only_touch_at_the_edges_do_not_clash():
    assert first_clash([block("AAA 0100", start=T(8, 0), end=T(10, 0)),
                        block("BBB 0100", start=T(10, 0), end=T(12, 0))]) is None


def test_blocks_of_different_weekdays_do_not_clash():
    assert first_clash([block("AAA 0100", weekday="monday"), block("BBB 0100", weekday="tuesday")]) is None


def test_blocks_of_the_same_subject_and_group_are_not_a_student_clash():
    assert first_clash([block("AAA 0100", "M-01"), block("AAA 0100", "M-01", start=T(9, 0), end=T(11, 0))]) is None


def test_the_first_clash_follows_weekday_then_start_then_subject_code():
    blocks = [
        block("DDD 0100", "N-01", weekday="friday", start=T(8, 0), end=T(10, 0)),
        block("EEE 0100", "M-01", weekday="friday", start=T(9, 0), end=T(11, 0)),
        block("CCC 0100", "N-01", weekday="wednesday", start=T(14, 0), end=T(16, 0)),
        block("BBB 0100", "M-01", weekday="wednesday", start=T(15, 0), end=T(17, 0)),
        block("AAA 0100", "M-01", weekday="wednesday", start=T(15, 0), end=T(17, 0)),
    ]

    forward = clash_message(first_clash(blocks))
    backward = clash_message(first_clash(list(reversed(blocks))))

    assert forward == backward == (
        "Choque de horario: Materia CCC 0100 (N-01) y Materia AAA 0100 (M-01) el miércoles de 15:00 a 16:00"
    )


@pytest.mark.parametrize("weekday,spanish", [
    ("monday", "lunes"), ("tuesday", "martes"), ("wednesday", "miércoles"), ("thursday", "jueves"),
    ("friday", "viernes"), ("saturday", "sábado"), ("sunday", "domingo"),
])
def test_the_weekday_is_spelled_in_lowercase_spanish(weekday, spanish):
    clash = first_clash([block("AAA 0100", weekday=weekday), block("BBB 0100", weekday=weekday)])

    assert f" el {spanish} de 08:00 a 10:00" in clash_message(clash)


def test_no_blocks_or_a_single_block_never_clash():
    assert first_clash([]) is None
    assert first_clash([block()]) is None


# ── The submission and the view ──────────────────────────────────────────────

_SOURCE_IDS = count(800_000)


def _add_block(db_session, group, subject, name, weekday, start, end):
    publication = db_session.query(AcademicSchedulePublication).filter_by(
        program_id=group.program_id, academic_period=group.academic_period, sequence=1).one()
    db_session.add(AcademicSchedulePublishedBlock(
        publication_id=publication.id, source_block_id=next(_SOURCE_IDS), source_offering_id=1, source_subject_id=0,
        source_group_id=group.id, source_classroom_id=1, subject_code=subject, subject_name=name,
        group_code=group.code, semester=group.semester, classroom_code="A-1", classroom_name="Aula 1",
        activity_type="theory", weekday=weekday, start_time=start, end_time=end,
    ))
    db_session.flush()


@pytest.fixture(autouse=True)
def frozen_today(monkeypatch):
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: TODAY)


@pytest.fixture
def world(client, db_session):
    failing = _load(db_session, "CLASH-1", [
        ("Inglés Técnico I LIN-0130", "Reprobado", 40, I_2026),
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    main = _group(db_session, 3, "N-01", shift="N")
    recursado = _group(db_session, 1, "M-01")
    _ready(db_session, main, recursado)
    _add_block(db_session, main, "FUN 0300", "Fisiología", "monday", T(8, 0), T(10, 0))
    _add_block(db_session, main, "CIR 0300", "Cirugía", "tuesday", T(8, 0), T(10, 0))
    _add_block(db_session, main, "XXX 9999", "Otra materia", "monday", T(8, 0), T(10, 0))  # not one of theirs
    _add_block(db_session, recursado, "LIN 0130", "Inglés Técnico I", "monday", T(9, 0), T(11, 0))
    _add_block(db_session, recursado, "MRF 0100", "Anatomía I", "tuesday", T(8, 0), T(10, 0))  # not recursado
    _window(client)
    return {"token": _student_token(client, failing), "main": main, "recursado": recursado}


def _submit(client, world, main=None):
    return client.post(f"{PORTAL}/reenrollment/request", headers=_as(world["token"]),
                       json={"main_group_id": (main or world["main"]).id})


def _assign_recursado(client, request_id, group):
    detail = client.get(f"{ADMIN}/requests/{request_id}").json()
    item = next(i for i in detail["items"] if i["subject_code"] == "LIN 0130")
    return client.put(f"{ADMIN}/requests/{request_id}/items/{item['id']}/group", json={"group_id": group.id})


def test_assigning_a_group_with_a_clash_answers_422_with_the_clash_and_stores_nothing(client, db_session, world):
    request_id = _submit(client, world).json()["id"]

    response = _assign_recursado(client, request_id, world["recursado"])

    assert (response.status_code, response.json()["detail"]) == (
        422, "Choque de horario: Fisiología (N-01) y Inglés Técnico I (M-01) el lunes de 09:00 a 10:00",
    )
    assert [i.group_id for i in db_session.query(ReenrollmentRequest).one().items] == [None]


def test_a_main_group_schedule_that_now_clashes_sends_the_assigned_subject_back_to_registro(client, db_session, world):
    # The main group has no Monday class, so Registro can give LIN 0130 its Monday group; when the main group later
    # publishes a clashing Monday class the student cannot fix that, so the subject goes back to «Por asignar»
    # instead of a refusal. The group itself cannot be changed while the request is in review (S6).
    alternative = _group(db_session, 3, "M-02")
    _ready(db_session, alternative)
    _add_block(db_session, alternative, "FUN 0300", "Fisiología", "tuesday", T(14, 0), T(16, 0))
    request_id = _submit(client, world, alternative).json()["id"]
    assert _assign_recursado(client, request_id, world["recursado"]).status_code == 200
    _add_block(db_session, alternative, "FUN 0310", "Fisiología II", "monday", T(9, 0), T(11, 0))

    resent = _submit(client, world, alternative)

    assert resent.status_code == 200, resent.text
    body = client.get(f"{PORTAL}/reenrollment", headers=_as(world["token"])).json()["request"]
    assert body["main_group"]["code"] == "M-02"
    assert [item["group"] for item in body["items"] if item["subject_code"] == "LIN 0130"] == [None]
    assert body["unscheduled_count"] >= 1


def test_blocks_that_only_touch_do_not_stop_the_assignment(client, db_session, world):
    block_row = db_session.query(AcademicSchedulePublishedBlock).filter_by(subject_code="LIN 0130").one()
    block_row.start_time, block_row.end_time = T(10, 0), T(12, 0)
    db_session.flush()
    request_id = _submit(client, world).json()["id"]

    response = _assign_recursado(client, request_id, world["recursado"])

    assert response.status_code == 200, response.text
    assert [(i["subject_code"], i["group"]["code"]) for i in response.json()["items"]] == [("LIN 0130", "M-01")]


def test_blocks_of_subjects_the_student_does_not_take_never_clash(client, db_session, world):
    # XXX 9999 (main group) and MRF 0100 (recursado group) overlap other blocks, but are not the student's.
    db_session.query(AcademicSchedulePublishedBlock).filter_by(subject_code="LIN 0130").one().weekday = "wednesday"
    db_session.flush()
    request_id = _submit(client, world).json()["id"]

    assert _assign_recursado(client, request_id, world["recursado"]).status_code == 200


def test_two_regular_subjects_of_the_main_group_that_overlap_clash(client, db_session, world):
    _add_block(db_session, world["main"], "SCP 0300", "Salud Pública", "tuesday", T(9, 0), T(10, 30))

    response = client.post(f"{PORTAL}/reenrollment/request", headers=_as(world["token"]),
                           json={"main_group_id": world["main"].id})

    assert (response.status_code, response.json()["detail"]) == (
        422, "Choque de horario: Cirugía (N-01) y Salud Pública (N-01) el martes de 09:00 a 10:00",
    )


def test_the_view_returns_the_blocks_the_student_would_take_in_each_group(client, world):
    body = client.get(f"{PORTAL}/reenrollment", headers=_as(world["token"])).json()

    assert [(g["code"], g["blocks"]) for g in body["main_groups"]] == [("N-01", [
        {"subject_code": "FUN 0300", "subject_name": "Fisiología", "weekday": "monday",
         "start_time": "08:00", "end_time": "10:00"},
        {"subject_code": "CIR 0300", "subject_name": "Cirugía", "weekday": "tuesday",
         "start_time": "08:00", "end_time": "10:00"},
    ])]
    assert [(g["code"], g["blocks"]) for g in body["groups_by_semester"]["1"]] == [("M-01", [
        {"subject_code": "LIN 0130", "subject_name": "Inglés Técnico I", "weekday": "monday",
         "start_time": "09:00", "end_time": "11:00"},
    ])]
