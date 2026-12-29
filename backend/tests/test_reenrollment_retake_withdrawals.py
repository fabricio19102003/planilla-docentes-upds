"""A withdrawn retake is still paid (enrollment-changes C23). Every amount is the whole period's, in five cuotas, checked
by hand: sin beca 1650 (8250), Diferenciado 20 % 1320 (6600), 50 % 825 (4125); one reprobada 240 (1200), two 480 (2400),
three or more 720 (3600). Semester 3 has seven subjects."""
from __future__ import annotations

import pytest

from app.services import payment_concepts, reenrollment_change_rules as rules, reenrollment_plans
from tests.cuts_support import apply_cut, resolve_ticket
from tests.payments_support import row, xlsx
from tests.reenrollment_change_support import (  # noqa: F401  (fixtures)
    CARNET, REGULAR, SIN, TICKETS, created, today, world,
)
from tests.test_reenrollment_api import _student_token
from tests.test_reenrollment_change_money import _plans, _receipt, _tickets, _verify
from tests.test_reenrollment_eligibility import I_2026, _load

# Five approved subjects of the second semester keep it the primary one, also with four failed of the first.
PASSED = [(f"{name} {code}", "Aprobado", 75, I_2026) for name, code in (
    ("Anatomía Humana II", "MRF-0200"), ("Bioquímica II", "FUN-0200"), ("Embriología Humana II", "MRF-0210"),
    ("Histología II", "MRF-0220"), ("Caso Básico Clínico Integrador II", "CBC-0200"))]
FAILED = [("Inglés Técnico I LIN-0130", "Reprobado", 40, I_2026),
          ("Anatomía Humana I MRF-0100", "Reprobado", 40, I_2026),
          ("Embriología Humana I MRF-0110", "Reprobado", 20, I_2026),
          ("Histología I MRF-0120", "Reprobado", 10, I_2026)]


def _retaker(world, failed: int) -> str:
    """A student who retakes the first ``failed`` subjects of the list."""
    key = f"retakes-{failed}"
    student = _load(world.db, f"CH-{failed}", [*FAILED[:failed], *PASSED])
    world.students[key] = student
    world.tokens[key] = _student_token(world.client, student, paid=False)
    return key


def _total(plans) -> float:
    return plans["semester"]["total"] + (plans["reprobadas"]["total"] if plans["reprobadas"] else 0)


def _withdraw(world, who, codes) -> tuple[dict, dict]:
    """Ask and complete a withdrawal; the change as asked and the amounts Registro saw before completing."""
    change = created(world.withdraw(who, codes))
    amounts = world.detail(change["id"])["amounts"]
    response = world.complete(change["id"])
    assert response.status_code == 200, response.text
    return change, amounts


@pytest.mark.parametrize("failed, regular, codes, total", [
    (1, None, ["LIN 0130"], 9450),                                   # sin beca: 8250 + 1200
    (2, REGULAR[:3], ["LIN 0130"], 9000),                            # Diferenciado 20 %: 6600 + 2400
    (4, [], ["LIN 0130", "MRF 0100", "MRF 0110"], 10200),            # 4 of 7: 6600 + 3600
])
def test_withdrawing_retakes_alone_changes_no_amount(world, failed, regular, codes, total):
    world.open_dates()
    who = _retaker(world, failed)
    request_id = world.completed(who, plantilla=SIN, monto=1650, regular=regular)
    stored = _plans(world, request_id)
    assert _total(stored) == total

    change, amounts = _withdraw(world, who, codes)

    assert (amounts["before"], amounts["after"]) == (total, total)
    assert sorted(s["code"] for s in change["after"]["still_paid"]) == sorted(codes)
    assert not {s["code"] for s in change["after"]["subjects"]} & set(codes)
    assert _plans(world, request_id) == stored
    assert _tickets(world) == []
    [done] = world.view(who)["changes"]["history"]
    assert (done["amount_unchanged"], done["under_review"]) == (True, False)
    assert sorted(s["code"] for s in done["after"]["still_paid"]) == sorted(codes)
    assert world.view(who)["request"]["snapshot"]["recursado_fee"]["subjects"] == failed


