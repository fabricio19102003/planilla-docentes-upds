"""Payment concepts per period and the prices the portals show (enrollment-order S2)."""
from __future__ import annotations

from decimal import Decimal

import pytest
import sqlalchemy as sa

from app.services import payment_concepts
from app.models.activity_log import ActivityLog
from app.models.payment_concepts import PaymentConcept
from app.models.student_portal import ReenrollmentRequest
from tests.cuts_support import PAYMENTS, P2027
from tests.test_reenrollment_api import PORTAL, TODAY, _student_token, _window, world  # noqa: F401
from tests.test_student_accounts import _as
from app.services import reenrollment

CONCEPTS = f"{PAYMENTS}/concepts"


@pytest.fixture(autouse=True)
def frozen_today(monkeypatch):
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: TODAY)


def _items(client, year=2027, period=1):
    response = client.get(CONCEPTS, params={"year": year, "period": period})
    assert response.status_code == 200, response.text
    return {item["code"]: item for item in response.json()["items"]}


def _edit(client, code, body, period=P2027):
    return client.patch(f"{CONCEPTS}/{code}", params=period, json=body)


def test_a_period_nobody_uses_shows_the_default_concepts_without_storing_them(client, db_session):
    items = _items(client)

    assert len(items) == 11
    assert items["sin_beca"] == {"code": "sin_beca", "label": "Sin beca", "amount": 1650, "cuotas": 5,
                                 "total": 8250, "active": True, "applies_to": "plan"}
    assert items["carnet_universitario"]["applies_to"] == "todos" and items["rotacion"]["applies_to"] == "asignados"
    assert db_session.query(PaymentConcept).count() == 0
    assert _edit(client, "sin_beca", {"amount": "1650"}).status_code == 200
    assert db_session.query(PaymentConcept).count() == 11


def test_a_new_period_copies_the_latest_earlier_one_and_never_a_later_one(client):
    assert _edit(client, "sin_beca", {"amount": "1700.50"}).status_code == 200
    assert _edit(client, "carnet_universitario", {"active": False}, {"year": 2027, "period": 2}).status_code == 200

    later = _items(client, 2028, 1)
    earlier = _items(client, 2026, 2)

    assert later["sin_beca"]["amount"] == 1700.5 and later["carnet_universitario"]["active"] is False
    assert earlier["sin_beca"]["amount"] == 1650
    assert _items(client)["carnet_universitario"]["active"] is True


def test_editing_a_concept_is_logged_and_only_touches_that_period(client, db_session):
    payment_concepts.for_period(db_session, (2027, 2))  # a window already uses it
    db_session.commit()

    edited = _edit(client, "rotacion", {"amount": "450", "cuotas": 2, "applies_to": "todos"})

    assert edited.status_code == 200
    assert edited.json() == {"code": "rotacion", "label": "Rotación", "amount": 450, "cuotas": 2, "total": 900,
                             "active": True, "applies_to": "todos"}
    assert _items(client, 2027, 2)["rotacion"]["amount"] == 400
    assert db_session.query(ActivityLog).filter_by(action="update_payment_concept").count() == 1


@pytest.mark.parametrize("code,body,status", [
    ("sin_beca", {"amount": "0"}, 422), ("sin_beca", {"amount": "-1"}, 422), ("sin_beca", {"amount": "10.005"}, 422),
    ("sin_beca", {"amount": "100000000"}, 422), ("sin_beca", {"cuotas": 0}, 422), ("sin_beca", {"cuotas": 13}, 422),
    ("sin_beca", {"applies_to": "todos"}, 422), ("rotacion", {"applies_to": "plan"}, 422),
    ("sin_beca", {}, 422), ("matricula", {"amount": "10"}, 404),
])
def test_invalid_edits_change_nothing(client, db_session, code, body, status):
    before = _items(client)

    response = _edit(client, code, body)

    assert response.status_code == status, response.text
    assert _items(client) == before
    assert db_session.query(ActivityLog).filter_by(action="update_payment_concept").count() == 0


@pytest.mark.parametrize("params", [{"year": 1999, "period": 1}, {"year": 2027, "period": 0},
                                    {"year": 2027, "period": 10}, {}])
def test_the_period_is_validated(client, params):
    assert client.get(CONCEPTS, params=params).status_code == 422


def test_the_concepts_are_for_admins_only(client, world):
    token = _student_token(client, world["good"])

    for headers, status in ((_as(token), 401), ({"Authorization": ""}, 401)):
        assert client.get(CONCEPTS, params=P2027, headers=headers).status_code in (status, 403)
        assert client.patch(f"{CONCEPTS}/sin_beca", params=P2027, json={"amount": "1"},
                            headers=headers).status_code in (status, 403)


