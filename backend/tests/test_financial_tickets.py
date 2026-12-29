"""Financial tickets and the effect of a complete cut on them (enrollment-order S5, S18)."""
from __future__ import annotations

from datetime import datetime

import pytest
import sqlalchemy as sa

from app.models.activity_log import ActivityLog
from app.models.financial_tickets import FinancialTicket
from app.models.intensive_courses import IntensiveEnrollment
from app.models.student_portal import ReenrollmentRequest
from app.models.user import User
from app.services import financial_tickets, intensive_progress, reenrollment
from tests.cuts_support import (
    resolve_ticket,
    CARNET, DES, SIN, apply_cut, intensive_course, map_standard, preview, report,
)
from tests.test_payment_cuts import effects
from tests.test_reenrollment_api import PORTAL, TODAY, _student_token, _window, world  # noqa: F401
from tests.test_student_accounts import _as

TICKETS = "/api/admin/financial-tickets"
NOW = datetime(2026, 12, 24, 12)
EXPECTED = [{"concept": "sin_beca", "label": "Sin beca", "amount": 1650, "cuotas": 5},
            {"concept": "carnet_universitario", "label": "Carnet universitario", "amount": 250, "cuotas": 1}]
ASSIGNED = [{"concept": "beca_desafio", "plantilla": DES, "amount": 1320, "cuotas": 5}]


@pytest.fixture(autouse=True)
def frozen_today(monkeypatch):
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: TODAY)


@pytest.fixture
def requests(client, db_session, world, finance_in_order):
    """Two sent re-enrollment requests (good and failing students)."""
    _window(client)
    found = {}
    for key, group in (("good", "M-01"), ("failing", "N-01")):
        token = _student_token(client, world[key])
        sent = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token),
                          json={"main_group_id": world["groups"][group].id})
        assert sent.status_code == 200, sent.text
        found[key] = db_session.get(ReenrollmentRequest, sent.json()["id"])
    return found


def _open(db_session, request=None, enrollment=None, kind="plan_distinto", expected=EXPECTED, period=(2027, 1)):
    ticket, created = financial_tickets.open_ticket(
        db_session, kind=kind, request=request, enrollment=enrollment, period=period, expected=expected,
        assigned=ASSIGNED, now=NOW)
    db_session.commit()
    return ticket, created


def test_opening_is_idempotent_per_source_and_kind(db_session, requests):
    first, created = _open(db_session, requests["good"])
    again, created_again = _open(db_session, requests["good"], expected=EXPECTED[:1])
    other, _ = _open(db_session, requests["good"], kind="cobro_faltante")

    assert (created, created_again) == (True, False)
    assert again.id == first.id and again.expected == EXPECTED[:1] and other.id != first.id
    assert (first.student_id, first.status) == (requests["good"].student_id, "abierto")
    assert db_session.query(FinancialTicket).count() == 2


def test_a_resolved_ticket_leaves_room_for_a_new_one(client, db_session, requests):
    first, _ = _open(db_session, requests["good"])
    financial_tickets.resolve_by_report(db_session, first, NOW)
    db_session.commit()

    second, created = _open(db_session, requests["good"])

    assert created and second.id != first.id
    assert (first.status, first.resolved_via, first.resolved_at, first.resolved_by) == (
        "resuelto", "reporte", NOW, None)


def test_the_source_is_exactly_one_and_the_database_guards_it(db_session, requests):
    with pytest.raises(ValueError):
        financial_tickets.open_ticket(db_session, kind="plan_distinto", now=NOW)
    first, _ = _open(db_session, requests["good"])
    base = {"student_id": first.student_id, "kind": "plan_distinto", "status": "abierto", "expected": [],
            "assigned": [], "opened_at": NOW, "updated_at": NOW}

    for broken in ({**base}, {**base, "reenrollment_request_id": first.reenrollment_request_id},
                   {**base, "reenrollment_request_id": requests["failing"].id, "kind": "otro"},
                   {**base, "reenrollment_request_id": requests["failing"].id, "status": "resuelto"}):
        nested = db_session.begin_nested()
        with pytest.raises(sa.exc.IntegrityError):
            db_session.add(FinancialTicket(**broken))
            db_session.flush()
        nested.rollback()


def test_an_intensive_enrollment_is_a_source_too(client, db_session, world):
    course = intensive_course(db_session, "VERANO")
    enrollment = IntensiveEnrollment(course_id=course.id, student_id=world["good"].id)
    db_session.add(enrollment)
    db_session.flush()

    ticket, created = _open(db_session, enrollment=enrollment, kind="curso_no_abierto", expected=[], period=None)

    assert created and ticket.student_id == world["good"].id
    item = client.get(TICKETS, params={"source": "intensivo"}).json()["items"][0]
    assert item["source"] == {"type": "intensivo", "id": enrollment.id, "course_id": course.id}
    assert item["term_code"] == "VER/2027"
    assert client.get(TICKETS, params={"source": "rematricula"}).json()["total"] == 0


# ── Staff API ────────────────────────────────────────────────────────────────