def test_the_receipt_the_qr_page_and_a_later_cut_keep_charging_the_withdrawn_retake(world):
    world.open_dates()
    request_id = world.completed("failing", plantilla=SIN, monto=1650, regular=REGULAR[:3])
    _, printed = _receipt(world, "failing")

    _withdraw(world, "failing", ["LIN 0130"])
    _withdraw(world, "failing", ["MRF 0100"])  # a second withdrawal after the first
    document = world.students["failing"].document_number
    apply_cut(world.client, [(f"{name}.xlsx", xlsx([row(plantilla=name, document=document, code=f"LATE-{name}")]))
                             for name in (SIN, CARNET)], report_date="2026-12-10")

    assert _tickets(world) == []
    assert _total(_plans(world, request_id)) == 9000
    assert _total(_verify(world, printed)["plans"]) == 9000
    text, _ = _receipt(world, "failing")
    assert "Materias reprobadas (2) 5 cuotas × 480 Bs = 2.400 Bs" in text
    assert "5 cuotas × 1.320 Bs = 6.600 Bs" in text
    assert world.view("failing")["financial_status"] == "en_orden"


@pytest.mark.parametrize("choice, total", [("nuevo", 5325), ("anterior", 7800)])
def test_in_a_mixed_withdrawal_only_the_regular_subjects_change_the_plan(world, choice, total):
    world.open_dates()
    request_id = world.completed("failing", plantilla=SIN, monto=1650, regular=REGULAR[:4], recursado=["LIN 0130"])
    assert _total(_plans(world, request_id)) == 7800  # 5 of 7: 6600 + 1200

    change, amounts = _withdraw(world, "failing", [*REGULAR[:2], "LIN 0130"])

    # Two regular and the withdrawn retake: 3 of 7, Diferenciado 50 % 4125 + the same reprobada 1200.
    assert (amounts["before"], amounts["after"]) == (7800, 5325)
    assert [s["code"] for s in change["after"]["still_paid"]] == ["LIN 0130"]
    resolve_ticket(world.client, _tickets(world)[0]["id"], {"reason": "Acordado", "amount": choice})
    plans = _plans(world, request_id)
    assert (_total(plans), plans["reprobadas"]["subjects"]) == (total, 1)
    _, token = _receipt(world, "failing")
    assert _total(_verify(world, token)["plans"]) == total


def test_a_later_withdrawal_still_counts_the_retakes_already_withdrawn(world):
    world.open_dates()
    request_id = world.completed("failing", plantilla=SIN, monto=1650, regular=REGULAR[:4])
    assert _total(_plans(world, request_id)) == 10650  # 6 of 7: 8250 + 2400
    _withdraw(world, "failing", ["LIN 0130"])

    _, amounts = _withdraw(world, "failing", [*REGULAR[:2], "MRF 0100"])

    # 2 regular + 2 retakes still paid = 4 of 7: 6600 + 2400.
    assert (amounts["before"], amounts["after"]) == (10650, 9000)


def test_after_keeping_the_earlier_amount_a_retake_alone_opens_no_ticket(world):
    world.open_dates()
    request_id = world.completed("failing", plantilla=SIN, monto=1650, regular=REGULAR[:4])
    _withdraw(world, "failing", REGULAR[:3])
    resolve_ticket(world.client, _tickets(world)[0]["id"], {"reason": "Acordado", "amount": "anterior"})

    _, amounts = _withdraw(world, "failing", ["LIN 0130"])

    assert (amounts["before"], amounts["after"]) == (10650, 10650)
    assert world.client.get(TICKETS, params={"status": "abierto"}).json()["items"] == []
    assert _total(_plans(world, request_id)) == 10650


def test_a_withdrawal_of_regular_subjects_names_nothing_still_paid(world):
    world.open_dates()
    world.completed()

    change = created(world.withdraw("good", REGULAR[:1]))

    assert "still_paid" not in change["after"]


# A failed record removes the beca, so a retaker with one only exists as data: the rule is checked on its own.
@pytest.mark.parametrize("regular_left, total", [(None, 6525), (1, 6525)])
def test_a_beca_keeps_its_amount_and_the_retakes(regular_left, total):
    prices = payment_concepts.defaults()
    beca = {"category": "fundador", "label": "Beca Fundador"}
    stored = reenrollment_plans.plans_for(beca, 3, 2, 7, prices)

    after = rules.withdrawal_plans(stored, beca, regular_left, prices)

    assert _total(after) == total  # 4125 + 2400
    assert after["reprobadas"] == stored["reprobadas"]
