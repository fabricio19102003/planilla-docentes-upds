"""The identity document students upload, and the decisions on it (S6; enrollment-order S1).

Foreign students present a migratory document, nationals the cédula de identidad; ``TWO_SIDED_ALTERNATIVES`` says
which are uploaded with front and back.
"""
from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException, UploadFile
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, lazyload

from app.config import settings
from app.models.academic_records import Student
from app.models.migration_documents import (
    CEDULA_ALTERNATIVE, MIGRATORY_ALTERNATIVES, SUBMISSION_STATUSES, TWO_SIDED_ALTERNATIVES,
    StudentMigrationSubmission,
)
from app.models.user import User
from app.services import (
    app_settings_service, migration_rules, migration_tickets, notification_copy, push_notifications,
)

STORAGE_DIR = "migration-submissions"
CATEGORY = "migration_documents"
MIGRATORY_KIND, CEDULA_KIND = "migratorio", "cedula"
ALTERNATIVES_BY_KIND = {MIGRATORY_KIND: MIGRATORY_ALTERNATIVES, CEDULA_KIND: (CEDULA_ALTERNATIVE,)}
# The accepted texts of each version are recorded in docs/legal/declaracion-documentos-migratorios.md.
CONSENT_VERSIONS = {MIGRATORY_KIND: "2026-12.2", CEDULA_KIND: "cedula-2026-12"}
# How the activity log names the document of each kind.
DOCUMENT_NOUNS = {MIGRATORY_KIND: "un documento migratorio", CEDULA_KIND: "la cédula de identidad"}
UPLOAD_WINDOW = timedelta(hours=24)
MAX_BYTES = 10 * 1024 * 1024
MIN_REASON, MAX_REASON = 5, 500
ALTERNATIVE_LABELS = {
    "visto_fronterizo": "Tarjeta vecinal fronteriza (visto fronterizo)",
    "documento_mercosur": "Residencia MERCOSUR (documento MERCOSUR)",
    "constancia_tramite": ("Hoja de entrada a trámite (constancia de inicio del trámite de visto fronterizo "
                           "o residencia MERCOSUR)"),
    CEDULA_ALTERNATIVE: "Cédula de identidad",
}
EXTENSIONS = {"application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}

NOT_FOREIGN = "Solo los estudiantes extranjeros presentan documentos migratorios; sube tu cédula de identidad"
NOT_NATIONAL = "La cédula de identidad es solo para estudiantes nacionales; sube tu documento migratorio"
BACK_REQUIRED = "Falta el reverso de tu cédula de identidad; sube el anverso y el reverso"
DOCUMENT_BACK_REQUIRED = "Falta el reverso de tu documento; sube el anverso y el reverso"
BACK_NOT_ALLOWED = "Este documento se sube en un solo archivo"
FRONT_ERROR = "Anverso: {reason}"
BACK_ERROR = "Reverso: {reason}"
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
# The cédula is only decided by Registro.
_CEDULA_NOTICES = {
    ("aprobado", "registro"): (notification_copy.CEDULA_APPROVED_TITLE, notification_copy.CEDULA_APPROVED,
                               "migration_document_approved"),
    ("rechazado", "registro"): (notification_copy.CEDULA_REJECTED_TITLE, notification_copy.CEDULA_REJECTED,
                                "migration_document_rejected"),
}
_NOTICES_BY_KIND = {MIGRATORY_KIND: _NOTICES, CEDULA_KIND: _CEDULA_NOTICES}
_REOPENED = {
    MIGRATORY_KIND: (notification_copy.MIGRATION_REOPENED_TITLE, notification_copy.MIGRATION_REOPENED),
    CEDULA_KIND: (notification_copy.CEDULA_REOPENED_TITLE, notification_copy.CEDULA_REOPENED),
}


def kind_for(student: Student) -> str:
    """The kind of identity document the student has to present."""
    return MIGRATORY_KIND if student.is_foreign else CEDULA_KIND


def kind_of(item: StudentMigrationSubmission) -> str:
    return CEDULA_KIND if item.alternative == CEDULA_ALTERNATIVE else MIGRATORY_KIND


def sides_of(alternative: str) -> int:
    return 2 if alternative in TWO_SIDED_ALTERNATIVES else 1


def noun(item: StudentMigrationSubmission) -> str:
    return DOCUMENT_NOUNS[kind_of(item)]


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
        "document_kind": kind_of(item), "sides": sides_of(item.alternative),
        "has_back": item.back_file_path is not None,
        "back_original_name": item.back_original_name, "back_content_type": item.back_content_type,
        "back_size_bytes": item.back_size_bytes,
        "rejection_reason": item.rejection_reason, "expires_on": item.expires_on,
        "issued_on": item.issued_on, "decision_source": item.decision_source,
        "reviewed_at": item.reviewed_at, "created_at": item.created_at,
    }


def _progress():
    # Loaded late: the enrollments read document statuses, which are built on this module.
    from app.services import enrollment_progress

    return enrollment_progress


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