def _staff(db_session):
    staff = User(ci="REG-2", full_name="Rosa Registro", password_hash="x", role="admin", is_active=True)
    db_session.add(staff)
    db_session.commit()
    return staff


def test_the_list_filters_paginates_and_counts(client, db_session, requests):
    a, _ = _open(db_session, requests["good"])
    b, _ = _open(db_session, requests["failing"], kind="cobro_faltante")
    c, _ = _open(db_session, requests["good"], kind="pago_fuera_de_plazo")
    financial_tickets.resolve_by_report(db_session, c, NOW)
    staff = _staff(db_session)
    financial_tickets.assign(db_session, b.id, staff, staff.id)
    db_session.commit()

    def ids(**params):
        response = client.get(TICKETS, params=params)
        assert response.status_code == 200, response.text
        return [item["id"] for item in response.json()["items"]]

    body = client.get(TICKETS, params={"page_size": 2}).json()
    assert (body["total"], body["page"], len(body["items"])) == (3, 1, 2)
    assert body["counters"] == {"abierto": 2, "resuelto": 1, "sin_responsable": 1, "abiertos_por_tipo": {
        "plan_distinto": 1, "cobro_faltante": 1, "pago_fuera_de_plazo": 0, "curso_no_abierto": 0,
        "pago_sin_inscripcion": 0, "plazo_vencido": 0,
        "ajuste_por_cambio": 0, "documento_vencido": 0}}
    assert ids(page=2, page_size=2) == [c.id]
    assert ids(status="abierto") == [a.id, b.id]
    assert ids(kind="cobro_faltante") == [b.id]
    assert ids(assignee=str(staff.id)) == [b.id] and ids(assignee="me") == []
    assert ids(assignee="none", status="abierto") == [a.id]
    assert ids(search="FAIL-API") == [b.id] and ids(search="nadie") == []
    item = client.get(TICKETS, params={"kind": "cobro_faltante"}).json()["items"][0]
    assert item["assignee"] == {"id": staff.id, "full_name": "Rosa Registro"}
    assert item["student"] == {"id": b.student_id, "full_name": requests["failing"].student.full_name,
                               "document_number": "FAIL-API"}
    assert item["source"] == {"type": "rematricula", "id": requests["failing"].id} and item["term_code"] == "I/2027"


def test_the_list_keeps_only_the_tickets_somebody_has(client, db_session, requests):
    free, _ = _open(db_session, requests["good"])
    taken, _ = _open(db_session, requests["failing"], kind="cobro_faltante")
    other, _ = _open(db_session, requests["good"], kind="pago_fuera_de_plazo")
    staff = _staff(db_session)
    for ticket in (taken, other):
        financial_tickets.assign(db_session, ticket.id, staff, staff.id)
    financial_tickets.resolve_by_report(db_session, other, NOW)
    db_session.commit()

    body = client.get(TICKETS, params={"status": "abierto", "assignee": "any"}).json()

    assert ([item["id"] for item in body["items"]], body["total"]) == ([taken.id], 1)
    everyone = client.get(TICKETS, params={"assignee": "any", "page_size": 1}).json()
    assert (everyone["total"], len(everyone["items"])) == (2, 1)
    assert client.get(TICKETS, params={"assignee": "none"}).json()["items"][0]["id"] == free.id


@pytest.mark.parametrize("params", [{"status": "otro"}, {"kind": "x"}, {"source": "x"}, {"assignee": "x"},
                                    {"page": 0}, {"page_size": 101}])
def test_bad_filters_are_refused(client, params):
    assert client.get(TICKETS, params=params).status_code == 422


def test_the_list_uses_a_fixed_number_of_queries(client, db_session, requests):
    def queries():
        statements = []
        engine = db_session.get_bind().engine

        def count(*args):
            statements.append(args[2])

        db_session.expire_all()
        sa.event.listen(engine, "before_cursor_execute", count)
        try:
            assert client.get(TICKETS).status_code == 200
        finally:
            sa.event.remove(engine, "before_cursor_execute", count)
        return len([s for s in statements if s.startswith("SELECT")])

    _open(db_session, requests["good"])
    one = queries()
    _open(db_session, requests["failing"])
    _open(db_session, requests["failing"], kind="cobro_faltante")

    assert queries() == one


def test_the_detail_shows_expected_and_assigned(client, db_session, requests):
    ticket, _ = _open(db_session, requests["good"])

    body = client.get(f"{TICKETS}/{ticket.id}").json()

    assert body["expected"] == EXPECTED and body["assigned"] == ASSIGNED
    assert body["payment_period"] == {"year": 2027, "period": 1}
    assert (body["status"], body["reason"], body["resolved_by"], body["resolved_via"]) == ("abierto", None, None, None)
    assert client.get(f"{TICKETS}/9999").status_code == 404


