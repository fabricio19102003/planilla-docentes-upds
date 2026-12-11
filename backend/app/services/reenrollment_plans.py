"""Payment plans of a re-enrollment choice (odd/tasks/reenrollment-payment-plans.md S7-S9).

The semester plan: a student who keeps a beca (see ``reenrollment_eligibility``) stays on it whatever the count;
otherwise the plan follows the share of the semester taken: regular + recursado subjects chosen (pendientes never
count) over the subjects of the target semester in the student's plan. Up to 50% is Diferenciado 50%, above 50% and up
to 75% Diferenciado 20%, more than that Sin beca. A diferenciado plan is applied automatically and flagged
``review_required`` so Registro looks at it before completing the request. The reprobadas plan follows the
recursadas chosen, charged for three at most.
"""
from __future__ import annotations

from typing import Any, Optional

CUOTAS = 5
BECA_CATEGORIES = ("fundador", "desafio")
SIN_BECA = ("sin_beca", "Sin beca", 1650)
DIFERENCIADO_50 = ("diferenciado_50", "Diferenciado 50%", 825)
DIFERENCIADO_20 = ("diferenciado_20", "Diferenciado 20%", 1320)
REPROBADA_CUOTA = 240  # per charged subject, 5 cuotas
REPROBADAS_CHARGED_MAX = 3

DUE_SEMESTER = "Cuota 1 del plan {plan}"
DUE_REPROBADAS = "Cuota 1 de materias reprobadas"
REVIEW_REASON = "Diferenciado: {counted} de {total} materias del semestre ({percent}%)"


def share_percent(counted: int, total: int) -> int:
    """``counted`` of ``total`` as a whole percentage, halves rounded up (integers only)."""
    return (200 * counted + total) // (2 * total)


def _plan(category: str, label: str, cuota: int, counted: int, total: int, review: bool = False) -> dict[str, Any]:
    reason = REVIEW_REASON.format(counted=counted, total=total, percent=share_percent(counted, total)) if review else None
    return {"category": category, "label": label, "cuota": cuota, "cuotas": CUOTAS, "total": cuota * CUOTAS,
            "counted_subjects": counted, "total_subjects": total, "review_required": review, "review_reason": reason}


def semester_plan(scholarship: dict[str, Any], counted: int, total: int) -> dict[str, Any]:
    """The plan of the semester for a student's beca payload, the regular + recursado subjects chosen and the
    subjects of the target semester."""
    if scholarship["category"] in BECA_CATEGORIES:
        return _plan(scholarship["category"], scholarship["label"], scholarship["cuota"], counted, total)
    if counted > 0 and total > 0:
        if 2 * counted <= total:
            return _plan(*DIFERENCIADO_50, counted, total, review=True)
        if 4 * counted <= 3 * total:
            return _plan(*DIFERENCIADO_20, counted, total, review=True)
    return _plan(*SIN_BECA, counted, total)


def reprobadas_plan(recursado_count: int) -> Optional[dict[str, Any]]:
    """The plan of the failed subjects retaken (none without any)."""
    if recursado_count <= 0:
        return None
    charged = min(recursado_count, REPROBADAS_CHARGED_MAX)
    cuota = charged * REPROBADA_CUOTA
    return {"subjects": recursado_count, "charged": charged, "cuota": cuota, "cuotas": CUOTAS, "total": cuota * CUOTAS}


def plans_for(scholarship: dict[str, Any], regular_count: int, recursado_count: int,
              semester_size: int) -> dict[str, Any]:
    return {"semester": semester_plan(scholarship, regular_count + recursado_count, semester_size),
            "reprobadas": reprobadas_plan(recursado_count)}


def computed_due(plans: dict[str, Any]) -> dict[str, Any]:
    """What SIPAD charges first when the report has no cuotas yet: cuota 1 of each plan of the choice."""
    lines = [{"label": DUE_SEMESTER.format(plan=plans["semester"]["label"]), "amount": plans["semester"]["cuota"]}]
    if plans["reprobadas"] is not None:
        lines.append({"label": DUE_REPROBADAS, "amount": plans["reprobadas"]["cuota"]})
    return {"amount": sum(line["amount"] for line in lines), "source": "computed", "lines": lines}
