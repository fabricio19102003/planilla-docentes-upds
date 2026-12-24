"""Files foreign students upload as proof of their migration situation, and the decisions on them (S6)."""
from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException, UploadFile
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, lazyload

from app.config import settings
from app.models.academic_records import Student
from app.models.migration_documents import (
    SUBMISSION_ALTERNATIVES, SUBMISSION_STATUSES, StudentMigrationSubmission,
)
from app.models.user import User
from app.services import (
    app_settings_service, migration_rules, migration_tickets, notification_copy, push_notifications,
)

STORAGE_DIR = "migration-submissions"
CATEGORY = "migration_documents"
# The accepted texts of each version are recorded in docs/legal/declaracion-documentos-migratorios.md.
CONSENT_VERSION = "2026-12.2"
UPLOAD_WINDOW = timedelta(hours=24)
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
ISSUE_FUTURE = "La fecha de emisión no puede ser futura"
PROOF_EXPIRED = "La constancia ya venció según la vigencia configurada; indica la fecha de vencimiento"
CONSENT_REQUIRED = ("Para enviar tu documento tienes que aceptar el uso de tus datos; recarga la página e inténtalo "
                    "de nuevo")
UPLOAD_LIMIT = "Alcanzaste el máximo de {limit} envíos en 24 horas. Vuelve a intentarlo más tarde."
NOT_DECIDED = "Solo se puede reabrir un documento aprobado o rechazado"
OTHER_IN_REVIEW = "El estudiante ya tiene otro documento en revisión"
DAYS_OUT_OF_RANGE = "Los días de vigencia deben ser un número entre {} y {}"
LIMIT_OUT_OF_RANGE = "El límite diario de envíos debe ser un número entre {} y {}"

# (status, decision source) -> notification title, message and type. An automatic decision never names Registro.
_NOTICES = {
    ("aprobado", "registro"): (notification_copy.MIGRATION_APPROVED_TITLE, notification_copy.MIGRATION_APPROVED,
                               "migration_document_approved"),
    ("aprobado", "automatica"): (notification_copy.MIGRATION_APPROVED_TITLE,
                                 notification_copy.MIGRATION_AUTO_APPROVED, "migration_document_approved"),
    ("rechazado", "registro"): (notification_copy.MIGRATION_REJECTED_TITLE, notification_copy.MIGRATION_REJECTED,
                                "migration_document_rejected"),
    ("rechazado", "automatica"): (notification_copy.MIGRATION_REJECTED_TITLE,
                                  notification_copy.MIGRATION_AUTO_REJECTED, "migration_document_rejected"),
}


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
        "issued_on": item.issued_on, "decision_source": item.decision_source,
        "reviewed_at": item.reviewed_at, "created_at": item.created_at,
    }


def decision_snapshot(item: StudentMigrationSubmission) -> dict[str, Any]:
    """The decision of a submission as the activity log keeps it."""
    def iso(value):
        return value.isoformat() if value else None

    return {"status": item.status, "decision_source": item.decision_source, "reason": item.rejection_reason,
            "expires_on": iso(item.expires_on), "issued_on": iso(item.issued_on),
            "reviewed_by": item.reviewed_by, "reviewed_at": iso(item.reviewed_at)}


def list_for_student(db: Session, student_id: int) -> list[StudentMigrationSubmission]:
    return (db.query(StudentMigrationSubmission).filter(StudentMigrationSubmission.student_id == student_id)
            .order_by(StudentMigrationSubmission.created_at.desc(), StudentMigrationSubmission.id.desc()).all())


def _in_review(db: Session, student_id: int) -> bool:
    return (db.query(StudentMigrationSubmission.id)
            .filter(StudentMigrationSubmission.student_id == student_id,
                    StudentMigrationSubmission.status == "en_revision").first()) is not None


def _check_upload_limit(db: Session, student_id: int, now: datetime) -> None:
    limit = app_settings_service.get_migration_daily_upload_limit(db)
    recent = (db.query(StudentMigrationSubmission.id)
              .filter(StudentMigrationSubmission.student_id == student_id,
                      StudentMigrationSubmission.created_at > now - UPLOAD_WINDOW).count())
    if recent >= limit:
        raise HTTPException(status_code=429, detail=UPLOAD_LIMIT.format(limit=limit))


def create(db: Session, student: Student, alternative: str, upload: UploadFile, consent_version: str,
           now: datetime) -> StudentMigrationSubmission:
    """``now`` is naive UTC: it dates the upload, the consent and the 24-hour limit."""
    if not student.is_foreign:
        raise HTTPException(status_code=403, detail=NOT_FOREIGN)
    if alternative not in SUBMISSION_ALTERNATIVES:
        raise HTTPException(status_code=422, detail=BAD_ALTERNATIVE)
    if consent_version != CONSENT_VERSION:
        raise HTTPException(status_code=422, detail=CONSENT_REQUIRED)
    if _in_review(db, student.id):
        raise HTTPException(status_code=409, detail=PENDING_EXISTS)
    _check_upload_limit(db, student.id, now)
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
        content_type=content_type, size_bytes=len(content), status="en_revision",
        consent_version=consent_version, consented_at=now, created_at=now)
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


def lock(db: Session, submission_id: int) -> StudentMigrationSubmission:
    """The submission, freshly read and locked before a change that depends on its state."""
    item = (db.query(StudentMigrationSubmission)
            .options(lazyload(StudentMigrationSubmission.student))  # FOR UPDATE refuses the eager outer join
            .filter(StudentMigrationSubmission.id == submission_id)
            .with_for_update().populate_existing().one_or_none())
    if item is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    return item


