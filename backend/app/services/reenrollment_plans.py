"""Payment plans of a re-enrollment choice (odd/tasks/reenrollment-payment-plans.md S7-S9).

The semester plan: a student who keeps a beca (see ``reenrollment_eligibility``) stays on it whatever the count;
otherwise the plan follows the regular + recursado subjects chosen (pendientes never count): 1-4 Diferenciado 50%,
5-6 Diferenciado 20%, 7 or more Sin beca. The reprobadas plan follows the recursadas chosen, charged for three at most.
"""
from __future__ import annotations

from typing import Any, Optional

CUOTAS = 5
BECA_CATEGORIES = ("fundador", "desafio")
SIN_BECA = ("sin_beca", "Sin beca", 1650)
DIFERENCIADO = (  # (most subjects, category, label, fee per cuota)
    (4, "diferenciado_50", "Diferenciado 50%", 825),
    (6, "diferenciado_20", "Diferenciado 20%", 1320),
)
REPROBADA_CUOTA = 240  # per charged subject, 5 cuotas
REPROBADAS_CHARGED_MAX = 3

DUE_SEMESTER = "Cuota 1 del plan {plan}"
DUE_REPROBADAS = "Cuota 1 de materias reprobadas"


def _plan(category: str, label: str, cuota: int, counted: int) -> dict[str, Any]:
    return {"category": category, "label": label, "cuota": cuota, "cuotas": CUOTAS, "total": cuota * CUOTAS,
            "counted_subjects": counted}


def semester_plan(scholarship: dict[str, Any], counted: int) -> dict[str, Any]:
    """The plan of the semester for a student's beca payload and the number of regular + recursado subjects chosen."""
    if scholarship["category"] in BECA_CATEGORIES:
        return _plan(scholarship["category"], scholarship["label"], scholarship["cuota"], counted)
    for most, category, label, cuota in DIFERENCIADO:
        if 1 <= counted <= most:
            return _plan(category, label, cuota, counted)
    category, label, cuota = SIN_BECA
    return _plan(category, label, cuota, counted)


def reprobadas_plan(recursado_count: int) -> Optional[dict[str, Any]]:
    """The plan of the failed subjects retaken (none without any)."""
    if recursado_count <= 0:
        return None
    charged = min(recursado_count, REPROBADAS_CHARGED_MAX)
    cuota = charged * REPROBADA_CUOTA
    return {"subjects": recursado_count, "charged": charged, "cuota": cuota, "cuotas": CUOTAS, "total": cuota * CUOTAS}


def plans_for(scholarship: dict[str, Any], regular_count: int, recursado_count: int) -> dict[str, Any]:
    return {"semester": semester_plan(scholarship, regular_count + recursado_count),
            "reprobadas": reprobadas_plan(recursado_count)}


def computed_due(plans: dict[str, Any]) -> dict[str, Any]:
    """What SIPAD charges first when the report has no cuotas yet: cuota 1 of each plan of the choice."""
    lines = [{"label": DUE_SEMESTER.format(plan=plans["semester"]["label"]), "amount": plans["semester"]["cuota"]}]
    if plans["reprobadas"] is not None:
        lines.append({"label": DUE_REPROBADAS, "amount": plans["reprobadas"]["cuota"]})
    return {"amount": sum(line["amount"] for line in lines), "source": "computed", "lines": lines}
