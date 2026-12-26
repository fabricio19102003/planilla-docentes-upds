"""The system releases a seat by itself only when the request is clean; anything else goes to Registro
(enrollment-order S48)."""
from datetime import date

import pytest

from app.models.financial_tickets import FinancialTicket
from tests.cuts_support import apply_cut, map_plantilla, preview
from tests.payments_support import row, xlsx
from tests.reenrollment_progress_support import (  # noqa: F401 - fixtures
    ADMIN, CARNET, DES, FUND, PORTAL, TICKETS, clock, flow,
)
from tests.test_enrollment_order_second_round import DAY, _close

EXPIRED = "plazo_vencido"
INSURANCE, UNMAPPED = "MED SEGURO", "MED EXTRA"
REVIEW = ("Tu plazo para pagar terminó. Registro está revisando tu caso y tu lugar sigue reservado. No pagues "
          "todavía; te avisaremos.")
DECISION_REQUIRED = "Indica si se libera el lugar o se le da más plazo"
DECISION_NOT_ASKED = "Este ticket no pide liberar ni dar plazo"
LAST_DAY_REQUIRED = "Indica hasta qué día puede pagar: desde hoy en adelante"
LAST_DAY_NOT_ASKED = "Solo se indica un último día de pago al dar más plazo"
PAYMENT_REQUIRED = "Indica qué pasa con el pago: el estudiante puede usarlo o no"
PAYMENT_NOT_ASKED = "Este ticket no es sobre un pago: no indiques qué pasa con él"


def _open(flow):  # noqa: F811
    return [t for t in flow.client.get(TICKETS, params={"status": "abierto"}).json()["items"]]


def _expired(flow):  # noqa: F811
    [ticket] = [t for t in _open(flow) if t["kind"] == EXPIRED]
    return ticket


def _decide(flow, decision=None, **body):  # noqa: F811
    body = {"reason": "Visto con Finanzas", **({"decision": decision} if decision else {}), **body}
    return flow.client.post(f"{TICKETS}/{_expired(flow)['id']}/resolve", json=body)


def _partial(flow):  # noqa: F811
    """A choice with only the carnet paid."""
    return flow.rows(FUND, monto="825.00"), flow.rows(CARNET, monto="250.00", paid=DAY)


def _handed_over(flow) -> int:  # noqa: F811
    request_id = flow.chosen()
    rows = _partial(flow)
    flow.cut(*rows)
    flow.clock.on(15)  # the term ended on the 13th
    flow.cut(*rows)
    return request_id


