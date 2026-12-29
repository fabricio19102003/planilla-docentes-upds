"""Which concept each plantilla of the portal charges, per payment period (enrollment-order S3)."""
from __future__ import annotations

import re
from typing import Any, Iterable, Optional

from fastapi import HTTPException
from sqlalchemy import func, literal
from sqlalchemy.orm import Session

from app.models.intensive_courses import IntensiveCourse
from app.models.payment_concepts import CONCEPT_CODES, OTHER_CONCEPT, PaymentPlantillaMapping
from app.models.payment_portal import PaymentPortalInstallment
from app.models.user import User
from app.services import payment_concepts
from app.services.payment_concepts import Period
from app.services.payment_portal_report import MAX_LENGTH, plantilla_key

BAD_PLANTILLA = f"La plantilla debe tener entre 1 y {MAX_LENGTH} caracteres"
BAD_CONCEPT = "Concepto de pago desconocido"
INTENSIVE = "La plantilla es de un curso intensivo: no necesita concepto"

_SUGGESTIONS = (  # (pattern over the normalized name, concept)
    (r"sin beca", "sin_beca"), (r"desafio", "beca_desafio"), (r"fundador", "beca_fundador"),
    (r"\b20\b.*\b(off|dif)", "dif_20"), (r"\b50\b.*\b(off|dif)", "dif_50"),
    (r"reprobada\s*1\b", "reprobada_1"), (r"reprobada\s*2\b", "reprobada_2"), (r"reprobada\s*3\b", "reprobada_3"),
    (r"rotaci|rot\b", "rotacion"), (r"carnet", "carnet_universitario"),
    (r"seguro", OTHER_CONCEPT),
)


def suggest(plantilla: str) -> Optional[str]:
    """The concept the name points at; none when it points at none or at several. Never stored by itself."""
    name = plantilla_key(plantilla)
    found = [concept for pattern, concept in _SUGGESTIONS if re.search(pattern, name)]
    return found[0] if len(found) == 1 else None


def concept_of(db: Session, period: Period, plantilla: str) -> Optional[str]:
    """The concept the plantilla has in the period, if any."""
    return db.query(PaymentPlantillaMapping.concept_code).filter(
        PaymentPlantillaMapping.payment_year == period[0], PaymentPlantillaMapping.payment_period == period[1],
        PaymentPlantillaMapping.plantilla_key == plantilla_key(plantilla)).scalar()


def intensive_keys(db: Session) -> set[str]:
    """Keys of the plantillas that charge an intensive course."""
    return {plantilla_key(name) for (name,) in db.query(IntensiveCourse.payment_plantilla)
            .filter(IntensiveCourse.payment_plantilla.isnot(None)).distinct()}


def keys_left_out(db: Session, period: Optional[Period]) -> tuple[set[str], set[str]]:
    """``intensive_keys`` and the keys mapped to «Otro cobro» in the period (S41), in one statement."""
    query = db.query(literal(True), IntensiveCourse.payment_plantilla).filter(
        IntensiveCourse.payment_plantilla.isnot(None))
    if period is not None:
        query = query.union_all(db.query(literal(False), PaymentPlantillaMapping.plantilla).filter(
            PaymentPlantillaMapping.payment_year == period[0], PaymentPlantillaMapping.payment_period == period[1],
            PaymentPlantillaMapping.concept_code == OTHER_CONCEPT))
    intensive: set[str] = set()
    other: set[str] = set()
    for of_course, name in query:
        (intensive if of_course else other).add(plantilla_key(name))
    return intensive, other


def mapping_of(db: Session, key: str) -> Optional[PaymentPlantillaMapping]:
    """The latest period in which the plantilla of this key is mapped to a concept, if any."""
    return db.query(PaymentPlantillaMapping).filter(PaymentPlantillaMapping.plantilla_key == key).order_by(
        PaymentPlantillaMapping.payment_year.desc(), PaymentPlantillaMapping.payment_period.desc()).first()


def mappings(db: Session, periods: Iterable[Period]) -> dict[Period, dict[str, PaymentPlantillaMapping]]:
    """Plantilla key -> mapping of each period, in one query."""
    result: dict[Period, dict[str, PaymentPlantillaMapping]] = {period: {} for period in periods}
    for row in db.query(PaymentPlantillaMapping).filter(
        PaymentPlantillaMapping.payment_year.in_({year for year, _ in result})
    ):
        period = (row.payment_year, row.payment_period)
        if period in result:
            result[period][row.plantilla_key] = row
    return result


def _item(plantilla: str, rows: int, concept: Optional[str], intensive: set[str]) -> dict[str, Any]:
    return {"plantilla": plantilla, "rows": rows, "concept": concept, "suggestion": suggest(plantilla),
            "intensive": plantilla_key(plantilla) in intensive}


def listing(db: Session, period: Period) -> list[dict[str, Any]]:
    """Every plantilla with rows in the period, plus the mapped ones that have none yet."""
    seen: dict[str, list[Any]] = {}
    for name, count in db.query(PaymentPortalInstallment.plantilla, func.count()).filter(
        PaymentPortalInstallment.anio == period[0], PaymentPortalInstallment.periodo == period[1]
    ).group_by(PaymentPortalInstallment.plantilla).order_by(PaymentPortalInstallment.plantilla):
        entry = seen.setdefault(plantilla_key(name), [name.strip(), 0])
        entry[1] += count
    concepts: dict[str, str] = {}
    for row in db.query(PaymentPlantillaMapping).filter(
        PaymentPlantillaMapping.payment_year == period[0], PaymentPlantillaMapping.payment_period == period[1]
    ):
        concepts[row.plantilla_key] = row.concept_code
        seen.setdefault(row.plantilla_key, [row.plantilla, 0])
    intensive = intensive_keys(db)
    return [_item(name, rows, concepts.get(key), intensive) for key, (name, rows) in sorted(seen.items())]


def save(db: Session, period: Period, plantilla: str, concept: Optional[str], actor: User) -> dict[str, Any]:
    """Map a plantilla to a concept, or remove its mapping with ``None``. Flushes only."""
    name = " ".join(plantilla.split())
    key = plantilla_key(name)
    if not key or len(name) > MAX_LENGTH or len(key) > MAX_LENGTH:
        raise HTTPException(status_code=422, detail=BAD_PLANTILLA)
    if concept is not None and concept not in CONCEPT_CODES:
        raise HTTPException(status_code=422, detail=BAD_CONCEPT)
    intensive = intensive_keys(db)
    if concept is not None and key in intensive:
        raise HTTPException(status_code=409, detail=INTENSIVE)
    row = db.query(PaymentPlantillaMapping).filter(
        PaymentPlantillaMapping.payment_year == period[0], PaymentPlantillaMapping.payment_period == period[1],
        PaymentPlantillaMapping.plantilla_key == key).with_for_update().one_or_none()
    if concept is None:
        if row is not None:
            db.delete(row)
    else:
        payment_concepts.for_period(db, period)  # the mapping points at a stored concept
        if row is None:
            row = PaymentPlantillaMapping(payment_year=period[0], payment_period=period[1], plantilla_key=key)
            db.add(row)
        row.plantilla, row.concept_code, row.updated_by = name, concept, actor.id
    db.flush()
    return next((item for item in listing(db, period) if plantilla_key(item["plantilla"]) == key),
                _item(name, 0, None, intensive))
