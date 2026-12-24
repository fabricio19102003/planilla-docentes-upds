"""Payment plans of a re-enrollment choice (odd/tasks/reenrollment-payment-plans.md S7-S9, enrollment-order S2).

The semester plan: a student who keeps a beca (see ``reenrollment_eligibility``) stays on it whatever the count;
otherwise the plan follows the share of the semester taken: regular + recursado subjects chosen (pendientes never
count) over the subjects of the target semester in the student's plan. Up to 50% is Diferenciado 50%, above 50% and up
to 75% Diferenciado 20%, more than that Sin beca. A diferenciado plan is applied automatically and flagged
``review_required`` so Registro looks at it before completing the request. The reprobadas plan follows the
recursadas chosen, charged for three at most.

Every amount comes from ``prices``: concept code -> the concept of the payment period (``amount`` per cuota,
``cuotas``, ``active`` and ``applies_to``).
"""
from __future__ import annotations

from typing import Any, Mapping, Optional

from app.services.payment_concepts import LABELS, number

BECA_CATEGORIES = ("fundador", "desafio")
SIN_BECA = ("sin_beca", "Sin beca")
DIFERENCIADO_50 = ("diferenciado_50", "Diferenciado 50%")
DIFERENCIADO_20 = ("diferenciado_20", "Diferenciado 20%")
CONCEPT_OF_CATEGORY = {
    "sin_beca": "sin_beca", "desafio": "beca_desafio", "fundador": "beca_fundador",
    "diferenciado_20": "dif_20", "diferenciado_50": "dif_50",
}
REPROBADAS_CHARGED_MAX = 3

DUE_SEMESTER = "Cuota 1 del plan {plan}"
DUE_REPROBADAS = "Cuota 1 de materias reprobadas"
REVIEW_REASON = "Diferenciado: {counted} de {total} materias del semestre ({percent}%)"


def share_percent(counted: int, total: int) -> int:
    """``counted`` of ``total`` as a whole percentage, halves rounded up (integers only)."""
    return (200 * counted + total) // (2 * total)


def _amounts(concept: Any) -> dict[str, Any]:
    return {"cuota": number(concept.amount), "cuotas": concept.cuotas,
            "total": number(concept.amount * concept.cuotas)}


def _plan(category: str, label: str, prices: Mapping[str, Any], counted: int, total: int,
          review: bool = False) -> dict[str, Any]:
    reason = REVIEW_REASON.format(counted=counted, total=total, percent=share_percent(counted, total)) if review else None
    return {"category": category, "label": label, **_amounts(prices[CONCEPT_OF_CATEGORY[category]]),
            "counted_subjects": counted, "total_subjects": total, "review_required": review, "review_reason": reason}


def semester_plan(scholarship: dict[str, Any], counted: int, total: int,
                  prices: Mapping[str, Any]) -> dict[str, Any]:
    """The plan of the semester for a student's beca payload, the regular + recursado subjects chosen and the
    subjects of the target semester."""
    if scholarship["category"] in BECA_CATEGORIES:
        return _plan(scholarship["category"], scholarship["label"], prices, counted, total)
    if counted > 0 and total > 0:
        if 2 * counted <= total:
            return _plan(*DIFERENCIADO_50, prices, counted, total, review=True)
        if 4 * counted <= 3 * total:
            return _plan(*DIFERENCIADO_20, prices, counted, total, review=True)
    return _plan(*SIN_BECA, prices, counted, total)


def reprobadas_plan(recursado_count: int, prices: Mapping[str, Any]) -> Optional[dict[str, Any]]:
    """The plan of the failed subjects retaken (none without any)."""
    if recursado_count <= 0:
        return None
    charged = min(recursado_count, REPROBADAS_CHARGED_MAX)
    return {"subjects": recursado_count, "charged": charged, **_amounts(prices[f"reprobada_{charged}"])}


def plans_for(scholarship: dict[str, Any], regular_count: int, recursado_count: int,
              semester_size: int, prices: Mapping[str, Any]) -> dict[str, Any]:
    return {"semester": semester_plan(scholarship, regular_count + recursado_count, semester_size, prices),
            "reprobadas": reprobadas_plan(recursado_count, prices)}


def charges(prices: Mapping[str, Any]) -> list[dict[str, Any]]:
    """The additional charges every student pays besides the plans."""
    result = []
    for code, concept in prices.items():
        if concept.active and concept.applies_to == "todos":
            amounts = _amounts(concept)
            result.append({"code": code, "label": LABELS[code], "amount": amounts["cuota"],
                           "cuotas": amounts["cuotas"], "total": amounts["total"]})
    return result


def computed_due(plans: dict[str, Any]) -> dict[str, Any]:
    """What SIPAD charges first when the report has no cuotas yet: cuota 1 of each plan of the choice."""
    lines = [{"label": DUE_SEMESTER.format(plan=plans["semester"]["label"]), "amount": plans["semester"]["cuota"]}]
    if plans["reprobadas"] is not None:
        lines.append({"label": DUE_REPROBADAS, "amount": plans["reprobadas"]["cuota"]})
    return {"amount": sum(line["amount"] for line in lines), "source": "computed", "lines": lines}


def first_payment(plans: dict[str, Any], extra: list[dict[str, Any]]) -> dict[str, Any]:
    """The first payment of a choice: cuota 1 of each plan plus cuota 1 of each charge in ``extra``."""
    lines = computed_due(plans)["lines"] + [{"label": c["label"], "amount": c["amount"]} for c in extra]
    return {"amount": sum(line["amount"] for line in lines), "source": "computed", "lines": lines}


def recursado_fee(count: int, prices: Mapping[str, Any]) -> dict[str, Any]:
    """What retaking ``count`` failed subjects costs in the whole period."""
    charged = min(count, REPROBADAS_CHARGED_MAX)
    one = prices["reprobada_1"]
    return {"per_subject": number(one.amount * one.cuotas), "subjects": count, "charged_subjects": charged,
            "total": _amounts(prices[f"reprobada_{charged}"])["total"] if charged else 0}


def with_prices(result: dict[str, Any], prices: Mapping[str, Any]) -> dict[str, Any]:
    """An eligibility result with the amounts of the payment period."""
    scholarship = result["scholarship"]
    return {
        **result,
        "scholarship": {**scholarship, **_amounts(prices[CONCEPT_OF_CATEGORY[scholarship["category"]]])},
        "recursado_fee": recursado_fee(len(result["recursado"]), prices),
    }
