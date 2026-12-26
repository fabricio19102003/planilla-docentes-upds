"""Rules of the third verification (enrollment-order S38-S42)."""
from __future__ import annotations

from datetime import date

import pytest

from app.models.academic_records import Student
from tests.cuts_support import PAYMENTS, confirm, map_plantilla, preview
from tests.payments_support import row, xlsx
from tests.reenrollment_progress_support import (  # noqa: F401
    ADMIN, CARNET, DES, FUND, PORTAL, ROT, SIN, TICKETS, clock, flow, paid_on,
)
from tests.test_enrollment_order_second_round import DAY, _close
from tests.test_intensive_courses_api import TODAY, catalog, configured, frozen_today, set_today, world  # noqa: F401 - fixtures
from tests.test_intensive_payment_flow import ADMIN as COURSES, _course, _cut, _request, _tickets
from tests.test_student_accounts import _as

INSURANCE = "MED SEGURO"
P2027 = {"year": 2027, "period": 1}


def _open(flow):  # noqa: F811
    return [kind for kind, status, _via in flow.tickets() if status == "abierto"]


def _pending(flow):  # noqa: F811
    return {line["label"]: line["amount"] for line in flow.view()["to_pay"]["lines"] if line["state"] == "pending"}


def _accepted_desafio(flow, *extra):  # noqa: F811
    """Fundador chosen, Desafío charged, Registro accepted it: 1.320 + 250 to pay."""
    request_id = flow.chosen()
    flow.cut(flow.rows(DES, monto="1320.00"), flow.rows(CARNET, monto="250.00"), *extra)
    _close(flow)
    assert flow.view()["to_pay"]["amount"] == 1570
    return request_id


# ── S38: what Registro accepts stays accepted ────────────────────────────────

@pytest.mark.parametrize("complete", (False, True))
def test_an_accepted_plan_keeps_its_amount_when_a_cut_adds_another_charge(flow, complete):  # noqa: F811
    map_plantilla(flow.client, ROT, "rotacion")
    _accepted_desafio(flow)
    flow.cut(flow.rows(DES, monto="1320.00"), flow.rows(CARNET, monto="250.00"), flow.rows(ROT, monto="400.00"),
             complete=complete)
    view = flow.view()
    assert view["financial_status"] == "en_orden" and view["to_pay"]["amount"] == 1970
    assert flow.waiting()["items"][0]["to_pay"] == view["to_pay"]
    assert _open(flow) == []


def test_paying_what_is_shown_after_an_accepted_plan_sends_the_request(flow):  # noqa: F811
    map_plantilla(flow.client, ROT, "rotacion")
    request_id = _accepted_desafio(flow)
    flow.cut(flow.rows(DES, monto="1320.00", paid=DAY), flow.rows(CARNET, monto="250.00", paid=DAY),
             flow.rows(ROT, monto="400.00", paid=DAY))
    assert flow.request(request_id).status == "pendiente"
    assert _open(flow) == []


def test_a_price_change_keeps_what_registro_accepted(flow):  # noqa: F811
    _accepted_desafio(flow)
    response = flow.client.patch(f"{PAYMENTS}/concepts/beca_fundador", params=P2027, json={"amount": 900})
    assert response.status_code == 200, response.text
    flow.cut(flow.rows(DES, monto="1320.00"), flow.rows(CARNET, monto="250.00"))
    assert _open(flow) == [] and flow.view()["to_pay"]["amount"] == 1570


def test_a_partial_cut_before_registro_closes_does_not_open_another_ticket(flow):  # noqa: F811
    map_plantilla(flow.client, ROT, "rotacion")
    flow.chosen()
    flow.cut(flow.rows(DES, monto="1320.00"), flow.rows(CARNET, monto="250.00"))
    flow.cut(flow.rows(ROT, monto="400.00"), complete=False)
    _close(flow)
    assert _open(flow) == []
    assert flow.view()["to_pay"]["amount"] == 1970


def test_registro_accepts_what_the_ticket_shows_at_the_moment_of_closing(flow):  # noqa: F811
    flow.chosen()
    flow.cut(flow.rows(CARNET, monto="250.00"))  # Finance has not charged the plan: «falta un cobro»
    map_plantilla(flow.client, SIN, "sin_beca")
    flow.cut(flow.rows(DES, monto="1320.00"), complete=False)  # and then charges another one, not paid
    _close(flow)
    flow.cut(flow.rows(DES, monto="1320.00"), flow.rows(CARNET, monto="250.00"), flow.rows(SIN, paid=None))
    ticket = next(t for t in flow.client.get(TICKETS, params={"status": "abierto"}).json()["items"])
    assert ticket["kind"] == "plan_distinto", "only the third plan is new"


