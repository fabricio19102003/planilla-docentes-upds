"""Minor defects of the enrollment order (enrollment-order S49 and S55)."""
from datetime import date
from decimal import Decimal
from types import SimpleNamespace

import pytest

from app.services import reenrollment_situation as situations
from app.services.payment_plan_check import Accepted

from tests.cuts_support import map_plantilla, resolve_ticket
from tests.reenrollment_progress_support import CARNET, DES, FUND, TICKETS, clock, flow  # noqa: F401
from tests.test_enrollment_order_expired_terms import INSURANCE, _expired, _open
from tests.test_enrollment_order_fifth_round import CHANGED, SUMMER, _map, _resolve, _sheet, courses  # noqa: F401
from tests.test_enrollment_order_fifth_round import _course_body
from tests.test_enrollment_order_second_round import DAY
from tests.test_intensive_courses_api import ADMIN as COURSES
from tests.test_reenrollment_api import _migratory

PLAN_CHANGED = ("La diferencia de este ticket cambió desde que lo abriste: se describe arriba, revísala y decide "
                "de nuevo")
OTHER_PAID = {"plantilla": INSURANCE, "installment": 1, "amount": 80, "paid_on": "2026-12-10", "other": True}


def _rows(flow, insurance=DAY):  # noqa: F811
    """Nothing of the choice paid; 80 Bs in the insurance."""
    return flow.rows(FUND), flow.rows(CARNET), flow.rows(INSURANCE, monto="80.00", paid=insurance)


# ── S55: whoever paid anything keeps the seat ────────────────────────────────

@pytest.mark.parametrize("order", ("mapped, chosen, imported", "mapped, imported, chosen",
                                   "chosen, imported, mapped"))
def test_money_in_otro_cobro_keeps_the_seat_in_any_order(flow, order):  # noqa: F811
    request_id = None
    for step in order.split(", "):
        if step == "mapped":
            assert _map(flow, INSURANCE, "otro", confirm=True).status_code == 200
        elif step == "chosen":
            request_id = flow.chosen()
        else:
            rows = _rows(flow)
            flow.cut(*rows)
    flow.clock.on(20)

    done = flow.cut(*rows)["effects"]

    assert (done["cupos_liberados"], done["cupos_a_registro"]) == (0, 1)
    assert flow.request(request_id).status == "por_pagar"
    sheet = _sheet(flow, _expired(flow)["id"])
    assert sheet["term"]["paid"] == [OTHER_PAID]
    # It is shown, but it is no money of the enrollment: releasing asks nothing about it.
    assert sheet["term"]["money"] is False and sheet["payments"] == []
    assert sheet["term"]["reclassified"] == []
    released = _resolve(flow, sheet["id"], decision="release", seen=sheet["seen"])
    assert released.status_code == 200, released.text
    assert flow.request(request_id).status == "anulada" and not _open(flow)


def test_releasing_is_refused_when_an_otro_cobro_payment_arrived_meanwhile(flow):  # noqa: F811
    map_plantilla(flow.client, INSURANCE, "otro")
    request_id = flow.chosen()
    flow.cut(*_rows(flow))
    flow.clock.on(20)
    flow.cut(*_rows(flow))
    shown = _sheet(flow, _expired(flow)["id"])

    flow.cut(*_rows(flow), flow.rows(INSURANCE, monto="90.00", paid=DAY, cuota="Cuota 2"))
    refused = _resolve(flow, shown["id"], decision="release", seen=shown["seen"])

    assert refused.status_code == 409 and refused.json()["detail"] == CHANGED
    assert flow.request(request_id).status == "por_pagar"


def test_money_of_an_intensive_course_still_does_not_keep_the_seat(flow, courses):  # noqa: F811
    assert flow.client.post(COURSES, json=_course_body(payment_plantilla=SUMMER)).status_code == 201
    request_id = flow.chosen()
    rows = (flow.rows(FUND), flow.rows(CARNET), flow.rows(SUMMER, paid=DAY))
    flow.cut(*rows)
    flow.clock.on(20)
    flow.cut(*rows)
    assert flow.request(request_id).status == "anulada" and not [t for t in _open(flow) if t["kind"] == "plazo_vencido"]


