"""An accepted or usable decision never costs the seat, and promises only what happens (enrollment-order S43-S47;
fourth verification)."""
from datetime import date, datetime

import pytest
from sqlalchemy.exc import OperationalError

from app import database
from app.services import reenrollment
from tests.cuts_support import map_plantilla
from tests.reenrollment_progress_support import ADMIN, CARNET, DES, FUND, PORTAL, TICKETS, clock, flow  # noqa: F401
from tests.test_enrollment_order_second_round import DAY, _close
from tests.test_student_accounts import _as

INSURANCE = "MED SEGURO"


def _open_ticket(flow):  # noqa: F811
    return next(t for t in flow.client.get(TICKETS).json()["items"] if t["status"] == "abierto")


def _detail(flow, ticket_id):  # noqa: F811
    return flow.client.get(f"{TICKETS}/{ticket_id}").json()


def _correct(flow, ticket_id, payment):  # noqa: F811
    return flow.client.post(f"{TICKETS}/{ticket_id}/correct", json={"reason": "Se corrigió", "payment": payment})


def _annul(flow, request_id):  # noqa: F811
    assert flow.client.post(f"{ADMIN}/requests/{request_id}/annul", json={"reason": "Lo pidió"}).status_code == 200


def _reopen(flow, request_id):  # noqa: F811
    return flow.client.post(f"{ADMIN}/requests/{request_id}/reopen")


# ── S43 ──────────────────────────────────────────────────────────────────────

def test_paying_what_is_shown_in_a_plantilla_without_concept_never_costs_the_seat(flow):  # noqa: F811
    map_plantilla(flow.client, FUND, None)
    request_id = flow.chosen()
    flow.cut(flow.rows(FUND, monto="825.00"), flow.rows(CARNET, monto="250.00"))
    _close(flow)
    assert flow.view()["to_pay"]["amount"] == 1075
    paid = (flow.rows(FUND, monto="825.00", paid=DAY), flow.rows(CARNET, monto="250.00", paid=DAY))
    flow.cut(*paid)
    view = flow.view()
    assert view["to_pay"] is None and view["financial_status"] == "en_revision"
    assert flow.request(request_id).term_paused == "mapeo"
    flow.clock.on(15)
    flow.cut(*paid)
    assert flow.request(request_id).status == "por_pagar"


# ── S44 ──────────────────────────────────────────────────────────────────────

