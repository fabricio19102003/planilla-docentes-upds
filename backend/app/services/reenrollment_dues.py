"""What a re-enrollment choice has to pay, line by line (enrollment-order S29). Pure: no database, no clock.

The lines are the first payment of the choice plus what the report also demands: «Cuota 1» of the other live
plantillas and overdue cuotas of earlier periods. A semester plan that was not chosen is never asked for: it is a
matter for the plan check, and when it cannot be told apart the result is ``unclear`` and a person looks at it.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import date
from typing import Any, Iterable, Mapping, Optional

from app.models.payment_concepts import PLAN_CODES
from app.services import reenrollment_payments
from app.services.payment_concepts import LABELS, number
from app.services.payment_portal_report import plantilla_key
from app.services.reenrollment_plans import CONCEPT_OF_CATEGORY, DUE_REPROBADAS, DUE_SEMESTER

PENDING, PAID = "pending", "paid"
CHOICE, REPORT = "choice", "report"
# Names for texts that must not carry a plantilla name.
OTHER_CHARGE = "Otro cobro del reporte"
OLD_DEBT = "Cuotas vencidas de un período anterior"

ChoiceLine = tuple[str, str, Any]  # concept code, label, amount


@dataclass(frozen=True)
class Line:
    label: str
    amount: float
    state: str
    source: str
    neutral: str  # the label without any plantilla name


@dataclass(frozen=True)
class ToPay:
    """``to_pay`` as the payloads carry it; ``amount`` is what is still owed."""

    amount: float
    lines: list[dict[str, Any]]
    complete: bool


@dataclass(frozen=True)
class Due:
    lines: tuple[Line, ...]
    complete: bool  # everything needed is paid
    unclear: bool  # money or plantillas that do not fit the choice: a person has to look

    def payload(self) -> dict[str, Any]:
        lines = [{"label": line.label, "amount": line.amount, "state": line.state, "source": line.source}
                 for line in self.lines]
        owed = sum(line.amount for line in self.lines if line.state == PENDING)
        return asdict(ToPay(number_of(owed), lines, self.complete))

    def missing(self) -> list[str]:
        return list(dict.fromkeys(line.neutral for line in self.lines if line.state == PENDING))


def number_of(value: float) -> Any:
    value = round(value, 2)
    return int(value) if value == int(value) else value


def choice_lines(plans: Mapping[str, Any], charges: Iterable[Mapping[str, Any]]) -> list[ChoiceLine]:
    semester, reprobadas = plans["semester"], plans.get("reprobadas")
    lines = [(CONCEPT_OF_CATEGORY[semester["category"]], DUE_SEMESTER.format(plan=semester["label"]),
              semester["cuota"])]
    if reprobadas:
        lines.append((f"reprobada_{reprobadas['charged']}", DUE_REPROBADAS, reprobadas["cuota"]))
    return lines + [(charge["code"], charge["label"], charge["amount"]) for charge in charges]


def _concept_label(code: str) -> str:
    if code.startswith("reprobada"):
        return DUE_REPROBADAS
    return DUE_SEMESTER.format(plan=LABELS[code]) if code in PLAN_CODES else LABELS[code]


def _overdue(period: tuple[int, int], cuotas: Iterable[Any]) -> list[Line]:
    owed: dict[tuple[int, int, str], list[Any]] = {}
    for c in cuotas:
        if c.anio is not None and (c.anio, c.periodo) < period and c.estado_reportado == "VENCIDO" and not c.ever_paid:
            owed.setdefault((c.anio, c.periodo, c.plantilla.strip()), []).append(c)
    return [
        Line(reenrollment_payments.OVERDUE.format(count=len(own), plantilla=name, year=year, number=term),
             number(sum(c.monto for c in own)), PENDING, REPORT, OLD_DEBT)
        for (year, term, name), own in sorted(owed.items())
    ]


def to_pay(period: tuple[int, int], cuotas: Iterable[Any], mapping: Mapping[str, str], choice: list[ChoiceLine], *,
           accepted: bool = False, last_day: Optional[date] = None) -> Due:
    """``cuotas`` are the student's, ``mapping`` is plantilla key -> concept of the period. ``accepted``: Registro
    accepted the plantillas the report assigns, so they replace the choice. ``last_day`` counts only the payments made
    by then."""
    cuotas = list(cuotas)
    live: dict[str, list[Any]] = {}
    for c in cuotas:
        if (c.anio, c.periodo) == period and (c.ever_paid or c.estado_reportado != "ANULADO"):
            live.setdefault(plantilla_key(c.plantilla), []).append(c)

    def paid(key: str) -> bool:
        return any(c.numero_cuota == 1 and c.ever_paid
                   and (last_day is None or c.fecha_pago is None or reenrollment_payments.paid_by(c, last_day))
                   for c in live[key])

    lines: list[Line] = []
    covered: set[str] = set()
    unfound = False  # a concept of the choice no plantilla of the student brings
    for code, label, amount in [] if accepted else choice:
        keys = [key for key in live if mapping.get(key) == code]
        covered.update(keys)
        unfound = unfound or not keys
        lines.append(Line(label, amount, PAID if keys and all(map(paid, keys)) else PENDING, CHOICE, label))
    choice_paid = all(line.state == PAID for line in lines)
    other_plans = [] if accepted else [k for k in live if k not in covered and mapping.get(k) in PLAN_CODES]
    unclear = not accepted and (
        (not choice_paid and any(mapping.get(k) is None and paid(k) for k in live))
        or bool(other_plans) and (choice_paid or any(map(paid, other_plans))))

    for key in sorted(live):
        code = mapping.get(key)
        # An unmapped plantilla may be one of the choice's concepts: it is only added when none is missing.
        if key in covered or key in other_plans or (code is None and unfound):
            continue
        first = min(live[key], key=lambda c: (c.numero_cuota != 1, c.numero_cuota, c.codigo_cuota))
        name = first.plantilla.strip()
        lines.append(Line(_concept_label(code) if code else name, number(first.monto),
                          PAID if paid(key) else PENDING, REPORT, _concept_label(code) if code else OTHER_CHARGE))
    lines += _overdue(period, cuotas)
    complete = not unclear and bool(live) and all(line.state == PAID for line in lines)
    return Due(tuple(lines), complete, unclear)
