"""Pure rules of the enrollment order (odd/tasks/enrollment-order.md S2-S4, S6, S18): prices, names, plan check."""
from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import date, datetime
from decimal import Decimal
from typing import Optional

import pytest

from app.services import payment_concepts, payment_cuts, payment_mapping, payment_plan_check, reenrollment_plans
from app.services import reenrollment_payments as payments
from app.services.payment_portal_report import plantilla_key

DEFAULTS = {
    "sin_beca": (1650, 5, "plan"), "beca_desafio": (1320, 5, "plan"), "beca_fundador": (825, 5, "plan"),
    "dif_20": (1320, 5, "plan"), "dif_50": (825, 5, "plan"), "reprobada_1": (240, 5, "plan"),
    "reprobada_2": (480, 5, "plan"), "reprobada_3": (720, 5, "plan"), "carnet_universitario": (250, 1, "todos"),
    "rotacion": (400, 1, "asignados"), "otro": (0, 1, "asignados"),
}
SIN_BECA = {"category": "sin_beca", "label": "Sin beca"}
FUNDADOR = {"category": "fundador", "label": "Beca Fundador"}


@dataclass
class Cuota:
    plantilla: str
    estado_reportado: str = "PENDIENTE"
    ever_paid: bool = False
    numero_cuota: int = 1
    fecha_pago: Optional[datetime] = None
    anio: int = 2027
    periodo: int = 1
    monto: Decimal = Decimal("100.00")
    codigo_cuota: str = "C"


def prices(**changes):
    concepts = payment_concepts.defaults()
    return {code: replace(concept, **changes.get(code, {})) for code, concept in concepts.items()}


# ── S2 prices ────────────────────────────────────────────────────────────────

def test_the_default_concepts_are_the_ones_of_the_spec():
    assert {code: (c.amount, c.cuotas, c.applies_to) for code, c in payment_concepts.defaults().items()} == {
        code: (Decimal(amount), cuotas, applies) for code, (amount, cuotas, applies) in DEFAULTS.items()}
    assert all(concept.active for concept in payment_concepts.defaults().values())


def test_the_plans_take_every_amount_from_the_prices_given():
    changed = prices(sin_beca={"amount": Decimal("2000"), "cuotas": 4}, reprobada_2={"amount": Decimal("500")})

    plans = reenrollment_plans.plans_for(SIN_BECA, 8, 2, 8, changed)

    assert (plans["semester"]["cuota"], plans["semester"]["cuotas"], plans["semester"]["total"]) == (2000, 4, 8000)
    assert plans["reprobadas"] == {"subjects": 2, "charged": 2, "cuota": 500, "cuotas": 5, "total": 2500}


@pytest.mark.parametrize("scholarship,counted,concept", [
    (SIN_BECA, 8, "sin_beca"), (SIN_BECA, 4, "dif_50"), (SIN_BECA, 6, "dif_20"), (FUNDADOR, 4, "beca_fundador"),
    ({"category": "desafio", "label": "Beca Desafío"}, 8, "beca_desafio"),
])
def test_each_semester_plan_is_priced_by_its_own_concept(scholarship, counted, concept):
    changed = prices(**{concept: {"amount": Decimal("999.50")}})

    plan = reenrollment_plans.semester_plan(scholarship, counted, 8, changed)

    assert (plan["cuota"], plan["total"]) == (999.5, 4997.5)


def test_the_charges_of_a_student_are_the_active_ones_that_apply_to_all():
    assert reenrollment_plans.charges(prices()) == [
        {"code": "carnet_universitario", "label": "Carnet universitario", "amount": 250, "cuotas": 1, "total": 250}]
    assert reenrollment_plans.charges(prices(carnet_universitario={"active": False})) == []
    assert [c["code"] for c in reenrollment_plans.charges(prices(rotacion={"applies_to": "todos"}))] == [
        "carnet_universitario", "rotacion"]


def test_the_first_payment_adds_the_first_cuota_of_every_charge_to_the_plans():
    plans = reenrollment_plans.plans_for(FUNDADOR, 7, 2, 8, prices())

    assert reenrollment_plans.first_payment(plans, reenrollment_plans.charges(prices())) == {
        "amount": 825 + 480 + 250, "source": "computed",
        "lines": [{"label": "Cuota 1 del plan Beca Fundador", "amount": 825},
                  {"label": "Cuota 1 de materias reprobadas", "amount": 480},
                  {"label": "Carnet universitario", "amount": 250}],
    }


