"""One answer for any student about their identity document: cédula or migratory (enrollment-order S1).

The re-enrollment and intensive flows ask here. ``regularizado`` of ``migration_documents`` is a different question
(only foreign students are ever blocked by it) and stays as it was.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import Any, Iterable, Optional, Sequence

from sqlalchemy.orm import Session

from app.models.academic_records import Student
from app.models.migration_documents import CEDULA_ALTERNATIVE, StudentMigrationSubmission as Submission
from app.services import migration_documents, migration_submissions

SIN_DOCUMENTO, EN_REVISION = "sin_documento", "en_revision"
APROBADO, RECHAZADO, VENCIDO = "aprobado", "rechazado", "vencido"


@dataclass(frozen=True)
class DocumentStatus:
    status: str
    expires_on: Optional[date] = None  # of the approval in force, or the date it lapsed


def resolve(uploads: Sequence[tuple[str, Optional[date]]], today: date,
            recorded: Optional[DocumentStatus] = None) -> DocumentStatus:
    """``uploads`` are (status, expiry) pairs, newest first; ``recorded`` is what the documents staff recorded for a
    foreign student say. An approval in force wins, then a document in review, then the newest upload."""
    valid = [expires_on for status, expires_on in uploads
             if migration_documents.valid_approval(status, expires_on, today)]
    if valid:
        return DocumentStatus(APROBADO, None if None in valid else max(valid))
    if recorded is not None and recorded.status == APROBADO:
        return recorded
    if any(status == EN_REVISION for status, _expiry in uploads):
        return DocumentStatus(EN_REVISION)
    if uploads:
        status, expires_on = uploads[0]
        return DocumentStatus(RECHAZADO) if status == RECHAZADO else DocumentStatus(VENCIDO, expires_on)
    return recorded or DocumentStatus(SIN_DOCUMENTO)


def _recorded(migration: dict[str, Any]) -> Optional[DocumentStatus]:
    """The legacy rule, read from the migration status of a foreign student."""
    if migration["cleared_by"] == "legacy":
        expiries = [row["expires_on"] for row in migration["documents"] if row["expires_on"] is not None]
        return DocumentStatus(APROBADO, min(expiries, default=None))
    if migration["expired"] and not migration["missing"]:
        return DocumentStatus(VENCIDO, min(row["expires_on"] for row in migration["expired"]))
    return None


def deciding_upload(uploads: Sequence[tuple[int, str, Optional[date]]], status: str, today: date) -> Optional[int]:
    """Which of the (id, status, expiry) uploads, newest first, the status comes from; none when no upload says it."""
    if status == APROBADO:
        found = (i for i, state, expires_on in uploads if migration_documents.valid_approval(state, expires_on, today))
    elif status == EN_REVISION:
        found = (i for i, state, _expiry in uploads if state == EN_REVISION)
    else:
        found = (i for i, _state, _expiry in uploads)
    return next(found, None)


def statuses(db: Session, students: Iterable[Student], today: date) -> dict[int, DocumentStatus]:
    """The status of each student with a fixed number of queries, whatever their number."""
    students = list(students)
    foreign = migration_documents.statuses(db, [s for s in students if s.is_foreign], today)
    result = {
        student_id: resolve([(item["status"], item["expires_on"]) for item in migration["submissions"]], today,
                            _recorded(migration))
        for student_id, migration in foreign.items()
    }
    national_ids = [s.id for s in students if not s.is_foreign]
    if national_ids:
        uploads: dict[int, list[tuple[str, Optional[date]]]] = {}
        for student_id, status, expires_on in (
            db.query(Submission.student_id, Submission.status, Submission.expires_on)
            .filter(Submission.student_id.in_(national_ids), Submission.alternative == CEDULA_ALTERNATIVE)
            .order_by(Submission.created_at.desc(), Submission.id.desc())
        ):
            uploads.setdefault(student_id, []).append((status, expires_on))
        result.update({student_id: resolve(uploads.get(student_id, []), today) for student_id in national_ids})
    return result


def status(db: Session, student: Student, today: date) -> DocumentStatus:
    return statuses(db, [student], today)[student.id]


def summary(db: Session, student: Student, today: date) -> dict[str, Any]:
    """The identity document as staff read it, with the upload to review (``None`` when no upload decides it)."""
    found = status(db, student, today)
    kind = migration_submissions.kind_for(student)
    uploads = (
        db.query(Submission.id, Submission.status, Submission.expires_on)
        .filter(Submission.student_id == student.id,
                Submission.alternative.in_(migration_submissions.ALTERNATIVES_BY_KIND[kind]))
        .order_by(Submission.created_at.desc(), Submission.id.desc()).all()
    )
    return {"kind": kind, "status": found.status, "expires_on": found.expires_on,
            "submission_id": deciding_upload(uploads, found.status, today)}
