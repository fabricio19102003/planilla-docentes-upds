"""Prerequisites (correlatividades) of a curriculum plan, imported from a CSV or XLSX table (reenrollment-launch-readiness S10)."""
from __future__ import annotations

import csv
import hashlib
import io
import zipfile
from dataclasses import dataclass
from typing import Any, Iterable

from fastapi import HTTPException
from sqlalchemy.orm import Session, joinedload

from app.models.academic_management import AcademicSubject
from app.models.academic_records import CurriculumPlan, CurriculumPrerequisite

SUBJECT_COLUMN = "Materia"
REQUIRED_COLUMN = "Requisito"
MAX_ERRORS = 200
XLSX_MAGIC = b"PK"


class PrerequisiteFileError(Exception):
    """The file cannot be read as a table with the expected columns."""


@dataclass(frozen=True)
class Row:
    number: int  # the line in the file, the header being line 1
    subject: str
    required: str


def _cell(value: Any) -> str:
    return "" if value is None else str(value).strip()


def _csv_rows(content: bytes) -> list[list[str]]:
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = content.decode("cp1252", errors="replace")
    first_line = text.splitlines()[0] if text.strip() else ""
    delimiter = max(",;\t", key=first_line.count)
    return [[_cell(cell) for cell in row] for row in csv.reader(io.StringIO(text), delimiter=delimiter)]


def _xlsx_rows(content: bytes) -> list[list[str]]:
    from openpyxl import load_workbook

    try:
        workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    except (zipfile.BadZipFile, KeyError, ValueError, OSError) as exc:
        raise PrerequisiteFileError("No se pudo leer el archivo; usa un CSV o un XLSX") from exc
    try:
        return [[_cell(cell) for cell in row] for row in workbook.worksheets[0].iter_rows(values_only=True)]
    finally:
        workbook.close()


def read_rows(content: bytes) -> list[Row]:
    """Rows of the first sheet (XLSX) or of the CSV, with the two required columns found by their exact name."""
    table = _xlsx_rows(content) if content.startswith(XLSX_MAGIC) else _csv_rows(content)
    if not table:
        raise PrerequisiteFileError("El archivo está vacío")
    header = table[0]
    columns = {}
    for name in (SUBJECT_COLUMN, REQUIRED_COLUMN):
        if name not in header:
            raise PrerequisiteFileError(f"Al archivo le falta la columna «{name}»")
        columns[name] = header.index(name)
    rows = []
    for number, cells in enumerate(table[1:], start=2):
        if not any(cells):
            continue
        padded = cells + [""] * (len(header) - len(cells))
        rows.append(Row(number, padded[columns[SUBJECT_COLUMN]].upper(), padded[columns[REQUIRED_COLUMN]].upper()))
    if not rows:
        # Loading an empty file would silently clear the whole set of the plan.
        raise PrerequisiteFileError("El archivo no tiene filas de prerrequisitos")
    return rows


def _cycle(requires: dict[str, list[str]], subject: str, required: str) -> list[str] | None:
    """The path subject → required → … → subject when adding that pair closes a cycle, else None."""
    stack = [(required, [subject, required])]
    visited = set()
    while stack:
        code, path = stack.pop()
        if code == subject:
            return path
        if code in visited:
            continue
        visited.add(code)
        stack.extend((nxt, [*path, nxt]) for nxt in reversed(requires.get(code, [])))
    return None


