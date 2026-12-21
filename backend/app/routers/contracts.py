"""Immutable teacher contract ledger and legacy file compatibility routes."""
from __future__ import annotations

import io
import zipfile
from datetime import date, datetime
from pathlib import Path
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session, selectinload

from app.database import get_db
from app.models.contract import ContractDocument
from app.models.teacher import Teacher
from app.models.user import User
from app.services import app_settings_service
from app.services import contract_history_service
from app.services.activity_logger import log_activity
from app.services.contract_ledger_service import (
    ContractIssuanceError,
    academic_period_bounds,
    build_contract_snapshot,
    default_contract_dates,
    issue_contract,
    plan_contract_issuance,
    stored_contract_terms,
)
from app.services.teacher_lifecycle_service import INACTIVE_TEACHER_NEW_CONTRACT
from app.services.payroll_schedule_source_service import PayrollScheduleSource
from app.utils.auth import require_admin

router = APIRouter(prefix="/api/contracts", tags=["contracts"])

DEPARTMENTS = [
    "Pando", "La Paz", "Cochabamba", "Santa Cruz", "Beni", "Oruro",
    "Potosí", "Chuquisaca", "Tarija",
]


class ContractRequest(BaseModel):
    department: str = "Pando"
    academic_period: Optional[str] = None


class IssueContractRequest(ContractRequest):
    """Single-teacher issue; any date sent replaces the teacher's custom dates."""

    contract_start_date: Optional[date] = None
    contract_end_date: Optional[date] = None
    signature_date: Optional[date] = None
    clear_custom_terms: bool = False

    def terms(self) -> Optional[dict[str, date]]:
        if self.clear_custom_terms:
            return {}
        values = {
            "start": self.contract_start_date,
            "end": self.contract_end_date,
            "signature": self.signature_date,
        }
        if all(value is None for value in values.values()):
            return None
        return {key: value for key, value in values.items() if value is not None}


class ContractTermsResponse(BaseModel):
    academic_period: str
    period_start: date
    period_end: date
    default_start: Optional[date]
    default_end: Optional[date]
    contract_start_date: Optional[date]
    contract_end_date: Optional[date]
    signature_date: Optional[date]


class BatchContractRequest(ContractRequest):
    teacher_cis: Optional[list[str]] = None


class ContractLineResponse(BaseModel):
    line_number: int
    activity_kind: str
    rate_class: str
    hourly_rate: float
    hours: float
    hour_basis: str
    subject_label: str
    group_label: str
    semester_label: str
    schedule_label: str
    effective_from: str
    effective_to: str
    source_kind: str
    source_id: int
    designation_id: Optional[int] = None
    publication_id: Optional[int] = None
    publication_sequence: Optional[int] = None
    published_block_id: Optional[int] = None
    published_assignment_id: Optional[int] = None
    change_kind: str
    previous_hours: Optional[float] = None
    previous_hourly_rate: Optional[float] = None


class ContractDocumentResponse(BaseModel):
    id: int
    public_id: str
    teacher_ci: str
    teacher_name: str
    academic_period: str
    document_kind: str
    amendment_sequence: int
    version: int
    effective_date: str
    issued_at: str
    source_digest: str
    artifact_sha256: str
    artifact_size: int
    filename: str
    download_url: str
    status: str
    lines: list[ContractLineResponse]


class ContractHistorySummary(BaseModel):
    documents: int
    originals: int
    amendments: int
    teachers: int
    hours: float
    amount: float


class ContractKindCounts(BaseModel):
    all: int
    original: int
    amendment: int


class ContractHistoryPage(BaseModel):
    """One page of teachers with all their documents, plus the figures of the whole ledger."""

    items: list[ContractDocumentResponse]
    page: int
    per_page: int
    total_teachers: int
    total_documents: int
    kind_counts: ContractKindCounts
    periods: list[str]
    summary: ContractHistorySummary