def test_another_plan_opens_a_ticket_and_closing_it_keeps_the_earlier_one(flow):  # noqa: F811
    _accepted_desafio(flow)
    map_plantilla(flow.client, SIN, "sin_beca")
    rows = (flow.rows(DES, monto="1320.00"), flow.rows(CARNET, monto="250.00"), flow.rows(SIN, monto="1650.00"))
    flow.cut(*rows)
    assert _open(flow) == ["plan_distinto"] and flow.view()["to_pay"] is None
    _close(flow)
    flow.cut(*rows)
    assert _open(flow) == []
    assert flow.view()["to_pay"]["amount"] == 1320 + 250 + 1650


def test_charging_the_chosen_plan_beside_the_accepted_one_is_a_new_difference(flow):  # noqa: F811
    _accepted_desafio(flow)
    flow.cut(flow.rows(DES, monto="1320.00"), flow.rows(CARNET, monto="250.00"), flow.rows(FUND, monto="825.00"))
    assert _open(flow) == ["plan_distinto"] and flow.view()["to_pay"] is None


def test_finance_moving_to_the_chosen_plan_needs_no_ticket(flow):  # noqa: F811
    _accepted_desafio(flow)
    annulled = flow.rows(DES, monto="1320.00")
    annulled[7] = "ANULADO"
    flow.cut(annulled, flow.rows(CARNET, monto="250.00"), flow.rows(FUND, monto="825.00"))
    assert _open(flow) == [] and flow.view()["to_pay"]["amount"] == 1075


# ── S39: a payment is a code with its date ───────────────────────────────────

