from __future__ import annotations

import json
import re
from datetime import date
from typing import Any, Callable, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.config import settings
from app.models.academic_management import (
    AcademicGroup,
    AcademicProgram,
    AcademicSubject,
    Classroom,
    SubjectOffering,
    TeacherAvailability,
)
from app.models.user import User
from app.schemas.academic_management import (
    ScheduleViewResponse,
    AvailabilityCreate,
    AvailabilityCompatibilityQuery,
    AvailabilityResponse,
    AvailabilityUpdate,
    CatalogUsageResponse,
    ClassroomCreate,
    ClassroomResponse,
    ClassroomUpdate,
    DesignationBootstrapApplyResponse,
    DesignationBootstrapAliasSelections,
    DesignationBootstrapPreviewResponse,
    DesignationBootstrapResolutionContextResponse,
    CompatibleTeacherResponse,
    GroupCreate,
    GroupResponse,
    GroupUpdate,
    OfferingCreate,
    OfferingResponse,
    OfferingUpdate,
    ProgramCreate,
    ProgramResponse,
    ProgramUpdate,
    PaginatedCompatibleTeachersResponse,
    ScheduleAssignmentCorrection,
    ScheduleAssignmentCreate,
    ScheduleAssignmentReplace,
    ScheduleAssignmentResponse,
    ScheduleBulkReplaceRequest,
    ScheduleBulkReplaceResponse,
    ScheduleBulkRevertRequest,
    ScheduleBulkRevertResponse,
    ScheduleBatchRequest,
    ScheduleBatchResponse,
    ScheduleBlockCreate,
    ScheduleBlockResponse,
    ScheduleBlockUpdate,
    ScheduleDraftCreate,
    ScheduleDraftResponse,
    ScheduleDraftUpdate,
    SchedulePublicationCloneRequest,
    SchedulePublicationPreviewRequest,
    SchedulePublicationPreviewResponse,
    SchedulePublicationPublishRequest,
    SchedulePublicationResponse,
    ScheduleWorkloadResponse,
    SubjectCreate,
    SubjectResponse,
    SubjectUpdate,
)
from app.services import academic_management_service as service
from app.services import subject_categories
from app.services import schedule_planner_bulk_service as bulk_service
from app.services import academic_schedule_publication_service as publication_service
from app.services.academic_schedule_export import export_filename, schedule_workbook
from app.services.academic_schedule_conflicts_service import schedule_conflicts
from app.services import designation_schedule_loader_service as loader_service
from app.services.academic_schedule_view_service import normalized_group, schedule_view
from app.services.designation_bootstrap_preview import (
    WorkbookValidationError,
    build_designation_bootstrap_preview,
    preflight_xlsx,
)
from app.services.designation_bootstrap_apply import (
    DesignationBootstrapApplyError,
    apply_designation_bootstrap,
)
from app.services.designation_bootstrap_resolution import (
    DesignationBootstrapResolutionError,
    build_designation_bootstrap_alias_artifact,
    build_designation_bootstrap_resolution_context,
)
from app.services.activity_logger import log_activity
from app.schemas.designation_change import (
    DesignationChangePreview,
    DesignationChangeRequest,
    DesignationChangeResult,
    PublicationPayrollSimulation,
    PublicationPayrollSimulationRequest,
    TeacherChangeHistoryItem,
    TeacherDesignationSummary,
)
from app.services import (
    app_settings_service, classroom_catalog_service, designation_change_service, payroll_simulation_service,
)
from app.services.designation_change_service import (
    DesignationChangeBlocked, DesignationChangeNotFound, DesignationUndoBlocked,
)
from app.utils.auth import require_admin

router = APIRouter(
    prefix="/api/admin/academic-management",
    tags=["academic-management"],
    dependencies=[Depends(require_admin)],
)

MAX_BOOTSTRAP_WORKBOOK_BYTES = 20 * 1024 * 1024
MAX_BOOTSTRAP_ALIAS_BYTES = 1024 * 1024
XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _validate_bootstrap_upload(upload: UploadFile) -> None:
    if not upload.filename or not upload.filename.lower().endswith(".xlsx"):
        raise HTTPException(415, detail="Each workbook must use the .xlsx extension.")
    if upload.content_type != XLSX_MEDIA_TYPE:
        raise HTTPException(415, detail="Each workbook must use the XLSX media type.")


async def _read_bootstrap_inputs(
    official_workbook: UploadFile,
    salary_workbook: UploadFile,
    alias_resolution: UploadFile | None,
) -> tuple[bytes, bytes, bytes | None]:
    _validate_bootstrap_upload(official_workbook)
    _validate_bootstrap_upload(salary_workbook)
    if alias_resolution is not None and (
        not alias_resolution.filename
        or not alias_resolution.filename.lower().endswith(".json")
        or alias_resolution.content_type != "application/json"
    ):
        raise HTTPException(415, detail="Alias resolution must be a JSON file.")
    official_content = await official_workbook.read(MAX_BOOTSTRAP_WORKBOOK_BYTES + 1)
    salary_content = await salary_workbook.read(MAX_BOOTSTRAP_WORKBOOK_BYTES + 1)
    alias_content = (
        await alias_resolution.read(MAX_BOOTSTRAP_ALIAS_BYTES + 1)
        if alias_resolution is not None else None
    )
    if not official_content or not salary_content:
        raise HTTPException(400, detail="Both XLSX workbooks are required.")
    if max(len(official_content), len(salary_content)) > MAX_BOOTSTRAP_WORKBOOK_BYTES:
        raise HTTPException(413, detail="A workbook exceeds the 20 MiB limit.")
    if alias_content is not None and (not alias_content or len(alias_content) > MAX_BOOTSTRAP_ALIAS_BYTES):
        raise HTTPException(413 if alias_content else 400, detail="Alias resolution is empty or too large.")
    try:
        preflight_xlsx(official_content)
        preflight_xlsx(salary_content)
    except WorkbookValidationError as exc:
        raise HTTPException(400, detail={"code": exc.code}) from exc
    return official_content, salary_content, alias_content


