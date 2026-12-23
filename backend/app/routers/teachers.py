from __future__ import annotations

import logging
import unicodedata
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel as PydanticBaseModel, ValidationError
from sqlalchemy import case, func, or_, text
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.attendance import AttendanceRecord
from app.models.billing_publication import BillingPublication
from app.models.contract import ContractDocument
from app.models.designation import Designation
from app.models.teacher import Teacher
from app.models.user import User
from app.models.whatsapp_preference import WhatsAppPreference
from app.schemas.designation import DesignationContractDatesUpdate, DesignationResponse
from app.schemas.whatsapp_preference import (
    WhatsAppPreferenceAdminResponse,
    WhatsAppPreferenceOptOutRequest,
    WhatsAppPreferencePutRequest,
)
from app.schemas.teacher import (
    PaginatedTeachersResponse,
    TeacherContractsSummary,
    TeacherDesignationSummary,
    TeacherRecentPayment,
    TeacherAttendanceSummary,
    TeacherCreate,
    TeacherDetailResponse,
    TeacherResponse,
    TeacherUpdate,
    TeacherProfileImportApplyResponse,
    TeacherProfileImportPreviewResponse,
)
from app.services import app_settings_service
from app.services.activity_logger import log_activity
from app.services import teacher_lifecycle_service
from app.routers.docente_portal import _snapshot_financials, _snapshot_teacher_entry, _teacher_ci_aliases
from app.services.designation_admin_service import _status as designation_status
from app.services.schedule_pdf import generate_schedule_pdf, schedule_download_filename
from app.services.teacher_workload_service import active_period_effective_date, effective_workloads
from app.services.teacher_profile_import_service import (
    TeacherProfileImportError,
    TeacherProfileImportPlan,
    TeacherProfileImportService,
)
from app.services.teacher_identity_service import TeacherIdentityConflict, TeacherIdentityService
from app.services.whatsapp_preference_service import (
    PreferenceProjection,
    WhatsAppPreferenceError,
    WhatsAppPreferenceService,
)
from app.services.teacher_photo_service import (
    apply_photo_metadata,
    clear_photo_metadata,
    delete_photo_file,
    resolve_teacher_photo_path,
    save_upload_file,
)
from app.utils.auth import get_current_user, require_admin
from app.domain.teacher_types import TeacherType

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/teachers", tags=["teachers"])


_SORT_COLUMNS = {
    "full_name": lambda: Teacher.full_name,
    "ci": lambda: Teacher.ci,
    "profession": lambda: func.lower(Teacher.profession),
    "type": lambda: Teacher.external_permanent,
}


