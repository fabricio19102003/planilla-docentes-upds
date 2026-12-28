"""The situation of a waiting re-enrollment choice (enrollment-order S16, S18, S26, S27, S29, S32, S33). Pure: no
database, no clock.

The only answer to what the choice owes, whether Registro has to look at its payments and whether it is complete. The
screen, the notices, the waiting list, the seat term, sending and releasing all read it.

The lines of the choice are always there, with the report's amount once Finance charged them, plus what the report also
demands: «Cuota 1» of the other live plantillas and overdue cuotas of earlier periods. A semester plan that was not
chosen is not asked for while it is a matter for the plan check; once Registro accepted it (``Accepted``), it is. The
amount of the report wins also when it is 0: that charge is settled (S40). Plantillas mapped to «Otro cobro» are not
part of the enrollment: their money is not money of the choice and never stops anything (S41).
"""
from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import date
from typing import Any, Iterable, Mapping, Optional

from app.models.payment_concepts import OTHER_CONCEPT, PLAN_CODES
from app.services import reenrollment_payments
from app.services.payment_concepts import LABELS, number
from app.services.payment_plan_check import ANNULLED, NOTHING_ACCEPTED, Accepted, family, live
from app.services.payment_portal_report import plantilla_key
from app.services.reenrollment_plans import CONCEPT_OF_CATEGORY, DUE_REPROBADAS, DUE_SEMESTER

PENDING, PAID = "pending", "paid"
CHOICE, REPORT = "choice", "report"
# Why Registro has to look at the payments: a financial ticket, or money the mapping cannot place.
BY_TICKET, BY_MAPPING = "ticket", "mapeo"
ONE_OVERDUE = "1 cuota vencida de {plantilla} ({term})"
MANY_OVERDUE = "{count} cuotas vencidas de {plantilla} ({term})"

ChoiceLine = tuple[str, str, Any]  # concept code, label, amount of the period
Period = tuple[int, int]


@dataclass(frozen=True)
class Line:
    label: str
    amount: float
    state: str
    source: str


@dataclass(frozen=True)
class ToPay:
    """``to_pay`` as the payloads carry it; ``amount`` is what is still owed."""

    amount: float
    lines: list[dict[str, Any]]
    complete: bool


@dataclass(frozen=True)
class Situation:
    lines: tuple[Line, ...]
    wrong_money: bool  # money on a plan that was not chosen: it needs its ticket
    unplaced_money: bool  # money in a plantilla without a concept while something of the choice is missing

    @property
    def complete(self) -> bool:
        """Everything needed is paid and nothing has to be looked at."""
        return (not self.wrong_money and not self.unplaced_money and bool(self.lines)
                and all(line.state == PAID for line in self.lines))

    def payload(self) -> dict[str, Any]:
        lines = [{"label": line.label, "amount": line.amount, "state": line.state, "source": line.source}
                 for line in self.lines]
        owed = sum(line.amount for line in self.lines if line.state == PENDING)
        return asdict(ToPay(number_of(owed), lines, self.complete))

    def missing(self) -> list[str]:
        return list(dict.fromkeys(line.label for line in self.lines if line.state == PENDING))


def under_review(ticket_open: bool, situation: Optional[Situation], remapped: bool = False) -> Optional[str]:
    """Why Registro is looking at the payments of a waiting choice, or None. The one answer behind «No pagues
    todavía», a null ``to_pay`` and the stopped term (S33). ``remapped``: a change of the mapping left something that
    differs and the next cut has not looked at it yet (S42)."""
    if ticket_open or (situation is not None and situation.wrong_money):
        return BY_TICKET
    return BY_MAPPING if remapped or (situation is not None and situation.unplaced_money) else None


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


def money_of_choice(cuotas: Iterable[Any], mapping: Mapping[str, str]) -> list[Any]:
    """The cuotas whose payment is money of a choice: all but those outside the enrollment (S41)."""
    return [c for c in cuotas if mapping.get(plantilla_key(c.plantilla)) != OTHER_CONCEPT]


def other_money(cuotas: Iterable[Any], mapping: Mapping[str, str]) -> list[Any]:
    """The cuotas of the plantillas mapped to «Otro cobro»."""
    return [c for c in cuotas if mapping.get(plantilla_key(c.plantilla)) == OTHER_CONCEPT]


def clean(period: Period, cuotas: Iterable[Any], ticketed: bool) -> bool:
    """Whether the system may release the seat by itself (S48, S55): no financial ticket ever and no payment of the
    period on any plantilla, «Otro cobro» ones included. ``cuotas``: all the student's, refused payments included;
    those of intensive courses are not among them."""
    return not ticketed and not any(c.ever_paid and (c.anio, c.periodo) == period for c in cuotas)


def counted(period: Period, cuotas: Iterable[Any], mapping: Mapping[str, str], chosen: Iterable[str]) -> list[Any]:
    """The student's cuotas that still say something about the choice of ``chosen`` concepts: a payment on a plan that
    was not chosen stops counting once Finance annulled its whole plantilla and charged the chosen plan instead
    (S33)."""
    cuotas = list(cuotas)
    wanted = {code for code in chosen if code in PLAN_CODES}
    standing: set[str] = set()
    seen: set[str] = set()
    for cuota in cuotas:
        if (cuota.anio, cuota.periodo) == period:
            seen.add(plantilla_key(cuota.plantilla))
            if cuota.estado_reportado != ANNULLED:
                standing.add(plantilla_key(cuota.plantilla))
    charged = {mapping.get(key) for key in standing}

    def replaced(code: str) -> bool:
        """The chosen plans that take the place of ``code`` (its family's, else all of them) are charged."""
        instead = {w for w in wanted if family(w) == family(code)} or wanted
        return bool(instead) and instead <= charged

    superseded = {key for key in seen - standing
                  if mapping.get(key) in PLAN_CODES and mapping[key] not in wanted and replaced(mapping[key])}
    return [c for c in cuotas
            if (c.anio, c.periodo) != period or plantilla_key(c.plantilla) not in superseded]


