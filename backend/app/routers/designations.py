from __future__ import annotations

import importlib.util
import json
import logging
import tempfile
import unicodedata
from pathlib import Path

import openpyxl
from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User
from app.schemas.designation import (
    DesignationImportApplyResponse,
    DesignationImportPreviewResponse,
)
from app.services.designation_import_service import (
    DesignationImportError,
    DesignationImportPlan,
    DesignationImportService,
)
from app.services.activity_logger import log_activity
from app.utils.auth import require_admin
from app.utils.schedule_text import parse_schedule_text

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/uploads", tags=["uploads"])
MAX_DESIGNATION_UPLOAD_BYTES = 10 * 1024 * 1024


def _load_normalizer_module():
    script_path = Path(__file__).resolve().parents[3] / "normalizar_horarios.py"
    spec = importlib.util.spec_from_file_location("normalizar_horarios", script_path)
    if spec is None or spec.loader is None:
        raise RuntimeError("No se pudo cargar normalizar_horarios.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


THEORY_SHEET = "DOCENTES TEORICOS"
PRACTICE_SHEET = "DOCENTES ASISTENCIALES"
# Folded header -> row key. The theory teacher column has no header in the official
# workbook (column B), so it is read by position when «DOCENTE» is missing.
THEORY_COLUMNS = {
    "materias": "materia",
    "semestre": "semestre",
    "grupo": "grupo",
    "horario": "horario_raw",
    "carga horaria": "carga_semestral",
    "mes": "carga_mensual",
    "semana": "carga_semanal_ex",
}
THEORY_REQUIRED = ("materias", "semestre", "grupo", "horario")
PRACTICE_COLUMNS = {
    "docente": "docente",
    "materias": "materia",
    "semestre": "semestre",
    "grupo": "grupo",
    "horario": "horario_raw",
    "carga horaria": "carga_semestral",
}
PRACTICE_REQUIRED = tuple(PRACTICE_COLUMNS)
NAME_COLUMN_POSITION = 1
# The official workbook derives «MES» and «SEMANA» from «CARGA HORARIA» (140 -> 28 -> 7);
# the practice sheet has no such columns, so they are derived the same way (60 -> 12 -> 3).
SEMESTER_MONTHS = 5
SEMESTER_WEEKS = 20


def _or_share(value: object, semester_hours: object, parts: int) -> object:
    """The sheet's own value, else the semester load split like the theory sheet does."""
    if value not in (None, ""):
        return value
    try:
        total = float(semester_hours)
    except (TypeError, ValueError):
        return value
    share = total / parts
    return int(share) if share.is_integer() else round(share, 2)


def _fold_header(value: object) -> str:
    text = unicodedata.normalize("NFKD", str(value or "").strip().casefold())
    return " ".join("".join(char for char in text if not unicodedata.combining(char)).split())


def _safe_int(value: object) -> int | None:
    if value is None:
        return None
    try:
        return int(float(str(value)))
    except (ValueError, TypeError):
        return None


def _sheet_rows(
    values: list[tuple],
    sheet: str,
    columns: dict[str, str],
    required: tuple[str, ...],
    *,
    name_by_position: bool,
) -> tuple[list[dict], list[str]] | None:
    """Designation rows of one sheet, found by header name (tolerant to case, accents and spaces).

    ``None`` when the sheet has no header row at all, so the caller can fall back.
    """
    header_index = next((
        index for index, row in enumerate(values[:10])
        if {"materias", "horario"} <= {_fold_header(cell) for cell in row}
    ), None)
    if header_index is None:
        return None
    found: dict[str, int] = {}
    for position, cell in enumerate(values[header_index]):
        found.setdefault(_fold_header(cell), position)
    missing = [name.upper() for name in required if name not in found]
    if missing:
        return [], [f"La hoja {sheet} no tiene la columna {', '.join(missing)}."]
    name_position = found.get("docente", NAME_COLUMN_POSITION if name_by_position else None)

    def cell(row: tuple, position: int | None) -> object:
        return row[position] if position is not None and position < len(row) else None

    rows = []
    for index, row in enumerate(values[header_index + 1:], start=header_index + 2):
        used = [cell(row, found[name]) for name in columns if name in found] + [cell(row, name_position)]
        if all(item is None for item in used):
            continue
        entry: dict = {
            "fila": index if sheet == THEORY_SHEET else f"{index} de {sheet}",
            "carga_semestral": None, "carga_mensual": None, "carga_semanal_ex": None,
            "is_practice_sheet": sheet == PRACTICE_SHEET,
        }
        docente = cell(row, name_position)
        entry["docente"] = str(docente).strip() if docente else None
        for name, key in columns.items():
            raw = cell(row, found.get(name))
            if key in {"carga_semestral", "carga_mensual", "carga_semanal_ex"}:
                entry[key] = _safe_int(raw)
            else:
                entry[key] = str(raw).strip() if raw else None
        rows.append(entry)
    return rows, []


def _read_designation_rows(excel_path: Path, module) -> tuple[list[dict], list[str]]:
    """Rows of DOCENTES TEORICOS and DOCENTES ASISTENCIALES, each read from its own sheet.

    A workbook without those names (one sheet, the active one) keeps the legacy reader.
    """
    workbook = openpyxl.load_workbook(excel_path, read_only=True, data_only=True)
    try:
        names = list(workbook.sheetnames)
        active = workbook.active.title if workbook.active is not None else None
        theory_name = THEORY_SHEET if THEORY_SHEET in names else (
            None if active == PRACTICE_SHEET else active
        )
        theory_values = list(workbook[theory_name].iter_rows(values_only=True)) if theory_name else None
        practice_values = (
            list(workbook[PRACTICE_SHEET].iter_rows(values_only=True)) if PRACTICE_SHEET in names else None
        )
    finally:
        workbook.close()

    rows: list[dict] = []
    errors: list[str] = []
    if theory_values is not None:
        parsed = _sheet_rows(
            theory_values, THEORY_SHEET, THEORY_COLUMNS, THEORY_REQUIRED, name_by_position=True,
        )
        if parsed is None:
            if theory_name == THEORY_SHEET:
                errors.append(f"La hoja {THEORY_SHEET} no tiene los encabezados MATERIAS y HORARIO.")
            else:
                rows.extend(module.leer_excel(str(excel_path)))
        elif parsed[1] and theory_name != THEORY_SHEET:
            # An older single-sheet layout (e.g. «SEM» instead of «SEMESTRE»): the positional reader handled it.
            rows.extend(module.leer_excel(str(excel_path)))
        else:
            rows.extend(parsed[0])
            errors.extend(parsed[1])
    if practice_values is not None:
        parsed = _sheet_rows(
            practice_values, PRACTICE_SHEET, PRACTICE_COLUMNS, PRACTICE_REQUIRED, name_by_position=False,
        )
        if parsed is None:
            errors.append(f"La hoja {PRACTICE_SHEET} no tiene los encabezados DOCENTE y MATERIAS.")
        else:
            rows.extend(parsed[0])
            errors.extend(parsed[1])
    return rows, errors


def _normalize_designations_excel(excel_path: Path) -> tuple[Path, list[str], list[str]]:
    """Convert an uploaded designation workbook to the intermediate JSON format.

    Schedules go through the shared ``schedule_text`` parser. Rejected blocks are
    returned as errors (one per block, with the Excel row) so the import is blocked
    instead of silently dropping a class.
    """
    module = _load_normalizer_module()
    designaciones: list[dict] = []
    warnings: list[str] = []
    errors: list[str] = []

    rows, sheet_errors = _read_designation_rows(excel_path, module)
    errors.extend(sheet_errors)

    for row in rows:
        horario = row["horario_raw"]
        docente = row["docente"] or ""
        fila = row["fila"]

        if not horario or horario in ("None", ""):
            warnings.append(f"Fila {fila}: '{docente}' no tiene horario; la fila se omite.")
            continue

        entries, schedule_errors = parse_schedule_text(horario)
        errors.extend(f"Fila {fila}: horario inválido: {error}" for error in schedule_errors)
        if schedule_errors:
            continue

        horario_detalle = [
            {
                "dia": entry["dia"].capitalize(),  # "lunes" → "Lunes"
                "hora_inicio": entry["hora_inicio"],
                "hora_fin": entry["hora_fin"],
                "horas_academicas": entry["horas_academicas"],
            }
            for entry in entries
        ]

        designaciones.append(
            {
                "docente": row["docente"],
                "materias": row["materia"],
                "semestre": row["semestre"],
                "grupo": module.normalize_group(row["grupo"]),
                "carga_horaria": row["carga_semestral"],
                "mes": (_or_share(row.get("carga_mensual"), row["carga_semestral"], SEMESTER_MONTHS)
                        if row.get("is_practice_sheet") else row.get("carga_mensual")),
                "semana": (_or_share(row.get("carga_semanal_ex"), row["carga_semestral"], SEMESTER_WEEKS)
                           if row.get("is_practice_sheet") else row.get("carga_semanal_ex")),
                "horario": horario,
                "horario_detalle": horario_detalle,
            }
        )

    output = designaciones  # direct array — new format

    json_path = excel_path.with_name(f"{excel_path.stem}_normalizado.json")
    with json_path.open("w", encoding="utf-8") as handle:
        json.dump(output, handle, ensure_ascii=False, indent=2)

    return json_path, warnings, errors


async def _designation_json_bytes(file: UploadFile) -> tuple[bytes, list[str], bytes, list[str]]:
    """Read a bounded upload and normalize Excel inside an auto-cleaned directory."""
    filename = Path(file.filename or "upload.bin").name
    extension = Path(filename).suffix.lower()
    if extension not in {".json", ".xlsx"}:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"El archivo debe ser .json o .xlsx (extensión recibida: '{extension}').",
        )

    content = await file.read(MAX_DESIGNATION_UPLOAD_BYTES + 1)
    if not content:
        raise HTTPException(status_code=400, detail="El archivo está vacío.")
    if len(content) > MAX_DESIGNATION_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="El archivo supera el límite de 10 MB.")
    if extension == ".json":
        return content, [], content, []

    with tempfile.TemporaryDirectory(prefix="sipad-designations-") as temp_dir:
        excel_path = Path(temp_dir) / filename
        excel_path.write_bytes(content)
        normalized_path, warnings, errors = _normalize_designations_excel(excel_path)
        return normalized_path.read_bytes(), warnings, content, errors


