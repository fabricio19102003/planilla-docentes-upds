"""Files foreign students upload as proof of their migration situation, and Registro's review of them (S6)."""
from __future__ import annotations

import uuid
from datetime import date, datetime
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException, UploadFile
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import settings
from app.models.academic_records import Student
from app.models.migration_documents import (
    SUBMISSION_ALTERNATIVES, SUBMISSION_STATUSES, StudentMigrationSubmission,
)
from app.models.user import User
from app.services import notification_copy, push_notifications

STORAGE_DIR = "migration-submissions"
MAX_BYTES = 10 * 1024 * 1024
MIN_REASON, MAX_REASON = 5, 500
ALTERNATIVE_LABELS = {
    "visto_fronterizo": "Tarjeta vecinal fronteriza (visto fronterizo)",
    "documento_mercosur": "Residencia MERCOSUR (documento MERCOSUR)",
    "constancia_tramite": ("Hoja de entrada a trámite (constancia de inicio del trámite de visto fronterizo "
                           "o residencia MERCOSUR)"),
}
EXTENSIONS = {"application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}

NOT_FOREIGN = "Solo los estudiantes extranjeros presentan documentos migratorios"
BAD_ALTERNATIVE = "Elige una de las alternativas: visto fronterizo, documento MERCOSUR o constancia de trámite"
BAD_FILE = "El archivo debe ser un PDF o una foto JPG, PNG o WebP válida"
EMPTY_FILE = "El archivo está vacío"
TOO_LARGE = "El archivo supera el tamaño máximo de 10 MB"
PENDING_EXISTS = "Ya tienes un documento en revisión"
NOT_FOUND = "Documento no encontrado"
NOT_PENDING = "Solo se puede revisar un documento que está en revisión"
REASON_LENGTH = f"El motivo debe tener entre {MIN_REASON} y {MAX_REASON} caracteres"
EXPIRY_PAST = "La fecha de vencimiento no puede ser anterior a hoy"


def detect_content_type(content: bytes) -> Optional[str]:
    """The real type from the first bytes; the client's name and content type are never trusted."""
    if content.startswith(b"%PDF-"):
        return "application/pdf"
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if content.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if len(content) >= 12 and content.startswith(b"RIFF") and content[8:12] == b"WEBP":
        return "image/webp"
    return None


def _base_dir() -> Path:
    return Path(settings.UPLOAD_DIR) / STORAGE_DIR


def payload(item: StudentMigrationSubmission) -> dict[str, Any]:
    return {
        "id": item.id, "student_id": item.student_id, "alternative": item.alternative,
        "alternative_label": ALTERNATIVE_LABELS[item.alternative], "original_name": item.original_name,
        "content_type": item.content_type, "size_bytes": item.size_bytes, "status": item.status,
        "rejection_reason": item.rejection_reason, "expires_on": item.expires_on,
        "reviewed_at": item.reviewed_at, "created_at": item.created_at,
    }


def list_for_student(db: Session, student_id: int) -> list[StudentMigrationSubmission]:
    return (db.query(StudentMigrationSubmission).filter(StudentMigrationSubmission.student_id == student_id)
            .order_by(StudentMigrationSubmission.created_at.desc(), StudentMigrationSubmission.id.desc()).all())


def create(db: Session, student: Student, alternative: str, upload: UploadFile) -> StudentMigrationSubmission:
    if not student.is_foreign:
        raise HTTPException(status_code=403, detail=NOT_FOREIGN)
    if alternative not in SUBMISSION_ALTERNATIVES:
        raise HTTPException(status_code=422, detail=BAD_ALTERNATIVE)
    pending = (db.query(StudentMigrationSubmission.id)
               .filter(StudentMigrationSubmission.student_id == student.id,
                       StudentMigrationSubmission.status == "en_revision").first())
    if pending is not None:
        raise HTTPException(status_code=409, detail=PENDING_EXISTS)
    content = upload.file.read(MAX_BYTES + 1)
    if len(content) > MAX_BYTES:
        raise HTTPException(status_code=422, detail=TOO_LARGE)
    if not content:
        raise HTTPException(status_code=422, detail=EMPTY_FILE)
    content_type = detect_content_type(content)
    if content_type is None:
        raise HTTPException(status_code=422, detail=BAD_FILE)
    relative = f"{STORAGE_DIR}/{student.id}/{uuid.uuid4()}.{EXTENSIONS[content_type]}"
    target = Path(settings.UPLOAD_DIR) / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(content)
    original = Path((upload.filename or "").replace("\\", "/")).name[:255] or "documento"
    item = StudentMigrationSubmission(
        student_id=student.id, alternative=alternative, file_path=relative, original_name=original,
        content_type=content_type, size_bytes=len(content), status="en_revision")
    db.add(item)
    try:
        db.flush()
    except IntegrityError as exc:  # two uploads at once: the partial unique index keeps one in review
        target.unlink(missing_ok=True)
        db.rollback()
        raise HTTPException(status_code=409, detail=PENDING_EXISTS) from exc
    except Exception:
        target.unlink(missing_ok=True)
        raise
    return item


def discard_file(relative: str) -> None:
    """Remove a stored file whose row was not committed."""
    (Path(settings.UPLOAD_DIR) / relative).unlink(missing_ok=True)


def get(db: Session, submission_id: int, student_id: Optional[int] = None) -> StudentMigrationSubmission:
    item = db.get(StudentMigrationSubmission, submission_id)
    if item is None or (student_id is not None and item.student_id != student_id):
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    return item


def stored_file(item: StudentMigrationSubmission) -> Path:
    """The file on disk; refuses anything that resolves outside the storage directory."""
    base = _base_dir().resolve()
    path = (Path(settings.UPLOAD_DIR) / item.file_path).resolve()
    if base not in path.parents or not path.is_file():
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    return path


def list_pending_or_all(db: Session, status: Optional[str] = None,
                        student_id: Optional[int] = None) -> list[dict[str, Any]]:
    if status is not None and status not in SUBMISSION_STATUSES:
        raise HTTPException(status_code=422, detail="Estado desconocido")
    query = db.query(StudentMigrationSubmission, Student).join(Student, Student.id == StudentMigrationSubmission.student_id)
    if status is not None:
        query = query.filter(StudentMigrationSubmission.status == status)
    if student_id is not None:
        query = query.filter(StudentMigrationSubmission.student_id == student_id)
    # Pending first, then the most recent.
    rows = query.order_by(StudentMigrationSubmission.created_at.desc(), StudentMigrationSubmission.id.desc()).all()
    rows.sort(key=lambda row: row[0].status != "en_revision")
    return [{**payload(item), "student_name": f"{student.first_names} {student.last_names}".strip(),
             "student_document_number": student.document_number} for item, student in rows]


def _reviewable(db: Session, submission_id: int) -> StudentMigrationSubmission:
    item = get(db, submission_id)
    if item.status != "en_revision":
        raise HTTPException(status_code=409, detail=NOT_PENDING)
    return item


def approve(db: Session, submission_id: int, expires_on: Optional[date], today: date,
            reviewer: User) -> StudentMigrationSubmission:
    item = _reviewable(db, submission_id)
    if expires_on is not None and expires_on < today:
        raise HTTPException(status_code=422, detail=EXPIRY_PAST)
    item.status, item.expires_on, item.rejection_reason = "aprobado", expires_on, None
    item.reviewed_by, item.reviewed_at = reviewer.id, datetime.utcnow()
    db.flush()
    push_notifications.notify_student(
        db, item.student_id, title=notification_copy.MIGRATION_APPROVED_TITLE,
        message=notification_copy.MIGRATION_APPROVED, notification_type="migration_document_approved",
        url=notification_copy.STUDENT_REENROLLMENT_URL)
    return item


def reject(db: Session, submission_id: int, reason: str, reviewer: User) -> StudentMigrationSubmission:
    reason = (reason or "").strip()
    if not MIN_REASON <= len(reason) <= MAX_REASON:
        raise HTTPException(status_code=422, detail=REASON_LENGTH)
    item = _reviewable(db, submission_id)
    item.status, item.rejection_reason, item.expires_on = "rechazado", reason, None
    item.reviewed_by, item.reviewed_at = reviewer.id, datetime.utcnow()
    db.flush()
    push_notifications.notify_student(
        db, item.student_id, title=notification_copy.MIGRATION_REJECTED_TITLE,
        message=notification_copy.MIGRATION_REJECTED.format(reason=reason),
        notification_type="migration_document_rejected", url=notification_copy.STUDENT_REENROLLMENT_URL)
    return item
