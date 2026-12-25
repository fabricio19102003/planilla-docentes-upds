"""What a waiting student reads and the money that comes later (enrollment-order S32-S35; second verification)."""
from datetime import date

import pytest

from tests.cuts_support import map_plantilla
from tests.reenrollment_progress_support import CARNET, DES, FUND, TICKETS, clock, flow  # noqa: F401

DAY = date(2026, 12, 10)


def _close(flow, payment=None):  # noqa: F811
    ticket = next(t for t in flow.client.get(TICKETS).json()["items"] if t["status"] == "abierto")
    body = {"reason": "Revisado con Finanzas", **({"payment": payment} if payment else {})}
    assert flow.client.post(f"{TICKETS}/{ticket['id']}/resolve", json=body).status_code == 200


def test_accepting_a_missing_charge_never_leaves_nothing_to_pay(flow):  # noqa: F811
    flow.chosen()
    flow.cut()  # Finance has not subscribed the student yet
    _close(flow)
    to_pay = flow.view()["to_pay"]
    assert to_pay is None or to_pay["complete"] or to_pay["amount"] > 0


@pytest.mark.parametrize("mapped", (True, False))
def test_a_student_told_not_to_pay_keeps_the_seat(flow, mapped):  # noqa: F811
    if not mapped:
        for name in (FUND, DES, CARNET):
            map_plantilla(flow.client, name, None)
    request_id = flow.chosen()
    paid = "MED SEGURO" if mapped else CARNET  # a plantilla without concept
    rows = [flow.rows(FUND), flow.rows(paid, paid=DAY), *([flow.rows(CARNET)] if mapped else [])]
    flow.cut(*rows)
    assert "No pagues todavía" in flow.view()["financial_message"]
    if not mapped:
        flow.clock.on(15)  # Registro maps five days later; the term restarts complete from that day
        for name, concept in ((FUND, "beca_fundador"), (DES, "beca_desafio"), (CARNET, "carnet_universitario")):
            map_plantilla(flow.client, name, concept)
    flow.clock.on(15)
    flow.cut(*rows)
    assert flow.request(request_id).status == "por_pagar"


def test_money_paid_after_a_refused_payment_is_ticketed(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.cut(flow.rows(FUND), flow.rows(CARNET, paid=DAY))
    flow.client.post(f"/api/admin/reenrollment/requests/{request_id}/annul", json={"reason": "Lo pidió"})
    _close(flow, "not_usable")
    flow.cut(flow.rows(FUND, paid=DAY), flow.rows(CARNET, paid=DAY))
    assert ("pago_sin_inscripcion", "abierto", None) in flow.tickets()


def test_a_usable_payment_of_a_cancelled_choice_can_be_reopened_after_the_window(flow):  # noqa: F811
    request_id = flow.chosen()
    assert flow.cancel().status_code == 200
    flow.clock.on(21)  # the window closed on the 20th
    flow.cut(flow.rows(FUND, paid=DAY), flow.rows(CARNET, paid=DAY))
    _close(flow, "usable")
    assert flow.client.post(f"/api/admin/reenrollment/requests/{request_id}/reopen").status_code == 200


def test_a_wrong_plan_paid_and_annulled_by_finance_does_not_stop_the_right_payment(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.cut(flow.rows(DES, paid=DAY), flow.rows(CARNET))
    wrong = flow.rows(DES, paid=DAY)
    wrong[7] = "ANULADO"  # «Estado Pago Nombre»
    flow.cut(wrong, flow.rows(FUND), flow.rows(CARNET))
    assert [status for _kind, status, _via in flow.tickets()] == ["resuelto"]
    view = flow.view()
    assert view["financial_status"] == "en_orden" and view["to_pay"]["amount"] > 0
    assert flow.request(request_id).status == "por_pagar"
