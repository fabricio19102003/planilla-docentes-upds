"""The money of a withdrawal (enrollment-changes C7, C10) and the receipt after a change (C13). Every amount is checked
by hand in its test."""
from __future__ import annotations

import base64
from datetime import datetime, timedelta
from io import BytesIO

import pytest
from pypdf import PdfReader

from app.models.financial_tickets import FinancialTicket
from app.services import reenrollment_changes, reenrollment_status, reenrollment_verification
from tests.cuts_support import apply_cut, resolve_ticket
from tests.payments_support import row, xlsx
from tests.reenrollment_change_support import (  # noqa: F401  (fixtures)
    BECA, CARNET, DIF20, DIF50, REGULAR, REPROBADA, REPROBADA2, SIN, TICKETS, created, refusal, today, world,
)
from tests.test_reenrollment_api import ADMIN, PORTAL

PUBLIC = "/api/public/reenrollment-receipts"


def _done(world, who="failing", codes=("LIN 0130",)):
    change = created(world.withdraw(who, codes))
    response = world.complete(change["id"])
    assert response.status_code == 200, response.text
    return change["id"]


def _tickets(world, **params):
    return world.client.get(TICKETS, params=params).json()["items"]


def _plans(world, request_id):
    return world.request(request_id).snapshot["plans"]


def _diferenciado(world) -> int:
    """4 regular + 1 recursada of 7 subjects (71 %): Diferenciado 20 % (1320 x 5) and one reprobada (240 x 5).
    Paid: 1320 of the plan and 240 of the reprobada; the carnet (250) is a charge, not part of the plans."""
    world.pay("failing", REPROBADA, 240)
    world.pay("failing", CARNET, 250)
    return world.completed("failing", plantilla=DIF20, monto=1320, regular=REGULAR[:4], recursado=["LIN 0130"])


def test_a_full_scholarship_keeps_its_amount_and_opens_no_ticket(world):
    world.open_dates()
    request_id = world.completed()

    pending = created(world.withdraw("good", REGULAR[:4]))
    # Beca Fundador whatever the count: 825 x 5 = 4125 before and after; 825 paid.
    assert world.detail(pending["id"])["amounts"] == {"before": 4125, "after": 4125, "paid": 825}
    assert pending["amounts"] is None  # the student reads no amount while nobody decided one
    assert world.complete(pending["id"]).status_code == 200

    assert _tickets(world) == []
    semester = _plans(world, request_id)["semester"]
    assert (semester["category"], semester["total"], semester["counted_subjects"]) == ("fundador", 4125, 3)
    assert [s["code"] for s in world.request(request_id).snapshot["regular"]] == REGULAR[4:]
    assert world.view()["financial_status"] == "en_orden"


def test_completing_a_withdrawal_with_another_amount_opens_one_adjustment_ticket(world):
    world.open_dates()
    request_id = _diferenciado(world)
    pending = created(world.withdraw("failing", REGULAR[:2]))
    # Before 1320 x 5 + 240 x 5 = 7800. 3 of 7 subjects (43 %): Diferenciado 50 %, 825 x 5 + 1200 = 5325.
    amounts = {"before": 7800, "after": 5325, "paid": 1560}
    assert world.detail(pending["id"])["amounts"] == amounts

    assert world.complete(pending["id"]).status_code == 200

    [ticket] = _tickets(world)
    assert (ticket["kind"], ticket["status"], ticket["source"]) == (
        "ajuste_por_cambio", "abierto", {"type": "rematricula", "id": request_id})
    assert ticket["amount"] is None
    detail = world.client.get(f"{TICKETS}/{ticket['id']}").json()
    assert detail["adjustment"] == {**amounts, "change_id": pending["id"]}
    # The subjects changed; the money waits for Finance.
    assert [s["code"] for s in world.request(request_id).snapshot["regular"]] == REGULAR[2:4]
    assert _plans(world, request_id)["semester"]["category"] == "diferenciado_20"
    view = world.view("failing")
    assert (view["financial_status"], view["financial_message"]) == (
        "en_revision", reenrollment_status.FINANCES_IN_REVIEW_MESSAGE)
    [change] = view["changes"]["history"]
    assert (change["under_review"], change["applied_amount"], change["amounts"]) == (True, None, None)
    # The ticket blocks neither the schedule nor the receipt.
    assert world.client.get(f"{PORTAL}/reenrollment/receipt.pdf", headers=world.as_("failing")).status_code == 200
    schedule = world.client.get(f"{PORTAL}/schedule", headers=world.as_("failing")).json()
    assert schedule["status"]["code"] == "ok"
    assert world.request_detail(request_id)["open_financial_ticket"] is None


