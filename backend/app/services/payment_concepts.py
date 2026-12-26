"""Payment concepts per payment period (enrollment-order S2). The only place with price values: the defaults a period
starts with when there is no earlier one to copy."""
from __future__ import annotations

from dataclasses import asdict, dataclass
from decimal import Decimal
from typing import Any, Optional, Union

from fastapi import HTTPException
from sqlalchemy import and_, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.payment_concepts import CHARGE_CODES, CONCEPT_CODES, MAX_CUOTAS, OTHER_CONCEPT, PaymentConcept

Period = tuple[int, int]

MIN_YEAR, MAX_YEAR, MAX_PERIOD = 2000, 2100, 9
MAX_AMOUNT = Decimal("99999999.99")
NOT_FOUND = "Concepto de pago no encontrado"
NOT_PRICED = "«Otro cobro» no tiene monto ni cuotas: se cobra lo que diga el reporte"
NOTHING_TO_CHANGE = "Indica el monto, las cuotas, si está activo o a quién se aplica"
BAD_AMOUNT = "El monto debe ser mayor que cero, con dos decimales como máximo"
BAD_CUOTAS = f"Las cuotas van de 1 a {MAX_CUOTAS}"
BAD_APPLIES_TO = "Solo los cargos adicionales pueden aplicarse a «todos» o a «asignados»; los planes no cambian"
BAD_PERIOD = f"El año va de {MIN_YEAR} a {MAX_YEAR} y el período de 1 a {MAX_PERIOD}"

LABELS = {
    "sin_beca": "Sin beca", "beca_desafio": "Beca Desafío", "beca_fundador": "Beca Fundador",
    "dif_20": "Diferenciado 20%", "dif_50": "Diferenciado 50%",
    "reprobada_1": "1 materia reprobada", "reprobada_2": "2 materias reprobadas",
    "reprobada_3": "3 materias reprobadas",
    "carnet_universitario": "Carnet universitario", "rotacion": "Rotación", OTHER_CONCEPT: "Otro cobro",
}


@dataclass(frozen=True)
class Concept:
    code: str
    amount: Decimal
    cuotas: int
    active: bool
    applies_to: str


_DEFAULTS = (  # (code, amount per cuota, cuotas, applies to)
    ("sin_beca", 1650, 5, "plan"), ("beca_desafio", 1320, 5, "plan"), ("beca_fundador", 825, 5, "plan"),
    ("dif_20", 1320, 5, "plan"), ("dif_50", 825, 5, "plan"), ("reprobada_1", 240, 5, "plan"),
    ("reprobada_2", 480, 5, "plan"), ("reprobada_3", 720, 5, "plan"), ("carnet_universitario", 250, 1, "todos"),
    ("rotacion", 400, 1, "asignados"), (OTHER_CONCEPT, 0, 1, "asignados"),
)


def defaults() -> dict[str, Concept]:
    return {code: Concept(code, Decimal(amount), cuotas, True, applies_to)
            for code, amount, cuotas, applies_to in _DEFAULTS}


def number(value: Decimal) -> Union[int, float]:
    """An amount as the payloads carry it: whole bolivianos as an integer."""
    return int(value) if value == int(value) else float(value)


def payload(concept: Concept) -> dict[str, Any]:
    return {"code": concept.code, "label": LABELS[concept.code], "amount": number(concept.amount),
            "cuotas": concept.cuotas, "total": number(concept.amount * concept.cuotas), "active": concept.active,
            "applies_to": concept.applies_to}


def validate_period(year: int, period: int) -> Period:
    if not (MIN_YEAR <= year <= MAX_YEAR and 1 <= period <= MAX_PERIOD):
        raise HTTPException(status_code=422, detail=BAD_PERIOD)
    return year, period


def _concept(row: Any) -> Concept:
    return Concept(row.code, row.amount, row.cuotas, row.active, row.applies_to)


