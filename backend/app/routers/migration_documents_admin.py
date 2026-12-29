"""Staff API for the migration documents foreign students must present and the identity documents students upload."""
from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, StrictInt
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User
from app.services import migration_documents as service
from app.services import migration_review_queue as review_queue
from app.services import migration_submissions as submissions
from app.services import enrollment_progress, reenrollment, student_documents
from app.services.activity_logger import log_activity
from app.utils.auth import require_admin

router = APIRouter(prefix="/api/admin/migration-documents", tags=["migration-documents"])

MAX_LOGGED_NOTES = 200
MAX_NOTES = 1000


class TypeCreate(BaseModel):
    # The name is checked by the service so its messages are in Spanish.
    name: str
    requires_expiry: bool = False


class TypeUpdate(BaseModel):
    name: Optional[str] = None
    requires_expiry: Optional[bool] = None
    active: Optional[bool] = None
    position: Optional[int] = Field(None, ge=0)


class DocumentPayload(BaseModel):
    expires_on: Optional[date] = None
    notes: Optional[str] = Field(None, max_length=MAX_NOTES)


def _log(db: Session, request: Request, admin: User, action: str, description: str, details: dict) -> None:
    log_activity(db, action=action, category=submissions.CATEGORY, description=description, user=admin,
                 details=details, request=request)


def _logged(document: Optional[dict[str, Any]]) -> Optional[dict[str, Any]]:
    if document is None:
        return None
    return {"expires_on": document["expires_on"].isoformat() if document["expires_on"] else None,
            "notes": (document["notes"] or "")[:MAX_LOGGED_NOTES] or None}


def student_status(db: Session, student) -> dict[str, Any]:
    today = reenrollment.bolivia_today()
    return {"student_id": student.id, **service.status(db, student, today),
            "document": student_documents.summary(db, student, today)}


@router.get("/types")
def list_types(db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    return service.list_types(db)


@router.post("/types", status_code=201)
def create_type(payload: TypeCreate, request: Request, db: Session = Depends(get_db),
                admin: User = Depends(require_admin)):
    doc_type = service.create_type(db, payload.name, payload.requires_expiry)
    after = service.type_payload(doc_type)
    _log(db, request, admin, "create_migration_document_type", f"Agregó el documento migratorio {doc_type.name}",
         {"type_id": doc_type.id, "before": None, "after": after})
    db.commit()
    return after


@router.put("/types/{type_id}")
def update_type(type_id: int, payload: TypeUpdate, request: Request, db: Session = Depends(get_db),
                admin: User = Depends(require_admin)):
    changes = {key: value for key, value in payload.model_dump().items() if value is not None}
    before, doc_type = service.update_type(db, type_id, changes)
    enrollment_progress.after_document_types_change(db, datetime.utcnow())
    after = service.type_payload(doc_type)
    _log(db, request, admin, "update_migration_document_type", f"Cambió el documento migratorio {doc_type.name}",
         {"type_id": doc_type.id, "before": before, "after": after})
    db.commit()
    return after


@router.post("/types/{type_id}/deactivate")
def deactivate_type(type_id: int, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_admin)):
    before, doc_type = service.deactivate_type(db, type_id)
    enrollment_progress.after_document_types_change(db, datetime.utcnow())
    after = service.type_payload(doc_type)
    _log(db, request, admin, "deactivate_migration_document_type",
         f"Desactivó el documento migratorio {doc_type.name}", {"type_id": doc_type.id, "before": before, "after": after})
    db.commit()
    return after