@pytest.mark.parametrize("choice, category, total, notice", [
    ("nuevo", "diferenciado_50", 4125, "Se aplica el nuevo monto de tu rematrícula de I/2027: 5.325 Bs en el periodo."),
    ("anterior", "diferenciado_20", 6600,
     "Se mantiene el monto anterior de tu rematrícula de I/2027: 7.800 Bs en el periodo."),
])
def test_registro_says_which_amount_applies(world, choice, category, total, notice):
    world.open_dates()
    request_id = _diferenciado(world)
    change_id = _done(world, codes=REGULAR[:2])
    ticket_id = _tickets(world)[0]["id"]

    assert resolve_ticket(world.client, ticket_id, {"reason": "Acordado con Finanzas"}).status_code == 422
    assert resolve_ticket(world.client, ticket_id, {"reason": "Acordado con Finanzas", "amount": "otro"}).status_code == 422
    resolved = resolve_ticket(world.client, ticket_id, {"reason": "Acordado con Finanzas", "amount": choice})

    assert resolved.status_code == 200, resolved.text
    assert (resolved.json()["status"], resolved.json()["amount"]) == ("resuelto", choice)
    semester = _plans(world, request_id)["semester"]
    assert (semester["category"], semester["total"]) == (category, total)
    assert world.request(request_id).status == "realizada"
    view = world.view("failing")
    assert view["financial_status"] == "en_orden"
    [change] = view["changes"]["history"]
    assert (change["applied_amount"], change["under_review"]) == (choice, False)
    assert change["amounts"] == {"before": 7800, "after": 5325, "paid": 1560}
    assert world.notices("failing")[-1].message == notice
    assert world.detail(change_id)["events"][-1]["kind"] == "amount_decided"


def test_the_amount_is_refused_for_the_other_tickets(world, db_session):
    world.open_dates()
    request_id = world.completed()
    now = datetime(2026, 12, 10, 12)
    ticket = FinancialTicket(student_id=world.students["good"].id, kind="plan_distinto",
                             reenrollment_request_id=request_id, expected=[], assigned=[], status="abierto",
                             opened_at=now, updated_at=now)
    db_session.add(ticket)
    db_session.flush()

    refused = resolve_ticket(world.client, ticket.id, {"reason": "Acordado", "amount": "nuevo"})

    assert refusal(refused) == (422, "Este ticket no pide elegir un monto")


def test_one_more_reprobada_less_moves_the_amount(world):
    world.open_dates()
    world.pay("failing", REPROBADA2, 480)
    request_id = world.completed("failing", plantilla=SIN, monto=1650)
    pending = created(world.withdraw())

    # Sin beca 1650 x 5 = 8250 either way (8 of 7 subjects). Reprobadas: two 480 x 5 = 2400, one 240 x 5 = 1200.
    assert world.detail(pending["id"])["amounts"] == {"before": 10650, "after": 9450, "paid": 2130}
    assert world.complete(pending["id"]).status_code == 200
    assert _tickets(world)[0]["kind"] == "ajuste_por_cambio"
    assert [i.subject_code for i in world.request(request_id).items] == ["MRF 0100"]
    assert world.taken("r1") == (1,)
    assert world.view("failing")["request"]["items"][0]["subject_code"] == "MRF 0100"