def test_a_clean_request_is_still_released_by_itself(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.cut(flow.rows(FUND), flow.rows(CARNET))
    flow.clock.on(15)
    done = flow.cut(flow.rows(FUND), flow.rows(CARNET))
    assert (done["effects"]["cupos_liberados"], done["effects"]["cupos_a_registro"]) == (1, 0)
    assert flow.request(request_id).status == "anulada" and not flow.tickets()


@pytest.mark.parametrize("plantilla,clean", ((INSURANCE, True), (UNMAPPED, False), (CARNET, False)))
def test_what_makes_a_request_not_clean(flow, plantilla, clean):  # noqa: F811
    map_plantilla(flow.client, INSURANCE, "otro")
    request_id = flow.chosen()
    rows = [flow.rows(FUND), flow.rows(plantilla, paid=DAY), *([flow.rows(CARNET)] if plantilla != CARNET else [])]
    if plantilla == UNMAPPED:  # mapped before the term is over, as money in an unmapped plantilla stops it
        flow.cut(*rows)
        map_plantilla(flow.client, UNMAPPED, "rotacion")
    flow.cut(*rows)
    flow.clock.on(15)
    flow.cut(*rows)
    assert (flow.request(request_id).status == "anulada") is clean
    assert any(t["kind"] == EXPIRED for t in _open(flow)) is not clean


def test_any_ticket_ever_makes_it_not_clean(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.cut(flow.rows(DES), flow.rows(CARNET))
    _close(flow)  # the other plan is accepted: nothing is paid
    flow.clock.on(15)
    flow.cut(flow.rows(DES), flow.rows(CARNET))
    assert flow.request(request_id).status == "por_pagar"
    assert _expired(flow)


def test_the_cut_keeps_the_seat_and_opens_one_ticket_for_registro(flow):  # noqa: F811
    request_id = flow.chosen()
    rows = _partial(flow)
    flow.cut(*rows)
    flow.clock.on(15)
    files = [(f"{values[0]}.xlsx", xlsx([values])) for values in rows]
    files.append((f"{DES}.xlsx", xlsx([row(plantilla=DES, document="NADIE", code="DES-NADIE")])))
    shown = preview(flow.client, files, report_date=flow.clock.day.isoformat()).json()["effects"]
    assert (shown["cupos_liberados"], shown["cupos_a_registro"]) == (0, 1)
    assert not _open(flow)
    done = apply_cut(flow.client, files, report_date=flow.clock.day.isoformat())["effects"]
    assert (done["cupos_liberados"], done["cupos_a_registro"]) == (0, 1)
    again = flow.cut(*rows)["effects"]
    assert (again["cupos_liberados"], again["cupos_a_registro"]) == (0, 0)

    request = flow.request(request_id)
    assert (request.status, request.term_ends_on, request.term_paused) == ("por_pagar", None, "ticket")
    view = flow.view()
    assert (view["financial_status"], view["financial_message"], view["to_pay"]) == ("en_revision", REVIEW, None)
    assert flow.view(language="pt-BR")["financial_message"].startswith("Seu prazo para pagar terminou.")
    [waiting] = flow.waiting()["items"]
    assert waiting["paused_reason"] == EXPIRED
    assert flow.kinds().count("term_review") == 1 and "seat_released" not in flow.kinds()

    detail = flow.client.get(f"{TICKETS}/{_expired(flow)['id']}").json()
    term = detail["term"]
    assert term["last_day"] == "2026-12-13" and term["money"] is True
    assert [(p["plantilla"], p["amount"], p["paid_on"]) for p in term["paid"]] == [(CARNET, 250, "2026-12-10")]
    assert [(m["label"], m["amount"]) for m in term["missing"]] == [("Cuota 1 del plan Beca Fundador", 825)]
    assert term["decisions"] == []


@pytest.mark.parametrize("body,detail", (
    ({}, DECISION_REQUIRED),
    ({"decision": "soltar"}, DECISION_REQUIRED),
    ({"decision": "extend"}, LAST_DAY_REQUIRED),
    ({"decision": "extend", "last_day": "2026-12-14"}, LAST_DAY_REQUIRED),
    ({"decision": "extend", "last_day": "2026-12-20", "payment": "usable"}, PAYMENT_NOT_ASKED),
    ({"decision": "release"}, PAYMENT_REQUIRED),
    ({"decision": "release", "payment": "usable", "last_day": "2026-12-20"}, LAST_DAY_NOT_ASKED),
))
def test_a_decision_without_what_it_needs_changes_nothing(flow, body, detail):  # noqa: F811
    request_id = _handed_over(flow)
    response = _decide(flow, **body)
    assert (response.status_code, response.json()) == (422, {"detail": detail})
    assert _expired(flow) and flow.request(request_id).status == "por_pagar"


def test_other_tickets_take_no_decision(flow):  # noqa: F811
    flow.chosen()
    flow.cut(flow.rows(DES), flow.rows(CARNET))
    [ticket] = _open(flow)
    for body in ({"decision": "release"}, {"last_day": "2026-12-20"}):
        response = flow.client.post(f"{TICKETS}/{ticket['id']}/resolve", json={"reason": "Visto bien", **body})
        assert (response.status_code, response.json()) == (422, {"detail": DECISION_NOT_ASKED})


def test_releasing_takes_no_payment_when_there_is_no_money(flow):  # noqa: F811
    flow.chosen()
    flow.cut(flow.rows(DES), flow.rows(CARNET))
    _close(flow)
    flow.clock.on(15)
    flow.cut(flow.rows(DES), flow.rows(CARNET))
    response = _decide(flow, "release", payment="usable")
    assert (response.status_code, response.json()) == (422, {"detail": PAYMENT_NOT_ASKED})
    assert _decide(flow, "release").status_code == 200
    assert not _open(flow)


@pytest.mark.parametrize("payment", ("usable", "not_usable"))
def test_releasing_decides_about_the_money_once(flow, payment):  # noqa: F811
    request_id = _handed_over(flow)
    response = _decide(flow, "release", payment=payment)
    assert response.status_code == 200, response.text
    assert (response.json()["decision"], response.json()["payment"]) == ("release", payment)
    request = flow.request(request_id)
    assert request.status == "anulada" and request.released_at is not None
    notice = flow.view()["request"]["seat_released"]
    assert notice.startswith("Registro liberó tu lugar en el grupo M-01: el plazo para pagar terminó el 13/12/2026.")
    assert flow.view(language="pt-BR")["request"]["seat_released"].startswith("O Registro liberou sua vaga")
    flow.cut(*_partial(flow))
    assert not _open(flow), "a second money ticket for the same payment"
    assert flow.choose().status_code == (200 if payment == "usable" else 409)
    flow.cut(flow.rows(FUND, paid=date(2026, 12, 15)), flow.rows(CARNET, paid=DAY))


def test_a_payment_after_a_release_of_registro_is_a_late_one(flow):  # noqa: F811
    _handed_over(flow)
    assert _decide(flow, "release", payment="usable").status_code == 200
    flow.cut(flow.rows(FUND, monto="825.00", paid=date(2026, 12, 15)), flow.rows(CARNET, monto="250.00", paid=DAY))
    assert [t["kind"] for t in _open(flow)] == ["pago_fuera_de_plazo"]


def test_registro_reopens_what_it_released(flow):  # noqa: F811
    flow.chosen()
    flow.cut(flow.rows(DES), flow.rows(CARNET))
    _close(flow)
    flow.clock.on(15)
    flow.cut(flow.rows(DES), flow.rows(CARNET))
    assert _decide(flow, "release").status_code == 200
    request_id = flow.waiting()["items"]
    assert request_id == []
    [released] = flow.db.query(FinancialTicket).filter_by(kind=EXPIRED).all()
    response = flow.client.post(f"{ADMIN}/requests/{released.reenrollment_request_id}/reopen")
    assert response.status_code == 200, response.text
    assert flow.request(released.reenrollment_request_id).status == "por_pagar"


def test_more_time_sends_at_once_what_was_paid_by_the_new_day(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.cut(*_partial(flow))
    flow.clock.on(15)
    flow.cut(*_partial(flow))
    late = (flow.rows(FUND, monto="825.00", paid=date(2026, 12, 15)), flow.rows(CARNET, monto="250.00", paid=DAY))
    flow.cut(*late)  # after the term: it does not send by itself
    assert flow.request(request_id).status == "por_pagar"
    assert _expired(flow)
    assert _decide(flow, "extend", last_day="2026-12-15").status_code == 200
    assert flow.request(request_id).status == "pendiente"
    assert not _open(flow)


def test_more_time_may_pass_the_payment_deadline_and_ends_again(flow):  # noqa: F811
    request_id = _handed_over(flow)
    response = _decide(flow, "extend", last_day="2026-12-28")  # the window's payment deadline is the 25th
    assert response.status_code == 200, response.text
    assert (response.json()["decision"], response.json()["extended_until"]) == ("extend", "2026-12-28")
    request = flow.request(request_id)
    assert (request.status, request.term_paused) == ("por_pagar", None)
    view = flow.view()
    assert view["request"]["seat"]["term_ends_on"] == "2026-12-28" and view["to_pay"]["amount"] == 825
    [notice] = flow.notices(kind="reenrollment_term_extended")
    assert "hasta el 28/12/2026" in notice.message
    flow.clock.on(29)
    flow.cut(*_partial(flow))
    assert _expired(flow) and flow.request(request_id).status == "por_pagar"
    detail = flow.client.get(f"{TICKETS}/{_expired(flow)['id']}").json()
    assert detail["term"]["last_day"] == "2026-12-28"
    [earlier] = detail["term"]["decisions"]
    assert (earlier["kind"], earlier["decision"], earlier["reason"]) == (EXPIRED, "extend", "Visto con Finanzas")


def test_a_report_that_completes_it_within_the_term_sends_and_closes_the_ticket(flow):  # noqa: F811
    request_id = _handed_over(flow)
    flow.cut(flow.rows(FUND, monto="825.00", paid=date(2026, 12, 13)), flow.rows(CARNET, monto="250.00", paid=DAY))
    assert flow.request(request_id).status == "pendiente"
    assert flow.tickets() == [(EXPIRED, "resuelto", "reporte")]


def test_a_mapping_that_completes_it_within_the_term_sends_and_closes_the_ticket(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.cut(flow.rows(DES), flow.rows(CARNET, paid=DAY))
    _close(flow)
    flow.clock.on(15)
    flow.cut(flow.rows(DES), flow.rows(CARNET, paid=DAY))
    assert _expired(flow)
    map_plantilla(flow.client, DES, "beca_fundador")
    flow.cut(flow.rows(DES, paid=DAY), flow.rows(CARNET, paid=DAY))
    assert flow.request(request_id).status == "pendiente"
    assert not _open(flow)


def test_annulling_or_cancelling_closes_the_expired_term_ticket(flow):  # noqa: F811
    request_id = _handed_over(flow)
    flow.client.post(f"{ADMIN}/requests/{request_id}/annul", json={"reason": "Lo pidió"})
    assert [t["kind"] for t in _open(flow)] == ["pago_sin_inscripcion"]
    assert (EXPIRED, "resuelto", "eleccion") in flow.tickets()