# ── S49: a closing covers what its screen showed ─────────────────────────────

def test_closing_a_plan_ticket_that_changed_is_refused(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.cut(flow.rows(DES), flow.rows(CARNET))
    [ticket] = _open(flow)
    shown = _sheet(flow, ticket["id"])

    flow.cut(flow.rows(DES))  # the carnet is no longer annulled or charged differently: same difference
    assert _sheet(flow, ticket["id"])["seen"] == shown["seen"]
    gone = flow.rows(CARNET)
    gone[7] = "ANULADO"
    flow.cut(flow.rows(DES), gone)  # now the carnet is missing too
    refused = _resolve(flow, ticket["id"], seen=shown["seen"])

    assert refused.status_code == 409 and refused.json()["detail"] == PLAN_CHANGED
    assert _sheet(flow, ticket["id"])["status"] == "abierto"
    assert flow.request(request_id).status == "por_pagar"
    assert _resolve(flow, ticket["id"], seen=refused.json()["ticket"]["seen"]).status_code == 200


def test_a_payment_that_only_changed_its_amount_is_decided_again(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.cut(flow.rows(FUND), flow.rows(CARNET, monto="250.00", paid=DAY))
    flow.client.post(f"/api/admin/reenrollment/requests/{request_id}/annul", json={"reason": "Lo pidió"})
    [ticket] = _open(flow)
    shown = _sheet(flow, ticket["id"])

    flow.cut(flow.rows(FUND), flow.rows(CARNET, monto="200.00", paid=DAY))
    refused = _resolve(flow, ticket["id"], payment="usable", seen=shown["seen"])

    assert refused.status_code == 409 and refused.json()["detail"] == CHANGED
    assert refused.json()["ticket"]["payments"][0]["amount"] == 200


# ── A released seat with a usable payment says what stays in the student's favour ──

@pytest.mark.parametrize("payment,stays", (("usable", True), ("not_usable", False)))
def test_the_release_says_the_amount_that_stays_in_favour(flow, payment, stays):  # noqa: F811
    request_id = flow.chosen()
    rows = (flow.rows(FUND), flow.rows(CARNET, monto="250.00", paid=DAY))
    flow.cut(*rows)
    flow.clock.on(20)
    flow.cut(*rows)
    sheet = _sheet(flow, _expired(flow)["id"])

    released = _resolve(flow, sheet["id"], decision="release", payment=payment, seen=sheet["seen"])

    assert released.status_code == 200, released.text
    assert flow.request(request_id).status == "anulada"
    notice = flow.notices(kind="reenrollment_seat_released")[-1].message
    spanish = flow.view()["request"]["seat_released"]
    portuguese = flow.view(language="pt-BR")["request"]["seat_released"]
    for text, sentence in ((notice, "Los 250 Bs que pagaste siguen a tu favor."),
                           (spanish, "Los 250 Bs que pagaste siguen a tu favor."),
                           (portuguese, "Os 250 Bs que você pagou continuam a seu favor.")):
        assert (sentence in text) is stays, text
    assert portuguese.startswith("O Registro liberou sua vaga")


# ── Changing the window's payment period stops counting payments: ask first ──

def _set_period(flow, year, period, **extra):  # noqa: F811
    return flow.client.put(f"/api/admin/reenrollment/windows/{flow.window['id']}/payment-config",
                           json={"year": year, "period": period, **extra})


def _period(flow):  # noqa: F811
    [window] = flow.client.get("/api/admin/reenrollment/windows").json()
    return window["payment_config"]


def test_changing_the_payment_period_asks_when_waiting_requests_paid(flow):  # noqa: F811
    flow.chosen()
    flow.chosen("luis")
    flow.cut(flow.rows(FUND), flow.rows(CARNET, paid=DAY), flow.rows(FUND, "luis"), flow.rows(CARNET, "luis"))
    current = _period(flow)

    for year, period in ((2028, 1), (None, None)):
        asked = _set_period(flow, year, period)
        assert asked.status_code == 409
        assert asked.json() == {
            "message": ("1 solicitud en espera tiene pagos del período actual, que dejarán de contar: confirma para "
                        "cambiarlo"),
            "affected_waiting": 1}
        assert _period(flow) == current

    assert _set_period(flow, current["year"], current["period"]).status_code == 200  # nothing changes
    assert _set_period(flow, 2028, 1, confirm=True).status_code == 200
    assert _period(flow) == {"year": 2028, "period": 1}


def test_changing_the_payment_period_without_payments_does_not_ask(flow):  # noqa: F811
    flow.chosen()
    flow.cut(flow.rows(FUND), flow.rows(CARNET))
    assert _set_period(flow, 2028, 1).status_code == 200


# ── Assigning a plantilla to a course is a mapping change: it opens no ticket by itself (S42) ──

def test_giving_a_course_a_plantilla_opens_no_ticket_until_the_next_cut(flow, courses):  # noqa: F811
    flow.chosen()
    flow.cut(flow.rows(FUND), flow.rows(CARNET))
    gone = flow.rows(CARNET)
    gone[7] = "ANULADO"
    flow.cut(flow.rows(FUND), gone, complete=False)  # a partial cut claims no missing charge
    assert not _open(flow)

    assert flow.client.post(COURSES, json=_course_body(payment_plantilla=SUMMER)).status_code == 201

    assert not _open(flow) and "plan_review" not in flow.kinds()
    flow.cut(flow.rows(FUND), gone)
    assert [t["kind"] for t in _open(flow)] == ["cobro_faltante"]


# ── An approval that expires with another upload in review stops the term in «Esperando pago» too ──

def test_the_waiting_list_stops_the_term_when_an_approval_expired_into_review(flow):  # noqa: F811
    ana = flow.students["ana"]
    ana.is_foreign = True
    _migratory(flow.db, ana).expires_on = date(2026, 12, 11)
    _migratory(flow.db, ana, "en_revision")
    flow.db.flush()
    flow.chosen(document=False)
    flow.cut(flow.rows(FUND), flow.rows(CARNET))
    [row] = flow.waiting()["items"]
    assert (row["paused_reason"], row["term_ends_on"]) == (None, "2026-12-13")

    flow.clock.on(14)  # the approval expired: nothing recalculated the request yet

    [row] = flow.waiting()["items"]
    assert flow.view()["financial_status"] == "en_revision"
    assert (row["paused_reason"], row["term_ends_on"], row["term_over"]) == ("documento", None, False)
    assert row["to_pay"] is not None  # Registro still reads what is owed


# ── Two accepted plans are one line each, named as what is charged ──

def test_two_accepted_plans_are_not_merged_into_one_line():
    def cuota(plantilla, amount):
        return SimpleNamespace(plantilla=plantilla, anio=2027, periodo=1, numero_cuota=1, ever_paid=False,
                               monto=Decimal(amount), estado_reportado="PENDIENTE", fecha_pago=None,
                               codigo_cuota=plantilla)

    accepted = Accepted(stand_ins=frozenset({("beca_desafio", "beca_fundador"), ("sin_beca", "beca_fundador")}))

    found = situations.situation(
        (2027, 1), [cuota("D", "1320"), cuota("S", "1650")], {"d": "beca_desafio", "s": "sin_beca"},
        [("beca_fundador", "Cuota 1 del plan Beca Fundador", 825.0)], accepted=accepted)

    assert [(line.label, line.amount) for line in found.lines] == [
        ("Cuota 1 del plan Beca Desafío", 1320), ("Cuota 1 del plan Sin beca", 1650)]


# ── «Esperando pago» says when the plan charged is not the chosen one ──

def test_the_waiting_row_names_the_plan_that_is_charged(flow):  # noqa: F811
    flow.chosen()
    flow.cut(flow.rows(DES), flow.rows(CARNET))
    [row] = flow.waiting()["items"]
    assert row["charged_instead"] == []
    [ticket] = _open(flow)
    assert resolve_ticket(flow.client, ticket["id"], {"reason": "Paga el plan asignado"}).status_code == 200

    [row] = flow.waiting()["items"]

    assert row["plan"]["label"] == "Beca Fundador"
    assert row["charged_instead"] == ["Cuota 1 del plan Beca Desafío"]