def validate(db: Session, plan: CurriculumPlan, rows: Iterable[Row]) -> tuple[list[dict[str, Any]], list[tuple[int, int]]]:
    """Row errors (every row checked, first reason per row) and the (subject id, required subject id) pairs."""
    in_plan = {slot.subject_id for slot in plan.subjects if slot.subject_id is not None}
    known = {subject.code: subject for subject in db.query(AcademicSubject)}
    seen: dict[tuple[str, str], int] = {}
    requires: dict[str, list[str]] = {}
    errors: list[dict[str, Any]] = []
    pairs: list[tuple[int, int]] = []

    def refuse(row: Row, message: str) -> None:
        errors.append({"row": row.number, "message": f"Fila {row.number}: {message}"})

    for row in rows:
        if not row.subject or not row.required:
            refuse(row, "falta la materia" if not row.subject else "falta el requisito")
        elif row.subject == row.required:
            refuse(row, f"{row.subject} no puede ser requisito de sí misma")
        elif row.subject not in known:
            refuse(row, f"la materia {row.subject} no existe")
        elif row.required not in known:
            refuse(row, f"el requisito {row.required} no existe")
        elif known[row.subject].id not in in_plan:
            refuse(row, f"la materia {row.subject} no está en el plan {plan.code}")
        elif known[row.required].id not in in_plan:
            refuse(row, f"el requisito {row.required} no está en el plan {plan.code}")
        elif (row.subject, row.required) in seen:
            refuse(row, f"repite la fila {seen[(row.subject, row.required)]}")
        elif (cycle := _cycle(requires, row.subject, row.required)) is not None:
            refuse(row, f"crea un ciclo de requisitos: {' → '.join(cycle)}")
        else:
            seen[(row.subject, row.required)] = row.number
            requires.setdefault(row.subject, []).append(row.required)
            pairs.append((known[row.subject].id, known[row.required].id))
    return errors, pairs


def count(db: Session, plan: CurriculumPlan) -> int:
    return db.query(CurriculumPrerequisite).filter(CurriculumPrerequisite.plan_id == plan.id).count()


def list_for_plan(db: Session, plan: CurriculumPlan) -> list[dict[str, Any]]:
    order = {slot.subject_id: (slot.semester, slot.position) for slot in plan.subjects if slot.subject_id}
    rows = (
        db.query(CurriculumPrerequisite)
        .options(joinedload(CurriculumPrerequisite.subject), joinedload(CurriculumPrerequisite.required_subject))
        .filter(CurriculumPrerequisite.plan_id == plan.id).all()
    )
    rows.sort(key=lambda r: (order.get(r.subject_id, (99, 0)), order.get(r.required_subject_id, (99, 0))))
    return [
        {"subject_code": r.subject.code, "subject_name": r.subject.name,
         "required_code": r.required_subject.code, "required_name": r.required_subject.name}
        for r in rows
    ]


def preview(db: Session, plan: CurriculumPlan, content: bytes) -> dict[str, Any]:
    rows = read_rows(content)
    errors, pairs = validate(db, plan, rows)
    return {
        "file_sha256": hashlib.sha256(content).hexdigest(), "rows": len(rows), "valid_rows": len(pairs),
        "error_count": len(errors), "errors": errors[:MAX_ERRORS], "current": count(db, plan),
    }


def apply(db: Session, plan: CurriculumPlan, content: bytes, expected_sha256: str) -> dict[str, Any]:
    """Replace the whole set of the plan with the file's, or change nothing when any row is invalid. Flushes only."""
    if hashlib.sha256(content).hexdigest() != expected_sha256:
        raise HTTPException(status_code=409, detail="El archivo cambió desde la vista previa; vuelve a revisarlo")
    rows = read_rows(content)
    errors, pairs = validate(db, plan, rows)
    if errors:
        raise HTTPException(
            status_code=422, detail=f"El archivo tiene {len(errors)} fila(s) con errores; no se cargó nada"
        )
    removed = db.query(CurriculumPrerequisite).filter(CurriculumPrerequisite.plan_id == plan.id).delete()
    db.add_all(
        CurriculumPrerequisite(plan_id=plan.id, subject_id=subject_id, required_subject_id=required_id)
        for subject_id, required_id in pairs
    )
    db.flush()
    return {"file_sha256": expected_sha256, "count": len(pairs), "removed": removed}


def requirements(db: Session, plan: CurriculumPlan) -> dict[str, list[str]]:
    """Subject code -> codes it requires, in curriculum order (the ones the plan has none are absent)."""
    order = {slot.subject.code: (slot.semester, slot.position) for slot in plan.subjects if slot.subject}
    rows = (
        db.query(CurriculumPrerequisite)
        .options(joinedload(CurriculumPrerequisite.subject), joinedload(CurriculumPrerequisite.required_subject))
        .filter(CurriculumPrerequisite.plan_id == plan.id).all()
    )
    result: dict[str, list[str]] = {}
    for row in rows:
        result.setdefault(row.subject.code, []).append(row.required_subject.code)
    return {code: sorted(codes, key=lambda c: (order.get(c, (99, 0)), c)) for code, codes in result.items()}


def missing_message(code: str, missing: list[str]) -> str:
    return f"{code} requiere aprobar {', '.join(missing)}"
