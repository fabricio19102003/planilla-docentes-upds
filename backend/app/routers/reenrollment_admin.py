"""Staff API for re-enrollment windows and the request inbox."""
from __future__ import annotations

from datetime import date
from typing import Literal, Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field, model_validator
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User
from app.services import academic_records_queries as records_queries
from app.services import (
    migration_documents, reenrollment, reenrollment_electives, reenrollment_export, reenrollment_payments,
    reenrollment_receipt_pdf,
)
from app.services.payment_portal_report import ReportError
from app.services.activity_logger import log_activity
from app.utils.auth import require_admin

router = APIRouter(prefix="/api/admin/reenrollment", tags=["reenrollment"])

CATEGORY = "reenrollment"
XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
MAX_REPORT_BYTES = 10 * 1024 * 1024


class WindowDates(BaseModel):
    starts_on: date
    ends_on: date

    @model_validator(mode="after")
    def _ordered(self):
        if self.ends_on < self.starts_on:
            raise ValueError("La fecha de fin debe ser igual o posterior a la de inicio")
        return self


class WindowCreate(WindowDates):
    term_code: str = Field(..., pattern=r"^(I|II|INV|VER)/[0-9]{4}$")


class ElectiveAssignment(BaseModel):
    slot_id: int
    subject_id: Optional[int] = None  # none clears the slot


class PaymentConfig(BaseModel):
    new_plantilla: Optional[str] = Field(None, max_length=reenrollment_payments.MAX_NAME)
    previous_plantillas: list[str] = Field(default_factory=list, max_length=20)

    @model_validator(mode="after")
    def _short_names(self):
        if any(len(name.strip()) > reenrollment_payments.MAX_NAME for name in self.previous_plantillas):
            raise ValueError("Cada plantilla admite hasta 80 caracteres")
        return self


class Observation(BaseModel):
    reason: Literal["documentos_migracion", "pago_pendiente", "otro"]
    message: str = Field(..., min_length=5, max_length=1000)


def _log(db: Session, request: Request, admin: User, action: str, description: str, details: dict) -> None:
    log_activity(db, action=action, category=CATEGORY, description=description, user=admin,
                 details=details, request=request)


