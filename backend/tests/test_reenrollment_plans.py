"""Payment plans of the semester and of the failed subjects (reenrollment-payment-plans S8, S9)."""
from __future__ import annotations

import pytest

from app.services import reenrollment_plans

FUNDADOR = {"category": "fundador", "label": "Beca Fundador", "cuota": 825, "cuotas": 5, "total": 4125}
DESAFIO = {"category": "desafio", "label": "Beca Desafío", "cuota": 1320, "cuotas": 5, "total": 6600}
SIN_BECA = {"category": "sin_beca", "label": "Sin beca", "cuota": 1650, "cuotas": 5, "total": 8250}


@pytest.mark.parametrize("scholarship", [FUNDADOR, DESAFIO])
@pytest.mark.parametrize("counted", [1, 4, 5, 6, 7, 9])
def test_a_student_with_a_beca_keeps_it_whatever_the_count(scholarship, counted):
    plan = reenrollment_plans.semester_plan(scholarship, counted)

    assert plan == {
        "category": scholarship["category"], "label": scholarship["label"], "cuota": scholarship["cuota"],
        "cuotas": 5, "total": scholarship["cuota"] * 5, "counted_subjects": counted,
    }


@pytest.mark.parametrize("counted,category,label,cuota", [
    (1, "diferenciado_50", "Diferenciado 50%", 825),
    (4, "diferenciado_50", "Diferenciado 50%", 825),
    (5, "diferenciado_20", "Diferenciado 20%", 1320),
    (6, "diferenciado_20", "Diferenciado 20%", 1320),
    (7, "sin_beca", "Sin beca", 1650),
    (9, "sin_beca", "Sin beca", 1650),
    (0, "sin_beca", "Sin beca", 1650),
])
def test_without_beca_the_plan_follows_the_chosen_regular_and_recursado_count(counted, category, label, cuota):
    plan = reenrollment_plans.semester_plan(SIN_BECA, counted)

    assert plan == {"category": category, "label": label, "cuota": cuota, "cuotas": 5, "total": cuota * 5,
                    "counted_subjects": counted}


@pytest.mark.parametrize("failed,charged,cuota", [(1, 1, 240), (2, 2, 480), (3, 3, 720), (5, 3, 720), (9, 3, 720)])
def test_the_reprobadas_plan_follows_the_recursadas_capped_at_three(failed, charged, cuota):
    assert reenrollment_plans.reprobadas_plan(failed) == {
        "subjects": failed, "charged": charged, "cuota": cuota, "cuotas": 5, "total": cuota * 5,
    }


def test_no_recursada_means_no_reprobadas_plan():
    assert reenrollment_plans.reprobadas_plan(0) is None


def test_plans_for_counts_regular_plus_recursado_and_never_the_pendientes():
    plans = reenrollment_plans.plans_for(SIN_BECA, regular_count=4, recursado_count=1)

    assert plans["semester"]["counted_subjects"] == 5
    assert plans["semester"]["category"] == "diferenciado_20"
    assert plans["reprobadas"]["subjects"] == 1


def test_the_computed_due_is_cuota_one_of_the_semester_plan_plus_cuota_one_of_the_reprobadas_plan():
    plans = reenrollment_plans.plans_for(FUNDADOR, regular_count=7, recursado_count=2)

    assert reenrollment_plans.computed_due(plans) == {
        "amount": 825 + 480, "source": "computed",
        "lines": [{"label": "Cuota 1 del plan Beca Fundador", "amount": 825},
                  {"label": "Cuota 1 de materias reprobadas", "amount": 480}],
    }


def test_the_computed_due_has_no_reprobadas_line_without_recursadas():
    plans = reenrollment_plans.plans_for(SIN_BECA, regular_count=3, recursado_count=0)

    assert reenrollment_plans.computed_due(plans) == {
        "amount": 825, "source": "computed", "lines": [{"label": "Cuota 1 del plan Diferenciado 50%", "amount": 825}],
    }