def test_registro_resolves_with_a_reason_once(client, db_session, requests):
    ticket, _ = _open(db_session, requests["good"])

    response = resolve_ticket(client, ticket.id, {"reason": "  Finanzas lo confirmó  "})

    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["status"], body["resolved_via"], body["reason"]) == ("resuelto", "registro", "Finanzas lo confirmó")
    assert body["resolved_by"]["full_name"] == "Test Admin" and body["resolved_at"]
    again = client.post(f"{TICKETS}/{ticket.id}/resolve", json={"reason": "otra vez"})
    assert (again.status_code, again.json()["detail"]) == (409, financial_tickets.ALREADY_RESOLVED)
    assert db_session.query(ActivityLog).filter_by(action="resolve_financial_ticket").count() == 1
    assert client.post(f"{TICKETS}/9999/resolve", json={"reason": "motivo"}).status_code == 404


@pytest.mark.parametrize("reason,status", [("abcd", 422), ("    abcd    ", 422), ("x" * 501, 422),
                                           ("abcde", 200), ("x" * 500, 200)])
def test_the_reason_has_5_to_500_characters(client, db_session, requests, reason, status):
    ticket, _ = _open(db_session, requests["good"])

    assert resolve_ticket(client, ticket.id, {"reason": reason}).status_code == status
    db_session.expire_all()
    assert ticket.status == ("resuelto" if status == 200 else "abierto")


def test_a_ticket_is_assigned_to_active_staff_only(client, db_session, requests, world):
    ticket, _ = _open(db_session, requests["good"])
    staff = _staff(db_session)

    assigned = client.put(f"{TICKETS}/{ticket.id}/assignee", json={"user_id": staff.id})

    assert assigned.json()["assignee"] == {"id": staff.id, "full_name": "Rosa Registro"}
    assert client.put(f"{TICKETS}/{ticket.id}/assignee", json={"user_id": 9999}).status_code == 422
    assert client.put(f"{TICKETS}/{ticket.id}/assignee", json={"user_id": None}).json()["assignee"] is None
    assert db_session.query(ActivityLog).filter_by(action="assign_financial_ticket").count() == 2

    # Somebody took it after the board showed it free: only choosing on purpose takes it over.
    other = User(ci="FT-STAFF-2", password_hash="x", full_name="Registro Dos", role=staff.role, is_active=True)
    db_session.add(other)
    db_session.commit()
    client.put(f"{TICKETS}/{ticket.id}/assignee", json={"user_id": staff.id})
    refused = client.put(f"{TICKETS}/{ticket.id}/assignee", json={"user_id": other.id, "expected_user_id": None})
    assert (refused.status_code, refused.json()["detail"]) == (
        409, "Rosa Registro ya lo tomó: revisa quién lo tiene antes de cambiarlo")
    assert client.get(f"{TICKETS}/{ticket.id}").json()["assignee"]["id"] == staff.id
    taken = client.put(f"{TICKETS}/{ticket.id}/assignee", json={"user_id": other.id, "expected_user_id": staff.id})
    assert taken.json()["assignee"]["id"] == other.id


def test_the_tickets_are_for_admins_only(client, db_session, world, requests):
    ticket, _ = _open(db_session, requests["good"])
    token = _student_token(client, world["good"])

    for headers in (_as(token), {"Authorization": ""}):
        for method, path in (("get", ""), ("get", f"/{ticket.id}"), ("post", f"/{ticket.id}/resolve"),
                             ("put", f"/{ticket.id}/assignee")):
            response = client.request(method, f"{TICKETS}{path}", headers=headers, json={"reason": "motivo"})
            assert response.status_code in (401, 403), (method, path)
    db_session.expire_all()
    assert ticket.status == "abierto"


# ── The effect of a cut ──────────────────────────────────────────────────────

def _matching_files(document):
    return [report(SIN, document), report(DES, "OTRO-1"), report(CARNET, document)]


def test_a_complete_cut_that_matches_closes_the_ticket(client, db_session, requests):
    map_standard(client)
    plan, _ = _open(db_session, requests["good"])
    charge, _ = _open(db_session, requests["good"], kind="cobro_faltante")
    late, _ = _open(db_session, requests["good"], kind="pago_fuera_de_plazo")
    other, _ = _open(db_session, requests["failing"])
    files = _matching_files(requests["good"].student.document_number)

    previewed = preview(client, files).json()
    db_session.expire_all()
    assert previewed["effects"] == effects(plan_distinto_resueltos=1, cobro_faltante_resueltos=1)
    assert [t.status for t in (plan, charge)] == ["abierto", "abierto"]

    applied = apply_cut(client, files)

    db_session.expire_all()
    assert applied["effects"] == previewed["effects"]
    assert [(t.status, t.resolved_via) for t in (plan, charge)] == [("resuelto", "reporte")] * 2
    assert late.status == "abierto" and other.status == "abierto"
    assert apply_cut(client, files)["effects"] == effects()


def test_a_partial_cut_or_a_different_plan_closes_nothing(client, db_session, requests):
    map_standard(client)
    ticket, _ = _open(db_session, requests["good"])
    document = requests["good"].student.document_number

    apply_cut(client, [report(SIN, document), report(CARNET, document)])  # partial: DESAFIO is missing
    db_session.expire_all()
    assert ticket.status == "abierto"

    apply_cut(client, [report(SIN, "OTRO-2"), report(DES, document), report(CARNET, document)])
    db_session.expire_all()
    assert ticket.status == "abierto"  # the student now has both semester plans