@dataclass(frozen=True)
class _File:
    """An uploaded file that passed the size and type checks."""

    content: bytes
    content_type: str
    original_name: str


def _read(upload: UploadFile, error: str = "{reason}") -> _File:
    content = upload.file.read(MAX_BYTES + 1)
    content_type = detect_content_type(content)
    reason = (TOO_LARGE if len(content) > MAX_BYTES else EMPTY_FILE if not content
              else BAD_FILE if content_type is None else None)
    if reason is not None:
        raise HTTPException(status_code=422, detail=error.format(reason=reason))
    original = Path((upload.filename or "").replace("\\", "/")).name[:255] or "documento"
    return _File(content, content_type, original)


def _check_alternative(student: Student, alternative: str) -> str:
    """The student's kind of document, refusing an alternative of the other one."""
    kind = kind_for(student)
    if alternative not in ALTERNATIVES_BY_KIND[kind]:
        detail = (NOT_FOREIGN if kind == CEDULA_KIND
                  else NOT_NATIONAL if alternative == CEDULA_ALTERNATIVE else BAD_ALTERNATIVE)
        raise HTTPException(status_code=422, detail=detail)
    return kind


def create(db: Session, student: Student, alternative: str, upload: UploadFile, consent_version: str,
           now: datetime, back: Optional[UploadFile] = None) -> StudentMigrationSubmission:
    """``now`` is naive UTC: it dates the upload, the consent and the 24-hour limit. ``back`` is the reverse side."""
    kind = _check_alternative(student, alternative)
    if consent_version != CONSENT_VERSIONS[kind]:
        raise HTTPException(status_code=422, detail=CONSENT_REQUIRED)
    if (back is not None) != (sides_of(alternative) == 2):
        missing = BACK_REQUIRED if kind == CEDULA_KIND else DOCUMENT_BACK_REQUIRED
        raise HTTPException(status_code=422, detail=missing if back is None else BACK_NOT_ALLOWED)
    if _in_review(db, student.id):
        raise HTTPException(status_code=409, detail=PENDING_EXISTS)
    _check_upload_limit(db, student.id, now)
    # Every file is checked before the first one is stored.
    files = ([("", _read(upload))] if back is None
             else [("", _read(upload, FRONT_ERROR)), ("back_", _read(back, BACK_ERROR))])
    paths: list[str] = []
    try:
        stored: dict[str, Any] = {}
        for prefix, file in files:
            relative = f"{STORAGE_DIR}/{student.id}/{uuid.uuid4()}.{EXTENSIONS[file.content_type]}"
            target = Path(settings.UPLOAD_DIR) / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            paths.append(relative)
            target.write_bytes(file.content)
            stored.update({
                f"{prefix}file_path": relative, f"{prefix}original_name": file.original_name,
                f"{prefix}content_type": file.content_type, f"{prefix}size_bytes": len(file.content)})
        item = StudentMigrationSubmission(
            student_id=student.id, alternative=alternative, status="en_revision",
            consent_version=consent_version, consented_at=now, created_at=now, **stored)
        db.add(item)
        db.flush()
        _progress().after_document_upload(db, student.id, now)
    except IntegrityError as exc:  # two uploads at once: the partial unique index keeps one in review
        discard_files(paths)
        db.rollback()
        raise HTTPException(status_code=409, detail=PENDING_EXISTS) from exc
    except Exception:
        discard_files(paths)
        raise
    return item


def stored_paths(item: StudentMigrationSubmission) -> list[str]:
    return [path for path in (item.file_path, item.back_file_path) if path is not None]


def discard_files(relatives: list[str]) -> None:
    """Remove stored files whose row was not committed."""
    for relative in relatives:
        (Path(settings.UPLOAD_DIR) / relative).unlink(missing_ok=True)


def get(db: Session, submission_id: int, student_id: Optional[int] = None) -> StudentMigrationSubmission:
    item = db.get(StudentMigrationSubmission, submission_id)
    if item is None or (student_id is not None and item.student_id != student_id):
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    return item


def stored_file(item: StudentMigrationSubmission, side: str = "front") -> tuple[Path, str]:
    """The file of one side on disk and its type; refuses anything that resolves outside the storage directory."""
    relative, content_type = ((item.back_file_path, item.back_content_type) if side == "back"
                              else (item.file_path, item.content_type))
    if relative is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    base = _base_dir().resolve()
    path = (Path(settings.UPLOAD_DIR) / relative).resolve()
    if base not in path.parents or not path.is_file():
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    return path, content_type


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
    title, message, notification_type = _NOTICES_BY_KIND[kind_of(item)][status, source]
    push_notifications.notify_student(
        db, item.student_id, title=title, message=message.format(reason=reason),
        notification_type=notification_type, url=notification_copy.STUDENT_REENROLLMENT_URL)
    _progress().after_document_decision(db, item.student_id, item.reviewed_at)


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
    _progress().after_document_upload(db, item.student_id, datetime.utcnow())
    title, message = _REOPENED[kind_of(item)]
    push_notifications.notify_student(
        db, item.student_id, title=title, message=message, notification_type="migration_document_reopened",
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