@router.get("", response_model=PaginatedTeachersResponse)
def list_teachers(
    search: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    per_page: int = Query(default=50, ge=1, le=500),
    status_filter: Literal["active", "inactive", "all"] = Query(default="all", alias="status"),
    teacher_type: TeacherType | None = Query(default=None, alias="type"),
    sort_by: Literal["full_name", "ci", "profession", "type"] = Query(default="full_name"),
    sort_dir: Literal["asc", "desc"] = Query(default="asc"),
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> PaginatedTeachersResponse:
    try:
        query = db.query(Teacher)
        if status_filter != "all":
            query = query.filter(Teacher.is_active.is_(status_filter == "active"))
        if teacher_type:
            query = query.filter(Teacher.external_permanent == teacher_type)
        if search:
            term = f"%{search.strip()}%"
            query = query.filter(or_(Teacher.full_name.ilike(term), Teacher.ci.ilike(term)))

        total = query.count()
        column = _SORT_COLUMNS[sort_by]()
        ordered = column.desc() if sort_dir == "desc" else column.asc()
        # Teachers without the value (no profession, no type) always come last; name and CI break ties.
        teachers = (
            query.order_by(case((column.is_(None), 1), else_=0), ordered, Teacher.full_name.asc(), Teacher.ci.asc())
            .offset((page - 1) * per_page)
            .limit(per_page)
            .all()
        )

        return PaginatedTeachersResponse(
            items=[TeacherResponse.model_validate(teacher) for teacher in teachers],
            total=total,
            page=page,
            per_page=per_page,
        )
    except Exception as exc:
        logger.exception("Failed to load teachers: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="No se pudo obtener la lista de docentes",
        ) from exc


def _fold(value: str) -> str:
    plain = "".join(c for c in unicodedata.normalize("NFD", value) if not unicodedata.combining(c))
    return " ".join(plain.lower().split())


def _prefer_spelling(spelling: str, uses: int) -> tuple[int, bool, bool, str]:
    # Most used first; then not ALL CAPS, then with accents, then alphabetical.
    return (-uses, spelling.isupper(), spelling.isascii(), spelling)


@router.get("/professions", response_model=list[str])
def list_profession_suggestions(
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> list[str]:
    """Professions already typed, with `Médico`, `MEDICO` and `medico ` merged into the most used spelling."""
    spellings: dict[str, dict[str, int]] = {}
    for (profession,) in db.query(Teacher.profession).filter(Teacher.profession.isnot(None)):
        cleaned = " ".join(profession.split())
        if cleaned:
            uses = spellings.setdefault(_fold(cleaned), {})
            uses[cleaned] = uses.get(cleaned, 0) + 1
    return [
        min(uses.items(), key=lambda entry: _prefer_spelling(entry[0], entry[1]))[0]
        for _key, uses in sorted(spellings.items())
    ]


def _admin_history(db: Session, ci: str, active_period: str) -> dict:
    """What the workload of today leaves out: the designations that already ended and the contracts issued."""
    designations = db.query(Designation).filter(
        Designation.teacher_ci == ci, Designation.academic_period == active_period,
    )
    contracts = db.query(ContractDocument).filter(ContractDocument.teacher_ci == ci)
    latest = contracts.order_by(ContractDocument.issued_at.desc(), ContractDocument.id.desc()).first()
    return {
        "designation_summary": TeacherDesignationSummary(
            academic_period=active_period,
            finalized=sum(1 for item in designations if designation_status(item) == "finalized"),
        ),
        "contracts_summary": TeacherContractsSummary(
            count=contracts.count(), latest_period=latest.academic_period if latest else None,
        ),
    }


@router.get("/{ci}/recent-payments", response_model=list[TeacherRecentPayment])
def list_recent_payments(
    ci: str,
    limit: int = Query(default=3, ge=1, le=12),
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> list[TeacherRecentPayment]:
    """The teacher's last published months, read from the immutable publication snapshots."""
    if db.get(Teacher, ci) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Docente no encontrado")
    publications = (
        db.query(BillingPublication)
        .filter(BillingPublication.status == "published", BillingPublication.billing_snapshot.isnot(None))
        .order_by(BillingPublication.year.desc(), BillingPublication.month.desc())
        .all()
    )
    publications.sort(key=lambda pub: (pub.year, pub.month, (pub.planilla_type or "regular") == "regular"), reverse=True)
    aliases = _teacher_ci_aliases(db, ci)
    payments: list[TeacherRecentPayment] = []
    for publication in publications:
        entry = _snapshot_teacher_entry(publication.billing_snapshot, publication, ci, aliases)
        if entry is None:
            continue
        figures = _snapshot_financials(entry)
        payments.append(TeacherRecentPayment(
            month=publication.month,
            year=publication.year,
            planilla_type=publication.planilla_type or "regular",
            published_at=publication.published_at,
            total_hours=int(entry.get("total_hours", 0) or 0),
            gross_payment=float(figures["gross_payment"]),
            net_payment=float(figures["net_payment"]),
        ))
        if len(payments) == limit:
            break
    return payments


@router.get("/{ci}", response_model=TeacherDetailResponse)
def get_teacher(
    ci: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TeacherDetailResponse:
    # Admin can see any teacher; docente can only see their own
    if current_user.role == "docente" and current_user.teacher_ci != ci:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Solo puedes ver tu propio perfil de docente",
        )
    try:
        teacher = db.query(Teacher).filter(Teacher.ci == ci).first()
        if teacher is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Docente no encontrado")

        attendance_rows = db.query(AttendanceRecord).filter(AttendanceRecord.teacher_ci == ci).all()
        summary = TeacherAttendanceSummary(
            total_records=len(attendance_rows),
            attended=sum(1 for row in attendance_rows if row.status == "ATTENDED"),
            late=sum(1 for row in attendance_rows if row.status == "LATE"),
            absent=sum(1 for row in attendance_rows if row.status == "ABSENT"),
            no_exit=sum(1 for row in attendance_rows if row.status == "NO_EXIT"),
            total_academic_hours=sum(row.academic_hours for row in attendance_rows),
        )

        active_period = app_settings_service.get_active_academic_period(db)
        workloads = effective_workloads(
            db,
            academic_period=active_period,
            target_date=active_period_effective_date(active_period),
            teacher_ci=teacher.ci,
        )
        teacher_payload = TeacherResponse.model_validate(teacher).model_dump()
        history = _admin_history(db, teacher.ci, active_period) if current_user.role != "docente" else {}
        return TeacherDetailResponse(
            **teacher_payload,
            **history,
            attendance_summary=summary,
            designations=[{
                "source_kind": workload.source_kind,
                "source_id": workload.source_id,
                "source_key": workload.source_key,
                "designation_id": workload.designation_id,
                "publication_id": workload.publication_id,
                "published_block_id": workload.published_block_id,
                "published_assignment_id": workload.published_assignment_id,
                "activity_kind": workload.activity_kind,
                "subject": workload.subject,
                "semester": workload.semester,
                "group_code": workload.group_code,
                "schedule_json": list(workload.schedule_json),
                "monthly_hours": workload.monthly_hours,
                "weekly_hours": workload.weekly_hours,
                "effective_from": workload.effective_from.isoformat()
                if workload.effective_from else None,
                "effective_to": workload.effective_to.isoformat()
                if workload.effective_to else None,
            } for workload in workloads],
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Failed to load teacher: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="No se pudo obtener el docente",
        ) from exc


def _preference_response(
    projection: PreferenceProjection | None,
    preference: WhatsAppPreference | None = None,
    *,
    teacher_ci: str | None = None,
) -> WhatsAppPreferenceAdminResponse:
    if projection is None:
        return WhatsAppPreferenceAdminResponse(teacher_ci=teacher_ci or preference.teacher_ci, exists=False, phone_masked=None, is_verified=False, eligible=False, consent_revision=0, consent_source=None, consented_at=None, opted_out=False, opted_out_at=None, has_consent_evidence=False, has_opt_out_evidence=False)
    return WhatsAppPreferenceAdminResponse(
        teacher_ci=projection.teacher_ci, exists=True, phone_masked=projection.recipient_masked,
        is_verified=projection.is_verified, eligible=projection.eligible,
        consent_revision=projection.consent_revision, consent_source=projection.consent_source,
        consented_at=projection.consented_at, opted_out=projection.opted_out,
        opted_out_at=preference.opted_out_at if preference else None,
        has_consent_evidence=bool(preference and preference.consent_evidence),
        has_opt_out_evidence=bool(preference and preference.opt_out_evidence),
    )


def _preference_error(exc: WhatsAppPreferenceError) -> HTTPException:
    code = str(exc)
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND if code == "teacher_not_found" else status.HTTP_422_UNPROCESSABLE_ENTITY, detail={"code": code})


@router.get("/{ci}/whatsapp-preference", response_model=WhatsAppPreferenceAdminResponse)
def get_whatsapp_preference(ci: str, _: User = Depends(require_admin), db: Session = Depends(get_db)) -> WhatsAppPreferenceAdminResponse:
    teacher = db.query(Teacher).filter(Teacher.ci == ci).one_or_none()
    if teacher is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail={"code": "teacher_not_found"})
    preference = db.query(WhatsAppPreference).filter(WhatsAppPreference.teacher_ci == ci).one_or_none()
    if preference is None:
        return _preference_response(None, teacher_ci=ci)
    return _preference_response(WhatsAppPreferenceService._project(preference), preference)


def _validated_payload(model, payload: dict):
    try:
        return model.model_validate(payload)
    except ValidationError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail={"code": "invalid_preference_request"}) from exc