@router.post(
    "/designation-bootstrap/preview",
    response_model=DesignationBootstrapPreviewResponse,
)
async def preview_designation_bootstrap(
    official_workbook: UploadFile = File(),
    salary_workbook: UploadFile = File(),
    alias_resolution: UploadFile | None = File(default=None),
    academic_period: str = Form(min_length=1, max_length=30),
    effective_date: date = Form(),
    program_identity: str = Form(min_length=1, max_length=200),
    db: Session = Depends(get_db),
):
    academic_period = " ".join(academic_period.split()).upper()
    program_identity = " ".join(program_identity.split())
    if not academic_period or not re.fullmatch(r"[A-Z0-9]+/[0-9]{4}", academic_period.upper()):
        raise HTTPException(422, detail="academic_period is malformed.")
    if not program_identity:
        raise HTTPException(422, detail="program_identity is required.")
    official_content, salary_content, alias_content = await _read_bootstrap_inputs(
        official_workbook, salary_workbook, alias_resolution,
    )
    return build_designation_bootstrap_preview(
        db,
        official_content=official_content,
        salary_content=salary_content,
        academic_period=academic_period,
        effective_date=effective_date,
        program_identity=program_identity,
        alias_content=alias_content,
    )


@router.post(
    "/designation-bootstrap/resolution-context",
    response_model=DesignationBootstrapResolutionContextResponse,
)
async def designation_bootstrap_resolution_context(
    official_workbook: UploadFile = File(),
    salary_workbook: UploadFile = File(),
    academic_period: str = Form(min_length=1, max_length=30),
    effective_date: date = Form(),
):
    official_content, salary_content, _alias_content = await _read_bootstrap_inputs(
        official_workbook, salary_workbook, None,
    )
    try:
        return build_designation_bootstrap_resolution_context(
            official_content=official_content,
            salary_content=salary_content,
            academic_period=" ".join(academic_period.split()).upper(),
            effective_date=effective_date,
            signing_key=settings.JWT_SECRET,
        )
    except DesignationBootstrapResolutionError as exc:
        raise HTTPException(409, detail={"code": exc.code}) from exc


@router.post("/designation-bootstrap/alias-artifact")
async def designation_bootstrap_alias_artifact(
    official_workbook: UploadFile = File(),
    salary_workbook: UploadFile = File(),
    academic_period: str = Form(min_length=1, max_length=30),
    effective_date: date = Form(),
    resolution_token: str = Form(min_length=1, max_length=2048),
    selections: str = Form(min_length=2, max_length=200_000),
):
    official_content, salary_content, _alias_content = await _read_bootstrap_inputs(
        official_workbook, salary_workbook, None,
    )
    try:
        parsed_selections = DesignationBootstrapAliasSelections.model_validate_json(selections)
        artifact = build_designation_bootstrap_alias_artifact(
            official_content=official_content,
            salary_content=salary_content,
            academic_period=" ".join(academic_period.split()).upper(),
            effective_date=effective_date,
            resolution_token=resolution_token,
            teacher_selections=[item.model_dump() for item in parsed_selections.teacher_selections],
            subject_selections=[item.model_dump() for item in parsed_selections.subject_selections],
            signing_key=settings.JWT_SECRET,
        )
    except (DesignationBootstrapResolutionError, ValidationError, json.JSONDecodeError) as exc:
        code = exc.code if isinstance(exc, DesignationBootstrapResolutionError) else "invalid_alias_selections"
        raise HTTPException(409, detail={"code": code}) from exc
    return Response(
        content=artifact,
        media_type="application/json",
        headers={
            "Cache-Control": "no-store",
            "Content-Disposition": 'attachment; filename="designation-alias-v2.json"',
        },
    )


