"""Subject categories of the Medicina plan 510-01 (troncal / complementaria) and the intensive-course limit they feed.

The bundled list comes from the faculty's «Troncales y Complementarias» document; administrators edit it afterwards
from Gestión académica. ``fill_missing`` only classifies subjects that have no category yet, so it never overwrites an
administrator's choice (the migration and the tests share it).
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Optional, Sequence

import sqlalchemy as sa
from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.engine import Connection
from sqlalchemy.orm import Session

from app.models.intensive_courses import IntensiveCourse, IntensiveEnrollment

TRONCAL = "troncal"
COMPLEMENTARIA = "complementaria"
CATEGORIES = (TRONCAL, COMPLEMENTARIA)
MAX_COMPLEMENTARIAS = 2
CHANGE_BLOCKED = ("No se puede cambiar la categoría de {code}: tiene {holders}. "
                  "Cámbiala cuando esas inscripciones se anulen o el curso cierre.")
CATEGORIES_PATH = Path(__file__).resolve().parents[2] / "data" / "curricula" / "medicina-510-01-categories.json"

_SUBJECTS = sa.table("academic_subjects", sa.column("code", sa.String), sa.column("category", sa.String))


def load_entries() -> list[dict[str, Any]]:
    """The bundled classification: one entry per system subject code with its category."""
    entries = json.loads(CATEGORIES_PATH.read_text(encoding="utf-8"))["subjects"]
    unknown = {entry["category"] for entry in entries} - set(CATEGORIES)
    if unknown:
        raise ValueError(f"Categoría desconocida en {CATEGORIES_PATH.name}: {sorted(unknown)}")
    return entries


def fill_missing(connection: Connection) -> int:
    """Classify the existing subjects that have no category yet; returns how many were classified."""
    changed = 0
    for entry in load_entries():
        result = connection.execute(
            sa.update(_SUBJECTS).where(_SUBJECTS.c.code == entry["code"], _SUBJECTS.c.category.is_(None))
            .values(category=entry["category"])
        )
        changed += result.rowcount
    return changed


def combination_allowed(categories: Sequence[Optional[str]]) -> bool:
    """One troncal alone, or one or two complementarias; a troncal never combines with anything else."""
    troncales = sum(1 for category in categories if category == TRONCAL)
    complementarias = sum(1 for category in categories if category == COMPLEMENTARIA)
    if troncales:
        return troncales == 1 and complementarias == 0
    return complementarias <= MAX_COMPLEMENTARIAS


def refuse_change_while_held(db: Session, subject: Any) -> None:
    """409 when students hold the subject in an intensive course that is still running.

    Their combination was checked against the current category, so changing it (to the other one or to none) would
    leave enrollments that break the rule. Annulled enrollments and closed or cancelled courses do not hold it.
    The open courses of the subject are locked first: an enrollment in flight holds its course row until it commits,
    so the change waits for it and then counts it.
    """
    (db.query(IntensiveCourse.id)
       .filter(IntensiveCourse.subject_id == subject.id, IntensiveCourse.status == "open")
       .order_by(IntensiveCourse.id).with_for_update().all())
    rows = (
        db.query(IntensiveCourse.term_code, func.count(IntensiveEnrollment.id))
        .join(IntensiveEnrollment, IntensiveEnrollment.course_id == IntensiveCourse.id)
        .filter(IntensiveCourse.subject_id == subject.id, IntensiveCourse.status == "open",
                IntensiveEnrollment.status != "anulada")
        .group_by(IntensiveCourse.term_code).order_by(IntensiveCourse.term_code.desc()).all()
    )
    if not rows:
        return
    holders = " y ".join(f"{count} {'inscripción activa' if count == 1 else 'inscripciones activas'} en {term}"
                         for term, count in rows)
    raise HTTPException(status_code=409, detail=CHANGE_BLOCKED.format(code=subject.code, holders=holders))