class ContractFileInfo(BaseModel):
    teacher_ci: str
    teacher_name: str
    filename: str
    file_size: int
    public_id: Optional[str] = None
    document_kind: Optional[str] = None
    version: Optional[int] = None
    download_url: Optional[str] = None


class BatchContractResponse(BaseModel):
    total_generated: int
    contracts: list[ContractFileInfo]
    zip_filename: str
    errors: list[str] = Field(default_factory=list)
    # The three figures of the preview, repeated after the issuance: total_generated = issued_new + recovered.
    issued_new: int = 0
    recovered: int = 0
    skipped: int = 0


class BatchContractSkip(BaseModel):
    teacher_ci: str
    teacher_name: str
    reason: str


class BatchContractPreviewResponse(BaseModel):
    academic_period: str
    department: str
    total_teachers: int
    to_issue: int
    to_recover: int
    skipped: int
    skipped_items: list[BatchContractSkip] = Field(default_factory=list)


def _contracts_dir() -> Path:
    path = Path(__file__).resolve().parents[2] / "data" / "contracts"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _validate_department(department: str) -> None:
    if department not in DEPARTMENTS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Departamento inválido. Debe ser uno de: {', '.join(DEPARTMENTS)}",
        )


def _serialize(document: ContractDocument) -> ContractDocumentResponse:
    return ContractDocumentResponse(
        id=document.id,
        public_id=document.public_id,
        teacher_ci=document.teacher_ci,
        teacher_name=document.teacher_name,
        academic_period=document.academic_period,
        document_kind=document.document_kind,
        amendment_sequence=document.amendment_sequence,
        version=document.amendment_sequence + 1,
        effective_date=document.effective_date.isoformat(),
        issued_at=document.issued_at.isoformat(),
        source_digest=document.source_digest,
        artifact_sha256=document.artifact_sha256,
        artifact_size=document.artifact_size,
        filename=document.artifact_filename,
        download_url=f"/api/contracts/documents/{document.public_id}/download",
        status=document.status,
        lines=[ContractLineResponse(
            line_number=line.line_number,
            activity_kind=line.activity_kind,
            rate_class=line.rate_class,
            hourly_rate=float(line.hourly_rate),
            hours=float(line.hours),
            hour_basis=line.hour_basis,
            subject_label=line.subject_label,
            group_label=line.group_label,
            semester_label=line.semester_label,
            schedule_label=line.schedule_label,
            effective_from=line.effective_from.isoformat(),
            effective_to=line.effective_to.isoformat(),
            source_kind=line.source_kind,
            source_id=line.source_id,
            designation_id=line.designation_id,
            publication_id=line.publication_id,
            publication_sequence=line.publication_sequence,
            published_block_id=line.published_block_id,
            published_assignment_id=line.published_assignment_id,
            change_kind=line.change_kind,
            previous_hours=float(line.previous_hours) if line.previous_hours is not None else None,
            previous_hourly_rate=float(line.previous_hourly_rate) if line.previous_hourly_rate is not None else None,
        ) for line in document.lines],
    )


def _get_document(db: Session, public_id: str) -> ContractDocument:
    document = db.query(ContractDocument).options(
        selectinload(ContractDocument.lines)
    ).filter(ContractDocument.public_id == public_id).first()
    if document is None:
        raise HTTPException(status_code=404, detail="Contrato no encontrado")
    return document


