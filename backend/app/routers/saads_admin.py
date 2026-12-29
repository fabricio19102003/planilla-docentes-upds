"""Staff API for the SAADS letters, the SAADS registration report and its audit against the tickets (saads-audit)."""
from __future__ import annotations

import re
from typing import Literal, Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User
from app.routers.reenrollment_admin import assignee_filter
from app.services import reenrollment, reenrollment_changes, saads_audit, saads_letters, saads_report
from app.services.payment_portal_report import ReportError
from app.services.activity_logger import log_activity
from app.utils.auth import require_admin

router = APIRouter(prefix="/api/admin/reenrollment", tags=["saads"])

CATEGORY = "reenrollment"
XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_BULK = 100  # one page of the audit: each completion is checked and locked in one transaction


class LetterEntry(BaseModel):
    group_id: int
    subject_code: Optional[str] = Field(None, max_length=30)  # none is the group's default letter
    letter: Optional[str] = Field(None, max_length=20)  # none deletes the entry


class LetterUpdate(BaseModel):
    entries: list[LetterEntry] = Field(..., max_length=2000)


class CompleteRequests(BaseModel):
    request_ids: list[int] = Field(..., max_length=MAX_BULK)


Result = Literal[saads_audit.RESULTS]


def _log(db: Session, request: Request, admin: User, action: str, description: str, details: dict) -> None:
    log_activity(db, action=action, category=CATEGORY, description=description, user=admin,
                 details=details, request=request)


def _read(file: UploadFile) -> bytes:
    content = file.file.read(MAX_UPLOAD_BYTES + 1)
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="El archivo supera el límite de 10 MB")
    return content


def _filename(prefix: str, term_code: str) -> str:
    return f"{prefix}_{re.sub(r'[^A-Za-z0-9.-]+', '_', term_code.replace('/', '-')).strip('_')}.xlsx"


def _xlsx(content: bytes, filename: str) -> Response:
    return Response(content=content, media_type=XLSX_TYPE, headers={
        "Content-Disposition": f'attachment; filename="{filename}"', "X-Content-Type-Options": "nosniff"})


# ── Letters (S1) ─────────────────────────────────────────────────────────────