@router.put("/{ci}/whatsapp-preference", response_model=WhatsAppPreferenceAdminResponse)
def put_whatsapp_preference(request: Request, ci: str, payload: dict, current_user: User = Depends(require_admin), db: Session = Depends(get_db)) -> WhatsAppPreferenceAdminResponse:
    data = _validated_payload(WhatsAppPreferencePutRequest, payload)
    try:
        projection = WhatsAppPreferenceService(db).put(ci, phone_e164=data.phone_e164, is_verified=data.is_verified, evidence=data.consent_evidence_reference, source=data.consent_source, consented_at=data.consented_at, actor_id=current_user.id, ip_address=request.client.host if request.client else None)
        preference = db.get(WhatsAppPreference, ci)
        db.commit()
        return _preference_response(projection, preference)
    except WhatsAppPreferenceError as exc:
        db.rollback()
        raise _preference_error(exc) from exc
    except Exception as exc:
        db.rollback()
        logger.error("WhatsApp preference mutation failed (%s)", type(exc).__name__)
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail={"code": "whatsapp_preference_mutation_failed"}) from exc


@router.post("/{ci}/whatsapp-preference/opt-out", response_model=WhatsAppPreferenceAdminResponse)
def opt_out_whatsapp_preference(request: Request, ci: str, payload: dict, current_user: User = Depends(require_admin), db: Session = Depends(get_db)) -> WhatsAppPreferenceAdminResponse:
    data = _validated_payload(WhatsAppPreferenceOptOutRequest, payload)
    try:
        projection = WhatsAppPreferenceService(db).opt_out(ci, data.opt_out_evidence_reference, actor_id=current_user.id, ip_address=request.client.host if request.client else None)
        preference = db.get(WhatsAppPreference, ci)
        db.commit()
        return _preference_response(projection, preference)
    except WhatsAppPreferenceError as exc:
        db.rollback()
        raise _preference_error(exc) from exc
    except Exception as exc:
        db.rollback()
        logger.error("WhatsApp opt-out failed (%s)", type(exc).__name__)
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail={"code": "whatsapp_preference_mutation_failed"}) from exc


