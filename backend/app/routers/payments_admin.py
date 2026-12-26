"""Staff API of payment concepts, plantilla mapping and the joint report import (enrollment-order S2-S4)."""
from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.payment_concepts import OTHER_CONCEPT
from app.models.user import User
from app.services import (
    payment_concepts, payment_cuts, payment_mapping, reenrollment, reenrollment_payments, reenrollment_progress,
)
from app.services.activity_logger import log_activity
from app.services.payment_portal_report import ReportError
from app.utils.auth import require_admin

router = APIRouter(prefix="/api/admin/payments", tags=["payments"])

CATEGORY = "payments"
MAX_REPORT_BYTES = 10 * 1024 * 1024
FUTURE_REPORT = "La fecha del reporte no puede ser futura"
FILE_TOO_LARGE = "El archivo {name} supera el límite de 10 MB"
MAX_UPLOAD_BYTES = 20 * 1024 * 1024  # nginx allows a little more, for the multipart envelope
CONFIRM_MAPPING = ("Cambiar esta plantilla afecta a {count} solicitud(es) en espera: confirma para guardar. Lo que "
                   "quede distinto se revisa con el siguiente corte")
UPLOAD_TOO_LARGE = "Los archivos suman más de 20 MB: exporta reportes más acotados y vuelve a subirlos juntos"


class ConceptChange(BaseModel):
    amount: Optional[Decimal] = None
    cuotas: Optional[int] = None
    active: Optional[bool] = None
    applies_to: Optional[str] = None


class PlantillaMapping(BaseModel):
    year: int
    period: int
    plantilla: str
    concept: Optional[str] = None  # none removes the mapping
    confirm: bool = False  # required to change or remove a concept waiting requests depend on


def _period(year: int = Query(...), period: int = Query(...)) -> payment_concepts.Period:
    return payment_concepts.validate_period(year, period)


def _log(db: Session, request: Request, admin: User, action: str, description: str, details: dict) -> None:
    log_activity(db, action=action, category=CATEGORY, description=description, user=admin,
                 details=details, request=request)


def _concepts(period: payment_concepts.Period, concepts: dict) -> dict:
    return {"year": period[0], "period": period[1],
            "items": [payment_concepts.payload(concept) for concept in concepts.values()]}


@router.get("/concepts")
def list_concepts(period: payment_concepts.Period = Depends(_period), db: Session = Depends(get_db),
                  _admin: User = Depends(require_admin)):
    """The concepts of a period; one not stored yet shows what it would start with."""
    return _concepts(period, payment_concepts.read(db, period))


@router.patch("/concepts/{code}")
def update_concept(code: str, payload: ConceptChange, request: Request,
                   period: payment_concepts.Period = Depends(_period), db: Session = Depends(get_db),
                   admin: User = Depends(require_admin)):
    payment_cuts.lock(db)
    concept = payment_concepts.update(db, period, code, **payload.model_dump())
    result = payment_concepts.payload(concept)
    _log(db, request, admin, "update_payment_concept",
         f"Cambió el concepto de pago «{result['label']}» del período {period[0]}/{period[1]}",
         {"year": period[0], "period": period[1], **result})
    db.commit()
    return result


@router.get("/plantillas")
def list_plantillas(period: payment_concepts.Period = Depends(_period), db: Session = Depends(get_db),
                    _admin: User = Depends(require_admin)):
    return {"year": period[0], "period": period[1], "items": payment_mapping.listing(db, period)}