@router.get("/windows/{window_id}/saads-letters")
def get_letters(window_id: int, db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    return saads_letters.letter_table(db, reenrollment.get_window(db, window_id))


@router.put("/windows/{window_id}/saads-letters")
def put_letters(window_id: int, payload: LetterUpdate, request: Request, db: Session = Depends(get_db),
                admin: User = Depends(require_admin)):
    window = reenrollment.get_window(db, window_id)
    count = saads_letters.update_entries(db, window, admin, [e.model_dump() for e in payload.entries])
    _log(db, request, admin, "update_saads_letters", f"Cambió las letras SAADS de la rematrícula de {window.term_code}",
         {"window_id": window.id, "entries": count})
    db.commit()
    return saads_letters.letter_table(db, window)


@router.get("/windows/{window_id}/saads-letters/template.xlsx")
def letters_template(window_id: int, db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    window = reenrollment.get_window(db, window_id)
    return _xlsx(saads_letters.template_workbook(db, window), _filename("letras_saads", window.term_code))


@router.post("/windows/{window_id}/saads-letters/import")
def import_letters(window_id: int, request: Request, file: UploadFile = File(...),
                         db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    window = reenrollment.get_window(db, window_id)
    applied, errors = saads_letters.import_workbook(db, window, admin, _read(file))
    if errors:  # nothing was written
        message = "El archivo de letras tiene errores: no se importó nada"
        return JSONResponse(status_code=422, content={"detail": message, "message": message, "applied": 0,
                                                      "errors": errors})
    _log(db, request, admin, "import_saads_letters", f"Importó las letras SAADS {file.filename or 'sin nombre'}",
         {"window_id": window.id, "file_name": file.filename, "applied": applied})
    db.commit()
    return {"applied": applied, "errors": []}


# ── Report import (S3) ───────────────────────────────────────────────────────
# Not async: parsing a large workbook is CPU work that must not block the event loop.

def _refused_report(exc: ReportError) -> JSONResponse:
    return JSONResponse(status_code=422, content={"detail": exc.message, "message": exc.message, "errors": exc.errors})


@router.post("/windows/{window_id}/saads-report/preview")
def preview_report(window_id: int, file: UploadFile = File(...), db: Session = Depends(get_db),
                   _admin: User = Depends(require_admin)):
    window = reenrollment.get_window(db, window_id)
    try:
        return saads_report.preview_report(db, window, _read(file))
    except ReportError as exc:
        return _refused_report(exc)


@router.post("/windows/{window_id}/saads-report")
def import_report(window_id: int, request: Request, file: UploadFile = File(...),
                  db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    window = reenrollment.get_window(db, window_id)
    try:
        result = saads_report.import_report(db, window, _read(file), file.filename, admin)
    except ReportError as exc:  # nothing was written
        return _refused_report(exc)
    _log(db, request, admin, "import_saads_report", f"Importó el reporte SAADS {file.filename or 'sin nombre'}",
         {"window_id": window.id, "file_name": file.filename, "import_id": result["import_id"],
          "period": result["period"], "offerings": result["offerings"], "students": result["students"],
          "unknown_documents": len(result["unknown_documents"]), "replaced": result["replaced"]})
    db.commit()
    return result


@router.get("/windows/{window_id}/saads-report/imports")
def list_report_imports(window_id: int, db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    return saads_report.list_imports(db, reenrollment.get_window(db, window_id).id)


# ── Audit (S4-S6) ────────────────────────────────────────────────────────────

@router.get("/windows/{window_id}/saads-audit")
def get_audit(
    window_id: int,
    result: Optional[Result] = None,
    semester: Optional[int] = Query(None, ge=1, le=20),
    group_id: Optional[int] = None,
    assignee: Optional[str] = Query(None, max_length=10),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    window = reenrollment.get_window(db, window_id)
    return saads_audit.audit_payload(db, window, result=result, semester=semester, group_id=group_id,
                                     assignee=assignee_filter(assignee, admin), page=page, page_size=page_size)


@router.get("/windows/{window_id}/saads-audit/without-ticket")
def get_without_ticket(
    window_id: int,
    search: Optional[str] = Query(None, max_length=120),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    window = reenrollment.get_window(db, window_id)
    return saads_audit.without_ticket_page(db, window, search=search, page=page, page_size=page_size)


@router.get("/windows/{window_id}/saads-audit/export.xlsx")
def export_audit(
    window_id: int,
    request: Request,
    result: Optional[Result] = None,
    semester: Optional[int] = Query(None, ge=1, le=20),
    group_id: Optional[int] = None,
    assignee: Optional[str] = Query(None, max_length=10),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    window = reenrollment.get_window(db, window_id)
    content, rows = saads_audit.workbook(db, window, result=result, semester=semester, group_id=group_id,
                                         assignee=assignee_filter(assignee, admin))
    _log(db, request, admin, "export_saads_audit", f"Exportó la auditoría SAADS de {window.term_code} en Excel",
         {"window_id": window.id, "rows": rows, "result": result, "semester": semester, "group_id": group_id,
          "assignee": assignee})
    db.commit()
    return _xlsx(content, _filename("auditoria_saads", window.term_code))


@router.post("/windows/{window_id}/saads-audit/complete")
def complete_matching(window_id: int, payload: CompleteRequests, request: Request, db: Session = Depends(get_db),
                      admin: User = Depends(require_admin)):
    window = reenrollment.get_window(db, window_id)
    completed, refused = saads_audit.complete_matching(db, window, admin, payload.request_ids)
    for done in completed:
        _log(db, request, admin, "bulk_complete_reenrollment",
             "Marcó una rematrícula como realizada desde la auditoría SAADS",
             {"request_id": done.id, "student_id": done.student_id, "window_id": window.id})
    db.commit()
    return {"completed": [r.id for r in completed], "refused": refused}


@router.get("/changes/{change_id}/saads-steps")
def change_saads_steps(change_id: int, db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    """What to type in SAADS to apply a pending change."""
    change = reenrollment_changes.get_change(db, change_id)
    book = saads_letters.LetterBook.load(db, change.request.window_id)
    return saads_letters.change_steps(change.request, change, book)