def _reviewable(db: Session, submission_id: int) -> StudentMigrationSubmission:
    item = lock(db, submission_id)
    if item.status != "en_revision":
        raise HTTPException(status_code=409, detail=NOT_PENDING)
    return item


def _clean_reason(reason: str) -> str:
    reason = (reason or "").strip()
    if not MIN_REASON <= len(reason) <= MAX_REASON:
        raise HTTPException(status_code=422, detail=REASON_LENGTH)
    return reason


def apply_decision(db: Session, item: StudentMigrationSubmission, status: str, *, source: str,
                   reviewer_id: Optional[int], issued_on: Optional[date] = None, expires_on: Optional[date] = None,
                   reason: Optional[str] = None) -> None:
    """Approve or reject a locked submission, by Registro or automatically: ticket and notification included."""
    item.status, item.decision_source, item.rejection_reason = status, source, reason
    item.issued_on, item.expires_on = issued_on, expires_on
    item.reviewed_by, item.reviewed_at = reviewer_id, datetime.utcnow()
    migration_tickets.resolve(db, item.id, reviewer_id)
    db.flush()
    title, message, notification_type = _NOTICES[status, source]
    push_notifications.notify_student(
        db, item.student_id, title=title, message=message.format(reason=reason),
        notification_type=notification_type, url=notification_copy.STUDENT_REENROLLMENT_URL)


def approve(db: Session, submission_id: int, expires_on: Optional[date], today: date, reviewer: User,
            issued_on: Optional[date] = None) -> StudentMigrationSubmission:
    item = _reviewable(db, submission_id)
    if issued_on is not None and issued_on > today:
        raise HTTPException(status_code=422, detail=ISSUE_FUTURE)
    if expires_on is not None and expires_on < today:
        raise HTTPException(status_code=422, detail=EXPIRY_PAST)
    if expires_on is None and item.alternative == migration_rules.PROOF_ALTERNATIVE:
        expires_on = migration_rules.proof_expiry(
            issued_on or migration_rules.bolivia_date(item.created_at),
            app_settings_service.get_migration_proof_validity_days(db))
        if expires_on < today:
            raise HTTPException(status_code=422, detail=PROOF_EXPIRED)
    apply_decision(db, item, "aprobado", source="registro", reviewer_id=reviewer.id, issued_on=issued_on,
                   expires_on=expires_on)
    return item


def reject(db: Session, submission_id: int, reason: str, reviewer: User) -> StudentMigrationSubmission:
    reason = _clean_reason(reason)
    item = _reviewable(db, submission_id)
    apply_decision(db, item, "rechazado", source="registro", reviewer_id=reviewer.id, reason=reason)
    return item


def reopen(db: Session, submission_id: int, reason: str,
           reviewer: User) -> tuple[StudentMigrationSubmission, dict[str, Any]]:
    """Return a decided submission to review with a ticket; also returns the decision it had."""
    reason = _clean_reason(reason)
    item = lock(db, submission_id)
    if item.status == "en_revision":
        raise HTTPException(status_code=409, detail=NOT_DECIDED)
    if _in_review(db, item.student_id):
        raise HTTPException(status_code=409, detail=OTHER_IN_REVIEW)
    previous = decision_snapshot(item)
    item.status, item.decision_source, item.rejection_reason = "en_revision", None, None
    item.issued_on, item.expires_on, item.reviewed_by, item.reviewed_at = None, None, None, None
    try:
        db.flush()
    except IntegrityError as exc:  # an upload at the same time: the partial unique index keeps one in review
        db.rollback()
        raise HTTPException(status_code=409, detail=OTHER_IN_REVIEW) from exc
    migration_tickets.open_ticket(db, item.id, origin="reapertura", reasons=[], note=reason, opened_by=reviewer.id)
    push_notifications.notify_student(
        db, item.student_id, title=notification_copy.MIGRATION_REOPENED_TITLE,
        message=notification_copy.MIGRATION_REOPENED, notification_type="migration_document_reopened",
        url=notification_copy.STUDENT_REENROLLMENT_URL)
    return item, previous


# ── Settings ─────────────────────────────────────────────────────────────────

def review_settings(db: Session) -> dict[str, int]:
    return {"proof_validity_days": app_settings_service.get_migration_proof_validity_days(db),
            "daily_upload_limit": app_settings_service.get_migration_daily_upload_limit(db)}


def save_review_settings(db: Session, proof_validity_days: int,
                         daily_upload_limit: int) -> tuple[dict[str, int], dict[str, int]]:
    """Returns the settings before and after."""
    changes = (
        (app_settings_service.KEY_MIGRATION_PROOF_VALIDITY_DAYS, proof_validity_days,
         app_settings_service.MIGRATION_PROOF_VALIDITY_RANGE, DAYS_OUT_OF_RANGE),
        (app_settings_service.KEY_MIGRATION_DAILY_UPLOAD_LIMIT, daily_upload_limit,
         app_settings_service.MIGRATION_DAILY_UPLOAD_RANGE, LIMIT_OUT_OF_RANGE),
    )
    for _key, value, (low, high), message in changes:
        if not low <= value <= high:
            raise HTTPException(status_code=422, detail=message.format(low, high))
    before = review_settings(db)
    for key, value, _bounds, _message in changes:
        app_settings_service.update_setting(db, key, str(value))
    return before, review_settings(db)