@router.post("", response_model=TeacherResponse, status_code=status.HTTP_201_CREATED)
def create_teacher(
    request: Request,
    payload: TeacherCreate,
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> TeacherResponse:
    """Create a new teacher manually."""
    try:
        existing = db.query(Teacher).filter(Teacher.ci == payload.ci).first()
        if existing:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Ya existe un docente con CI {payload.ci}",
            )

        teacher = Teacher(
            ci=payload.ci,
            full_name=payload.full_name,
            email=payload.email,
            phone=payload.phone,
            gender=payload.gender,
            external_permanent=payload.external_permanent,
            academic_level=payload.academic_level,
            profession=payload.profession,
            specialty=payload.specialty,
            bank=payload.bank,
            account_number=payload.account_number,
            nit=payload.nit,
            sap_code=payload.sap_code,
            invoice_retention=payload.invoice_retention,
        )
        db.add(teacher)

        log_activity(
            db,
            "create_teacher",
            "teachers",
            f"Docente creado: {teacher.full_name} (CI: {teacher.ci})",
            user=current_user,
            details={"ci": teacher.ci, "full_name": teacher.full_name},
            request=request,
        )

        db.commit()
        db.refresh(teacher)

        return TeacherResponse.model_validate(teacher)
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        logger.exception("Failed to create teacher: %s", exc)
        raise HTTPException(status_code=500, detail="No se pudo crear el docente") from exc


