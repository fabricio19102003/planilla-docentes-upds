"""Registro changes the main group of a re-enrollment request (qa-feedback-dec14 S8, server side; a completed one only
through a change): the endpoint, its
refusals, the history event, the items sent back to «por asignar», the student notice, the receipt and the schedule."""
from __future__ import annotations

from datetime import time
from io import BytesIO

import pytest
from pypdf import PdfReader

from app.models.user import User
from app.services import reenrollment
from app.services.auth_service import auth_service
from tests.test_reenrollment_api import ADMIN, PORTAL, TODAY, _assign, _group, _ready, _student_token, _window
from tests.test_reenrollment_clashes import _add_block
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as

# These tests start from a request Finance has in order: the plantillas are not what they check.
pytestmark = pytest.mark.usefixtures("finance_in_order")

T = time
PT = {"Accept-Language": "pt-BR"}
REASON = "El grupo M-01 se quedó sin cupos"
NOT_FOUND = "Solicitud de rematrícula no encontrada"
CANCELLED = "La solicitud está anulada"
WRONG_SEMESTER = "El grupo debe ser del semestre de la solicitud"
NOT_ENABLED = "El grupo no está habilitado para la rematrícula"
SAME_GROUP = "La solicitud ya está en ese grupo"
REASON_REQUIRED = "El motivo es obligatorio"
REASON_LENGTH = "El motivo debe tener entre 5 y 500 caracteres"
FULL = "El grupo M-04 ya no tiene cupos"
UNKNOWN_GROUP = "Grupo no encontrado"


@pytest.fixture(autouse=True)
def frozen_today(monkeypatch):
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: TODAY)