@router.post(
    "/designation-bootstrap/apply",
    response_model=DesignationBootstrapApplyResponse,
)
async def apply_designation_bootstrap_endpoint(
    official_workbook: UploadFile = File(),
    salary_workbook: UploadFile = File(),
    alias_resolution: UploadFile | None = File(default=None),
    academic_period: str = Form(min_length=1, max_length=30),
    effective_date: date = Form(),
    program_identity: str = Form(min_length=1, max_length=200),
    confirmation_digest: str = Form(min_length=64, max_length=64, pattern=r"^[0-9a-f]{64}$"),
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    academic_period = " ".join(academic_period.split()).upper()
    program_identity = " ".join(program_identity.split())
    if not academic_period or not re.fullmatch(r"[A-Z0-9]+/[0-9]{4}", academic_period):
        raise HTTPException(422, detail="academic_period is malformed.")
    if not program_identity:
        raise HTTPException(422, detail="program_identity is required.")
    official_content, salary_content, alias_content = await _read_bootstrap_inputs(
        official_workbook, salary_workbook, alias_resolution,
    )
    try:
        result = apply_designation_bootstrap(
            db,
            official_content=official_content,
            salary_content=salary_content,
            alias_content=alias_content,
            academic_period=academic_period,
            effective_date=effective_date,
            program_identity=program_identity,
            confirmation_digest=confirmation_digest,
            actor=user,
        )
        db.commit()
        return result
    except DesignationBootstrapApplyError as exc:
        db.rollback()
        raise HTTPException(409, detail={"code": exc.code}) from exc
    except Exception:
        db.rollback()
        raise


def _audit(
    db: Session, request: Request, user: User, action: str, entity_type: str,
    extra_details: Callable[[Any], dict[str, Any]] | None = None,
):
    action_labels = {
        "create": "creado", "update": "actualizado", "deactivate": "desactivado",
        "reactivate": "reactivado", "archive": "archivado", "delete": "eliminado", "replace": "reemplazado",
        "correct": "corregido", "publish": "publicado", "clone": "clonado",
    }
    entity_labels = {
        "academic_program": "Programa académico",
        "academic_subject": "Asignatura",
        "subject_offering": "Oferta académica",
        "academic_group": "Grupo académico",
        "classroom": "Aula",
        "teacher_availability": "Disponibilidad docente",
        "academic_schedule_draft": "Borrador de horario",
        "academic_schedule_block": "Bloque de horario",
        "academic_schedule_assignment": "Asignación docente",
        "academic_schedule_publication": "Publicación de horario",
    }

    def record(entity: Any) -> None:
        log_activity(
            db,
            action=f"{action}_{entity_type}",
            category="academic_management",
            description=f"{entity_labels[entity_type]} {action_labels[action]}",
            user=user,
            details={"entity_id": entity.id, **(extra_details(entity) if extra_details else {})},
            request=request,
        )
    return record


def _audit_bulk(db: Session, request: Request, user: User, action: str, description: str):
    """Audit callback for bulk planner operations: one entry per request, with what it touched."""
    def record(details: dict[str, Any]) -> None:
        log_activity(
            db,
            action=action,
            category="academic_management",
            description=description,
            user=user,
            details=details,
            request=request,
        )
    return record


def _availability_response(item: TeacherAvailability) -> AvailabilityResponse:
    response = AvailabilityResponse.model_validate(item)
    return response.model_copy(update={"teacher_name": item.teacher.full_name if item.teacher else None})


def _compatibility_query(
    academic_period: str = Query(min_length=1, max_length=30),
    weekday: str = Query(),
    start_time: str = Query(),
    end_time: str = Query(),
) -> AvailabilityCompatibilityQuery:
    try:
        return AvailabilityCompatibilityQuery.model_validate({
            "academic_period": academic_period,
            "weekday": weekday,
            "start_time": start_time,
            "end_time": end_time,
        })
    except ValidationError as exc:
        raise RequestValidationError(exc.errors()) from exc


@router.get("/programs", response_model=list[ProgramResponse])
def list_programs(search: str | None = None, db: Session = Depends(get_db)):
    return service.list_catalog(db, AcademicProgram, search)


@router.post("/programs", response_model=ProgramResponse, status_code=201)
def create_program(payload: ProgramCreate, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.create_entity(db, AcademicProgram, payload.model_dump(), _audit(db, request, user, "create", "academic_program"))


@router.put("/programs/{entity_id}", response_model=ProgramResponse)
def update_program(entity_id: int, payload: ProgramUpdate, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.update_entity(db, service.get_or_404(db, AcademicProgram, entity_id), payload.model_dump(), _audit(db, request, user, "update", "academic_program"))


@router.post("/programs/{entity_id}/deactivate", response_model=ProgramResponse)
def deactivate_program(entity_id: int, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.deactivate_entity(db, service.get_or_404(db, AcademicProgram, entity_id), _audit(db, request, user, "deactivate", "academic_program"))


@router.post("/programs/{entity_id}/reactivate", response_model=ProgramResponse)
def reactivate_program(entity_id: int, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.reactivate_entity(db, service.get_or_404(db, AcademicProgram, entity_id), _audit(db, request, user, "reactivate", "academic_program"))


@router.get("/programs/{entity_id}/usage", response_model=CatalogUsageResponse)
def program_usage(entity_id: int, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.catalog_usage(db, service.get_or_404(db, AcademicProgram, entity_id))


@router.get("/subjects", response_model=list[SubjectResponse])
def list_subjects(search: str | None = None, db: Session = Depends(get_db)):
    return service.list_catalog(db, AcademicSubject, search)


@router.post("/subjects", response_model=SubjectResponse, status_code=201)
def create_subject(payload: SubjectCreate, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    def category_details(entity: AcademicSubject) -> dict[str, Any]:
        return {} if entity.category is None else {"category_before": None, "category_after": entity.category}

    return service.create_entity(
        db, AcademicSubject, payload.model_dump(), _audit(db, request, user, "create", "academic_subject", category_details)
    )


@router.put("/subjects/{entity_id}", response_model=SubjectResponse)
def update_subject(entity_id: int, payload: SubjectUpdate, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    subject = service.get_or_404(db, AcademicSubject, entity_id)
    before = subject.category
    values = payload.model_dump()
    if "category" not in payload.model_fields_set:
        del values["category"]  # a client that does not know the field must not clear the classification
    elif values["category"] != before:
        subject_categories.refuse_change_while_held(db, subject)

    def category_details(entity: AcademicSubject) -> dict[str, Any]:
        changed = "category" in values and entity.category != before
        return {"category_before": before, "category_after": entity.category} if changed else {}

    return service.update_entity(db, subject, values, _audit(db, request, user, "update", "academic_subject", category_details))


@router.post("/subjects/{entity_id}/deactivate", response_model=SubjectResponse)
def deactivate_subject(entity_id: int, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.deactivate_entity(db, service.get_or_404(db, AcademicSubject, entity_id), _audit(db, request, user, "deactivate", "academic_subject"))


@router.post("/subjects/{entity_id}/reactivate", response_model=SubjectResponse)
def reactivate_subject(entity_id: int, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.reactivate_entity(db, service.get_or_404(db, AcademicSubject, entity_id), _audit(db, request, user, "reactivate", "academic_subject"))


@router.get("/subjects/{entity_id}/usage", response_model=CatalogUsageResponse)
def subject_usage(entity_id: int, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.catalog_usage(db, service.get_or_404(db, AcademicSubject, entity_id))


@router.get("/offerings", response_model=list[OfferingResponse])
def list_offerings(db: Session = Depends(get_db)):
    return service.list_catalog(db, SubjectOffering)


@router.post("/offerings", response_model=OfferingResponse, status_code=201)
def create_offering(payload: OfferingCreate, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.create_entity(db, SubjectOffering, payload.model_dump(), _audit(db, request, user, "create", "subject_offering"))


@router.put("/offerings/{entity_id}", response_model=OfferingResponse)
def update_offering(entity_id: int, payload: OfferingUpdate, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.update_entity(db, service.get_or_404(db, SubjectOffering, entity_id), payload.model_dump(), _audit(db, request, user, "update", "subject_offering"))


@router.post("/offerings/{entity_id}/deactivate", response_model=OfferingResponse)
def deactivate_offering(entity_id: int, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.deactivate_entity(db, service.get_or_404(db, SubjectOffering, entity_id), _audit(db, request, user, "deactivate", "subject_offering"))


@router.post("/offerings/{entity_id}/reactivate", response_model=OfferingResponse)
def reactivate_offering(entity_id: int, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.reactivate_entity(db, service.get_or_404(db, SubjectOffering, entity_id), _audit(db, request, user, "reactivate", "subject_offering"))


@router.get("/offerings/{entity_id}/usage", response_model=CatalogUsageResponse)
def offering_usage(entity_id: int, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.catalog_usage(db, service.get_or_404(db, SubjectOffering, entity_id))


@router.get("/groups", response_model=list[GroupResponse])
def list_groups(db: Session = Depends(get_db)):
    return service.list_catalog(db, AcademicGroup)


@router.post("/groups", response_model=GroupResponse, status_code=201)
def create_group(payload: GroupCreate, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.create_entity(db, AcademicGroup, payload.model_dump(), _audit(db, request, user, "create", "academic_group"))


@router.put("/groups/{entity_id}", response_model=GroupResponse)
def update_group(entity_id: int, payload: GroupUpdate, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.update_entity(db, service.get_or_404(db, AcademicGroup, entity_id), payload.model_dump(), _audit(db, request, user, "update", "academic_group"))


@router.post("/groups/{entity_id}/deactivate", response_model=GroupResponse)
def deactivate_group(entity_id: int, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.deactivate_entity(db, service.get_or_404(db, AcademicGroup, entity_id), _audit(db, request, user, "deactivate", "academic_group"))


@router.post("/groups/{entity_id}/reactivate", response_model=GroupResponse)
def reactivate_group(entity_id: int, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.reactivate_entity(db, service.get_or_404(db, AcademicGroup, entity_id), _audit(db, request, user, "reactivate", "academic_group"))


@router.get("/groups/{entity_id}/usage", response_model=CatalogUsageResponse)
def group_usage(entity_id: int, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.catalog_usage(db, service.get_or_404(db, AcademicGroup, entity_id))


@router.get("/classrooms", response_model=list[ClassroomResponse])
def list_classrooms(search: str | None = None, db: Session = Depends(get_db)):
    return service.list_catalog(db, Classroom, search)


@router.post("/classrooms", response_model=ClassroomResponse, status_code=201)
def create_classroom(payload: ClassroomCreate, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.create_entity(db, Classroom, payload.model_dump(), _audit(db, request, user, "create", "classroom"))


@router.put("/classrooms/{entity_id}", response_model=ClassroomResponse)
def update_classroom(entity_id: int, payload: ClassroomUpdate, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.update_entity(db, service.get_or_404(db, Classroom, entity_id), payload.model_dump(), _audit(db, request, user, "update", "classroom"))


@router.post("/classrooms/{entity_id}/deactivate", response_model=ClassroomResponse)
def deactivate_classroom(entity_id: int, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.deactivate_entity(db, service.get_or_404(db, Classroom, entity_id), _audit(db, request, user, "deactivate", "classroom"))


@router.post("/classrooms/{entity_id}/reactivate", response_model=ClassroomResponse)
def reactivate_classroom(entity_id: int, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.reactivate_entity(db, service.get_or_404(db, Classroom, entity_id), _audit(db, request, user, "reactivate", "classroom"))


@router.get("/classrooms/{entity_id}/usage", response_model=CatalogUsageResponse)
def classroom_usage(entity_id: int, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    return service.catalog_usage(db, service.get_or_404(db, Classroom, entity_id))


@router.post("/classroom-catalog/preview")
def preview_classroom_catalog(db: Session = Depends(get_db)):
    return classroom_catalog_service.preview_catalog(db)


@router.post("/classroom-catalog/apply")
def apply_classroom_catalog(request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    try:
        plan = classroom_catalog_service.apply_catalog(db)
    except Exception:
        db.rollback()
        raise
    log_activity(
        db,
        action="classroom_catalog_sync",
        category="academic_management",
        description=f"Catálogo de aulas: {len(plan['create'])} nuevas, {len(plan['update'])} corregidas",
        user=user,
        details={
            "created": len(plan["create"]),
            "updated": [item["code"] for item in plan["update"]],
            "conflicts": [item["code"] for item in plan["conflicts"]],
        },
        request=request,
    )
    db.commit()
    return plan


@router.get("/availability", response_model=list[AvailabilityResponse])
def list_teacher_availability(
    teacher_ci: str = Query(min_length=1), academic_period: str = Query(min_length=1), db: Session = Depends(get_db)
):
    return [_availability_response(item) for item in service.list_availability(db, teacher_ci, academic_period)]


@router.post("/availability", response_model=AvailabilityResponse, status_code=201)
def create_availability(payload: AvailabilityCreate, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    values = payload.model_dump()
    service.ensure_references(db, values)
    service.ensure_availability_no_overlap(db, values)
    item = service.create_entity(db, TeacherAvailability, values, _audit(db, request, user, "create", "teacher_availability"))
    return _availability_response(item)


@router.put("/availability/{entity_id}", response_model=AvailabilityResponse)
def update_availability(entity_id: int, payload: AvailabilityUpdate, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    values = payload.model_dump()
    service.ensure_references(db, values)
    service.ensure_availability_no_overlap(db, values, entity_id)
    item = service.update_entity(db, service.get_or_404(db, TeacherAvailability, entity_id), values, _audit(db, request, user, "update", "teacher_availability"))
    return _availability_response(item)


@router.post("/availability/{entity_id}/deactivate", response_model=AvailabilityResponse)
def deactivate_availability(entity_id: int, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    item = service.deactivate_entity(db, service.get_or_404(db, TeacherAvailability, entity_id), _audit(db, request, user, "deactivate", "teacher_availability"))
    return _availability_response(item)


@router.post("/availability/{entity_id}/reactivate", response_model=AvailabilityResponse)
def reactivate_availability(entity_id: int, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    item = service.reactivate_entity(db, service.get_or_404(db, TeacherAvailability, entity_id), _audit(db, request, user, "reactivate", "teacher_availability"))
    return _availability_response(item)


@router.get("/availability/compatible-teachers", response_model=list[CompatibleTeacherResponse])
def list_compatible_teachers(
    query: AvailabilityCompatibilityQuery = Depends(_compatibility_query),
    db: Session = Depends(get_db),
):
    return service.compatible_teachers(
        db, query.academic_period, query.weekday, query.start_time, query.end_time
    )


@router.get("/schedule-drafts", response_model=list[ScheduleDraftResponse])
def list_schedule_drafts(
    program_id: int | None = Query(default=None, gt=0),
    academic_period: str | None = Query(default=None, min_length=1, max_length=30),
    db: Session = Depends(get_db),
):
    return service.list_schedule_drafts(db, program_id, academic_period)


@router.post("/schedule-drafts", response_model=ScheduleDraftResponse, status_code=201)
def create_schedule_draft(
    payload: ScheduleDraftCreate,
    request: Request,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    return service.create_schedule_draft(
        db, payload.model_dump(), _audit(db, request, user, "create", "academic_schedule_draft")
    )


@router.put("/schedule-drafts/{draft_id}", response_model=ScheduleDraftResponse)
def update_schedule_draft(
    draft_id: int,
    payload: ScheduleDraftUpdate,
    request: Request,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    return service.update_schedule_draft(
        db, draft_id, payload.model_dump(), _audit(db, request, user, "update", "academic_schedule_draft")
    )


@router.post("/schedule-drafts/{draft_id}/archive", response_model=ScheduleDraftResponse)
def archive_schedule_draft(
    draft_id: int,
    request: Request,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    return service.archive_schedule_draft(
        db, draft_id, _audit(db, request, user, "archive", "academic_schedule_draft")
    )


@router.get("/schedule-drafts/{draft_id}/blocks", response_model=list[ScheduleBlockResponse])
def list_schedule_blocks(draft_id: int, db: Session = Depends(get_db)):
    return service.list_schedule_blocks(db, draft_id)


@router.post("/schedule-drafts/{draft_id}/blocks", response_model=ScheduleBlockResponse, status_code=201)
def create_schedule_block(
    draft_id: int,
    payload: ScheduleBlockCreate,
    request: Request,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    return service.save_schedule_block(
        db, draft_id, payload.model_dump(), before_commit=_audit(db, request, user, "create", "academic_schedule_block")
    )


@router.put("/schedule-drafts/{draft_id}/blocks/{block_id}", response_model=ScheduleBlockResponse)
def update_schedule_block(
    draft_id: int,
    block_id: int,
    payload: ScheduleBlockUpdate,
    request: Request,
    reference_date: date | None = Query(default=None),
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """`reference_date` (default: today in Bolivia) decides which assignments must keep fitting a moved block."""
    return service.save_schedule_block(
        db, draft_id, payload.model_dump(), block_id,
        _audit(db, request, user, "update", "academic_schedule_block"),
        reference_date,
    )


@router.post(
    "/schedule-drafts/{draft_id}/blocks/batch",
    response_model=ScheduleBatchResponse,
)
def batch_schedule_blocks(
    draft_id: int,
    payload: ScheduleBatchRequest,
    request: Request,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    return bulk_service.batch_blocks(
        db, draft_id, payload,
        _audit_bulk(db, request, user, "batch_academic_schedule_block", "Bloques de horario modificados en lote"),
    )


@router.get(
    "/schedule-drafts/{draft_id}/assignments",
    response_model=list[ScheduleAssignmentResponse],
)
def list_draft_schedule_assignments(draft_id: int, db: Session = Depends(get_db)):
    return service.list_draft_assignments(db, draft_id)


@router.post(
    "/schedule-drafts/{draft_id}/assignments/bulk-replace",
    response_model=ScheduleBulkReplaceResponse,
)
def bulk_replace_schedule_assignments(
    draft_id: int,
    payload: ScheduleBulkReplaceRequest,
    request: Request,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    return bulk_service.bulk_replace(
        db, draft_id, payload,
        _audit_bulk(
            db, request, user, "bulk_replace_academic_schedule_assignment",
            "Asignaciones docentes reemplazadas en bloque",
        ),
    )


@router.post(
    "/schedule-drafts/{draft_id}/assignments/bulk-revert",
    response_model=ScheduleBulkRevertResponse,
)
def bulk_revert_schedule_assignments(
    draft_id: int,
    payload: ScheduleBulkRevertRequest,
    request: Request,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    return bulk_service.bulk_revert(
        db, draft_id, payload.created_assignment_ids,
        _audit_bulk(
            db, request, user, "bulk_revert_academic_schedule_assignment",
            "Reemplazo docente en bloque deshecho",
        ),
    )


@router.delete("/schedule-drafts/{draft_id}/blocks/{block_id}", status_code=204)
def delete_schedule_block(
    draft_id: int,
    block_id: int,
    request: Request,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    service.delete_schedule_block(
        db, draft_id, block_id, _audit(db, request, user, "delete", "academic_schedule_block")
    )
    return Response(status_code=204)


@router.get(
    "/schedule-drafts/{draft_id}/blocks/{block_id}/assignments",
    response_model=list[ScheduleAssignmentResponse],
)
def list_schedule_assignments(draft_id: int, block_id: int, db: Session = Depends(get_db)):
    return service.list_schedule_assignments(db, draft_id, block_id)


@router.post(
    "/schedule-drafts/{draft_id}/blocks/{block_id}/assignments",
    response_model=ScheduleAssignmentResponse,
    status_code=201,
)
def create_schedule_assignment(
    draft_id: int,
    block_id: int,
    payload: ScheduleAssignmentCreate,
    request: Request,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    return service.create_schedule_assignment(
        db, draft_id, block_id, payload.model_dump(),
        _audit(db, request, user, "create", "academic_schedule_assignment"),
    )


@router.post(
    "/schedule-drafts/{draft_id}/blocks/{block_id}/assignments/replace",
    response_model=ScheduleAssignmentResponse,
    status_code=201,
)
def replace_schedule_assignment(
    draft_id: int,
    block_id: int,
    payload: ScheduleAssignmentReplace,
    request: Request,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    return service.replace_schedule_assignment(
        db, draft_id, block_id, payload.model_dump(),
        _audit(db, request, user, "replace", "academic_schedule_assignment"),
    )


@router.put(
    "/schedule-drafts/{draft_id}/blocks/{block_id}/assignments/{assignment_id}",
    response_model=ScheduleAssignmentResponse,
)
def correct_schedule_assignment(
    draft_id: int,
    block_id: int,
    assignment_id: int,
    payload: ScheduleAssignmentCorrection,
    request: Request,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    return service.correct_schedule_assignment(
        db, draft_id, block_id, assignment_id, payload.model_dump(),
        _audit(db, request, user, "correct", "academic_schedule_assignment"),
    )


@router.delete(
    "/schedule-drafts/{draft_id}/blocks/{block_id}/assignments/{assignment_id}",
    status_code=204,
)
def delete_schedule_assignment(
    draft_id: int,
    block_id: int,
    assignment_id: int,
    request: Request,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    service.delete_schedule_assignment(
        db, draft_id, block_id, assignment_id,
        _audit(db, request, user, "delete", "academic_schedule_assignment"),
    )
    return Response(status_code=204)


@router.get(
    "/schedule-drafts/{draft_id}/blocks/{block_id}/compatible-teachers",
    response_model=PaginatedCompatibleTeachersResponse,
    # The additive fields stay out of the payload unless the client asks for them.
    response_model_exclude_none=True,
)
def list_compatible_schedule_teachers(
    draft_id: int,
    block_id: int,
    effective_from: date = Query(),
    effective_to: date | None = Query(default=None),
    search: str | None = Query(default=None, max_length=120),
    page: int = Query(default=1, ge=1),
    per_page: int = Query(default=20, ge=1, le=100),
    include_unavailable: bool = Query(default=False),
    explain: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    if effective_to is not None and effective_to < effective_from:
        raise HTTPException(422, detail="La fecha final debe ser igual o posterior a la fecha inicial.")
    return service.compatible_schedule_teachers(
        db, draft_id, block_id, effective_from, effective_to, search, page, per_page,
        include_unavailable=include_unavailable, explain=explain,
    )


@router.get("/schedule-drafts/{draft_id}/workload", response_model=ScheduleWorkloadResponse)
def get_schedule_workload(
    draft_id: int,
    reference_date: date = Query(),
    db: Session = Depends(get_db),
):
    return service.schedule_workload_summary(db, draft_id, reference_date)


@router.post(
    "/schedule-drafts/{draft_id}/publication-preview",
    response_model=SchedulePublicationPreviewResponse,
)
def preview_schedule_publication(
    draft_id: int,
    payload: SchedulePublicationPreviewRequest,
    db: Session = Depends(get_db),
):
    return publication_service.preview_publication(db, draft_id, payload.effective_from)


@router.post(
    "/schedule-drafts/{draft_id}/payroll-simulation",
    response_model=PublicationPayrollSimulation,
)
def simulate_schedule_publication_payroll(
    draft_id: int,
    payload: PublicationPayrollSimulationRequest,
    db: Session = Depends(get_db),
):
    return payroll_simulation_service.simulate_publication(
        db, draft_id, payload.effective_from, payload.month, payload.year,
    )


@router.post(
    "/schedule-drafts/{draft_id}/publish",
    response_model=SchedulePublicationResponse,
    status_code=201,
)
def publish_schedule_draft(
    draft_id: int,
    payload: SchedulePublicationPublishRequest,
    request: Request,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    return publication_service.publish(
        db,
        draft_id,
        payload.effective_from,
        payload.preview_digest,
        user.id,
        _audit(db, request, user, "publish", "academic_schedule_publication"),
    )


@router.get("/schedule-publications", response_model=list[SchedulePublicationResponse])
def list_schedule_publications(
    program_id: int | None = Query(default=None, gt=0),
    academic_period: str | None = Query(default=None, min_length=1, max_length=30),
    db: Session = Depends(get_db),
):
    return publication_service.list_publications(db, program_id, academic_period)


@router.get(
    "/schedule-publications/{publication_id}",
    response_model=SchedulePublicationResponse,
)
def get_schedule_publication(publication_id: int, db: Session = Depends(get_db)):
    return publication_service.get_publication(db, publication_id)


@router.post(
    "/schedule-publications/{publication_id}/clone",
    response_model=ScheduleDraftResponse,
    status_code=201,
)
def clone_schedule_publication(
    publication_id: int,
    payload: SchedulePublicationCloneRequest,
    request: Request,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    return publication_service.clone_publication(
        db,
        publication_id,
        payload.name,
        _audit(db, request, user, "clone", "academic_schedule_draft"),
    )


def _schedule_view_query(
    db: Session,
    academic_period: str,
    source: Literal["current", "draft"],
    draft_id: int | None,
    reference: date | None,
    semester: int | None,
    group: str | None,
) -> dict:
    return schedule_view(
        db, academic_period=academic_period, source=source, reference=reference or date.today(),
        draft_id=draft_id, semester=semester, group=group,
    )


@router.get("/schedule-view", response_model=ScheduleViewResponse)
def get_schedule_view(
    academic_period: str = Query(min_length=1, max_length=30),
    source: Literal["current", "draft"] = Query(default="current"),
    draft_id: int | None = Query(default=None, gt=0),
    reference: date | None = Query(default=None, alias="date"),
    semester: int | None = Query(default=None, gt=0, le=20),
    group: str | None = Query(default=None, min_length=1, max_length=30),
    db: Session = Depends(get_db),
):
    return _schedule_view_query(db, academic_period, source, draft_id, reference, semester, group)


@router.get("/schedule-view/export")
def export_schedule_view(
    academic_period: str = Query(min_length=1, max_length=30),
    source: Literal["current", "draft"] = Query(default="current"),
    draft_id: int | None = Query(default=None, gt=0),
    reference: date | None = Query(default=None, alias="date"),
    semester: int | None = Query(default=None, gt=0, le=20),
    group: str | None = Query(default=None, min_length=1, max_length=30),
    db: Session = Depends(get_db),
):
    view = _schedule_view_query(db, academic_period, source, draft_id, reference, semester, group)
    filename = export_filename(academic_period, semester, normalized_group(group) if group else None)
    return Response(
        content=schedule_workbook(view),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/schedule-conflicts")
def get_schedule_conflicts(
    academic_period: str = Query(min_length=1, max_length=30),
    source: Literal["current", "draft"] = Query(default="current"),
    draft_id: int | None = Query(default=None, gt=0),
    reference: date | None = Query(default=None, alias="date"),
    load_threshold: float = Query(default=40, gt=0, le=80),
    db: Session = Depends(get_db),
):
    return schedule_conflicts(
        db, academic_period=academic_period, source=source, reference=reference or date.today(),
        draft_id=draft_id, load_threshold=load_threshold,
    )


async def _read_designation_workbook(workbook: UploadFile) -> bytes:
    _validate_bootstrap_upload(workbook)
    content = await workbook.read(MAX_BOOTSTRAP_WORKBOOK_BYTES + 1)
    if not content:
        raise HTTPException(400, detail="El Excel de designación está vacío.")
    if len(content) > MAX_BOOTSTRAP_WORKBOOK_BYTES:
        raise HTTPException(413, detail="El Excel supera el límite de 20 MiB.")
    try:
        preflight_xlsx(content)
    except WorkbookValidationError as exc:
        raise HTTPException(400, detail="El archivo no es un Excel válido.") from exc
    return content


@router.post("/designation-load/preview")
async def preview_designation_load(
    academic_period: str = Form(min_length=1, max_length=30),
    effective_from: date = Form(),
    program_id: int | None = Form(default=None, gt=0),
    workbook: UploadFile = File(),
    db: Session = Depends(get_db),
):
    content = await _read_designation_workbook(workbook)
    try:
        return loader_service.preview_load(
            db, academic_period=academic_period.strip(), effective_from=effective_from,
            workbook=content, program_id=program_id,
        )
    except loader_service.LoaderInputError as exc:
        raise HTTPException(400, detail=str(exc)) from exc


@router.post("/designation-load/apply", status_code=201)
async def apply_designation_load(
    request: Request,
    academic_period: str = Form(min_length=1, max_length=30),
    effective_from: date = Form(),
    digest: str = Form(min_length=64, max_length=64),
    program_id: int | None = Form(default=None, gt=0),
    workbook: UploadFile = File(),
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    content = await _read_designation_workbook(workbook)
    try:
        result = loader_service.apply_load(
            db, academic_period=academic_period.strip(), effective_from=effective_from,
            workbook=content, digest=digest, program_id=program_id,
        )
    # Both refusals happen while planning, before any write.
    except loader_service.LoaderInputError as exc:
        raise HTTPException(400, detail=str(exc)) from exc
    except loader_service.LoaderBlocked as exc:
        message = ("La designación cambió desde la vista previa. Genera una nueva vista previa."
                   if exc.code == "stale_preview" else "La designación no se puede cargar.")
        raise HTTPException(409, detail={
            "code": exc.code, "message": message, "blockers": exc.preview["blockers"],
        }) from exc
    except Exception:
        db.rollback()
        raise
    log_activity(
        db,
        action="designation_schedule_load",
        category="academic_management",
        description=f"Designación {academic_period} cargada al borrador {result['draft_name']}",
        user=user,
        details={
            "draft_id": result["draft_id"], "effective_from": effective_from.isoformat(),
            "designations": result["designation_ids"], "created": result["created"],
        },
        request=request,
    )
    db.commit()
    return result


@router.get("/designation-changes/designations", response_model=list[TeacherDesignationSummary])
def list_designations_for_change(
    academic_period: str = Query(min_length=1, max_length=20),
    teacher_ci: str = Query(min_length=1, max_length=20),
    db: Session = Depends(get_db),
):
    return [
        TeacherDesignationSummary.model_validate(item, from_attributes=True)
        for item in designation_change_service.list_teacher_designations(db, academic_period, teacher_ci)
    ]


@router.get("/designation-changes", response_model=list[TeacherChangeHistoryItem])
def list_designation_changes(
    academic_period: str | None = Query(default=None, min_length=1, max_length=20),
    db: Session = Depends(get_db),
):
    period = academic_period or app_settings_service.get_active_academic_period(db)
    return designation_change_service.list_changes(db, period)


@router.post("/designation-changes/preview", response_model=DesignationChangePreview)
def preview_designation_change(payload: DesignationChangeRequest, db: Session = Depends(get_db)):
    try:
        return designation_change_service.preview_change(db, payload)
    except DesignationChangeNotFound as exc:
        raise HTTPException(404, detail=str(exc)) from exc


@router.post("/designation-changes/apply", response_model=DesignationChangeResult, status_code=201)
def apply_designation_change(
    payload: DesignationChangeRequest,
    request: Request,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    try:
        result = designation_change_service.apply_change(db, payload, user)
    # Both refusals happen before any write (the preview runs inside a discarded savepoint).
    except DesignationChangeNotFound as exc:
        raise HTTPException(404, detail=str(exc)) from exc
    except DesignationChangeBlocked as exc:
        raise HTTPException(409, detail={
            "message": "El cambio de docente no se puede aplicar.",
            "blockers": [item.model_dump(mode="json") for item in exc.preview.blockers],
        }) from exc
    except IntegrityError as exc:
        # Lost a race against another apply on the same designation (unique key).
        db.rollback()
        raise HTTPException(409, detail={
            "message": "El cambio de docente no se puede aplicar.",
            "blockers": [{
                "code": "concurrent_change", "designation_id": None, "dates": [],
                "message": "Otro cambio modificó estas designaciones al mismo tiempo. Genera una nueva vista previa.",
            }],
        }) from exc
    except Exception:
        db.rollback()
        raise
    log_activity(
        db,
        action="teacher_change_designation",
        category="academic_management",
        description=f"Cambio de docente desde {payload.effective_from.isoformat()} hacia {payload.incoming_teacher_ci}",
        user=user,
        details={
            "effective_from": payload.effective_from.isoformat(),
            "scope": payload.scope,
            "incoming_teacher_ci": payload.incoming_teacher_ci,
            "change_id": result.change_id,
            "reason": payload.reason,
            "note": payload.note,
            "ended_designation_ids": result.ended_designation_ids,
            "created_designation_ids": result.created_designation_ids,
            "reassigned_assignment_ids": result.reassigned_assignment_ids,
        },
        request=request,
    )
    db.commit()
    return result


@router.post("/designation-changes/{change_id}/undo", response_model=TeacherChangeHistoryItem)
def undo_designation_change(
    change_id: int,
    request: Request,
    user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    try:
        item, details = designation_change_service.undo_change(db, change_id, user)
    # Refusals happen before any write.
    except DesignationChangeNotFound as exc:
        raise HTTPException(404, detail=str(exc)) from exc
    except DesignationUndoBlocked as exc:
        raise HTTPException(409, detail={
            "message": "El cambio de docente no se puede deshacer.",
            "blockers": [blocker.model_dump(mode="json") for blocker in exc.blockers],
        }) from exc
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, detail={
            "message": "El cambio de docente no se puede deshacer.",
            "blockers": [{
                "code": "concurrent_change", "designation_id": None, "dates": [],
                "message": "No se puede deshacer: otra persona modificó estas clases al mismo tiempo. "
                           "Actualiza el historial e intenta de nuevo.",
            }],
        }) from exc
    except Exception:
        db.rollback()
        raise
    log_activity(
        db,
        action="teacher_change_undo",
        category="academic_management",
        description=f"Cambio de docente {change_id} deshecho (desde {item.effective_from.isoformat()})",
        user=user,
        details=details,
        request=request,
    )
    db.commit()
    return item