@router.put("/{ci}", response_model=TeacherResponse)
def update_teacher(
    request: Request,
    ci: str,
    payload: TeacherUpdate,
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> TeacherResponse:
    """Update an existing teacher's information. Supports CI change with cascade."""
    try:
        teacher = db.query(Teacher).filter(Teacher.ci == ci).first()
        if teacher is None:
            raise HTTPException(status_code=404, detail="Docente no encontrado")

        update_data = payload.model_dump(exclude_unset=True)
        new_ci = update_data.pop("ci", None)

        # The service inserts the replacement parent before repointing every current
        # child, which is safe with PostgreSQL's immediate foreign-key constraints.
        if new_ci and new_ci != ci:
            try:
                teacher = TeacherIdentityService(db).change_ci(ci, new_ci, corrected_by=current_user.id)
            except TeacherIdentityConflict as exc:
                raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc

        # Update remaining fields
        for field, value in update_data.items():
            setattr(teacher, field, value)

        log_activity(
            db,
            "update_teacher",
            "teachers",
            f"Docente actualizado: {teacher.full_name} (CI: {teacher.ci})" + (f" [CI cambiado: {ci} → {new_ci}]" if new_ci and new_ci != ci else ""),
            user=current_user,
            details={"old_ci": ci, "new_ci": new_ci or ci, "fields_updated": list(update_data.keys()) + (["ci"] if new_ci and new_ci != ci else [])},
            request=request,
        )

        db.commit()
        db.refresh(teacher)

        return TeacherResponse.model_validate(teacher)
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        logger.exception("Failed to update teacher %s: %s", ci, exc)
        raise HTTPException(status_code=500, detail="No se pudo actualizar el docente") from exc


@router.put("/{ci}/photo", response_model=TeacherResponse)
def upload_teacher_photo(
    request: Request,
    ci: str,
    file: UploadFile = File(...),
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> TeacherResponse:
    """Upload or replace a teacher profile photo."""
    new_filename: str | None = None
    old_filename: str | None = None
    try:
        teacher = db.query(Teacher).filter(Teacher.ci == ci).first()
        if teacher is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Docente no encontrado")

        new_filename, content_type = save_upload_file(file)
        old_filename = apply_photo_metadata(teacher, new_filename, content_type)

        log_activity(
            db,
            "upload_teacher_photo",
            "teachers",
            f"Foto de docente actualizada: {teacher.full_name} (CI: {teacher.ci})",
            user=current_user,
            details={"ci": teacher.ci, "content_type": content_type},
            request=request,
        )

        db.commit()
        db.refresh(teacher)
        delete_photo_file(old_filename)
        return TeacherResponse.model_validate(teacher)
    except HTTPException:
        delete_photo_file(new_filename)
        raise
    except Exception as exc:
        db.rollback()
        delete_photo_file(new_filename)
        logger.exception("Failed to upload teacher photo for %s: %s", ci, exc)
        raise HTTPException(status_code=500, detail="No se pudo actualizar la foto del docente") from exc
    finally:
        file.file.close()


@router.delete("/{ci}/photo", response_model=TeacherResponse)
def delete_teacher_photo(
    request: Request,
    ci: str,
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> TeacherResponse:
    """Remove a teacher profile photo association and delete its file best-effort."""
    old_filename: str | None = None
    try:
        teacher = db.query(Teacher).filter(Teacher.ci == ci).first()
        if teacher is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Docente no encontrado")

        old_filename = clear_photo_metadata(teacher)

        log_activity(
            db,
            "delete_teacher_photo",
            "teachers",
            f"Foto de docente eliminada: {teacher.full_name} (CI: {teacher.ci})",
            user=current_user,
            details={"ci": teacher.ci},
            request=request,
        )

        db.commit()
        db.refresh(teacher)
        delete_photo_file(old_filename)
        return TeacherResponse.model_validate(teacher)
    except HTTPException:
        raise
    except Exception as exc:
        db.rollback()
        logger.exception("Failed to delete teacher photo for %s: %s", ci, exc)
        raise HTTPException(status_code=500, detail="No se pudo eliminar la foto del docente") from exc


@router.get("/{ci}/photo/download")
def download_teacher_photo(
    ci: str,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> FileResponse:
    """Download a teacher photo through an authenticated, basename-confined path."""
    teacher = db.query(Teacher).filter(Teacher.ci == ci).first()
    if teacher is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Docente no encontrado")

    photo_path = resolve_teacher_photo_path(teacher.photo_filename)
    if photo_path is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Foto de docente no encontrada")

    extension = photo_path.suffix.lower()
    media_type = {
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
    }[extension]
    safe_ci = "".join(char if char.isalnum() or char in "-_" else "_" for char in teacher.ci)
    return FileResponse(
        path=photo_path,
        filename=f"Foto_Docente_{safe_ci}{extension}",
        media_type=media_type,
        headers={"X-Content-Type-Options": "nosniff"},
    )


@router.get("/{ci}/schedule/pdf")
def download_teacher_schedule(
    request: Request,
    ci: str,
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Response:
    """Download the active-period weekly schedule for one teacher as a PDF grid."""
    teacher = db.query(Teacher).filter(Teacher.ci == ci).first()
    if teacher is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Docente no encontrado")

    active_period = app_settings_service.get_active_academic_period(db)
    workloads = effective_workloads(
        db,
        academic_period=active_period,
        target_date=active_period_effective_date(active_period),
        teacher_ci=teacher.ci,
    )
    pdf = generate_schedule_pdf(teacher, workloads)
    log_activity(
        db,
        "export_teacher_schedule",
        "teachers",
        f"Horario de docente exportado en PDF: {teacher.full_name}",
        user=current_user,
        details={
            "teacher_ci": teacher.ci,
            "academic_period": active_period,
            "source_count": len(workloads),
        },
        request=request,
    )
    db.commit()

    return Response(
        content=pdf,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{schedule_download_filename(teacher.full_name)}"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.put("/designations/{designation_id}/contract-dates", response_model=DesignationResponse)
def update_designation_contract_dates(
    request: Request,
    designation_id: int,
    payload: DesignationContractDatesUpdate,
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> DesignationResponse:
    """Reject the retired mutable contract-date workflow without changing legacy data."""
    del request, designation_id, payload, current_user, db
    raise HTTPException(
        status_code=status.HTTP_410_GONE,
        detail=(
            "Las fechas de contrato ya no son editables. Emite el contrato inmutable desde "
            "Contratos; las fechas históricas existentes se conservan sin cambios."
        ),
    )


MAX_TEACHER_PROFILE_UPLOAD_BYTES = 10 * 1024 * 1024


async def _teacher_profile_json_bytes(file: UploadFile) -> bytes:
    filename = file.filename or "upload.bin"
    if Path(filename).suffix.lower() != ".json":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El importador seguro de perfiles admite únicamente archivos .json audit_envelope.",
        )
    content = await file.read(MAX_TEACHER_PROFILE_UPLOAD_BYTES + 1)
    if not content:
        raise HTTPException(status_code=400, detail="El archivo está vacío.")
    if len(content) > MAX_TEACHER_PROFILE_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="El archivo supera el límite de 10 MB.")
    return content


def _teacher_profile_response(plan: TeacherProfileImportPlan) -> TeacherProfileImportPreviewResponse:
    return TeacherProfileImportPreviewResponse(
        digest=plan.digest,
        parsed_format=plan.parsed_format,
        academic_period=plan.academic_period,
        scope=plan.scope,
        policy=plan.policy,
        total_rows=plan.total_rows,
        rows_with_fills=plan.rows_with_fills,
        can_apply=plan.can_apply,
        identity=plan.identity.__dict__,
        fields={name: counts.__dict__ for name, counts in plan.fields.items()},
        warnings=plan.warnings,
        errors=plan.errors,
    )


@router.post("/import/preview", response_model=TeacherProfileImportPreviewResponse)
async def preview_teacher_profiles(
    file: UploadFile = File(...),
    academic_period: str = Query(..., description="Período académico explícito, ej: II/2026"),
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> TeacherProfileImportPreviewResponse:
    try:
        content = await _teacher_profile_json_bytes(file)
        return _teacher_profile_response(
            TeacherProfileImportService().preview(db, content, academic_period)
        )
    finally:
        await file.close()


@router.post(
    "/import",
    response_model=TeacherProfileImportApplyResponse,
    status_code=status.HTTP_201_CREATED,
)
async def import_teacher_profiles(
    request: Request,
    file: UploadFile = File(...),
    academic_period: str = Query(..., description="Período académico explícito, ej: II/2026"),
    confirmation_digest: str = Query(..., min_length=64, max_length=64),
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> TeacherProfileImportApplyResponse:
    try:
        content = await _teacher_profile_json_bytes(file)
        plan = TeacherProfileImportService().apply(
            db,
            content,
            academic_period,
            confirmation_digest,
        )
        log_activity(
            db,
            "import_teacher_profiles",
            "upload",
            f"Perfiles docentes confirmados: {plan.total_rows} filas para {academic_period}",
            user=current_user,
            details={
                "digest": plan.digest,
                "format": plan.parsed_format,
                "academic_period": academic_period,
                "scope": plan.scope,
                "policy": plan.policy,
                "total_rows": plan.total_rows,
                "field_fills": {name: counts.fills for name, counts in plan.fields.items()},
            },
            request=request,
        )
        db.commit()
        return TeacherProfileImportApplyResponse(
            **_teacher_profile_response(plan).model_dump(),
            applied=True,
        )
    except TeacherProfileImportError as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail="\n".join(exc.errors)) from exc
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        # Database exception strings may include bound values. Log only the
        # exception class so uploaded profile PII can never reach application logs.
        logger.error("Teacher profile import failed (%s)", type(exc).__name__)
        raise HTTPException(status_code=500, detail="No se pudo importar los perfiles docentes.") from exc
    finally:
        await file.close()


@router.post("/upload", status_code=status.HTTP_410_GONE)
async def retired_teacher_list_upload(
    file: UploadFile = File(...),
    _: User = Depends(require_admin),
):
    """Fail closed instead of silently applying the unsafe legacy upsert."""
    await file.close()
    raise HTTPException(
        status_code=status.HTTP_410_GONE,
        detail=(
            "La carga directa fue retirada porque podía sobrescribir datos y confundir "
            "NOMBRE con Nombre del Banco. Usa Cargas > Lista de Docentes > "
            "Generar vista previa y luego Confirmar e importar."
        ),
    )


class BulkDeleteRequest(PydanticBaseModel):
    teacher_cis: list[str]


class BulkStatusRequest(PydanticBaseModel):
    teacher_cis: list[str]
    is_active: bool


def _identity(teacher: Teacher) -> dict[str, str]:
    return {"ci": teacher.ci, "full_name": teacher.full_name}


@router.post("/bulk-status", status_code=status.HTTP_200_OK)
def bulk_set_teacher_status(
    request: Request,
    payload: BulkStatusRequest,
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Give teachers de baja or reactivate them. Reversible; designations, payroll and history are untouched."""
    if not payload.teacher_cis:
        raise HTTPException(400, detail="No se seleccionaron docentes")

    changed: list[Teacher] = []
    unchanged = 0
    errors: list[str] = []
    for ci in dict.fromkeys(payload.teacher_cis):
        teacher = db.query(Teacher).filter(Teacher.ci == ci).first()
        if teacher is None:
            errors.append(f"CI {ci}: no encontrado")
        elif teacher.is_active == payload.is_active:
            unchanged += 1
        else:
            teacher.is_active = payload.is_active
            changed.append(teacher)

    if changed:
        verb, past = ("reactivate_teachers", "reactivado(s)") if payload.is_active else ("deactivate_teachers", "dado(s) de baja")
        log_activity(
            db,
            verb,
            "teachers",
            f"{len(changed)} docente(s) {past}",
            user=current_user,
            details={"teachers": [_identity(teacher) for teacher in changed]},
            request=request,
        )
    db.commit()

    return {"updated": len(changed), "unchanged": unchanged, "errors": errors}


def _deletion_refusal(teacher: Teacher, reasons: list[str]) -> str:
    return (
        f"No se puede eliminar a {teacher.full_name}: tiene {', '.join(reasons)}. "
        "Dalo de baja para conservar su historial."
    )


@router.post("/bulk-delete", status_code=status.HTTP_200_OK)
def bulk_delete_teachers(
    request: Request,
    payload: BulkDeleteRequest,
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Delete teachers for good. Only those no stored history refers to are removed; the rest come back as blocked."""
    if not payload.teacher_cis:
        raise HTTPException(400, detail="No se seleccionaron docentes")

    deleted: list[Teacher] = []
    blocked: list[dict] = []
    errors = []

    stored_history = teacher_lifecycle_service.StoredHistory(db)
    for ci in dict.fromkeys(payload.teacher_cis):
        teacher = db.query(Teacher).filter(Teacher.ci == ci).first()
        if teacher:
            name = teacher.full_name
            reasons = teacher_lifecycle_service.deletion_blockers(db, ci, stored_history)
            if reasons:
                blocked.append({**_identity(teacher), "reasons": reasons})
                continue
            try:
                # Delete associated user accounts: match by teacher_ci link OR by ci (same identity)
                db.execute(
                    text("DELETE FROM users WHERE (teacher_ci = :ci OR ci = :ci) AND role = 'docente'"),
                    {"ci": ci},
                )
                identity = _identity(teacher)
                db.delete(teacher)
                db.flush()
                deleted.append(identity)
            except Exception as e:
                errors.append(f"{name}: {str(e)}")
        else:
            errors.append(f"CI {ci}: no encontrado")

    log_activity(
        db,
        "bulk_delete_teachers",
        "teachers",
        f"{len(deleted)} docente(s) eliminado(s)",
        user=current_user,
        details={
            "deleted": len(deleted),
            "requested": len(payload.teacher_cis),
            "errors": errors,
            "deleted_teachers": deleted,
            "blocked_teachers": [{"ci": item["ci"], "full_name": item["full_name"]} for item in blocked],
        },
        request=request,
    )

    db.commit()

    return {
        "deleted": len(deleted),
        "errors": errors,
        "blocked": blocked,
    }


@router.delete("/{ci}", status_code=status.HTTP_204_NO_CONTENT)
def delete_teacher(
    request: Request,
    ci: str,
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Delete a teacher for good; refused while any stored history (see teacher_lifecycle_service) refers to them."""
    try:
        teacher = db.query(Teacher).filter(Teacher.ci == ci).first()
        if teacher is None:
            raise HTTPException(status_code=404, detail="Docente no encontrado")

        reasons = teacher_lifecycle_service.deletion_blockers(db, ci)
        if reasons:
            raise HTTPException(status_code=409, detail=_deletion_refusal(teacher, reasons))

        name = teacher.full_name
        log_activity(
            db,
            "delete_teacher",
            "teachers",
            f"Docente eliminado: {name} (CI: {ci})",
            user=current_user,
            details={"ci": ci, "full_name": name},
            request=request,
        )

        db.delete(teacher)
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        logger.exception("Failed to delete teacher %s: %s", ci, exc)
        raise HTTPException(status_code=500, detail="No se pudo eliminar el docente") from exc
