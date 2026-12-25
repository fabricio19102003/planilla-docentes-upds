"""Money that must never go unnoticed (enrollment-order S17-S19, S24-S31)."""
from datetime import date

import pytest

from tests.cuts_support import apply_cut, map_plantilla
from tests.payments_support import row, xlsx
from tests.reenrollment_progress_support import (  # noqa: F401
    CARNET, DES, FUND, PLAN, ROT, SIN, TICKETS, clock, flow,
)
from tests.test_reenrollment_api import ADMIN, PORTAL, _migratory, _student_token
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as

DAY = date(2026, 12, 10)
RESOLVE = {"reason": "Finanzas lo revisó"}


def _resolve(flow, ticket_id, payment=None):
    body = RESOLVE if payment is None else {**RESOLVE, "payment": payment}
    return flow.client.post(f"{TICKETS}/{ticket_id}/resolve", json=body)


def _ticket(flow):
    return flow.client.get(TICKETS, params={"status": "abierto"}).json()["items"][0]


def _observe(flow, request_id, reason="cambio_materias"):
    return flow.client.post(f"{ADMIN}/requests/{request_id}/observe",
                            json={"reason": reason, "message": "Elige las materias del otro plan"})


def _late_release(flow, **options):
    """A seat released with everything paid one day after the term."""
    request_id = flow.chosen(**options)
    flow.clock.on(14)
    flow.cut(*(flow.rows(name, paid=date(2026, 12, 14)) for name in PLAN))
    return request_id


# ── Report defects 1-3 ───────────────────────────────────────────────────────

@pytest.mark.parametrize("who", ("student", "registro"))
def test_a_paid_plan_other_than_the_chosen_one_is_ticketed(flow, who):  # noqa: F811
    map_plantilla(flow.client, SIN, "sin_beca")
    request_id = flow.chosen()
    flow.cut(flow.rows(SIN, paid=DAY), row(plantilla=SIN, document="NADIE", code="SIN-NADIE"))
    if who == "student":
        assert flow.cancel().status_code == 409
        return
    flow.client.post(f"/api/admin/reenrollment/requests/{request_id}/annul", json={"reason": "Lo pidió"})
    assert ("pago_sin_inscripcion", "abierto", None) in flow.tickets()


def test_nothing_is_sent_before_the_plantillas_are_mapped(flow):  # noqa: F811
    for name in (FUND, "MED Beca DESAFIO", CARNET):
        map_plantilla(flow.client, name, None)
    request_id = flow.chosen()
    apply_cut(flow.client, [("carnet.xlsx", xlsx([flow.rows(CARNET, paid=DAY)]))])
    assert flow.request(request_id).status == "por_pagar"


def test_a_late_payment_registro_closed_cannot_be_used_again(flow):  # noqa: F811
    request_id = _late_release(flow)
    ticket = flow.client.get(TICKETS).json()["items"][0]
    assert ticket["kind"] == "pago_fuera_de_plazo"
    assert _resolve(flow, ticket["id"], "not_usable").status_code == 200
    assert flow.choose().status_code == 409
    assert flow.request(request_id).status != "pendiente"
    view = flow.view()
    assert view["gates"]["step"] == "anulada" and view["to_pay"] is None
    assert "Puedes volver a elegir" not in view["request"]["seat_released"]
    reopened = flow.client.post(f"{ADMIN}/requests/{request_id}/reopen")
    assert reopened.status_code == 409 and flow.request(request_id).status == "anulada"


# ── S26: any money counts ────────────────────────────────────────────────────