def test_an_accepted_plan_that_finance_annuls_is_a_new_difference(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.cut(flow.rows(DES, monto="1320.00"), flow.rows(CARNET, monto="250.00"))
    _close(flow)
    annulled = flow.rows(DES, monto="1320.00")
    annulled[7] = "ANULADO"
    flow.cut(annulled, flow.rows(CARNET, monto="250.00"))
    assert ("cobro_faltante", "abierto", None) in flow.tickets()
    assert flow.request(request_id).term_paused == "ticket"
    assert flow.view()["to_pay"] is None
    flow.clock.on(15)
    flow.cut(annulled, flow.rows(CARNET, monto="250.00"))
    assert flow.request(request_id).status == "por_pagar"


def test_an_accepted_missing_charge_without_replacement_stays_accepted(flow):  # noqa: F811
    flow.chosen()
    flow.cut(flow.rows(FUND))
    _close(flow)  # the carnet Finance never charged
    flow.cut(flow.rows(FUND))
    assert not [t for t in flow.tickets() if t[1] == "abierto"]


# ── S45 ──────────────────────────────────────────────────────────────────────

def test_a_payment_registro_later_says_is_usable_is_not_asked_again(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.cut(flow.rows(FUND, paid=DAY), flow.rows(CARNET, paid=DAY))
    _annul(flow, request_id)
    _close(flow, "not_usable")
    flow.cut(flow.rows(FUND), flow.rows(CARNET, paid=DAY))
    flow.clock.on(12)
    flow.cut(flow.rows(FUND, paid=date(2026, 12, 12)), flow.rows(CARNET, paid=DAY))
    _close(flow, "usable")
    assert _reopen(flow, request_id).status_code == 200
    assert flow.request(request_id).status == "pendiente"


def test_correcting_an_old_ticket_never_touches_what_a_later_decision_covers(flow):  # noqa: F811
    """The first decision was about a payment Finance later returned; the request lives on a newer usable one."""
    request_id = flow.chosen()
    flow.cut(flow.rows(FUND), flow.rows(CARNET, paid=DAY))
    _annul(flow, request_id)
    old = _open_ticket(flow)["id"]
    _close(flow, "usable")
    assert _reopen(flow, request_id).status_code == 200
    flow.cut(flow.rows(FUND), flow.rows(CARNET))  # returned
    flow.clock.on(11)
    repaid = (flow.rows(FUND), flow.rows(CARNET, paid=date(2026, 12, 11)))
    flow.cut(*repaid)
    _annul(flow, request_id)
    newer = _open_ticket(flow)["id"]
    _close(flow, "usable")
    assert _reopen(flow, request_id).status_code == 200

    assert _detail(flow, old)["not_usable_annuls"] is False
    assert _detail(flow, newer)["not_usable_annuls"] is True
    assert _correct(flow, old, "not_usable").status_code == 200
    assert flow.request(request_id).status == "por_pagar"
    paid = [line for line in flow.view()["to_pay"]["lines"] if line["state"] == "paid"]
    assert [line["label"] for line in paid] == ["Carnet universitario"]

    assert _correct(flow, newer, "not_usable").status_code == 200
    assert flow.request(request_id).status == "anulada"


def test_an_open_money_ticket_says_first_that_refusing_annuls_the_waiting_request(flow):  # noqa: F811
    cedula = flow.cedula()
    request_id = flow.chosen(document=False)
    cedula.status = "rechazado"
    flow.db.flush()
    flow.clock.on(26)  # the payment deadline was the 25th
    flow.cut(flow.rows(FUND, paid=DAY), flow.rows(CARNET, paid=DAY))
    ticket = _open_ticket(flow)
    assert ticket["kind"] == "pago_sin_inscripcion"
    assert _detail(flow, ticket["id"])["not_usable_annuls"] is True
    _close(flow, "not_usable")
    assert flow.request(request_id).status == "anulada"
    assert _detail(flow, ticket["id"])["not_usable_annuls"] is False


# ── S47 ──────────────────────────────────────────────────────────────────────

def test_the_amount_line_names_the_plan_that_is_charged(flow):  # noqa: F811
    flow.chosen()
    flow.cut(flow.rows(DES, monto="1320.00"), flow.rows(CARNET, monto="250.00"))
    _close(flow)
    labels = [line["label"] for line in flow.view()["to_pay"]["lines"]]
    assert labels == ["Cuota 1 del plan Beca Desafío", "Carnet universitario"]
    assert [line["label"] for line in flow.view(language="pt-BR")["to_pay"]["lines"]][0] == \
        "Parcela 1 do plano Bolsa Desafio"


@pytest.mark.parametrize("language,missing", (
    (None, "Faltaba: Cuota 1 del plan Beca Fundador; Carnet universitario; MED SEGURO."),
    ("pt-BR", "Faltava: Parcela 1 do plano Bolsa Fundador; Carteirinha universitária; MED SEGURO."),
))
def test_a_released_seat_names_the_charge_as_the_portal_did(flow, language, missing):  # noqa: F811
    map_plantilla(flow.client, INSURANCE, "otro")
    request_id = flow.chosen()
    rows = (flow.rows(FUND), flow.rows(CARNET), flow.rows(INSURANCE, monto="80.00"))
    flow.cut(*rows)
    assert INSURANCE in [line["label"] for line in flow.view()["to_pay"]["lines"]]
    flow.clock.on(15)
    flow.cut(*rows)
    assert flow.request(request_id).status == "anulada"
    assert missing in flow.view(language=language)["request"]["seat_released"]


# ── A save that waits too long for the lock ──────────────────────────────────

class _Timeout(Exception):
    def __init__(self, code):
        self.pgcode = code


@pytest.mark.parametrize("code", ("55P03", "57014"))  # lock_timeout, statement_timeout
@pytest.mark.parametrize("language,text", (
    ("es", database.BUSY), ("pt-BR", "O serviço está ocupado; tente novamente em alguns segundos.")))
def test_a_save_that_waits_too_long_answers_busy(flow, monkeypatch, code, language, text):  # noqa: F811
    def waits(*args, **kwargs):
        raise OperationalError("SELECT pg_advisory_xact_lock_shared(1)", {}, _Timeout(code))

    flow.cedula()
    monkeypatch.setattr(reenrollment, "submit", waits)
    response = flow.choose(language=language)
    assert response.status_code == 503, response.text
    assert response.json() == {"detail": text}
    assert response.headers["retry-after"] == "2"


def test_any_other_database_error_is_still_a_server_error(flow, monkeypatch):  # noqa: F811
    def breaks(*args, **kwargs):
        raise OperationalError("SELECT 1", {}, _Timeout("08006"))

    flow.cedula()
    monkeypatch.setattr(reenrollment, "submit", breaks)
    with pytest.raises(OperationalError):
        flow.client.post(f"{PORTAL}/reenrollment/request", headers=_as(flow.tokens["ana"]),
                         json={"main_group_id": flow.main.id})