@router.get("/windows")
def list_windows(db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    return reenrollment.list_windows(db)


@router.post("/windows", status_code=201)
def create_window(payload: WindowCreate, request: Request, db: Session = Depends(get_db),
                  admin: User = Depends(require_admin)):
    window = reenrollment.create_window(db, payload.term_code, payload.starts_on, payload.ends_on, admin)
    _log(db, request, admin, "create_reenrollment_window", f"Abrió la rematrícula de {window.term_code}",
         {"window_id": window.id, "starts_on": str(window.starts_on), "ends_on": str(window.ends_on)})
    db.commit()
    return reenrollment.window_payload(window)


@router.get("/windows/{window_id}/readiness")
def window_readiness(window_id: int, db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    return reenrollment.window_readiness(db, reenrollment.get_window(db, window_id))


@router.get("/windows/{window_id}/electives")
def list_electives(window_id: int, db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    window = reenrollment.get_window(db, window_id)
    return {"window_id": window.id, "term_code": window.term_code,
            "slots": reenrollment_electives.list_for_window(db, window)}


@router.put("/windows/{window_id}/electives")
def assign_elective(window_id: int, payload: ElectiveAssignment, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_admin)):
    window = reenrollment.get_window(db, window_id)
    slot, subject = reenrollment_electives.assign(db, window, payload.slot_id, payload.subject_id)
    if subject is None:
        _log(db, request, admin, "clear_reenrollment_elective",
             f"Quitó la materia de {slot.slot_name} en la rematrícula de {window.term_code}",
             {"window_id": window.id, "slot_id": slot.id})
    else:
        _log(db, request, admin, "assign_reenrollment_elective",
             f"Asignó {subject.code} a {slot.slot_name} en la rematrícula de {window.term_code}",
             {"window_id": window.id, "slot_id": slot.id, "subject_id": subject.id, "subject_code": subject.code})
    db.commit()
    return {"window_id": window.id, "term_code": window.term_code,
            "slots": reenrollment_electives.list_for_window(db, window)}


@router.put("/windows/{window_id}/payment-config")
def update_payment_config(window_id: int, payload: PaymentConfig, request: Request, db: Session = Depends(get_db),
                          admin: User = Depends(require_admin)):
    window = reenrollment.get_window(db, window_id)
    reenrollment_payments.set_config(window, payload.new_plantilla, payload.previous_plantillas)
    config = reenrollment_payments.window_config(window)
    _log(db, request, admin, "update_reenrollment_payment_config",
         f"Cambió las plantillas de pago de la rematrícula de {window.term_code}", {"window_id": window.id, **config})
    db.commit()
    return {**reenrollment.window_payload(window), "payment_config": config}


@router.post("/payments/import")
async def import_payments(request: Request, file: UploadFile = File(...), db: Session = Depends(get_db),
                          admin: User = Depends(require_admin)):
    content = await file.read(MAX_REPORT_BYTES + 1)
    if len(content) > MAX_REPORT_BYTES:
        raise HTTPException(status_code=413, detail="El archivo supera el límite de 10 MB")
    try:
        result = reenrollment_payments.import_report(db, content, file.filename, admin)
    except ReportError as exc:  # nothing was written
        return JSONResponse(status_code=422, content={"message": exc.message, "errors": exc.errors})
    _log(db, request, admin, "import_reenrollment_payments",
         f"Importó el reporte de pagos {file.filename or 'sin nombre'}",
         {"file_name": file.filename, **{k: result[k] for k in ("filas_leidas", "nuevas", "actualizadas", "pagadas_nuevas")},
          "alertas": len(result["alertas"]), "documentos_no_reconocidos": len(result["documentos_no_reconocidos"])})
    db.commit()
    return result


@router.get("/payments/imports")
def list_payment_imports(limit: int = Query(20, ge=1, le=100), db: Session = Depends(get_db),
                         _admin: User = Depends(require_admin)):
    return reenrollment_payments.list_imports(db, limit)


@router.put("/windows/{window_id}")
def update_window(window_id: int, payload: WindowDates, request: Request, db: Session = Depends(get_db),
                  admin: User = Depends(require_admin)):
    window = reenrollment.get_window(db, window_id)
    window.starts_on, window.ends_on = payload.starts_on, payload.ends_on
    _log(db, request, admin, "update_reenrollment_window", f"Cambió las fechas de la rematrícula de {window.term_code}",
         {"window_id": window.id, "starts_on": str(window.starts_on), "ends_on": str(window.ends_on)})
    db.commit()
    return reenrollment.window_payload(window)


@router.get("/requests")
def list_requests(
    window_id: Optional[int] = None,
    status: Optional[Literal["pendiente", "realizada", "observada", "anulada"]] = None,
    semester: Optional[int] = Query(None, ge=1, le=20),
    group_id: Optional[int] = None,
    foreign: Optional[bool] = None,
    search: Optional[str] = Query(None, max_length=120),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    return reenrollment.inbox(db, window_id=window_id, status=status, semester=semester, group_id=group_id,
                              foreign=foreign, search=search, page=page, page_size=page_size)


@router.get("/requests/export.xlsx")
def export_requests(
    request: Request,
    window_id: Optional[int] = None,
    status: Optional[Literal["pendiente", "realizada", "observada", "anulada"]] = None,
    semester: Optional[int] = Query(None, ge=1, le=20),
    group_id: Optional[int] = None,
    foreign: Optional[bool] = None,
    search: Optional[str] = Query(None, max_length=120),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """Every request matching the inbox filters (no pages) as an Excel file."""
    window, rows, payments = reenrollment.export_requests(
        db, window_id=window_id, status=status, semester=semester, group_id=group_id, foreign=foreign, search=search)
    content = reenrollment_export.requests_workbook(rows, payments)
    _log(db, request, admin, "export_reenrollment_requests", "Exportó las solicitudes de rematrícula en Excel",
         {"window_id": window.id if window else None, "rows": len(rows), "status": status, "semester": semester,
          "group_id": group_id, "foreign": foreign, "search": search})
    db.commit()
    return Response(content=content, media_type=XLSX_TYPE, headers={
        "Content-Disposition": f'attachment; filename="{reenrollment_export.export_filename(window)}"',
        "X-Content-Type-Options": "nosniff",
    })


@router.get("/requests/{request_id}/receipt.pdf")
def request_receipt(request_id: int, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_admin)):
    found = reenrollment.get_request(db, request_id)
    content = reenrollment_receipt_pdf.generate_receipt_pdf(found)
    _log(db, request, admin, "download_reenrollment_receipt", "Descargó el comprobante de una rematrícula",
         {"request_id": found.id, "student_id": found.student_id})
    db.commit()
    return Response(content=content, media_type="application/pdf", headers={
        "Content-Disposition": f'attachment; filename="{reenrollment_receipt_pdf.receipt_filename(found)}"',
        "X-Content-Type-Options": "nosniff",
    })


@router.get("/requests/{request_id}")
def get_request(request_id: int, db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    found = reenrollment.get_request(db, request_id)
    detail = records_queries.student_detail(db, found.student)
    migration = migration_documents.status(db, found.student, reenrollment.bolivia_today())
    payment = reenrollment_payments.status_for_students(db, found.window, [found.student])[found.student_id]
    return {**reenrollment.serialize_request(found), **detail, "migration": migration, "payment": payment}


def _transition(db: Session, request: Request, admin: User, request_id: int, status: str, action: str,
                description: str, reason: Optional[str] = None, message: Optional[str] = None):
    found = reenrollment.get_request(db, request_id)
    reenrollment.handle(db, found, admin, status, reason, message)
    _log(db, request, admin, action, description, {"request_id": found.id, "student_id": found.student_id,
                                                    "reason": reason})
    db.commit()
    return reenrollment.serialize_request(found)


@router.post("/requests/{request_id}/complete")
def complete_request(request_id: int, request: Request, db: Session = Depends(get_db),
                     admin: User = Depends(require_admin)):
    return _transition(db, request, admin, request_id, "realizada", "complete_reenrollment_request",
                       "Marcó una rematrícula como realizada")


@router.post("/requests/{request_id}/observe")
def observe_request(request_id: int, payload: Observation, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_admin)):
    return _transition(db, request, admin, request_id, "observada", "observe_reenrollment_request",
                       "Observó una solicitud de rematrícula", payload.reason, payload.message.strip())


@router.post("/requests/{request_id}/reopen")
def reopen_request(request_id: int, request: Request, db: Session = Depends(get_db),
                   admin: User = Depends(require_admin)):
    found = reenrollment.get_request(db, request_id)
    if found.status == "pendiente":
        raise HTTPException(status_code=409, detail="La solicitud ya está pendiente")
    return _transition(db, request, admin, request_id, "pendiente", "reopen_reenrollment_request",
                       "Reabrió una solicitud de rematrícula")