def _issue(
    db: Session,
    teacher_ci: str,
    payload: ContractRequest,
    terms: Optional[dict[str, date]] = None,
    schedule_sources_cache: Optional[dict[str, list[PayrollScheduleSource]]] = None,
) -> ContractDocument:
    _validate_department(payload.department)
    academic_period = payload.academic_period or app_settings_service.get_active_academic_period(db)
    try:
        _refuse_new_contract_for_inactive(db, teacher_ci, academic_period, payload.department, schedule_sources_cache)
        return issue_contract(
            db,
            teacher_ci=teacher_ci,
            academic_period=academic_period,
            department=payload.department,
            terms=terms,
            schedule_sources_cache=schedule_sources_cache,
        )
    except ContractIssuanceError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _refuse_new_contract_for_inactive(
    db: Session,
    teacher_ci: str,
    academic_period: str,
    department: str,
    schedule_sources_cache: Optional[dict[str, list[PayrollScheduleSource]]],
) -> None:
    """A teacher de baja keeps the contracts already issued, but gets no new document."""
    teacher = db.get(Teacher, teacher_ci)
    if teacher is None or teacher.is_active:
        return
    outcome = plan_contract_issuance(
        db, teacher_ci=teacher_ci, academic_period=academic_period, department=department,
        schedule_sources_cache=schedule_sources_cache,
    )
    if outcome == "new":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=INACTIVE_TEACHER_NEW_CONTRACT)