def test_a_second_withdrawal_waits_for_the_open_adjustment(world):
    world.open_dates()
    request_id = _diferenciado(world)
    _done(world, codes=REGULAR[:2])
    second = created(world.withdraw("failing", REGULAR[2:3]))

    assert refusal(world.complete(second["id"])) == (409, reenrollment_changes.ADJUSTMENT_OPEN)
    assert world.detail(second["id"])["blocks"] == [reenrollment_changes.ADJUSTMENT_OPEN]
    ticket_id = _tickets(world)[0]["id"]
    resolve_ticket(world.client, ticket_id, {"reason": "Acordado", "amount": "nuevo"})
    assert world.complete(second["id"]).status_code == 200
    assert [s["code"] for s in world.request(request_id).snapshot["regular"]] == REGULAR[3:4]


def test_later_cuts_open_no_plan_ticket_and_the_adjustment_blocks_nothing(world):
    world.open_dates()
    request_id = _diferenciado(world)
    _done(world, codes=REGULAR[:2])

    document = world.students["failing"].document_number
    apply_cut(world.client, [(f"{name}.xlsx", xlsx([row(plantilla=name, document=document, code=f"LATE-{name}")]))
                             for name in (BECA, SIN, CARNET)], report_date="2026-12-10")

    assert [t["kind"] for t in _tickets(world)] == ["ajuste_por_cambio"]
    resolve_ticket(world.client, _tickets(world)[0]["id"], {"reason": "Acordado", "amount": "anterior"})
    assert world.client.post(f"{ADMIN}/requests/{request_id}/reopen").status_code == 200
    completed = world.client.post(f"{ADMIN}/requests/{request_id}/complete")
    assert completed.status_code == 200, completed.text


# ── C15 · A request without stored plans ─────────────────────────────────────

def test_a_request_without_stored_plans_keeps_its_amount_until_finance_decides(world, db_session):
    request_id = world.completed("failing", plantilla=SIN, monto=1650, recursado=["LIN 0130"])
    stored = world.request(request_id)
    stored.snapshot = {k: v for k, v in stored.snapshot.items() if k not in ("plans", "charges", "first_payment")}
    db_session.flush()
    world.open_dates()
    _, token = _receipt(world, "failing")

    change_id = _done(world)

    amounts = world.detail(change_id)["amounts"]
    assert amounts["before"] != amounts["after"]

    def total(plans):
        return plans["semester"]["total"] + (plans["reprobadas"]["total"] if plans["reprobadas"] else 0)

    assert total(_plans(world, request_id)) == amounts["before"]
    assert total(world.view("failing")["request"]["snapshot"]["plans"]) == amounts["before"]
    assert total(_verify(world, token)["plans"]) == amounts["before"]

    resolve_ticket(world.client, _tickets(world)[0]["id"], {"reason": "Acordado", "amount": "nuevo"})

    assert total(_plans(world, request_id)) == amounts["after"]


# ── C16 · The open adjustment ticket ─────────────────────────────────────────

def test_the_adjustment_ticket_shows_what_is_paid_now(world):
    world.open_dates()
    _diferenciado(world)
    _done(world, codes=REGULAR[:2])
    ticket_id = _tickets(world)[0]["id"]

    def paid():
        return world.client.get(f"{TICKETS}/{ticket_id}").json()["adjustment"]["paid"]

    assert paid() == 1560
    world.pay("failing", DIF50, 825)
    assert paid() == 2385


def test_an_open_adjustment_keeps_the_request_from_being_reopened_or_annulled(world):
    world.open_dates()
    request_id = _diferenciado(world)
    _done(world, codes=REGULAR[:2])
    url = f"{ADMIN}/requests/{request_id}"
    refused = (409, "Primero cierra el ticket financiero del cambio de esta rematrícula")

    assert refusal(world.client.post(f"{url}/reopen")) == refused
    assert refusal(world.client.post(f"{url}/annul", json={"reason": "Ya no estudia"})) == refused
    assert refusal(world.client.post(f"{url}/observe", json={"reason": "otro", "message": "Revisar"})) == refused
    assert world.request(request_id).status == "realizada"
    assert [t["status"] for t in _tickets(world)] == ["abierto"]

    resolve_ticket(world.client, _tickets(world)[0]["id"], {"reason": "Acordado", "amount": "nuevo"})

    assert world.client.post(f"{url}/reopen").status_code == 200
    assert world.client.post(f"{url}/annul", json={"reason": "Ya no estudia"}).status_code == 200