def test_a_paid_carnet_alone_blocks_cancelling_but_not_changing(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.cut(flow.rows(CARNET, paid=DAY))

    refused = flow.cancel()
    assert refused.status_code == 409 and "solo Registro" in refused.json()["detail"]
    gates = flow.view()["gates"]
    assert (gates["can_edit"], gates["can_cancel"], gates["payment_registered"]) == (True, False, False)
    assert flow.choose(group=flow.other).status_code == 200
    assert flow.request(request_id).main_group_id == flow.other.id


def test_a_later_cut_tickets_any_money_of_an_annulled_request(flow):  # noqa: F811
    request_id = flow.chosen()
    assert flow.client.post(f"{ADMIN}/requests/{request_id}/annul", json={"reason": "Lo pidió"}).status_code == 200

    flow.cut(flow.rows(ROT, paid=DAY))

    assert flow.tickets() == [("pago_sin_inscripcion", "abierto", None)]


def test_cambio_de_materias_unlocks_a_frozen_waiting_choice(flow):  # noqa: F811
    map_plantilla(flow.client, SIN, "sin_beca")
    request_id = flow.chosen()
    flow.cut(flow.rows(SIN, paid=DAY), row(plantilla=SIN, document="NADIE", code="SIN-NADIE"))
    assert flow.view()["gates"]["can_edit"] is False
    assert flow.choose(group=flow.other).status_code == 409

    assert _observe(flow, request_id, "otro").status_code == 409  # any other observation still waits for payment
    observed = _observe(flow, request_id)

    assert observed.status_code == 200 and observed.json()["status"] == "por_pagar"
    view = flow.view()
    assert view["gates"]["can_edit"] is True and view["request"]["observation_reason"] == "cambio_materias"
    assert flow.choose(group=flow.other).status_code == 200
    assert flow.request(request_id).observation_reason is None
    assert flow.view()["gates"]["can_edit"] is False  # saved: frozen again


@pytest.mark.parametrize("sent", [False, True])
def test_cambio_de_materias_is_refused_once_the_window_is_closed(flow, sent):  # noqa: F811
    request_id = flow.chosen()
    if sent:
        flow.cut(*(flow.rows(name, paid=DAY) for name in PLAN))
    before = flow.request(request_id).status
    flow.clock.on(21)

    refused = _observe(flow, request_id)

    assert refused.status_code == 409 and "cerrada" in refused.json()["detail"]
    assert (flow.request(request_id).status, flow.request(request_id).observation_reason) == (before, None)


# ── S27 ──────────────────────────────────────────────────────────────────────

def test_the_preview_says_when_a_period_has_no_mapping(flow):  # noqa: F811
    for name in (FUND, DES, CARNET):
        map_plantilla(flow.client, name, None)
    flow.chosen()

    result = apply_cut(flow.client, [("carnet.xlsx", xlsx([flow.rows(CARNET, paid=DAY)]))])

    assert result["effects"]["rematriculas_enviadas"] == 0
    assert result["periods"][0]["unmapped_plantillas"] == [CARNET]
    view = flow.view()
    assert (view["financial_status"], view["gates"]["step"], view["to_pay"]) == ("en_revision", "revision_pago", None)
    quoted = flow.client.post(f"{PORTAL}/reenrollment/quote", headers=_as(flow.tokens["ana"]), json={}).json()
    assert quoted["to_pay"] is None


# ── S28: what happens to the payment ─────────────────────────────────────────

def test_closing_a_money_ticket_asks_what_happens_to_the_payment(flow):  # noqa: F811
    _late_release(flow)
    ticket_id = _ticket(flow)["id"]

    for body in ({}, {"payment": "otra cosa"}):
        refused = flow.client.post(f"{TICKETS}/{ticket_id}/resolve", json={**RESOLVE, **body})
        assert refused.status_code == 422 and "pago" in refused.json()["detail"]
    assert flow.tickets() == [("pago_fuera_de_plazo", "abierto", None)]
    resolved = _resolve(flow, ticket_id, "usable")

    assert resolved.status_code == 200 and resolved.json()["payment"] == "usable"
    assert flow.client.get(TICKETS).json()["items"][0]["payment"] == "usable"


def test_a_plan_ticket_takes_no_payment_decision(flow):  # noqa: F811
    map_plantilla(flow.client, SIN, "sin_beca")
    flow.chosen()
    flow.cut(flow.rows(SIN), row(plantilla=SIN, document="NADIE", code="SIN-NADIE"))
    ticket = _ticket(flow)

    assert (ticket["kind"], ticket["payment"]) == ("plan_distinto", None)
    assert _resolve(flow, ticket["id"], "usable").status_code == 422
    assert _resolve(flow, ticket["id"]).status_code == 200


@pytest.mark.parametrize("decision", [None, "usable"])
def test_registro_reopens_a_released_request_whose_money_is_usable_or_undecided(flow, decision):  # noqa: F811
    request_id = _late_release(flow)
    if decision:
        _resolve(flow, _ticket(flow)["id"], decision)
    flow.clock.on(22)  # the window is closed: only Registro can bring it back
    detail = flow.client.get(f"{ADMIN}/requests/{request_id}").json()
    assert detail["released_at"] and "seat_released" not in detail
    assert flow.client.get(f"{ADMIN}/requests").json()["items"][0]["released_at"]

    reopened = flow.client.post(f"{ADMIN}/requests/{request_id}/reopen")

    assert reopened.status_code == 200, reopened.text
    request = flow.request(request_id)
    assert (request.status, request.released_at) == ("pendiente", None)
    assert flow.tickets("abierto") == []


def test_registro_cannot_reopen_a_released_request_without_money_or_room(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.clock.on(14)
    flow.cut(*(flow.rows(name) for name in PLAN))
    refused = flow.client.post(f"{ADMIN}/requests/{request_id}/reopen")
    assert refused.status_code == 409 and flow.request(request_id).status == "anulada"

    flow.cut(*(flow.rows(name, paid=date(2026, 12, 14)) for name in PLAN))
    flow.chosen("luis")
    flow.main.expected_size = 1
    flow.db.commit()
    full = flow.client.post(f"{ADMIN}/requests/{request_id}/reopen")

    assert full.status_code == 409 and "cupos" in full.json()["detail"]
    assert flow.request(request_id).status == "anulada"


# ── S29: what to pay ─────────────────────────────────────────────────────────

def _lines(to_pay):
    return [(line["label"], line["amount"], line["state"], line["source"]) for line in to_pay["lines"]]


def _old_debt(flow):
    return row(plantilla="MED SIN BECA 2026", document=flow.students["ana"].document_number, code="OLD-1",
               estado="VENCIDO", anio="2026", periodo="2", monto="300.00")


def test_the_student_sees_the_rotation_and_the_old_debt_besides_the_choice(flow):  # noqa: F811
    map_plantilla(flow.client, ROT, "rotacion")
    flow.chosen()
    flow.cut(*(flow.rows(name, paid=DAY, monto=amount) for name, amount in zip(PLAN, ("825.00", "250.00"))),
             flow.rows(ROT), _old_debt(flow))

    view = flow.view()

    lines = _lines(view["to_pay"])
    assert lines[:2] == [("Cuota 1 del plan Beca Fundador", 825, "paid", "choice"),
                         ("Carnet universitario", 250, "paid", "choice")]
    assert [line[2:] for line in lines[2:]] == [("pending", "report")] * 2
    assert lines[2][0] == "Rotación" and "vencida" in lines[3][0]
    assert view["to_pay"]["amount"] == view["to_pay"]["lines"][2]["amount"] + 300
    assert view["to_pay"]["complete"] is False and view["gates"]["payment_registered"] is False
    assert "to_pay" not in view["request"] and "to_pay" not in view["request"]["seat"]
    assert view["request"]["seat"]["first_payment"]["amount"] == 1075
    assert flow.waiting()["items"][0]["to_pay"] == view["to_pay"]
    portuguese = flow.view(language="pt-BR")["to_pay"]["lines"]
    assert [line["label"] for line in portuguese[:3]] == [
        "Parcela 1 do plano Bolsa Fundador", "Carteirinha universitária", "Rodízio"]


def test_the_quote_answers_what_to_pay(flow):  # noqa: F811
    flow.cedula()
    quoted = flow.client.post(f"{PORTAL}/reenrollment/quote", headers=_as(flow.tokens["ana"]), json={}).json()

    assert _lines(quoted["to_pay"]) == [("Cuota 1 del plan Beca Fundador", 825, "pending", "choice"),
                                        ("Carnet universitario", 250, "pending", "choice")]
    assert (quoted["to_pay"]["amount"], quoted["to_pay"]["complete"]) == (1075, False)


def test_an_old_debt_releases_the_seat_and_the_notice_names_what_was_missing(flow):  # noqa: F811
    map_plantilla(flow.client, ROT, "rotacion")
    request_id = flow.chosen()
    paid = [flow.rows(name, paid=DAY) for name in PLAN]
    flow.cut(*paid, flow.rows(ROT), _old_debt(flow))
    flow.clock.on(14)

    result = flow.cut(*paid, flow.rows(ROT), _old_debt(flow))

    assert result["effects"]["cupos_liberados"] == 1
    assert flow.request(request_id).status == "anulada"
    assert flow.tickets() == [("pago_sin_inscripcion", "abierto", None)]
    message = flow.notices()[-1].message
    assert "Faltaba: Rotación; Cuotas vencidas de un período anterior." in message
    assert flow.view()["request"]["seat_released"] == (
        "Se liberó tu lugar en el grupo M-01 porque no registramos tu pago hasta el 13/12/2026. Puedes volver a "
        "elegir mientras la rematrícula esté abierta.")  # in review: nothing about the report


def test_the_release_notice_is_translated_with_what_was_missing(flow):  # noqa: F811
    flow.chosen()
    flow.clock.on(14)
    flow.cut(*(flow.rows(name) for name in PLAN))

    assert flow.view()["request"]["seat_released"] == (
        "Se liberó tu lugar en el grupo M-01 porque no registramos tu pago hasta el 13/12/2026. Faltaba: Cuota 1 del "
        "plan Beca Fundador; Carnet universitario. Puedes volver a elegir mientras la rematrícula esté abierta.")
    assert "Faltava: Parcela 1 do plano Bolsa Fundador; Carteirinha universitária." in (
        flow.view(language="pt-BR")["request"]["seat_released"])


# ── S30: a paid request its document keeps out ───────────────────────────────

def _rejected_after_deadline(flow, foreign):
    student = flow.students["ana"]
    if foreign:
        student.is_foreign = True
        submission = _migratory(flow.db, student, status="en_revision")
    else:
        submission = flow.cedula(status="en_revision")
    request_id = flow.chosen(document=False)
    submission.status = "rechazado"
    flow.db.commit()
    return request_id, submission


@pytest.mark.parametrize("foreign", [True, False])
def test_a_paid_request_with_a_rejected_document_is_ticketed_after_the_deadline(flow, foreign):  # noqa: F811
    request_id, submission = _rejected_after_deadline(flow, foreign)
    paid = [flow.rows(name, paid=DAY) for name in PLAN]
    flow.cut(*paid)
    assert flow.tickets() == []
    flow.clock.on(26)  # the deadline was the 25th

    flow.cut(*paid)

    assert flow.tickets() == [("pago_sin_inscripcion", "abierto", None)]
    assert flow.request(request_id).status == "por_pagar"
    assert flow.view()["to_pay"] is None
    submission.status = "aprobado"
    flow.db.commit()
    flow.cut(*paid)
    assert flow.request(request_id).status == "pendiente"
    assert flow.tickets() == [("pago_sin_inscripcion", "resuelto", "eleccion")]


@pytest.mark.parametrize("decision, status", [("not_usable", "anulada"), ("usable", "por_pagar")])
def test_registro_decides_the_money_of_a_request_kept_out_by_its_document(flow, decision, status):  # noqa: F811
    request_id, _submission = _rejected_after_deadline(flow, False)
    paid = [flow.rows(name, paid=DAY) for name in PLAN]
    flow.clock.on(26)
    flow.cut(*paid)

    assert _resolve(flow, _ticket(flow)["id"], decision).status_code == 200
    flow.cut(*paid)

    assert flow.request(request_id).status == status
    assert flow.tickets("abierto") == []


# ── S31: the confirm applies what the preview showed ─────────────────────────

def test_a_confirm_that_would_release_other_seats_is_not_applied(flow):  # noqa: F811
    from tests.cuts_support import confirm, preview

    first = flow.chosen()
    second = flow.chosen("luis")
    flow.request(second).term_ends_on = date(2026, 12, 20)
    flow.db.commit()
    flow.clock.on(14)
    files = [(f"{name}.xlsx", xlsx([flow.rows(name), flow.rows(name, "luis")])) for name in PLAN]
    files.append(("des.xlsx", xlsx([row(plantilla=DES, document="NADIE", code="DES-NADIE")])))
    data = {"report_date": "2026-12-14"}
    shown = preview(flow.client, files, **data).json()
    assert shown["effects"]["cupos_liberados"] == 1
    for request_id, ends in ((first, date(2026, 12, 20)), (second, date(2026, 12, 13))):
        flow.request(request_id).term_ends_on = ends
        flow.db.commit()

    refused = confirm(flow.client, files, shown["digest"], **data)

    assert refused.status_code == 409 and refused.json()["preview"]["effects"]["cupos_liberados"] == 1
    assert (flow.request(first).status, flow.request(second).status) == ("por_pagar", "por_pagar")
    again = confirm(flow.client, files, refused.json()["preview"]["digest"], **data)
    assert again.status_code == 200
    assert (flow.request(first).status, flow.request(second).status) == ("por_pagar", "anulada")


def test_the_preview_warns_about_a_report_older_than_the_last_one(flow):  # noqa: F811
    from tests.cuts_support import preview

    files = [("carnet.xlsx", xlsx([flow.rows(CARNET)]))]
    assert apply_cut(flow.client, files, report_date="2026-12-09")["older_than_last_cut"] is False

    older = preview(flow.client, files, report_date="2026-12-08").json()
    same = preview(flow.client, files, report_date="2026-12-09").json()
    undated = preview(flow.client, files).json()

    assert [p["older_than_last_cut"] for p in (older, same, undated)] == [True, False, False]


# ── Defect 10 and the low ones ───────────────────────────────────────────────

def test_the_student_reads_no_plantilla_while_registro_reviews(flow):  # noqa: F811
    map_plantilla(flow.client, SIN, "sin_beca")
    flow.chosen()
    flow.cut(flow.rows(SIN, paid=DAY), row(plantilla=SIN, document="NADIE", code="SIN-NADIE"))

    view = flow.view()

    assert view["financial_status"] == "en_revision" and view["to_pay"] is None
    assert SIN not in str(view) and "Sin beca" not in str(view["payment"])
    assert view["payment"]["reasons"] == [] and view["payment"]["paid"]["plantillas"] == []
    assert [line["label"] for line in view["payment"]["due"]["lines"]] == ["Cuota 1 del plan Beca Fundador"]


def test_changing_to_a_mismatched_choice_and_back_keeps_the_term(flow):  # noqa: F811
    map_plantilla(flow.client, SIN, "sin_beca")
    student = _load(flow.db, "PBS-REP", [("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
                                         ("Bioquímica II FUN-0200", "Reprobado", 30, I_2026)])
    flow.students["rep"] = student
    flow.tokens["rep"] = _student_token(flow.client, student, paid=False, document=False)
    flow.cut(flow.rows(SIN, "rep"), flow.rows(CARNET, "rep"), row(plantilla=SIN, document="NADIE", code="S-NADIE"))
    request_id = flow.chosen("rep", recursado=[])
    assert flow.request(request_id).term_ends_on == date(2026, 12, 13)
    flow.clock.on(12)

    assert flow.choose("rep", recursado=["FUN 0200"]).status_code == 200
    assert flow.tickets("abierto") == [("cobro_faltante", "abierto", None)]
    assert flow.choose("rep", recursado=[]).status_code == 200

    assert flow.tickets("abierto") == []
    assert flow.request(request_id).term_ends_on == date(2026, 12, 13)


def test_reading_the_concepts_of_a_period_stores_nothing(flow):  # noqa: F811
    from app.models.payment_concepts import PaymentConcept

    def stored():
        flow.db.expire_all()
        return flow.db.query(PaymentConcept).filter_by(payment_year=2027, payment_period=2).count()

    params = {"year": 2027, "period": 2}
    assert flow.client.get("/api/admin/payments/concepts", params=params).status_code == 200 and stored() == 0
    changed = flow.client.patch("/api/admin/payments/concepts/sin_beca", params={"year": 2027, "period": 1},
                                json={"amount": "1700"})
    assert changed.status_code == 200
    items = flow.client.get("/api/admin/payments/concepts", params=params).json()["items"]
    assert next(i for i in items if i["code"] == "sin_beca")["amount"] == 1700 and stored() == 0


def test_the_report_upload_has_a_total_limit(flow):  # noqa: F811
    from tests.cuts_support import preview

    files = [(f"{n}.xlsx", b"0" * (7 * 1024 * 1024)) for n in range(3)]

    refused = preview(flow.client, files)

    assert refused.status_code == 413 and "20 MB" in refused.json()["detail"]
