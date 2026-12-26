"""Do the plantillas Finance subscribed a student to match what they chose? (enrollment-order S18). Pure rules."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Iterable, Mapping, Optional

from app.models.payment_concepts import PLAN_CODES, REPROBADA_CODES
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


def family(code: str) -> str:
    """The semester plans replace each other, and so do the reprobadas ones."""
    if code in REPROBADA_CODES:
        return "reprobada"
    return "semester" if code in PLAN_CODES else code


def chosen_plans(expected: Iterable[str]) -> list[str]:
    """What the student chose: the plans. The other charges of a choice are not theirs to change."""
    return sorted(code for code in expected if code in PLAN_CODES)


def difference(expected: Iterable[str], assigned: Iterable[Mapping[str, Any]]) -> dict[str, Any]:
    """What Registro accepts when it closes a plan ticket (enrollment-order S38): the expected concepts nobody
    charges, and each plan charged that was not chosen with the chosen one it stands in for (none when the chosen one
    is charged beside it). ``expected`` and ``assigned`` are the ticket's concepts and plantillas."""
    expected = list(expected)
    found = {entry["concept"] for entry in assigned} - {None}
    missing = sorted(code for code in expected if code not in found)
    plans = sorted(code for code in found if code in PLAN_CODES and code not in expected)
    return {"chosen": chosen_plans(expected), "missing": missing,
            "plans": [[plan, next((code for code in missing if family(code) == family(plan)), None)] for plan in plans]}


@dataclass(frozen=True)
class Accepted:
    """Everything Registro accepted about one choice. It never goes away by new charges of other concepts, partial
    cuts or price changes; another plan, or a change of the choice, is a new difference. A plan accepted in place of
    the chosen one covers it only while it is charged (S44)."""

    missing: frozenset = frozenset()
    stand_ins: frozenset = frozenset()  # (plan, the chosen concept it replaces or None)

    @classmethod
    def of(cls, differences: Iterable[Mapping[str, Any]], expected: Iterable[str]) -> "Accepted":
        """The differences accepted about this same choice of plans."""
        chosen = chosen_plans(expected)
        own = [d for d in differences if d["chosen"] == chosen]
        # ``missing``: what some difference accepted as not charged with nothing standing in for it, which stays
        # whatever a replacement accepted before or after does (S44, S49).
        missing = frozenset(
            code for d in own for code in set(d["missing"]) - {instead for _plan, instead in d["plans"]})
        return cls(missing, frozenset((plan, instead) for d in own for plan, instead in d["plans"]))

    def plans(self, charged: Iterable[Optional[str]]) -> set[str]:
        """The accepted plans that were not chosen: one stands in only while the chosen one is not ``charged``."""
        charged = set(charged)
        return {plan for plan, instead in self.stand_ins if instead is None or instead not in charged}

    def covered(self, charged: Iterable[Optional[str]]) -> set[str]:
        """The concepts accepted as not charged: those nothing replaces, and a replaced one while its replacement is
        ``charged``."""
        charged = set(charged)
        return set(self.missing) | {instead for plan, instead in self.stand_ins
                                    if instead is not None and plan in charged}

    def left(self, found: PlanCheck) -> tuple[str, tuple[str, ...]]:
        """The result of a check once what is accepted is set aside, and the charges still missing."""
        charged = [entry["concept"] for entry in found.assigned]
        covered = self.covered(charged)
        missing = tuple(code for code in found.missing if code not in covered)
        beside = self.plans(charged)
        result = DIFFERENT_PLAN if set(found.unexpected) - beside else MISSING_CHARGE if missing else MATCHES
        return result, missing


NOTHING_ACCEPTED = Accepted()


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