def test_the_student_reads_that_the_amount_stays_the_same(world):
    world.open_dates()
    world.completed()
    change = created(world.withdraw("good", REGULAR[:4]))
    assert change["amount_unchanged"] is False
    assert world.complete(change["id"]).status_code == 200

    [done] = world.view()["changes"]["history"]
    assert (done["amount_unchanged"], done["amounts"], done["under_review"]) == (True, None, False)


def test_a_withdrawal_with_another_amount_is_not_unchanged(world):
    world.open_dates()
    _diferenciado(world)
    _done(world, codes=REGULAR[:2])

    [done] = world.view("failing")["changes"]["history"]
    assert done["amount_unchanged"] is False


# ── C17 · A new amount applied after printing ────────────────────────────────

@pytest.mark.parametrize("choice, changed", [("nuevo", True), ("anterior", False)])
def test_the_qr_says_a_new_amount_was_applied_after_printing(world, choice, changed):
    world.open_dates()
    _diferenciado(world)
    _done(world, codes=REGULAR[:2])
    _, printed = _receipt(world, "failing")
    before = _verify(world, printed)
    assert before["changed_after_print"] is False

    resolve_ticket(world.client, _tickets(world)[0]["id"], {"reason": "Acordado", "amount": choice})

    page = _verify(world, printed)
    assert page["changed_after_print"] is changed
    assert (page["changed_at"] > before["changed_at"]) is changed
    _, again = _receipt(world, "failing")
    assert _verify(world, again)["changed_after_print"] is False
    if changed:
        request_part, change_part, amount_part, mac = again.split(".")
        other = base64.urlsafe_b64encode(b"999").decode().rstrip("=")
        for forged in (f"{request_part}.{change_part}.{mac}", f"{request_part}.{change_part}.{other}.{mac}"):
            assert world.client.get(f"{PUBLIC}/{forged}").status_code == 404


# ── C13 · The receipt and its QR after a change ──────────────────────────────

def _receipt(world, who="good"):
    content = world.client.get(f"{PORTAL}/reenrollment/receipt.pdf", headers=world.as_(who)).content
    reader = PdfReader(BytesIO(content))
    text = " ".join("\n".join(page.extract_text() for page in reader.pages).split())
    links = [a.get_object()["/A"]["/URI"] for page in reader.pages for a in page.get("/Annots", [])]
    token = next(link for link in links if reenrollment_verification.VERIFY_PATH in link).rsplit("/", 1)[1]
    return text, token


def _verify(world, token):
    response = world.client.get(f"{PUBLIC}/{token}")
    assert response.status_code == 200, response.text
    return response.json()


def _change_group(world, group):
    change = created(world.ask(group=group))
    assert world.complete(change["id"]).status_code == 200


def test_a_printed_receipt_still_verifies_and_says_it_changed_afterwards(world):
    world.open_dates()
    world.completed()
    text, before_any = _receipt(world)
    page = _verify(world, before_any)
    assert (page["changed_at"], page["changed_after_print"], "Último cambio" in text) == (None, False, False)

    _change_group(world, "b")
    text, after_one = _receipt(world)

    page = _verify(world, before_any)
    assert (page["changed_after_print"], page["main_group"]["code"]) == (True, "M-02")
    assert page["changed_at"] is not None
    assert _verify(world, after_one)["changed_after_print"] is False
    assert f"Último cambio: {datetime.utcnow() - timedelta(hours=4):%d/%m/%Y}" in text
    assert page["verification_code"] in text  # the printed code does not move with a change

    _change_group(world, "clash")
    _, after_two = _receipt(world)

    assert [_verify(world, t)["changed_after_print"] for t in (before_any, after_one, after_two)] == [
        True, True, False]


def test_a_token_cannot_claim_another_print(world):
    world.open_dates()
    world.completed()
    _change_group(world, "b")
    _, token = _receipt(world)
    request_id, change_id, mac = token.split(".")
    other = base64.urlsafe_b64encode(b"999").decode().rstrip("=")

    for forged in (f"{request_id}.{mac}", f"{request_id}.{other}.{mac}", f"{request_id}.{change_id}.{change_id}.{mac}"):
        assert world.client.get(f"{PUBLIC}/{forged}").status_code == 404
