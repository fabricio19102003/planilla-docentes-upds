"""Do the plantillas Finance subscribed a student to match what they chose? (enrollment-order S18). Pure rules."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Iterable, Mapping

from app.models.payment_concepts import PLAN_CODES
from app.services import reenrollment_plans
from app.services.payment_concepts import LABELS, number
from app.services.payment_portal_report import plantilla_key

MATCHES, DIFFERENT_PLAN, MISSING_CHARGE = "matches", "plan_distinto", "cobro_faltante"
ANNULLED = "ANULADO"


@dataclass(frozen=True)
class PlanCheck:
    result: str  # MATCHES, DIFFERENT_PLAN or MISSING_CHARGE
    missing: tuple[str, ...]  # expected concepts no plantilla brings
    unexpected: tuple[str, ...]  # plan concepts assigned that were not chosen
    unmapped: tuple[str, ...]  # live plantillas without concept
    assigned: list[dict[str, Any]]  # one entry per live plantilla, as a ticket stores it


def live(cuota: Any) -> bool:
    """A cuota still speaks for its plantilla unless it was annulled before being paid."""
    return cuota.ever_paid or cuota.estado_reportado != ANNULLED


def expected_concepts(plans: Mapping[str, Any], concepts: Mapping[str, Any]) -> list[str]:
    """The concepts of a choice: its semester plan, its reprobadas plan and every charge that applies to all."""
    codes = [reenrollment_plans.CONCEPT_OF_CATEGORY[plans["semester"]["category"]]]
    if plans.get("reprobadas"):
        codes.append(f"reprobada_{plans['reprobadas']['charged']}")
    return codes + [charge["code"] for charge in reenrollment_plans.charges(concepts)]


def describe(codes: Iterable[str], concepts: Mapping[str, Any]) -> list[dict[str, Any]]:
    """The expected concepts with their amounts, as a ticket stores them."""
    return [{"concept": code, "label": LABELS[code], "amount": number(concepts[code].amount),
             "cuotas": concepts[code].cuotas} for code in codes]


def check(expected: Iterable[str], cuotas: Iterable[Any], mapping: Mapping[str, str]) -> PlanCheck:
    """``cuotas`` are the student's of one payment period; ``mapping`` is plantilla key -> concept of that period.

    A plantilla counts when it has a ``live`` cuota. Any plan concept assigned but not chosen (two semester
    plans at once included) is a different plan; otherwise any expected concept absent is a missing charge. Other
    charges (``asignados``) are never compared.
    """
    expected = list(expected)
    plantillas: dict[str, list[Any]] = {}
    for cuota in cuotas:
        if live(cuota):
            plantillas.setdefault(plantilla_key(cuota.plantilla), []).append(cuota)
    assigned, unmapped = [], []
    for key, own in sorted(plantillas.items()):
        first = min(own, key=lambda c: (c.numero_cuota or 0, c.codigo_cuota))
        concept = mapping.get(key)
        assigned.append({"concept": concept, "plantilla": first.plantilla.strip(), "amount": number(first.monto),
                         "cuotas": len(own)})
        if concept is None:
            unmapped.append(first.plantilla.strip())
    found = {entry["concept"] for entry in assigned} - {None}
    missing = tuple(code for code in expected if code not in found)
    unexpected = tuple(sorted(code for code in found if code in PLAN_CODES and code not in expected))
    result = DIFFERENT_PLAN if unexpected else MISSING_CHARGE if missing else MATCHES
    return PlanCheck(result, missing, unexpected, tuple(unmapped), assigned)
