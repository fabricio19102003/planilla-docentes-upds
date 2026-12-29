"""Only ready groups are offered, and a student can cancel a request (reenrollment-launch-readiness S1, S4)."""
from __future__ import annotations

from datetime import date

import pytest

from app.models.academic_management import AcademicGroup
from app.models.student_portal import ReenrollmentRequest, ReenrollmentWindow
from app.services import reenrollment
from tests.payments_support import pay, pay_document
from tests.test_reenrollment_api import ADMIN, PORTAL, TODAY, _group, _ready, _student_token, _window
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as

# These tests start from a request Finance has in order: the plantillas are not what they check.
pytestmark = pytest.mark.usefixtures("finance_in_order")

CANCEL = f"{PORTAL}/reenrollment/request/cancel"
CANCEL_REFUSED = "Solo puedes anular tu elección antes de pagarla y mientras la rematrícula está abierta"


@pytest.fixture(autouse=True)
def frozen_today(monkeypatch):
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: TODAY)


@pytest.fixture
def world(client, db_session):
    good = _load(db_session, "RDY-GOOD", [
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    other = _load(db_session, "RDY-OTHER", [
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    groups = {
        "READY": _group(db_session, 3, "M-01", capacity=1),
        "NO-SIZE": _group(db_session, 3, "M-02"),
        "NO-BLOCK": _group(db_session, 3, "M-03", capacity=30),
        "INACTIVE": _group(db_session, 3, "M-04"),
        "OLD": _group(db_session, 3, "M-09", period="II/2026"),
    }
    groups["INACTIVE"].active = False
    _ready(db_session, groups["READY"], groups["INACTIVE"], groups["NO-SIZE"])
    groups["NO-SIZE"].expected_size = groups["INACTIVE"].expected_size = None  # blocks but no size
    db_session.flush()
    return {"good": good, "other": other, "groups": groups}


def _annul(client, request_id):
    return client.post(f"{ADMIN}/requests/{request_id}/annul", json={"reason": "Datos duplicados"})


def _submit(client, token, group, items=()):
    return client.post(f"{PORTAL}/reenrollment/request", headers=_as(token),
                       json={"main_group_id": group.id, "items": list(items)})


# ── S1 ───────────────────────────────────────────────────────────────────────

def test_the_student_only_sees_ready_groups(client, world):
    _window(client)
    token = _student_token(client, world["good"])

    body = client.get(f"{PORTAL}/reenrollment", headers=_as(token)).json()

    assert [(g["code"], g["capacity"]) for g in body["main_groups"]] == [("M-01", 1)]


def test_submitting_a_group_that_is_not_ready_answers_422_and_stores_nothing(client, db_session, world):
    _window(client)
    token = _student_token(client, world["good"])
    for key, code in (("NO-SIZE", "M-02"), ("NO-BLOCK", "M-03")):
        response = _submit(client, token, world["groups"][key])
        assert (response.status_code, response.json()["detail"]) == (
            422, f"El grupo {code} todavía no está habilitado para la rematrícula",
        )
    assert db_session.query(ReenrollmentRequest).count() == 0


def test_a_ready_group_is_still_submitted(client, db_session, world):
    _window(client)
    token = _student_token(client, world["good"])

    response = _submit(client, token, world["groups"]["READY"])

    assert (response.status_code, response.json()["status"]) == (200, "pendiente")
    assert db_session.query(ReenrollmentRequest).count() == 1


def test_a_window_needs_a_ready_group_for_its_term(client, db_session, world):
    _group(db_session, 3, "M-01", period="II/2027", capacity=30)  # a size but no published schedule

    response = client.post(f"{ADMIN}/windows", json={"term_code": "II/2027", "starts_on": "2027-06-01",
                                                      "ends_on": "2027-06-20"})

    assert (response.status_code, response.json()["detail"]) == (
        409, "No hay grupos listos para II/2027: cada grupo necesita cupo y horario publicado",
    )
    assert db_session.query(ReenrollmentWindow).count() == 0


def test_the_admin_sees_which_groups_of_the_window_are_not_ready_and_why(client, world):
    window = _window(client)

    response = client.get(f"{ADMIN}/windows/{window['id']}/readiness")

    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["window_id"], body["term_code"], body["ready_groups"]) == (window["id"], "I/2027", 1)
    assert [(g["code"], g["semester"], g["shift"], g["reasons"]) for g in body["not_ready"]] == [
        ("M-02", 3, "M", ["Sin cupo definido"]),
        ("M-03", 3, "M", ["Sin horario publicado"]),
        ("M-04", 3, "M", ["Inactivo", "Sin cupo definido"]),
    ]


def test_the_readiness_of_an_unknown_window_is_404(client):
    response = client.get(f"{ADMIN}/windows/9999/readiness")
    assert (response.status_code, response.json()["detail"]) == (404, "Ventana de rematrícula no encontrada")


# ── S4 ───────────────────────────────────────────────────────────────────────

def test_the_student_cancels_and_the_places_are_released(client, db_session, world):
    _window(client)
    ready = world["groups"]["READY"]
    mine = _student_token(client, world["good"], paid=False)  # only an unpaid choice is cancelled
    theirs = _student_token(client, world["other"])
    request_id = _submit(client, mine, ready).json()["id"]
    assert _submit(client, theirs, ready).status_code == 409  # capacity 1

    response = client.post(CANCEL, headers=_as(mine))

    assert response.status_code == 200, response.text
    assert (response.json()["id"], response.json()["status"]) == (request_id, "anulada")
    assert reenrollment._taken(db_session, [ready.id]) == {}
    assert _submit(client, theirs, ready).status_code == 200


def test_a_cancelled_request_can_be_sent_again(client, world):
    _window(client)
    ready = world["groups"]["READY"]
    token = _student_token(client, world["good"], paid=False)
    _submit(client, token, ready)
    client.post(CANCEL, headers=_as(token))

    view = client.get(f"{PORTAL}/reenrollment", headers=_as(token)).json()["request"]
    pay_document(client, world["good"].document_number)
    again = _submit(client, token, ready)

    assert view["status"] == "anulada"
    assert (again.status_code, again.json()["status"]) == (200, "pendiente")


def test_an_observed_request_is_annulled_by_registro_not_by_the_student(client, world):
    _window(client)
    token = _student_token(client, world["good"])
    request_id = _submit(client, token, world["groups"]["READY"]).json()["id"]
    client.post(f"{ADMIN}/requests/{request_id}/observe", json={"reason": "otro", "message": "Falta algo en caja"})

    refused = client.post(CANCEL, headers=_as(token))
    response = _annul(client, request_id)

    assert (refused.status_code, refused.json()["detail"]) == (409, reenrollment.PAID_NO_CHANGES)
    assert (response.status_code, response.json()["status"]) == (200, "anulada")


def test_cancelling_without_a_request_is_refused(client, world):
    _window(client)
    token = _student_token(client, world["good"])

    response = client.post(CANCEL, headers=_as(token))

    assert (response.status_code, response.json()["detail"]) == (409, CANCEL_REFUSED)


def test_cancelling_a_done_or_cancelled_request_is_refused_and_leaves_it_unchanged(client, db_session, world):
    _window(client)
    token = _student_token(client, world["good"])
    request_id = _submit(client, token, world["groups"]["READY"]).json()["id"]
    pay(client, request_id)
    client.post(f"{ADMIN}/requests/{request_id}/complete")

    done = client.post(CANCEL, headers=_as(token))
    assert (done.status_code, done.json()["detail"]) == (409, CANCEL_REFUSED)
    db_session.expire_all()
    assert db_session.get(ReenrollmentRequest, request_id).status == "realizada"

    client.post(f"{ADMIN}/requests/{request_id}/reopen")
    assert _annul(client, request_id).status_code == 200
    twice = client.post(CANCEL, headers=_as(token))
    assert (twice.status_code, twice.json()["detail"]) == (409, CANCEL_REFUSED)


def test_cancelling_after_the_window_closed_is_refused_and_leaves_it_unchanged(client, db_session, world):
    window = _window(client)
    token = _student_token(client, world["good"])
    request_id = _submit(client, token, world["groups"]["READY"]).json()["id"]
    client.put(f"{ADMIN}/windows/{window['id']}", json={"starts_on": "2026-12-01", "ends_on": "2026-12-05"})

    response = client.post(CANCEL, headers=_as(token))

    assert (response.status_code, response.json()["detail"]) == (409, CANCEL_REFUSED)
    db_session.expire_all()
    assert db_session.get(ReenrollmentRequest, request_id).status == "pendiente"


def test_the_inbox_filters_and_counts_cancelled_requests(client, world):
    window = _window(client)
    token = _student_token(client, world["good"])
    request_id = _submit(client, token, world["groups"]["READY"]).json()["id"]
    assert _annul(client, request_id).status_code == 200

    cancelled = client.get(f"{ADMIN}/requests", params={"status": "anulada"}).json()
    pending = client.get(f"{ADMIN}/requests", params={"status": "pendiente"}).json()
    counts = next(w for w in client.get(f"{ADMIN}/windows").json() if w["id"] == window["id"])["requests"]

    assert [(r["id"], r["status"]) for r in cancelled["items"]] == [(request_id, "anulada")]
    assert pending["items"] == []
    assert counts == {"por_pagar": 0, "pendiente": 0, "realizada": 0, "observada": 0, "anulada": 1}


def test_staff_cannot_complete_a_cancelled_request(client, db_session, world):
    _window(client)
    token = _student_token(client, world["good"], paid=False)
    request_id = _submit(client, token, world["groups"]["READY"]).json()["id"]
    client.post(CANCEL, headers=_as(token))

    response = client.post(f"{ADMIN}/requests/{request_id}/complete")

    assert (response.status_code, response.json()["detail"]) == (409, "La solicitud fue anulada por el estudiante")
    db_session.expire_all()
    assert db_session.get(ReenrollmentRequest, request_id).status == "anulada"