def _rows(db: Session, period: Period) -> list[PaymentConcept]:
    return db.query(PaymentConcept).filter(
        PaymentConcept.payment_year == period[0], PaymentConcept.payment_period == period[1]).all()


def _latest(db: Session, before: Optional[Period] = None) -> list[PaymentConcept]:
    """The concepts of the latest stored period (earlier than ``before`` when given)."""
    query = db.query(PaymentConcept.payment_year, PaymentConcept.payment_period)
    if before is not None:
        query = query.filter(or_(
            PaymentConcept.payment_year < before[0],
            and_(PaymentConcept.payment_year == before[0], PaymentConcept.payment_period < before[1])))
    found = query.order_by(PaymentConcept.payment_year.desc(), PaymentConcept.payment_period.desc()).first()
    return _rows(db, (found[0], found[1])) if found else []


def _ordered(rows: list) -> dict[str, Concept]:
    order = {code: position for position, code in enumerate(CONCEPT_CODES)}
    return {row.code: _concept(row) for row in sorted(rows, key=lambda row: order[row.code])}


def _inherited(db: Session, period: Period) -> dict[str, Concept]:
    """What a period not stored yet starts with: the latest earlier one, else the defaults."""
    return _ordered(_latest(db, before=period)) or defaults()


def read(db: Session, period: Period) -> dict[str, Concept]:
    """The concepts of a period without storing it: a period is only stored when a window uses it or someone edits
    it, so that it still follows later changes of the earlier one."""
    return _ordered(_rows(db, period)) or _inherited(db, period)


def for_period(db: Optional[Session], period: Optional[Period]) -> dict[str, Concept]:
    """The concepts of a period, stored the first time it is needed: a copy of the latest earlier period, else the
    defaults. Without a period, those of the latest stored one; without a session, the defaults. Flushes only."""
    if db is None:
        return defaults()
    if period is None:
        return {row.code: _concept(row) for row in _latest(db)} or defaults()
    rows = _rows(db, period)
    if not rows:
        source = _inherited(db, period)
        try:
            with db.begin_nested():
                db.add_all(PaymentConcept(payment_year=period[0], payment_period=period[1], **asdict(concept))
                           for concept in source.values())
        except IntegrityError:  # another request stored the same period meanwhile
            pass
        rows = _rows(db, period)
    return _ordered(rows)


def update(db: Session, period: Period, code: str, amount: Optional[Decimal] = None, cuotas: Optional[int] = None,
           active: Optional[bool] = None, applies_to: Optional[str] = None) -> Concept:
    if code not in CONCEPT_CODES:
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    if code == OTHER_CONCEPT:
        raise HTTPException(status_code=422, detail=NOT_PRICED)
    if amount is None and cuotas is None and active is None and applies_to is None:
        raise HTTPException(status_code=422, detail=NOTHING_TO_CHANGE)
    if amount is not None and not (amount.is_finite() and 0 < amount <= MAX_AMOUNT
                                   and amount.as_tuple().exponent >= -2):
        raise HTTPException(status_code=422, detail=BAD_AMOUNT)
    if cuotas is not None and not 1 <= cuotas <= MAX_CUOTAS:
        raise HTTPException(status_code=422, detail=BAD_CUOTAS)
    if applies_to is not None and (code not in CHARGE_CODES or applies_to not in ("todos", "asignados")):
        raise HTTPException(status_code=422, detail=BAD_APPLIES_TO)
    for_period(db, period)
    row = db.query(PaymentConcept).filter(
        PaymentConcept.payment_year == period[0], PaymentConcept.payment_period == period[1],
        PaymentConcept.code == code).with_for_update().populate_existing().one()
    changes = {"amount": amount, "cuotas": cuotas, "active": active, "applies_to": applies_to}
    for field, value in changes.items():
        if value is not None:
            setattr(row, field, value)
    db.flush()
    return _concept(row)