@pytest.fixture
def world(client, db_session):
    history = [("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026), ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026)]
    failing = _load(db_session, "MG-FAIL", [("Inglés Técnico I LIN-0130", "Reprobado", 40, I_2026), *history])
    other = _load(db_session, "MG-OTHER", history)
    groups = {
        "old": _group(db_session, 3, "N-01", shift="N"),
        "clash": _group(db_session, 3, "M-02"),
        "free": _group(db_session, 3, "M-03"),
        "last": _group(db_session, 3, "M-04", capacity=1),
        "unready": _group(db_session, 3, "X-05"),  # no capacity and no published block
        "semester4": _group(db_session, 4, "M-06"),
        "other_term": _group(db_session, 3, "M-07", period="II/2026"),
        "retakes": _group(db_session, 1, "M-01"),
    }
    _ready(db_session, *(g for key, g in groups.items() if key != "unready"))
    # FUN 0300 is a regular subject of the semester-3 students; LIN 0130 is the recursado one sent to «retakes».
    for key, weekday in (("old", "monday"), ("clash", "tuesday"), ("free", "wednesday"), ("last", "thursday")):
        _add_block(db_session, groups[key], "FUN 0300", "Fisiología", weekday, T(8, 0), T(10, 0))
    _add_block(db_session, groups["retakes"], "LIN 0130", "Inglés Técnico I", "tuesday", T(9, 0), T(11, 0))
    _window(client)
    return {"failing": failing, "other": other, "groups": groups,
            "tokens": {"failing": _student_token(client, failing), "other": _student_token(client, other)}}


def _send(client, world, who="failing", main="old", assign=True):
    sent = client.post(f"{PORTAL}/reenrollment/request", headers=_as(world["tokens"][who]),
                       json={"main_group_id": world["groups"][main].id})
    assert sent.status_code == 200, sent.text
    request_id = sent.json()["id"]
    if who == "failing" and assign:
        _assign(client, request_id, "LIN 0130", world["groups"]["retakes"])
    return request_id


def _change(client, request_id, group, reason=REASON):
    group_id = group if isinstance(group, int) else group.id
    return client.put(f"{ADMIN}/requests/{request_id}/main-group", json={"group_id": group_id, "reason": reason})


def _complete(client, request_id):
    done = client.post(f"{ADMIN}/requests/{request_id}/complete")
    assert done.status_code == 200, done.text


def _change_completed(client, request_id, group):
    """A completed request changes group through a change (enrollment-changes C12)."""
    asked = client.post(f"{ADMIN}/changes", json={
        "request_id": request_id, "kind": "cambio_grupo", "reason": REASON,
        "target": {"scope": "main", "group_id": group.id}})
    assert asked.status_code == 201, asked.text
    done = client.post(f"{ADMIN}/changes/{asked.json()['id']}/complete", json={"saads_done": True})
    assert done.status_code == 200, done.text


def _detail(client, request_id):
    return client.get(f"{ADMIN}/requests/{request_id}").json()


def _events(client, request_id):
    return client.get(f"{ADMIN}/requests/{request_id}/events").json()


def _student_request(client, world, who="failing", headers=None):
    return client.get(f"{PORTAL}/reenrollment", headers={**_as(world["tokens"][who]), **(headers or {})}).json()["request"]


def _pdf_text(content: bytes) -> str:
    return " ".join("\n".join(page.extract_text() for page in PdfReader(BytesIO(content)).pages).split())


def _admin_user(db_session):
    return db_session.query(User).filter(User.ci == "TEST_ADMIN_9999").one()


# ── Happy paths ──────────────────────────────────────────────────────────────

def test_a_pendiente_request_moves_to_the_new_group_and_keeps_its_items_without_clash(client, world):
    request_id = _send(client, world)
    before = _detail(client, request_id)

    response = _change(client, request_id, world["groups"]["free"])

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["unassigned_items"] == []
    assert body["status"] == "pendiente"
    assert body["main_group"] == {"id": world["groups"]["free"].id, "code": "M-03", "shift": "M"}
    assert [(i["subject_code"], i["group"]["code"]) for i in body["items"]] == [("LIN 0130", "M-01")]
    # Same shape as the ticket detail, plus the unassigned items.
    assert set(body) == set(before) | {"unassigned_items"}
    assert {k: v for k, v in body.items() if k != "unassigned_items"} == _detail(client, request_id)


def test_an_observada_request_can_change_group_and_stays_observed(client, world):
    request_id = _send(client, world)
    client.post(f"{ADMIN}/requests/{request_id}/observe", json={"reason": "otro", "message": "Falta un documento"})

    response = _change(client, request_id, world["groups"]["free"])

    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["status"], body["observation_message"]) == ("observada", "Falta un documento")
    assert body["main_group"]["code"] == "M-03"


def test_a_realizada_request_changes_group_through_a_change_and_the_receipt_follows(client, world):
    request_id = _send(client, world)
    _complete(client, request_id)
    receipt = client.get(f"{PORTAL}/reenrollment/receipt.pdf", headers=_as(world["tokens"]["failing"]))
    assert "N-01 (N)" in _pdf_text(receipt.content)

    _change_completed(client, request_id, world["groups"]["free"])

    assert _detail(client, request_id)["status"] == "realizada"
    student_receipt = client.get(f"{PORTAL}/reenrollment/receipt.pdf", headers=_as(world["tokens"]["failing"]))
    staff_receipt = client.get(f"{ADMIN}/requests/{request_id}/receipt.pdf")
    for content in (student_receipt.content, staff_receipt.content):
        text = _pdf_text(content)
        assert "M-03 (M)" in text and "N-01 (N)" not in text


def test_the_student_schedule_follows_the_new_main_group(client, world):
    request_id = _send(client, world)
    _complete(client, request_id)
    url = f"{PORTAL}/schedule"

    def regular(entries):
        return [(e["group_code"], e["weekday"]) for e in entries if e["subject_code"] == "FUN 0300"]

    before = client.get(url, headers=_as(world["tokens"]["failing"])).json()
    assert regular(before["entries"]) == [("N-01", "monday")]

    _change_completed(client, request_id, world["groups"]["free"])

    after = client.get(url, headers=_as(world["tokens"]["failing"])).json()
    assert regular(after["entries"]) == [("M-03", "wednesday")]


def test_the_reason_is_trimmed(client, world):
    request_id = _send(client, world)

    assert _change(client, request_id, world["groups"]["free"], reason=f"   {REASON}  \n").status_code == 200

    (event,) = [e for e in _events(client, request_id) if (e["details"] or {}).get("type") == "main_group_changed"]
    assert event["details"]["reason"] == REASON


# ── History ──────────────────────────────────────────────────────────────────

def test_the_change_is_recorded_in_the_history_with_actor_from_to_and_reason(client, db_session, world):
    request_id = _send(client, world)
    admin = _admin_user(db_session)

    assert _change(client, request_id, world["groups"]["free"]).status_code == 200

    event = _events(client, request_id)[-1]
    assert event["kind"] == "scheduled"
    assert event["actor_user_id"] == admin.id and event["actor_name"] == admin.full_name
    assert event["message"] == f"Cambió el grupo principal de N-01 a M-03: {REASON}"
    assert event["details"] == {
        "type": "main_group_changed", "from_group_id": world["groups"]["old"].id, "from_code": "N-01",
        "to_group_id": world["groups"]["free"].id, "to_code": "M-03", "reason": REASON, "unassigned_items": [],
    }


def test_the_change_is_logged_in_the_activity_log(client, db_session, world):
    from app.models.activity_log import ActivityLog

    request_id = _send(client, world)

    assert _change(client, request_id, world["groups"]["free"]).status_code == 200

    log = db_session.query(ActivityLog).filter_by(action="change_reenrollment_main_group").one()
    assert log.category == "reenrollment" and log.details["request_id"] == request_id


# ── Items that clash go back to «por asignar» ────────────────────────────────

def test_items_that_clash_with_the_new_main_group_are_unassigned_and_listed(client, world):
    request_id = _send(client, world)

    response = _change(client, request_id, world["groups"]["clash"])

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["unassigned_items"] == [{"subject_code": "LIN 0130", "subject_name": "Inglés Técnico I"}]
    assert [(i["subject_code"], i["group"]) for i in body["items"]] == [("LIN 0130", None)]
    assert body["unscheduled_count"] == 1
    event = _events(client, request_id)[-1]
    assert event["details"]["unassigned_items"] == [{"subject_code": "LIN 0130", "subject_name": "Inglés Técnico I"}]
    assert _student_request(client, world)["unscheduled_count"] == 1


# ── Refusals: nothing changes ────────────────────────────────────────────────

def _untouched(client, request_id, before_detail, before_events):
    assert _detail(client, request_id) == before_detail
    assert _events(client, request_id) == before_events


def test_a_group_without_places_is_a_409_and_nothing_changes(client, world):
    request_id = _send(client, world)
    _send(client, world, who="other", main="last")  # takes the only place of M-04
    before, events = _detail(client, request_id), _events(client, request_id)

    response = _change(client, request_id, world["groups"]["last"])

    assert (response.status_code, response.json()["detail"]) == (409, FULL)
    _untouched(client, request_id, before, events)


@pytest.mark.parametrize("key,message", [
    ("semester4", WRONG_SEMESTER), ("other_term", WRONG_SEMESTER), ("unready", NOT_ENABLED), ("old", SAME_GROUP),
])
def test_a_group_that_is_not_valid_for_the_request_is_a_422_and_nothing_changes(client, world, key, message):
    request_id = _send(client, world)
    before, events = _detail(client, request_id), _events(client, request_id)

    response = _change(client, request_id, world["groups"][key])

    assert (response.status_code, response.json()["detail"]) == (422, message)
    _untouched(client, request_id, before, events)


@pytest.mark.parametrize("reason,message", [
    ("", REASON_REQUIRED), ("     ", REASON_REQUIRED), ("abcd", REASON_LENGTH), ("x" * 501, REASON_LENGTH),
])
def test_the_reason_is_mandatory_and_between_5_and_500_characters(client, world, reason, message):
    request_id = _send(client, world)
    before, events = _detail(client, request_id), _events(client, request_id)

    response = _change(client, request_id, world["groups"]["free"], reason=reason)

    assert (response.status_code, response.json()["detail"]) == (422, message)
    _untouched(client, request_id, before, events)


def test_a_missing_reason_is_the_same_422(client, world):
    request_id = _send(client, world)

    response = client.put(f"{ADMIN}/requests/{request_id}/main-group", json={"group_id": world["groups"]["free"].id})

    assert (response.status_code, response.json()["detail"]) == (422, REASON_REQUIRED)


def test_a_group_whose_regular_subjects_clash_is_a_422_and_nothing_changes(client, db_session, world):
    clashing = _group(db_session, 3, "M-08")
    _ready(db_session, clashing)
    _add_block(db_session, clashing, "FUN 0300", "Fisiología", "friday", T(8, 0), T(10, 0))
    _add_block(db_session, clashing, "CIR 0300", "Cirugía", "friday", T(9, 0), T(11, 0))
    _add_block(db_session, clashing, "XXX 9999", "Otra materia", "friday", T(8, 0), T(10, 0))  # not the student's
    request_id = _send(client, world)
    before, events = _detail(client, request_id), _events(client, request_id)

    response = _change(client, request_id, clashing)

    assert (response.status_code, response.json()["detail"]) == (
        422, "Choque de horario: Fisiología (M-08) y Cirugía (M-08) el viernes de 09:00 a 10:00")
    _untouched(client, request_id, before, events)


def test_a_cancelled_request_is_a_409(client, world):
    request_id = _send(client, world)
    assert client.post(f"{ADMIN}/requests/{request_id}/annul", json={"reason": "Datos duplicados"}).status_code == 200
    before, events = _detail(client, request_id), _events(client, request_id)

    response = _change(client, request_id, world["groups"]["free"])

    assert (response.status_code, response.json()["detail"]) == (409, CANCELLED)
    _untouched(client, request_id, before, events)


def test_an_unknown_request_or_group_is_a_404(client, world):
    request_id = _send(client, world)
    before, events = _detail(client, request_id), _events(client, request_id)

    missing_request = _change(client, 99999, world["groups"]["free"])
    missing_group = _change(client, request_id, 99999)

    assert (missing_request.status_code, missing_request.json()["detail"]) == (404, NOT_FOUND)
    assert (missing_group.status_code, missing_group.json()["detail"]) == (404, UNKNOWN_GROUP)
    _untouched(client, request_id, before, events)


# ── Who can do it ────────────────────────────────────────────────────────────

def test_only_staff_can_change_the_main_group(client, db_session, world):
    request_id = _send(client, world)
    before, events = _detail(client, request_id), _events(client, request_id)
    body = {"group_id": world["groups"]["free"].id, "reason": REASON}
    url = f"{ADMIN}/requests/{request_id}/main-group"

    assert client.put(url, headers=_as(world["tokens"]["failing"]), json=body).status_code == 401  # a student
    authorization = client.headers.pop("Authorization")
    try:
        assert client.put(url, json=body).status_code == 401  # nobody
        docente = User(ci="MG-DOCENTE", full_name="Docente", role="docente", is_active=True,
                       password_hash=auth_service.hash_password("testpass123"))
        db_session.add(docente)
        db_session.flush()
        client.headers["Authorization"] = "Bearer " + auth_service.create_access_token(
            {"sub": str(docente.id), "role": "docente"})
        assert client.put(url, json=body).status_code == 403
    finally:
        client.headers["Authorization"] = authorization
    _untouched(client, request_id, before, events)


# ── The student's notice ─────────────────────────────────────────────────────

def test_the_student_sees_no_group_change_until_registro_makes_one(client, world):
    _send(client, world)

    assert _student_request(client, world)["group_change"] is None


def test_the_student_sees_the_latest_group_change(client, world):
    request_id = _send(client, world)
    assert _change(client, request_id, world["groups"]["clash"], reason="Primer motivo válido").status_code == 200
    assert _change(client, request_id, world["groups"]["free"], reason=REASON).status_code == 200

    change = _student_request(client, world)["group_change"]

    assert set(change) == {"from_code", "to_code", "to_shift", "reason", "changed_at"}
    assert (change["from_code"], change["to_code"], change["to_shift"], change["reason"]) == (
        "M-02", "M-03", "M", REASON)
    assert change["changed_at"] == _events(client, request_id)[-1]["created_at"]


def test_the_notice_also_shows_once_the_request_is_completed_and_in_portuguese_keeps_the_staff_text(client, world):
    request_id = _send(client, world)
    assert _change(client, request_id, world["groups"]["free"]).status_code == 200
    _complete(client, request_id)

    for headers in (None, PT):
        request = _student_request(client, world, headers=headers)
        assert request["status"] == "realizada"
        assert (request["group_change"]["to_code"], request["group_change"]["reason"]) == ("M-03", REASON)


def test_the_notice_belongs_to_the_group_the_student_is_in(client, world):
    request_id = _send(client, world)
    assert _change(client, request_id, world["groups"]["free"]).status_code == 200
    observed = client.post(f"{ADMIN}/requests/{request_id}/observe",
                           json={"reason": "cambio_materias", "message": "Vuelve a elegir tu grupo."})
    assert observed.status_code == 200, observed.text
    resent = client.post(f"{PORTAL}/reenrollment/request", headers=_as(world["tokens"]["failing"]),
                         json={"main_group_id": world["groups"]["old"].id})
    assert resent.status_code == 200, resent.text

    assert _student_request(client, world)["group_change"] is None


# ── Concurrency (the second change meets the full group) ─────────────────────

def test_two_changes_into_the_last_seat_only_let_the_first_in(client, world):
    first = _send(client, world)
    second = _send(client, world, who="other")

    won = _change(client, first, world["groups"]["last"])
    lost = _change(client, second, world["groups"]["last"])

    assert won.status_code == 200, won.text
    assert (lost.status_code, lost.json()["detail"]) == (409, FULL)
    assert _detail(client, second)["main_group"]["code"] == "N-01"
    assert _detail(client, first)["main_group"]["code"] == "M-04"
    groups = client.get(f"{ADMIN}/requests/{second}/groups").json()["groups"]
    assert [(g["code"], g["taken"], g["free"]) for g in groups if g["code"] == "M-04"] == [("M-04", 1, 0)]


def test_the_places_of_the_old_group_are_released(client, world):
    request_id = _send(client, world)
    other = _send(client, world, who="other", main="old")

    def taken(of):
        return {g["code"]: g["taken"] for g in client.get(f"{ADMIN}/requests/{of}/groups").json()["groups"]}

    assert (taken(request_id)["N-01"], taken(other)["N-01"]) == (1, 1)

    assert _change(client, request_id, world["groups"]["last"]).status_code == 200

    # N-01 holds only the other student's seat; M-04 holds the moved request's (never counted against itself).
    assert (taken(request_id)["N-01"], taken(other)["M-04"]) == (1, 1)
    assert taken(request_id)["M-04"] == 0


# ── PRESERVE: what the change touched keeps working ──────────────────────────

def test_the_ticket_detail_keeps_its_shape_and_the_item_assignment_still_answers_the_ticket(client, world):
    request_id = _send(client, world, assign=False)

    detail = _detail(client, request_id)
    assigned = _assign(client, request_id, "LIN 0130", world["groups"]["retakes"])

    assert "unassigned_items" not in detail and detail["group_change"] is None
    assert "unassigned_items" not in assigned
    assert [i["group"]["code"] for i in assigned["items"]] == ["M-01"]


def test_the_receipt_qr_still_verifies_after_the_change_and_shows_the_new_group(client, db_session, world):
    from app.models.student_portal import ReenrollmentRequest
    from app.services import reenrollment_verification

    request_id = _send(client, world)
    _complete(client, request_id)
    db_session.expire_all()
    token = reenrollment_verification.token_for(db_session.get(ReenrollmentRequest, request_id))

    _change_completed(client, request_id, world["groups"]["free"])

    verified = client.get(f"/api/public/reenrollment-receipts/{token}")
    assert verified.status_code == 200, verified.text
    assert verified.json()["main_group"] == {"code": "M-03", "shift": "M"}