def test_the_eligibility_amounts_are_replaced_by_the_prices_of_the_period():
    result = {"scholarship": {**FUNDADOR, "cuota": 0, "cuotas": 0, "total": 0, "average": 70},
              "recursado": [{}, {}, {}, {}], "recursado_fee": {}}
    changed = prices(beca_fundador={"amount": Decimal("900")}, reprobada_1={"amount": Decimal("300")},
                     reprobada_3={"amount": Decimal("800")})

    priced = reenrollment_plans.with_prices(result, changed)

    assert (priced["scholarship"]["cuota"], priced["scholarship"]["total"], priced["scholarship"]["average"]) == (
        900, 4500, 70)
    assert priced["recursado_fee"] == {"per_subject": 1500, "subjects": 4, "charged_subjects": 3, "total": 4000}
    assert result["scholarship"]["cuota"] == 0  # the input is untouched


# ── S3 plantillas ────────────────────────────────────────────────────────────

@pytest.mark.parametrize("plantilla,concept", [
    ("MED SIN BECA", "sin_beca"), ("MEDICINA 20 OFF DIFERENCIADO", "dif_20"),
    ("MEDICINA 50 OFF DIFERENCIADA", "dif_50"), ("MED Beca DESAFIO", "beca_desafio"),
    ("Med  beca  Desafío", "beca_desafio"), ("MED Beca Fundador", "beca_fundador"),
    ("MEDICINA REPROBADA1", "reprobada_1"), ("MEDICINA REPROBADA 2", "reprobada_2"),
    ("MEDICINA REPROBADA3", "reprobada_3"), ("MEDICINAROT", "rotacion"), ("MED ROTACIÓN", "rotacion"),
    ("MED CARNET UNIVERSITARIO", "carnet_universitario"),
])
def test_the_concept_is_suggested_from_the_name(plantilla, concept):
    assert payment_mapping.suggest(plantilla) == concept


@pytest.mark.parametrize("plantilla", [
    "MED GENERAL", "MEDICINA REPROBADA", "MEDICINA REPROBADA4", "PROTOCOLO", "MED SIN BECA ROTACION", "UNIFORME 2050",
])
def test_an_unclear_name_suggests_nothing(plantilla):
    assert payment_mapping.suggest(plantilla) is None


def test_the_plantilla_key_ignores_case_accents_and_spacing():
    assert plantilla_key("  Med   Beca DESAFÍO ") == plantilla_key("med beca desafio") == "med beca desafio"


# ── S4 complete or partial ───────────────────────────────────────────────────

MAPPING = {"sin": "sin_beca", "des": "beca_desafio", "des viejo": "beca_desafio", "rot": "rotacion",
           "carnet": "carnet_universitario"}


@pytest.mark.parametrize("in_cut,seen,missing", [
    ({"sin", "des", "carnet"}, set(), []),
    ({"sin", "des", "carnet"}, {"rot"}, []),  # asignados charges never make a cut partial
    ({"sin", "des viejo", "carnet"}, set(), []),  # any plantilla of a concept brings it
    ({"sin", "carnet"}, set(), ["des", "des viejo"]),
    ({"sin", "des", "carnet"}, {"des viejo"}, ["des viejo"]),  # one that had rows before must come again
    ({"sin", "des"}, set(), ["carnet"]),
])
def test_a_cut_is_complete_with_every_required_plantilla(in_cut, seen, missing):
    complete, absent = payment_cuts.completeness(in_cut, seen, MAPPING, prices())

    assert (complete, absent) == (not missing, missing)


def test_an_inactive_concept_is_not_required_and_a_cut_without_mapping_is_never_complete():
    inactive = prices(beca_desafio={"active": False})

    assert payment_cuts.completeness({"sin", "carnet"}, set(), MAPPING, inactive) == (True, [])
    assert payment_cuts.completeness({"sin"}, set(), {}, prices()) == (False, [])


# ── S18 plan check ───────────────────────────────────────────────────────────

CHECK_MAPPING = {"sin": "sin_beca", "dif": "dif_20", "r1": "reprobada_1", "r2": "reprobada_2",
                 "carnet": "carnet_universitario", "rot": "rotacion"}