@router.get("/terms/{teacher_ci}", response_model=ContractTermsResponse)
def get_contract_terms(
    teacher_ci: str,
    academic_period: Optional[str] = None,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> ContractTermsResponse:
    """Default dates from the teacher's load and the custom dates currently in effect."""
    period = academic_period or app_settings_service.get_active_academic_period(db)
    try:
        period_start, period_end = academic_period_bounds(period)
        snapshot = build_contract_snapshot(
            db, teacher_ci=teacher_ci, academic_period=period, department="Pando",
            allow_empty=True, terms={},
        )
    except ContractIssuanceError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    latest = (
        db.query(ContractDocument)
        .filter(
            ContractDocument.teacher_ci == teacher_ci,
            ContractDocument.academic_period == period,
        )
        .order_by(ContractDocument.amendment_sequence.desc())
        .first()
    )
    custom = stored_contract_terms(latest.full_snapshot if latest else None)
    defaults = default_contract_dates(snapshot.lines)
    return ContractTermsResponse(
        academic_period=period,
        period_start=period_start,
        period_end=period_end,
        default_start=defaults[0] if defaults else None,
        default_end=defaults[1] if defaults else None,
        contract_start_date=custom.get("start"),
        contract_end_date=custom.get("end"),
        signature_date=custom.get("signature"),
    )


@router.post("/issue/{teacher_ci}", response_model=ContractDocumentResponse)
def issue_teacher_contract(
    teacher_ci: str,
    payload: IssueContractRequest,
    request: Request,
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> ContractDocumentResponse:
    document = _issue(db, teacher_ci, payload, payload.terms())
    log_activity(
        db,
        "issue_contract",
        "contracts",
        f"Contrato {document.public_id} emitido o recuperado",
        user=current_user,
        details={"public_id": document.public_id, "source_digest": document.source_digest},
        request=request,
    )
    db.commit()
    return _serialize(document)


@router.post("/generate/{teacher_ci}")
def generate_single_contract_compatibility(
    teacher_ci: str,
    payload: ContractRequest,
    request: Request,
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Response:
    """Compatibility route: issue/read the ledger; never mutate Designation dates."""
    document = _issue(db, teacher_ci, payload)
    log_activity(
        db,
        "generate_contract_compatibility",
        "contracts",
        f"Contrato inmutable descargado: {document.public_id}",
        user=current_user,
        details={"public_id": document.public_id},
        request=request,
    )
    db.commit()
    return Response(
        content=document.artifact_content,
        media_type=document.artifact_media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{document.artifact_filename}"',
            "ETag": f'"{document.artifact_sha256}"',
            "X-Contract-Id": document.public_id,
        },
    )


def _batch_teachers(db: Session, payload: BatchContractRequest) -> list[Teacher]:
    _validate_department(payload.department)
    query = db.query(Teacher).filter(~Teacher.ci.startswith("TEMP-"))
    if payload.teacher_cis:
        query = query.filter(Teacher.ci.in_(payload.teacher_cis))
    teachers = query.order_by(Teacher.full_name).all()
    if not teachers:
        raise HTTPException(status_code=404, detail="No se encontraron docentes para emitir contratos")
    return teachers


@router.post("/generate-batch/preview", response_model=BatchContractPreviewResponse)
def preview_batch_contracts(
    payload: BatchContractRequest,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> BatchContractPreviewResponse:
    """What the batch would do, teacher by teacher, before anything is issued. Writes nothing."""
    teachers = _batch_teachers(db, payload)
    academic_period = payload.academic_period or app_settings_service.get_active_academic_period(db)
    schedule_sources_cache: dict[str, list[PayrollScheduleSource]] = {}
    to_issue = to_recover = 0
    skipped: list[BatchContractSkip] = []
    for teacher in teachers:
        try:
            outcome = plan_contract_issuance(
                db, teacher_ci=teacher.ci, academic_period=academic_period, department=payload.department,
                schedule_sources_cache=schedule_sources_cache,
            )
        except ContractIssuanceError as exc:
            skipped.append(BatchContractSkip(teacher_ci=teacher.ci, teacher_name=teacher.full_name, reason=str(exc)))
            continue
        if outcome == "new" and not teacher.is_active:
            skipped.append(BatchContractSkip(
                teacher_ci=teacher.ci, teacher_name=teacher.full_name, reason=INACTIVE_TEACHER_NEW_CONTRACT,
            ))
        elif outcome == "new":
            to_issue += 1
        else:
            to_recover += 1
    return BatchContractPreviewResponse(
        academic_period=academic_period,
        department=payload.department,
        total_teachers=len(teachers),
        to_issue=to_issue,
        to_recover=to_recover,
        skipped=len(skipped),
        skipped_items=skipped,
    )


@router.post("/generate-batch", response_model=BatchContractResponse)
def generate_batch_contracts(
    payload: BatchContractRequest,
    request: Request,
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> BatchContractResponse:
    teachers = _batch_teachers(db, payload)
    academic_period = payload.academic_period or app_settings_service.get_active_academic_period(db)
    existing_ids = {
        row[0] for row in db.query(ContractDocument.id).filter(ContractDocument.academic_period == academic_period)
    }
    contracts: list[ContractFileInfo] = []
    errors: list[str] = []
    issued_new = 0
    # The effective load covers every teacher; resolve it once for the batch.
    schedule_sources_cache: dict[str, list[PayrollScheduleSource]] = {}
    for teacher in teachers:
        try:
            document = _issue(db, teacher.ci, payload, schedule_sources_cache=schedule_sources_cache)
            issued_new += document.id not in existing_ids
            contracts.append(ContractFileInfo(
                teacher_ci=teacher.ci,
                teacher_name=document.teacher_name,
                filename=document.artifact_filename,
                file_size=document.artifact_size,
                public_id=document.public_id,
                document_kind=document.document_kind,
                version=document.amendment_sequence + 1,
                download_url=f"/api/contracts/documents/{document.public_id}/download",
            ))
        except HTTPException as exc:
            errors.append(f"{teacher.full_name} ({teacher.ci}): {exc.detail}")
    if not contracts:
        raise HTTPException(status_code=400, detail="No se pudo emitir ningún contrato. " + " | ".join(errors))
    log_activity(
        db,
        "issue_batch_contracts",
        "contracts",
        f"Contratos emitidos o recuperados: {len(contracts)}",
        user=current_user,
        details={
            "public_ids": [item.public_id for item in contracts],
            "errors": errors,
            "issued_new": issued_new,
            "recovered": len(contracts) - issued_new,
            "skipped": len(errors),
        },
        request=request,
    )
    db.commit()
    return BatchContractResponse(
        total_generated=len(contracts),
        contracts=contracts,
        zip_filename=f"Contratos_{datetime.now().strftime('%Y%m%d_%H%M%S')}.zip",
        errors=errors,
        issued_new=issued_new,
        recovered=len(contracts) - issued_new,
        skipped=len(errors),
    )


@router.get("/history", response_model=ContractHistoryPage | list[ContractDocumentResponse])
def list_contract_history(
    teacher_ci: Optional[str] = None,
    academic_period: Optional[str] = None,
    search: Optional[str] = Query(default=None, max_length=100),
    kind: Optional[Literal["original", "amendment"]] = None,
    page: Optional[int] = Query(default=None, ge=1),
    per_page: Optional[int] = Query(default=None, ge=1, le=100),
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """The whole ledger as before; with `page` / `per_page`, one page of teachers and the ledger figures."""
    if page is None and per_page is None:
        query = contract_history_service.history_options(
            contract_history_service.scope_query(
                db, db.query(ContractDocument),
                teacher_ci=teacher_ci, academic_period=academic_period, search=search,
            )
        )
        if kind:
            query = query.filter(ContractDocument.document_kind == kind)
        documents = query.order_by(
            ContractDocument.teacher_name,
            ContractDocument.academic_period,
            ContractDocument.amendment_sequence,
        ).all()
        return [_serialize(document) for document in documents]
    page_size = per_page or 20
    result = contract_history_service.history_page(
        db, page=page or 1, per_page=page_size, teacher_ci=teacher_ci,
        academic_period=academic_period, search=search, kind=kind,
    )
    return ContractHistoryPage(
        items=[_serialize(document) for document in result.documents],
        page=page or 1,
        per_page=page_size,
        total_teachers=result.total_teachers,
        total_documents=result.total_documents,
        kind_counts=ContractKindCounts(**result.kind_counts),
        periods=result.periods,
        summary=ContractHistorySummary(**result.summary.__dict__),
    )


@router.get("/documents/{public_id}", response_model=ContractDocumentResponse)
def get_contract_document(
    public_id: str,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> ContractDocumentResponse:
    return _serialize(_get_document(db, public_id))


@router.get("/documents/{public_id}/download")
def download_contract_document(
    public_id: str,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Response:
    document = _get_document(db, public_id)
    return Response(
        content=document.artifact_content,
        media_type=document.artifact_media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{document.artifact_filename}"',
            "ETag": f'"{document.artifact_sha256}"',
            "Cache-Control": "private, immutable",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/download/{filename}")
def download_legacy_contract(filename: str, _: User = Depends(require_admin)) -> FileResponse:
    """Keep historical filesystem PDFs readable without rewriting them."""
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="Nombre de archivo inválido")
    file_path = _contracts_dir() / filename
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail="Archivo de contrato no encontrado")
    return FileResponse(path=file_path, filename=filename, media_type="application/pdf")


@router.get("/list")
def list_legacy_contracts(_: User = Depends(require_admin)) -> list[dict]:
    """Preserve the historical filesystem response shape."""
    files = sorted(_contracts_dir().glob("*.pdf"), key=lambda item: item.stat().st_mtime, reverse=True)
    return [
        {"filename": item.name, "file_size": item.stat().st_size, "created_at": item.stat().st_mtime}
        for item in files
    ]


@router.post("/download-zip")
def download_contracts_zip(
    filenames: list[str],
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    """Download ledger artifacts and historical filesystem files by stable filename."""
    ledger = {
        item.artifact_filename: item
        for item in db.query(ContractDocument).filter(ContractDocument.artifact_filename.in_(filenames)).all()
    }
    zip_buffer = io.BytesIO()
    with zipfile.ZipFile(zip_buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for filename in filenames:
            if "/" in filename or "\\" in filename or ".." in filename:
                continue
            if filename in ledger:
                archive.writestr(filename, ledger[filename].artifact_content)
                continue
            legacy_path = _contracts_dir() / filename
            if legacy_path.is_file():
                archive.write(legacy_path, arcname=filename)
    zip_buffer.seek(0)
    zip_name = f"Contratos_{datetime.now().strftime('%Y%m%d_%H%M%S')}.zip"
    return StreamingResponse(
        zip_buffer,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{zip_name}"'},
    )