@router.get("/students/{student_id}")
def get_student(student_id: int, db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    return student_status(db, service.get_student(db, student_id))


@router.put("/students/{student_id}/documents/{type_id}")
def save_document(student_id: int, type_id: int, payload: DocumentPayload, request: Request,
                  db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    student, before, after = service.save_document(db, student_id, type_id, payload.expires_on, payload.notes, admin)
    enrollment_progress.after_document_decision(db, student.id, datetime.utcnow())
    _log(db, request, admin, "save_migration_document",
         f"Registró un documento migratorio del estudiante {student.document_number}",
         {"student_id": student.id, "document_type_id": type_id, "before": _logged(before), "after": _logged(after)})
    db.commit()
    return student_status(db, student)


@router.delete("/students/{student_id}/documents/{type_id}")
def remove_document(student_id: int, type_id: int, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_admin)):
    student, before = service.remove_document(db, student_id, type_id)
    enrollment_progress.after_document_decision(db, student.id, datetime.utcnow())
    _log(db, request, admin, "remove_migration_document",
         f"Quitó un documento migratorio del estudiante {student.document_number}",
         {"student_id": student.id, "document_type_id": type_id, "before": _logged(before), "after": None})
    db.commit()
    return student_status(db, student)


# ── Files uploaded by students ───────────────────────────────────────────────

class ApprovePayload(BaseModel):
    expires_on: Optional[date] = None
    issued_on: Optional[date] = None


class ReasonPayload(BaseModel):
    # Length is checked by the service so the message is in Spanish.
    reason: str = Field(..., max_length=2000)


Side = Literal["front", "back"]


def inline_file(item, side: Side = "front") -> FileResponse:
    """The stored file shown in the browser; the type comes from the verified bytes, never from the upload."""
    path, content_type = submissions.stored_file(item, side)
    cedula = submissions.kind_of(item) == submissions.CEDULA_KIND
    name = f"{'cedula-identidad' if cedula else 'documento-migratorio'}-{item.id}"
    if item.back_file_path is not None:
        name += "-reverso" if side == "back" else "-anverso"
    return FileResponse(path, media_type=content_type, headers={
        "Content-Disposition": f'inline; filename="{name}.{submissions.EXTENSIONS[content_type]}"',
        "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store"})


class SettingsPayload(BaseModel):
    # The ranges are checked by the service so the messages are in Spanish.
    proof_validity_days: StrictInt
    daily_upload_limit: StrictInt


@router.get("/settings")
def get_settings(db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    return submissions.review_settings(db)


@router.put("/settings")
def save_settings(payload: SettingsPayload, request: Request, db: Session = Depends(get_db),
                  admin: User = Depends(require_admin)):
    before, after = submissions.save_review_settings(db, payload.proof_validity_days, payload.daily_upload_limit)
    _log(db, request, admin, "update_migration_review_settings", "Cambió la configuración de documentos migratorios",
         {"before": before, "after": after})
    db.commit()
    return after


@router.get("/review-queue")
def get_review_queue(status: str = "en_revision", search: Optional[str] = Query(None, max_length=100),
                     page: int = Query(1, ge=1),
                     page_size: int = Query(review_queue.DEFAULT_PAGE_SIZE, ge=1, le=review_queue.MAX_PAGE_SIZE),
                     kind: str = review_queue.ALL_KINDS,
                     db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    return review_queue.review_queue(db, status, search, page, page_size, reenrollment.bolivia_today(), kind)


@router.get("/submissions")
def list_submissions(status: Optional[str] = None, student_id: Optional[int] = None, db: Session = Depends(get_db),
                     _admin: User = Depends(require_admin)):
    return submissions.list_pending_or_all(db, status, student_id)


@router.get("/submissions/{submission_id}/file")
def submission_file(submission_id: int, side: Side = "front", db: Session = Depends(get_db),
                    _admin: User = Depends(require_admin)):
    return inline_file(submissions.get(db, submission_id), side)


def _review_logged(item) -> dict[str, Any]:
    return {"submission_id": item.id, "student_id": item.student_id, "alternative": item.alternative,
            **submissions.decision_snapshot(item)}


@router.post("/submissions/{submission_id}/approve")
def approve_submission(submission_id: int, request: Request, payload: ApprovePayload = ApprovePayload(),
                       db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    item = submissions.approve(db, submission_id, payload.expires_on, reenrollment.bolivia_today(), admin,
                               payload.issued_on)
    _log(db, request, admin, "approve_migration_submission",
         f"Aprobó {submissions.noun(item)} del estudiante {item.student.document_number}", _review_logged(item))
    db.commit()
    return submissions.payload(item)


@router.post("/submissions/{submission_id}/reject")
def reject_submission(submission_id: int, payload: ReasonPayload, request: Request, db: Session = Depends(get_db),
                      admin: User = Depends(require_admin)):
    item = submissions.reject(db, submission_id, payload.reason, admin)
    _log(db, request, admin, "reject_migration_submission",
         f"Rechazó {submissions.noun(item)} del estudiante {item.student.document_number}", _review_logged(item))
    db.commit()
    return submissions.payload(item)


@router.post("/submissions/{submission_id}/reopen")
def reopen_submission(submission_id: int, payload: ReasonPayload, request: Request, db: Session = Depends(get_db),
                      admin: User = Depends(require_admin)):
    item, previous = submissions.reopen(db, submission_id, payload.reason, admin)
    _log(db, request, admin, "reopen_migration_submission",
         f"Reabrió {submissions.noun(item)} del estudiante {item.student.document_number}",
         {"submission_id": item.id, "student_id": item.student_id, "before": previous, "reason": payload.reason.strip()})
    db.commit()
    return submissions.payload(item)