EXPECTED = ["sin_beca", "reprobada_1", "carnet_universitario"]


def check(*plantillas, expected=EXPECTED, annulled=()):
    cuotas = [Cuota(name) for name in plantillas] + [Cuota(name, estado_reportado="ANULADO") for name in annulled]
    return payment_plan_check.check(expected, cuotas, CHECK_MAPPING)


def test_the_expected_concepts_assigned_match_and_asignados_charges_are_ignored():
    result = check("sin", "r1", "carnet", "rot")

    assert (result.result, result.missing, result.unexpected) == ("matches", (), ())


@pytest.mark.parametrize("plantillas,result,missing,unexpected", [
    (("dif", "r1", "carnet"), "plan_distinto", ("sin_beca",), ("dif_20",)),
    (("sin", "dif", "r1", "carnet"), "plan_distinto", (), ("dif_20",)),  # two semester plans at once
    (("sin", "r2", "carnet"), "plan_distinto", ("reprobada_1",), ("reprobada_2",)),
    (("sin", "carnet"), "cobro_faltante", ("reprobada_1",), ()),
    (("sin", "r1"), "cobro_faltante", ("carnet_universitario",), ()),
    ((), "cobro_faltante", ("carnet_universitario", "reprobada_1", "sin_beca"), ()),
])
def test_a_wrong_plan_or_a_missing_charge_is_told_apart(plantillas, result, missing, unexpected):
    found = check(*plantillas)

    assert (found.result, tuple(sorted(found.missing)), found.unexpected) == (result, missing, unexpected)


def test_annulled_cuotas_are_not_assigned_and_unmapped_plantillas_are_reported():
    result = check("sin", "r1", "carnet", "OTRA", annulled=("dif",))

    assert (result.result, result.unmapped) == ("matches", ("OTRA",))
    assert [(a["concept"], a["plantilla"], a["amount"], a["cuotas"]) for a in result.assigned] == [
        ("carnet_universitario", "carnet", 100, 1), (None, "OTRA", 100, 1), ("reprobada_1", "r1", 100, 1),
        ("sin_beca", "sin", 100, 1)]


def test_the_expected_concepts_of_a_choice():
    plans = reenrollment_plans.plans_for(SIN_BECA, 2, 4, 8, prices())

    assert payment_plan_check.expected_concepts(plans, prices()) == [
        "dif_20", "reprobada_3", "carnet_universitario"]
    assert payment_plan_check.describe(["dif_20"], prices()) == [
        {"concept": "dif_20", "label": "Diferenciado 20%", "amount": 1320, "cuotas": 5}]


# ── S6 paid by a date ────────────────────────────────────────────────────────

def paid(plantilla="sin", at=datetime(2027, 1, 10, 15), n=1, **kw):
    return Cuota(plantilla, "PAGADO", True, numero_cuota=n, fecha_pago=at, **kw)


@pytest.mark.parametrize("moment,expected", [
    (datetime(2027, 1, 10, 15), True),
    (datetime(2027, 1, 11, 3, 59), True),  # 23:59 of the 10th in Bolivia
    (datetime(2027, 1, 11, 4, 0), False),
])
def test_the_payment_date_decides_the_deadline_in_bolivia_time(moment, expected):
    assert payments.first_cuotas_paid_by((2027, 1), [paid(at=moment)], date(2027, 1, 10)) is expected


def test_every_live_plantilla_needs_its_first_cuota_paid_in_time():
    last = date(2027, 1, 10)
    late = paid("r1", at=datetime(2027, 1, 20))

    assert not payments.first_cuotas_paid_by((2027, 1), [paid(), late], last)
    assert not payments.first_cuotas_paid_by((2027, 1), [paid(), Cuota("r1")], last)
    assert payments.first_cuotas_paid_by((2027, 1), [paid(), Cuota("r1", estado_reportado="ANULADO")], last)
    assert not payments.first_cuotas_paid_by((2027, 1), [paid(n=2)], last)
    assert not payments.first_cuotas_paid_by((2027, 1), [], last)
    assert not payments.first_cuotas_paid_by((2027, 1), [paid(periodo=2)], last)
    assert payments.first_cuotas_paid_by(None, [paid(periodo=2)], last)  # any period (intensive courses)