def _preview_response(plan: DesignationImportPlan) -> DesignationImportPreviewResponse:
    return DesignationImportPreviewResponse(
        digest=plan.digest,
        parsed_format=plan.parsed_format,
        academic_period=plan.academic_period,
        total_rows=plan.total_rows,
        can_apply=plan.can_apply,
        teachers=plan.teachers.__dict__,
        designations=plan.designations.__dict__,
        users=plan.users.__dict__,
        warnings=plan.warnings,
        errors=plan.errors,
        changes=plan.changes,
    )


@router.post("/designations/preview", response_model=DesignationImportPreviewResponse)
async def preview_designations(
    file: UploadFile = File(...),
    academic_period: str = Query(..., description="Período académico explícito, ej: II/2026"),
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> DesignationImportPreviewResponse:
    try:
        json_bytes, parser_warnings, upload_bytes, parser_errors = await _designation_json_bytes(file)
        plan = DesignationImportService().preview(
            db,
            json_bytes,
            academic_period,
            digest_bytes=upload_bytes,
        )
        plan.warnings.extend(parser_warnings)
        plan.errors[:0] = parser_errors
        return _preview_response(plan)
    finally:
        await file.close()


@router.post(
    "/designations",
    response_model=DesignationImportApplyResponse,
    status_code=status.HTTP_201_CREATED,
)
async def upload_designations(
    request: Request,
    response: Response,
    file: UploadFile = File(...),
    academic_period: str = Query(..., description="Período académico explícito, ej: II/2026"),
    confirmation_digest: str = Query(..., min_length=64, max_length=64),
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> DesignationImportApplyResponse:
    try:
        json_bytes, parser_warnings, upload_bytes, parser_errors = await _designation_json_bytes(file)
        if parser_errors:
            raise DesignationImportError(parser_errors)
        plan = DesignationImportService().apply(
            db,
            json_bytes,
            academic_period,
            confirmation_digest,
            actor_id=current_user.id,
            digest_bytes=upload_bytes,
        )
        plan.warnings.extend(parser_warnings)

        log_activity(
            db,
            "upload_designations",
            "upload",
            f"Importación de designaciones confirmada: {plan.total_rows} filas para {academic_period}",
            user=current_user,
            details={
                "digest": plan.digest,
                "format": plan.parsed_format,
                "academic_period": academic_period,
                "total_rows": plan.total_rows,
                "teachers_created": plan.teachers.creates,
                "designations_created": plan.designations.creates,
                "designations_updated": plan.designations.updates,
                "users_created": plan.users.creates,
            },
            request=request,
        )
        db.commit()
        # The body carries the temporary passwords: nothing in between may keep a copy.
        response.headers["Cache-Control"] = "no-store"
        return DesignationImportApplyResponse(
            **_preview_response(plan).model_dump(),
            applied=True,
            teacher_credentials=plan.teacher_credentials,
        )
    except DesignationImportError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail="\n".join(exc.errors)) from exc
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        logger.error("Designation import failed; transaction rolled back")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="La importación falló y no se aplicó ningún cambio.",
        ) from exc
    finally:
        await file.close()