def test_the_database_refuses_broken_concepts(client, db_session):
    payment_concepts.for_period(db_session, (2027, 1))
    db_session.commit()
    base = {"payment_year": 2027, "payment_period": 1, "code": "sin_beca", "amount": Decimal("1"), "cuotas": 1,
            "active": True, "applies_to": "plan"}

    for broken in (base, {**base, "payment_year": 2030, "amount": Decimal("0")},
                   {**base, "payment_year": 2030, "cuotas": 0}, {**base, "payment_year": 2030, "code": "otro"},
                   {**base, "payment_year": 2030, "applies_to": "todos"}):
        nested = db_session.begin_nested()
        with pytest.raises(sa.exc.IntegrityError):
            db_session.add(PaymentConcept(**broken))
            db_session.flush()
        nested.rollback()


# ── The amounts the portals show ─────────────────────────────────────────────

def _view(client, token, language=None):
    headers = {**_as(token), **({"Accept-Language": language} if language else {})}
    return client.get(f"{PORTAL}/reenrollment", headers=headers).json()


def test_the_portal_and_the_request_use_the_prices_of_the_window_period(client, db_session, world):
    _window(client)
    assert _edit(client, "sin_beca", {"amount": "2000"}).status_code == 200
    assert _edit(client, "reprobada_1", {"amount": "300"}).status_code == 200
    token = _student_token(client, world["failing"])

    view = _view(client, token)
    quote = client.post(f"{PORTAL}/reenrollment/quote", headers=_as(token), json={}).json()

    assert view["plans"]["semester"]["cuota"] == 2000 and view["plans"]["reprobadas"]["cuota"] == 300
    assert view["eligibility"]["scholarship"]["cuota"] == 2000
    assert view["eligibility"]["scholarship"]["total"] == 10000
    assert view["eligibility"]["recursado_fee"]["total"] == 1500
    assert view["charges"] == quote["charges"] == [
        {"code": "carnet_universitario", "label": "Carnet universitario", "amount": 250, "cuotas": 1, "total": 250}]
    assert view["first_payment"] == quote["first_payment"]
    assert view["first_payment"]["amount"] == 2000 + 300 + 250
    assert view["first_payment"]["lines"][-1] == {"label": "Carnet universitario", "amount": 250}

    sent = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token),
                      json={"main_group_id": world["groups"]["N-01"].id})
    assert sent.status_code == 200, sent.text
    assert _edit(client, "sin_beca", {"amount": "3000"}).status_code == 200
    snapshot = db_session.query(ReenrollmentRequest).one().snapshot

    assert snapshot["plans"]["semester"]["cuota"] == 2000 and snapshot["scholarship"]["cuota"] == 2000
    assert snapshot["recursado_fee"] == {"per_subject": 1500, "subjects": 1, "charged_subjects": 1, "total": 1500}
    assert snapshot["charges"][0]["amount"] == 250 and snapshot["first_payment"]["amount"] == 2550


def test_a_request_stored_without_plans_takes_the_prices_of_its_period(client, db_session, world):
    _window(client)
    token = _student_token(client, world["failing"])
    assert client.post(f"{PORTAL}/reenrollment/request", headers=_as(token),
                       json={"main_group_id": world["groups"]["N-01"].id}).status_code == 200
    stored = db_session.query(ReenrollmentRequest).one()
    stored.snapshot = {key: value for key, value in stored.snapshot.items() if key not in ("plans", "charges")}
    db_session.commit()
    assert _edit(client, "sin_beca", {"amount": "1800"}).status_code == 200

    plans = _view(client, token)["request"]["snapshot"]["plans"]

    assert plans["semester"]["cuota"] == 1800 and plans["reprobadas"]["cuota"] == 240


def test_the_charge_is_translated_for_the_student(client, world):
    _window(client)
    token = _student_token(client, world["good"])

    view = _view(client, token, "pt-BR")

    assert view["charges"][0]["label"] == "Carteirinha universitária"
    assert view["first_payment"]["lines"][-1]["label"] == "Carteirinha universitária"


def test_creating_a_window_stores_the_concepts_of_its_period(client, db_session, world):
    _window(client)

    assert db_session.query(PaymentConcept).filter_by(payment_year=2027, payment_period=1).count() == 11


def test_the_ticket_lists_the_charges_apart_from_the_plan(client, world):
    from tests.test_reenrollment_receipt import _fake_request, _text
    from app.services import reenrollment_receipt_pdf as receipt_pdf

    request = _fake_request()
    request.snapshot["charges"] = [{"code": "carnet_universitario", "label": "Carnet universitario", "amount": 250,
                                    "cuotas": 1, "total": 250}]

    spanish = _text(receipt_pdf.generate_receipt_pdf(request))
    portuguese = _text(receipt_pdf.generate_receipt_pdf(request, lang="pt-BR"))

    assert "Total 9.450 Bs" in spanish
    assert "Cargos adicionales" in spanish and "Carnet universitario" in spanish and "1 cuota × 250 Bs" in spanish
    assert "Cobranças adicionais" in portuguese and "Carteirinha universitária" in portuguese
    assert "1 parcela × 250 Bs" in portuguese