def _concept_label(code: str) -> str:
    if code.startswith("reprobada"):
        return DUE_REPROBADAS
    return DUE_SEMESTER.format(plan=LABELS[code]) if code in PLAN_CODES else LABELS[code]


def _first(cuotas: list[Any]) -> Any:
    return min(cuotas, key=lambda c: (c.numero_cuota != 1, c.numero_cuota, c.codigo_cuota))


def _term(year: int, term: int) -> str:
    return f"{'I' if term == 1 else 'II'}/{year}" if term in (1, 2) else f"{year}/{term}"


def _overdue(period: Period, cuotas: Iterable[Any]) -> list[Line]:
    owed: dict[tuple[int, int, str], list[Any]] = {}
    for c in cuotas:
        if (c.anio is not None and (c.anio, c.periodo) < period and c.estado_reportado == "VENCIDO"
                and not reenrollment_payments.settled(c)):
            owed.setdefault((c.anio, c.periodo, c.plantilla.strip()), []).append(c)
    return [
        Line((ONE_OVERDUE if len(own) == 1 else MANY_OVERDUE).format(
            count=len(own), plantilla=name, term=_term(year, term)),
            number(sum(c.monto for c in own)), PENDING, REPORT)
        for (year, term, name), own in sorted(owed.items())
    ]


def situation(period: Period, cuotas: Iterable[Any], mapping: Mapping[str, str], choice: list[ChoiceLine], *,
              accepted: Accepted = NOTHING_ACCEPTED, last_day: Optional[date] = None) -> Situation:
    """``cuotas`` are the ones that count (``counted``, without the payments Registro refused), ``mapping`` is
    plantilla key -> concept of the period. ``accepted``: what Registro accepted about this choice (S38).
    ``last_day`` counts only the payments made by then."""
    cuotas = list(cuotas)
    plantillas: dict[str, list[Any]] = {}
    for c in cuotas:
        if (c.anio, c.periodo) == period and live(c):
            plantillas.setdefault(plantilla_key(c.plantilla), []).append(c)

    def money(key: str) -> bool:
        # A payment the report does not date is not taken as late: nothing is released on a doubt.
        return any(c.numero_cuota == 1 and c.ever_paid
                   and (last_day is None or c.fecha_pago is None or reenrollment_payments.paid_by(c, last_day))
                   for c in plantillas[key])

    def paid(key: str) -> bool:
        free = any(c.numero_cuota == 1 and not c.monto and reenrollment_payments.settled(c) for c in plantillas[key])
        return free or money(key)

    chosen = {code for code, _label, _amount in choice}
    charged: dict[str, list[str]] = {code: [k for k in plantillas if mapping.get(k) == code] for code in chosen}
    beside = accepted.plans(mapping.get(k) for k in plantillas) - chosen
    for code in chosen:  # an accepted plan stands in for the chosen one no plantilla brings
        if code in PLAN_CODES and not charged[code]:
            charged[code] = [k for k in plantillas if mapping.get(k) in beside and family(mapping[k]) == family(code)]

    lines: list[Line] = []
    covered: set[str] = set()
    owed: set[str] = set()
    # A concept of the choice that the student is not charged and no plantilla of the period is mapped to: one of the
    # student's unmapped plantillas may be it.
    unplaced = any(not charged[code] and code not in mapping.values() for code in chosen)
    for code, label, amount in choice:
        keys = sorted(charged[code])
        covered.update(keys)
        by_concept: dict[str, list[str]] = {}
        for key in keys:  # two accepted plans may stand in for the chosen one: one line each
            by_concept.setdefault(mapping[key], []).append(key)
        for concept, own in sorted(by_concept.items()) or [(code, [])]:
            unpaid = [k for k in own if not paid(k)]
            firsts = [_first(plantillas[k]) for k in (unpaid or own)]
            reported = sum(c.monto for c in firsts)
            # The report's amount wins, a «Cuota 1» of 0 Bs included.
            known = bool(firsts) and (bool(reported) or all(c.numero_cuota == 1 for c in firsts))
            state = PAID if own and not unpaid else PENDING
            if state == PENDING:
                owed.add(code)
            # The line names the plan that is charged: an accepted one may stand in for the chosen one (S47).
            name = label if concept == code else _concept_label(concept)
            lines.append(Line(name, number(reported) if known else amount, state, CHOICE))
    choice_paid = not owed
    other_plans = [k for k in plantillas
                   if k not in covered and mapping.get(k) in PLAN_CODES and mapping[k] not in beside]

    for key in sorted(plantillas):
        code = mapping.get(key)
        if key in covered or key in other_plans or (code is None and unplaced):
            continue
        first = _first(plantillas[key])
        if not first.monto:  # exonerated: nothing to pay
            continue
        named = code is not None and code != OTHER_CONCEPT
        lines.append(Line(_concept_label(code) if named else first.plantilla.strip(), number(first.monto),
                          PAID if paid(key) else PENDING, REPORT))
    return Situation(
        lines=tuple(lines + _overdue(period, cuotas)),
        wrong_money=bool(other_plans) and (choice_paid or any(map(money, other_plans))),
        # Money that cannot be placed always stops the term, whatever Registro accepted (S43).
        unplaced_money=bool(owed) and any(mapping.get(k) is None and money(k) for k in plantillas),
    )
