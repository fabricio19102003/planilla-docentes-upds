"""Payment plans of the semester and of the failed subjects (reenrollment-payment-plans S8, S9)."""
from __future__ import annotations

import pytest

from app.services import payment_concepts, reenrollment_plans

PRICES = payment_concepts.defaults()

FUNDADOR = {"category": "fundador", "label": "Beca Fundador", "cuota": 825, "cuotas": 5, "total": 4125}
DESAFIO = {"category": "desafio", "label": "Beca Desafío", "cuota": 1320, "cuotas": 5, "total": 6600}
SIN_BECA = {"category": "sin_beca", "label": "Sin beca", "cuota": 1650, "cuotas": 5, "total": 8250}


def _beca_plan(scholarship, counted, total):
    return {
        "category": scholarship["category"], "label": scholarship["label"], "cuota": scholarship["cuota"],
        "cuotas": 5, "total": scholarship["cuota"] * 5, "counted_subjects": counted, "total_subjects": total,
        "review_required": False, "review_reason": None,
    }


@pytest.mark.parametrize("scholarship", [FUNDADOR, DESAFIO])
@pytest.mark.parametrize("counted,total", [(1, 8), (3, 6), (4, 8), (5, 8), (6, 6), (7, 9), (9, 6)])
def test_a_student_with_a_beca_keeps_it_whatever_the_count(scholarship, counted, total):
    assert reenrollment_plans.semester_plan(scholarship, counted, total, PRICES) == _beca_plan(scholarship, counted, total)


def _sin_beca(category, label, cuota, counted, total, reason):
    return {"category": category, "label": label, "cuota": cuota, "cuotas": 5, "total": cuota * 5,
            "counted_subjects": counted, "total_subjects": total, "review_required": reason is not None,
            "review_reason": reason}


D50, D20, SIN = ("diferenciado_50", "Diferenciado 50%", 825), ("diferenciado_20", "Diferenciado 20%", 1320), (
    "sin_beca", "Sin beca", 1650)


@pytest.mark.parametrize("total,counted,plan,percent", [
    # 8 subjects: 1-4 / 5-6 / 7-8
    (8, 1, D50, 13), (8, 4, D50, 50), (8, 5, D20, 63), (8, 6, D20, 75), (8, 7, SIN, None), (8, 8, SIN, None),
    # 6 subjects (5th semester): 1-3 / 4 / 5-6
    (6, 1, D50, 17), (6, 3, D50, 50), (6, 4, D20, 67), (6, 5, SIN, None), (6, 6, SIN, None),
    # 9 subjects: 1-4 / 5-6 / 7-9
    (9, 1, D50, 11), (9, 4, D50, 44), (9, 5, D20, 56), (9, 6, D20, 67), (9, 7, SIN, None), (9, 9, SIN, None),
    # 7 subjects (3rd semester): 1-3 / 4-5 / 6-7
    (7, 3, D50, 43), (7, 4, D20, 57), (7, 5, D20, 71), (7, 6, SIN, None),
])
def test_without_beca_the_plan_follows_the_share_of_the_subjects_of_the_semester(total, counted, plan, percent):
    category, label, cuota = plan
    reason = None if percent is None else f"Diferenciado: {counted} de {total} materias del semestre ({percent}%)"

    assert reenrollment_plans.semester_plan(SIN_BECA, counted, total, PRICES) == _sin_beca(
        category, label, cuota, counted, total, reason)


@pytest.mark.parametrize("counted,total", [(9, 6), (7, 6), (10, 8)])
def test_counting_more_than_the_semester_has_is_sin_beca_and_needs_no_review(counted, total):
    plan = reenrollment_plans.semester_plan(SIN_BECA, counted, total, PRICES)

    assert (plan["category"], plan["cuota"], plan["review_required"], plan["review_reason"]) == (
        "sin_beca", 1650, False, None)


@pytest.mark.parametrize("counted,total", [(0, 8), (3, 0)])
def test_nothing_to_compare_is_sin_beca_and_needs_no_review(counted, total):
    plan = reenrollment_plans.semester_plan(SIN_BECA, counted, total, PRICES)

    assert (plan["category"], plan["review_required"], plan["review_reason"]) == ("sin_beca", False, None)


def test_the_review_is_required_only_for_the_diferenciado_plans():
    flags = {
        scholarship["category"] + str(counted): reenrollment_plans.semester_plan(scholarship, counted, 8, PRICES)["review_required"]
        for scholarship in (FUNDADOR, DESAFIO, SIN_BECA) for counted in (2, 5, 8)
    }

    assert [key for key, flag in flags.items() if flag] == ["sin_beca2", "sin_beca5"]


@pytest.mark.parametrize("failed,charged,cuota", [(1, 1, 240), (2, 2, 480), (3, 3, 720), (5, 3, 720), (9, 3, 720)])
def test_the_reprobadas_plan_follows_the_recursadas_capped_at_three(failed, charged, cuota):
    assert reenrollment_plans.reprobadas_plan(failed, PRICES) == {
        "subjects": failed, "charged": charged, "cuota": cuota, "cuotas": 5, "total": cuota * 5,
    }


def test_no_recursada_means_no_reprobadas_plan():
    assert reenrollment_plans.reprobadas_plan(0, PRICES) is None


def test_plans_for_counts_regular_plus_recursado_and_never_the_pendientes():
    plans = reenrollment_plans.plans_for(SIN_BECA, regular_count=4, recursado_count=1, semester_size=8, prices=PRICES)

    assert (plans["semester"]["counted_subjects"], plans["semester"]["total_subjects"]) == (5, 8)
    assert plans["semester"]["category"] == "diferenciado_20"
    assert plans["reprobadas"]["subjects"] == 1


def test_the_computed_due_is_cuota_one_of_the_semester_plan_plus_cuota_one_of_the_reprobadas_plan():
    plans = reenrollment_plans.plans_for(FUNDADOR, regular_count=7, recursado_count=2, semester_size=8, prices=PRICES)

    assert reenrollment_plans.computed_due(plans) == {
        "amount": 825 + 480, "source": "computed",
        "lines": [{"label": "Cuota 1 del plan Beca Fundador", "amount": 825},
                  {"label": "Cuota 1 de materias reprobadas", "amount": 480}],
    }


def test_the_computed_due_has_no_reprobadas_line_without_recursadas():
    plans = reenrollment_plans.plans_for(SIN_BECA, regular_count=3, recursado_count=0, semester_size=8, prices=PRICES)

    assert reenrollment_plans.computed_due(plans) == {
        "amount": 825, "source": "computed", "lines": [{"label": "Cuota 1 del plan Diferenciado 50%", "amount": 825}],
    }