def _refused_then_refunded(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.cut(flow.rows(FUND), flow.rows(CARNET, paid=DAY))
    flow.client.post(f"/api/admin/reenrollment/requests/{request_id}/annul", json={"reason": "Lo pidió"})
    _close(flow, "not_usable")
    flow.cut(flow.rows(FUND), flow.rows(CARNET))  # refunded: pending again
    assert _open(flow) == []
    flow.clock.on(12)
    return request_id


def test_a_refunded_cuota_paid_again_opens_a_new_ticket(flow):  # noqa: F811
    _refused_then_refunded(flow)
    flow.cut(flow.rows(FUND), flow.rows(CARNET, paid=date(2026, 12, 12)))
    assert ("pago_sin_inscripcion", "abierto", None) in flow.tickets()


def test_the_new_payment_closed_as_usable_is_not_asked_again(flow):  # noqa: F811
    request_id = _refused_then_refunded(flow)
    flow.cut(flow.rows(FUND), flow.rows(CARNET, paid=date(2026, 12, 12)))
    _close(flow, "usable")
    assert flow.client.post(f"{ADMIN}/requests/{request_id}/reopen").status_code == 200
    assert "Carnet universitario" not in _pending(flow)


def test_a_payment_that_only_disappears_from_a_report_still_counts(flow):  # noqa: F811
    flow.chosen()
    flow.cut(flow.rows(FUND), flow.rows(CARNET, paid=DAY))
    flow.cut(flow.rows(FUND), flow.rows(CARNET))
    assert "Carnet universitario" not in _pending(flow)
    assert flow.cancel().status_code == 409


def test_an_older_report_never_brings_back_an_older_payment_date(flow):  # noqa: F811
    _refused_then_refunded(flow)
    flow.cut(flow.rows(FUND), flow.rows(CARNET, paid=date(2026, 12, 12)))
    flow.cut(flow.rows(FUND), flow.rows(CARNET, paid=DAY))  # an export from before the refund
    _close(flow, "not_usable")
    flow.cut(flow.rows(FUND), flow.rows(CARNET, paid=date(2026, 12, 12)))
    assert _open(flow) == []


# ── S40: a charge of 0 Bs ────────────────────────────────────────────────────

def test_a_plan_charged_at_zero_is_settled_and_never_priced(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.cut(flow.rows(FUND, monto="0.00"), flow.rows(CARNET, monto="250.00"))
    view = flow.view()
    assert view["to_pay"]["amount"] == 250
    plan = view["to_pay"]["lines"][0]
    assert (plan["amount"], plan["state"]) == (0, "paid")
    flow.cut(flow.rows(FUND, monto="0.00"), flow.rows(CARNET, monto="250.00", paid=DAY))
    assert flow.request(request_id).status == "pendiente"


def test_a_choice_charged_at_zero_entirely_is_sent_and_can_be_completed(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.cut(flow.rows(FUND, monto="0.00"), flow.rows(CARNET, monto="0.00"))
    assert flow.request(request_id).status == "pendiente"
    response = flow.client.post(f"{ADMIN}/requests/{request_id}/complete")
    assert response.status_code == 200, response.text


# ── S41: «Otro cobro» ────────────────────────────────────────────────────────

def _insurance(flow):  # noqa: F811
    response = map_plantilla(flow.client, INSURANCE, "otro")
    assert response.status_code == 200, response.text


def test_a_plantilla_outside_the_enrollment_never_pauses_nor_counts_as_money(flow):  # noqa: F811
    _insurance(flow)
    request_id = flow.chosen()
    flow.cut(flow.rows(FUND), flow.rows(CARNET), flow.rows(INSURANCE, paid=DAY, monto="80.00"))
    view = flow.view()
    assert view["financial_status"] == "en_orden" and view["request"]["seat"]["paused"] is False
    assert view["gates"]["can_cancel"] and view["gates"]["can_edit"]
    assert flow.cancel().status_code == 200
    assert _open(flow) == []
    assert flow.request(request_id).status == "anulada"


def test_its_unpaid_cuota_is_still_listed_and_its_payment_is_no_money_of_the_annulled_choice(flow):  # noqa: F811
    _insurance(flow)
    request_id = flow.chosen()
    flow.cut(flow.rows(FUND), flow.rows(CARNET), flow.rows(INSURANCE, monto="80.00"))
    assert _pending(flow)[INSURANCE] == 80
    flow.client.post(f"{ADMIN}/requests/{request_id}/annul", json={"reason": "Lo pidió"})
    flow.cut(flow.rows(FUND), flow.rows(CARNET), flow.rows(INSURANCE, monto="80.00", paid=DAY))
    assert _open(flow) == []


def test_the_insurance_is_suggested_by_name_and_has_no_price_to_edit(flow):  # noqa: F811
    listed = flow.client.get(f"{PAYMENTS}/concepts", params=P2027).json()["items"]
    other = next(item for item in listed if item["code"] == "otro")
    assert (other["label"], other["amount"], other["applies_to"]) == ("Otro cobro", 0, "asignados")
    response = flow.client.patch(f"{PAYMENTS}/concepts/otro", params=P2027, json={"amount": 10})
    assert response.status_code == 422
    flow.cut(flow.rows(INSURANCE), complete=False)
    items = flow.client.get(f"{PAYMENTS}/plantillas", params=P2027).json()["items"]
    assert next(i for i in items if i["plantilla"] == INSURANCE)["suggestion"] == "otro"


# ── S42: a change of the mapping ─────────────────────────────────────────────

def _remap(flow, plantilla, concept, confirmed=True):  # noqa: F811
    return flow.client.put(f"{PAYMENTS}/plantillas",
                           json={**P2027, "plantilla": plantilla, "concept": concept, "confirm": confirmed})


def _quiet(flow):  # noqa: F811
    return len(flow.tickets()), len(flow.notices())


def _waiting_with_carnet_charged(flow):  # noqa: F811
    map_plantilla(flow.client, ROT, "rotacion")
    request_id = flow.chosen()
    flow.cut(flow.rows(FUND), flow.rows(CARNET))
    assert flow.view()["financial_status"] == "en_orden"
    return request_id


@pytest.mark.parametrize("concept", (None, "rotacion"))
def test_a_mistaken_mapping_puts_under_review_without_tickets_nor_notices(flow, concept):  # noqa: F811
    request_id = _waiting_with_carnet_charged(flow)
    before = _quiet(flow)
    assert _remap(flow, CARNET, concept).status_code == 200
    view = flow.view()
    assert view["financial_status"] == "en_revision" and view["to_pay"] is None
    assert "No pagues todavía" in view["financial_message"] and "Recibimos tu pago" not in view["financial_message"]
    assert flow.request(request_id).term_paused == "mapeo" and _quiet(flow) == before
    assert flow.waiting()["items"][0]["to_pay"] is None
    assert _remap(flow, CARNET, "carnet_universitario").status_code == 200  # restored
    assert flow.view()["financial_status"] == "en_orden" and _quiet(flow) == before
    assert flow.request(request_id).term_ends_on is not None


def test_the_next_cut_opens_what_still_differs(flow):  # noqa: F811
    _waiting_with_carnet_charged(flow)
    _remap(flow, CARNET, "rotacion")
    flow.cedula("ana")  # a later step of the student opens nothing either
    assert _open(flow) == []
    flow.cut(flow.rows(FUND), flow.rows(CARNET), flow.rows(ROT))
    assert _open(flow) == ["cobro_faltante"]


def test_a_correct_mapping_keeps_sending_complete_requests_at_once(flow):  # noqa: F811
    map_plantilla(flow.client, CARNET, None)
    request_id = flow.chosen()
    flow.cut(flow.rows(FUND, paid=DAY), flow.rows(CARNET, paid=DAY))
    assert _remap(flow, CARNET, "carnet_universitario").status_code == 200
    assert flow.request(request_id).status == "pendiente"


def test_changing_a_mapping_in_use_says_how_many_wait_and_asks_to_confirm(flow):  # noqa: F811
    _waiting_with_carnet_charged(flow)
    flow.chosen("luis")
    response = _remap(flow, CARNET, None, confirmed=False)
    assert response.status_code == 409, response.text
    assert response.json()["affected_waiting"] == 1  # only Ana has a cuota in that plantilla
    assert flow.view()["financial_status"] == "en_orden"
    assert _remap(flow, ROT, None, confirmed=False).status_code == 200  # nobody affected
    assert _remap(flow, INSURANCE, "otro", confirmed=False).status_code == 200  # not in use yet


# ── Notices and texts ────────────────────────────────────────────────────────

def test_the_review_by_mapping_is_announced_when_it_starts_and_when_it_ends(flow):  # noqa: F811
    flow.chosen()
    flow.cut(flow.rows(FUND), flow.rows(CARNET), flow.rows(INSURANCE, paid=DAY))
    assert flow.kinds()[-1] == "payment_review"
    _insurance(flow)
    assert flow.kinds()[-1] == "plan_ready"


def test_a_released_seat_does_not_offer_to_choose_again_after_the_window(flow):  # noqa: F811
    flow.chosen()
    flow.clock.on(26)  # the window closed on the 20th
    flow.cut(flow.rows(FUND), flow.rows(CARNET))
    text = flow.view()["request"]["seat_released"]
    assert text and "volver a elegir" not in text
    assert "volver a elegir" not in flow.notices()[-1].message
    portuguese = flow.view(language="pt-BR")["request"]["seat_released"]
    assert portuguese and "escolher" not in portuguese


def test_a_refunded_course_payment_made_again_opens_a_new_ticket(client, db_session, world, configured):  # noqa: F811
    course = _course(client)
    token, enrolled = _request(client, world, course)
    document = world["failing"].document_number
    _cut(client, document)
    enrollment_id = enrolled["enrollment"]["id"]
    annul = f"{COURSES}/enrollments/{enrollment_id}/annul"
    assert client.post(annul, json={"reason": "Lo pidió"}).status_code == 200
    ticket = _tickets(client, status="abierto")[0]
    body = {"reason": "Devuelto por Finanzas", "payment": "not_usable"}
    assert client.post(f"{TICKETS}/{ticket['id']}/resolve", json=body).status_code == 200

    _cut(client, document, estado="PENDIENTE")  # returned
    assert _tickets(client, status="abierto") == []
    _cut(client, document, paid_at="12/12/2026 09:00:00 a. m.")  # the same code, another payment

    assert [(t["kind"], t["status"]) for t in _tickets(client, status="abierto")] == [("pago_sin_inscripcion", "abierto")]


def test_a_ticket_a_partial_cut_leaves_open_shows_the_present_charges(flow):  # noqa: F811
    """Registro accepts what the ticket shows, so it never accepts a difference Finance already corrected."""
    flow.chosen()
    flow.cut(flow.rows(DES, monto="1320.00"), flow.rows(CARNET, monto="250.00"))
    annulled = flow.rows(DES, monto="1320.00")
    annulled[7] = "ANULADO"
    flow.cut(annulled, flow.rows(FUND, monto="825.00"), complete=False)  # corrected; only a complete cut closes it
    found = flow.client.get(TICKETS, params={"status": "abierto"}).json()["items"][0]
    ticket = flow.client.get(f"{TICKETS}/{found['id']}").json()
    assert [a["concept"] for a in ticket["assigned"] if a["concept"] != "carnet_universitario"] == ["beca_fundador"]
    _close(flow)
    annulled_fundador = flow.rows(FUND, monto="825.00")
    annulled_fundador[7] = "ANULADO"
    flow.cut(flow.rows(DES, monto="1320.00"), annulled_fundador, flow.rows(CARNET, monto="250.00"))
    assert _open(flow) == ["plan_distinto"], "the old Desafío charge was never accepted"


# ── A foreign student whose document is in review ────────────────────────────

def _foreign_in_review(flow):  # noqa: F811
    from tests.test_reenrollment_api import _migratory

    flow.students["ana"].is_foreign = True
    flow.db.commit()
    _migratory(flow.db, flow.students["ana"], "en_revision")
    return flow.chosen(document=False)


def test_a_foreign_student_in_document_review_is_told_not_to_pay_and_shown_no_amount(flow):  # noqa: F811
    _foreign_in_review(flow)
    view = flow.view()
    assert view["gates"]["step"] == "documento" and view["request"]["seat"]["paused"] is True
    assert view["financial_status"] == "en_revision" and view["to_pay"] is None
    assert view["financial_message"] == (
        "No pagues todavía: Registro está revisando tu documento. Te avisaremos.")
    assert flow.view(language="pt-BR")["financial_message"] == (
        "Não pague ainda: o Registro está analisando seu documento. Avisaremos você.")
    assert flow.waiting()["items"][0]["to_pay"]["amount"] > 0  # Registro still reads what is owed


def test_a_foreign_student_in_document_review_who_paid_everything_reads_what_was_paid(flow):  # noqa: F811
    _foreign_in_review(flow)
    flow.cut(flow.rows(FUND, paid=DAY), flow.rows(CARNET, paid=DAY))
    view = flow.view()
    assert view["financial_status"] == "en_orden" and view["financial_message"] is None
    assert view["to_pay"]["complete"] is True and view["to_pay"]["amount"] == 0


def test_what_the_report_shows_paid_is_still_told_while_the_document_is_reviewed(flow):  # noqa: F811
    _foreign_in_review(flow)
    flow.cut(flow.rows(FUND), flow.rows(CARNET, monto="250.00", paid=DAY))
    view = flow.view()
    assert view["financial_status"] == "en_revision" and view["to_pay"] is None
    assert view["payment"]["paid"]["totals"]["monto_pagado"] == 250  # «Ya registramos un pago tuyo»
    assert view["payment"]["reasons"] == []


def test_money_outside_the_enrollment_is_not_shown_as_paid_for_it(flow):  # noqa: F811
    _insurance(flow)
    flow.chosen()
    flow.cut(flow.rows(FUND), flow.rows(CARNET), flow.rows(INSURANCE, monto="80.00", paid=DAY))
    paid = flow.view()["payment"]["paid"]
    assert paid["totals"]["monto_pagado"] == 0
    assert INSURANCE not in [item["plantilla"] for item in paid["plantillas"]]


def test_a_national_in_document_review_still_pays(flow):  # noqa: F811
    flow.cedula("ana", "en_revision")
    flow.chosen(document=False)
    view = flow.view()
    assert view["financial_status"] == "en_orden" and view["to_pay"]["amount"] > 0


# ── S39: other ways a course payment has no enrollment ───────────────────────

def _close_course_ticket(client, payment):
    ticket = _tickets(client, status="abierto")[0]
    body = {"reason": "Revisado con Finanzas", "payment": payment}
    assert client.post(f"{TICKETS}/{ticket['id']}/resolve", json=body).status_code == 200


def test_a_refunded_payment_of_a_course_never_requested_made_again_opens_a_new_ticket(
        client, db_session, world, configured):  # noqa: F811
    _course(client)
    document = world["failing"].document_number
    _cut(client, document)
    _close_course_ticket(client, "not_usable")
    _cut(client, document, estado="PENDIENTE")
    _cut(client, document)  # the same export as before: the payment already refused
    assert _tickets(client, status="abierto") == []
    _cut(client, document, paid_at="12/12/2026 09:00:00 a. m.")
    assert [t["kind"] for t in _tickets(client, status="abierto")] == ["pago_sin_inscripcion"]


def test_a_refunded_payment_of_a_course_not_opened_made_again_opens_a_new_ticket(
        client, db_session, world, configured, frozen_today):  # noqa: F811
    course = _course(client)
    _token, enrolled = _request(client, world, course)
    document = world["failing"].document_number
    _cut(client, document)
    set_today(date(2027, 1, 20))
    closed = client.post(f"{COURSES}/{course['id']}/close", json={"decision": "not_open"})
    assert closed.status_code == 200, closed.text
    set_today(TODAY)
    _close_course_ticket(client, "not_usable")
    _cut(client, document, estado="PENDIENTE")
    assert _tickets(client, status="abierto") == []
    _cut(client, document, paid_at="12/12/2026 09:00:00 a. m.")
    assert len(_tickets(client, status="abierto")) == 1