@router.put("/plantillas")
def map_plantilla(payload: PlantillaMapping, request: Request, db: Session = Depends(get_db),
                  admin: User = Depends(require_admin)):
    period = payment_concepts.validate_period(payload.year, payload.period)
    payment_cuts.lock(db)
    reenrollment_payments.data_lock(db, exclusive=True)  # a choice being saved is then read with this mapping
    current = payment_mapping.concept_of(db, period, payload.plantilla)
    changes = current is not None and current != payload.concept
    reclassified: list[int] = []
    try:
        if payload.concept == OTHER_CONCEPT and current != OTHER_CONCEPT:
            reclassified = reenrollment_progress.paid_in_plantilla(db, payload.plantilla, payload.confirm, period)
    except reenrollment_progress.ReclassifiesPaidMoney as exc:
        affected = (reenrollment_progress.waiting_with_plantilla(db, period, payload.plantilla) if changes
                    else exc.count)
        db.rollback()
        return paid_money_refusal(exc, affected)
    if changes and not payload.confirm:
        affected = reenrollment_progress.waiting_with_plantilla(db, period, payload.plantilla)
        if affected:
            db.rollback()
            return JSONResponse(status_code=409, content={
                "message": CONFIRM_MAPPING.format(count=affected), "affected_waiting": affected})
    item = payment_mapping.save(db, period, payload.plantilla, payload.concept, admin)
    reenrollment_progress.mark_reclassified(db, reclassified, item["plantilla"])
    reenrollment_progress.after_mapping_change(db, period, item["plantilla"], datetime.utcnow())
    _log(db, request, admin, "map_payment_plantilla",
         f"Cambió el concepto de la plantilla «{item['plantilla']}» del período {period[0]}/{period[1]}",
         {"year": period[0], "period": period[1], "plantilla": item["plantilla"], "concept": item["concept"]})
    db.commit()
    return item


def paid_money_refusal(exc: reenrollment_progress.ReclassifiesPaidMoney, affected: int) -> JSONResponse:
    """The 409 of a plantilla that waiting students paid in (enrollment-order S50)."""
    return JSONResponse(status_code=409, content={
        "message": str(exc), "affected_waiting": affected, "paid_waiting": exc.count})


def _read_uploads(db: Session, files: list[UploadFile]) -> list[payment_cuts.ReadFile]:
    """Read and validate every file before the cut's transaction opens."""
    db.commit()  # parsing takes a while: release the transaction the authentication opened
    if len(files) > payment_cuts.MAX_FILES:
        raise ReportError(payment_cuts.TOO_MANY_FILES)
    contents, total = [], 0
    for file in files:
        name = file.filename or "reporte.xlsx"
        content = file.file.read(MAX_REPORT_BYTES + 1)
        if len(content) > MAX_REPORT_BYTES:
            raise HTTPException(status_code=413, detail=FILE_TOO_LARGE.format(name=name))
        total += len(content)
        if total > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail=UPLOAD_TOO_LARGE)
        contents.append((name, content))
    return payment_cuts.read_files(contents)


def _report_day(report_date: Optional[date] = Form(None)) -> Optional[date]:
    """The day the files were exported; without it nothing is released on their evidence."""
    if report_date is not None and report_date > reenrollment.bolivia_today():
        raise HTTPException(status_code=422, detail=FUTURE_REPORT)
    return report_date


def _refused(exc: ReportError) -> JSONResponse:
    return JSONResponse(status_code=422, content={"message": exc.message, "errors": exc.errors})


@router.post("/cuts/preview")
def preview_cut(files: list[UploadFile] = File(...), report_date: Optional[date] = Depends(_report_day),
                db: Session = Depends(get_db),
                admin: User = Depends(require_admin)):
    """What confirming these files would do; nothing is written."""
    try:
        read = _read_uploads(db, files)
    except ReportError as exc:
        return _refused(exc)
    return payment_cuts.preview(db, read, admin, datetime.utcnow(), report_date)


@router.post("/cuts/confirm")
def confirm_cut(request: Request, files: list[UploadFile] = File(...), digest: str = Form(..., max_length=64),
                report_date: Optional[date] = Depends(_report_day), db: Session = Depends(get_db),
                admin: User = Depends(require_admin)):
    try:
        read = _read_uploads(db, files)
    except ReportError as exc:
        return _refused(exc)
    try:
        result, applied = payment_cuts.confirm(db, read, digest, admin, report_date)
    except payment_cuts.CutChanged as exc:  # nothing was written
        return JSONResponse(status_code=409, content=jsonable_encoder(
            {"message": payment_cuts.CHANGED, "preview": exc.preview}))
    if applied:
        _log(db, request, admin, "import_payment_cut",
             f"Importó un corte de pagos de {len(read)} archivo(s)",
             {"batch_id": result["batch_id"], "files": result["files"], "rows": result["rows"], "new": result["new"],
              "updated": result["updated"], "newly_paid": result["newly_paid"], "effects": result["effects"],
              "periods": [[p["year"], p["period"], p["is_complete"]] for p in result["periods"]]})
        db.commit()
    return result
