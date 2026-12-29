"""One answer for any student about their identity document: cédula or migratory (enrollment-order S1).

The re-enrollment and intensive flows ask here. ``regularizado`` of ``migration_documents`` is a different question
(only foreign students are ever blocked by it) and stays as it was.
"""
from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import date
from typing import Any, Iterable, Optional, Sequence

from sqlalchemy.orm import Session

from app.models.academic_records import Student
from app.models.migration_documents import (
    CEDULA_ALTERNATIVE, StudentMigrationDocument, StudentMigrationSubmission as Submission,
)
from app.services import migration_documents, migration_submissions

SIN_DOCUMENTO, EN_REVISION = "sin_documento", "en_revision"
APROBADO, RECHAZADO, VENCIDO = "aprobado", "rechazado", "vencido"


@dataclass(frozen=True)
class Lapsed:
    """An approval that expired and nothing approved has replaced."""

    label: str
    expires_on: date
    submission_id: Optional[int] = None  # none for a document only Registro recorded

    def record(self) -> dict[str, Any]:
        """As a ticket stores it; ``key`` tells one lapsed document from another."""
        return {"key": f"{self.submission_id or 'registro'}:{self.expires_on.isoformat()}", "label": self.label,
                "expires_on": self.expires_on.isoformat(), "submission_id": self.submission_id}


@dataclass(frozen=True)
class DocumentStatus:
    status: str
    expires_on: Optional[date] = None  # of the approval in force, or the date it lapsed
    lapsed: Optional[Lapsed] = None  # only while nothing is approved, whatever else is in review or rejected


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


def lapsed_approval(approvals: Iterable[Lapsed], today: date) -> Optional[Lapsed]:
    """The one that expired last; an approval is still valid on its expiry day."""
    expired = [item for item in approvals if item.expires_on < today]
    return max(expired, key=lambda item: (item.expires_on, item.submission_id or 0), default=None)


def _with_lapse(found: DocumentStatus, approvals: Iterable[Lapsed], today: date) -> DocumentStatus:
    return found if found.status == APROBADO else replace(found, lapsed=lapsed_approval(approvals, today))


def _foreign_approvals(migration: dict[str, Any]) -> list[Lapsed]:
    approvals = [Lapsed(item["alternative_label"], item["expires_on"], item["id"]) for item in migration["submissions"]
                 if item["status"] == APROBADO and item["expires_on"] is not None]
    if migration["expired"] and not migration["missing"]:  # what Registro recorded was the approval
        first = min(migration["expired"], key=lambda row: row["expires_on"])
        approvals.append(Lapsed(first["name"], first["expires_on"]))
    return approvals


def lapse_candidates(db: Session, today: date) -> set[int]:
    """The students with some approval or recorded document past its expiry: who may have lapsed."""
    return {student_id for (student_id,) in (
        db.query(Submission.student_id).filter(Submission.status == APROBADO, Submission.expires_on < today)
        .union(db.query(StudentMigrationDocument.student_id).filter(StudentMigrationDocument.expires_on < today))
    )}


def statuses(db: Session, students: Iterable[Student], today: date) -> dict[int, DocumentStatus]:
    """The status of each student with a fixed number of queries, whatever their number."""
    students = list(students)
    foreign = migration_documents.statuses(db, [s for s in students if s.is_foreign], today)
    result = {
        student_id: _with_lapse(
            resolve([(item["status"], item["expires_on"]) for item in migration["submissions"]], today,
                    _recorded(migration)), _foreign_approvals(migration), today)
        for student_id, migration in foreign.items()
    }
    national_ids = [s.id for s in students if not s.is_foreign]
    if national_ids:
        uploads: dict[int, list[tuple[str, Optional[date]]]] = {}
        approvals: dict[int, list[Lapsed]] = {}
        for student_id, status, expires_on, upload_id in (
            db.query(Submission.student_id, Submission.status, Submission.expires_on, Submission.id)
            .filter(Submission.student_id.in_(national_ids), Submission.alternative == CEDULA_ALTERNATIVE)
            .order_by(Submission.created_at.desc(), Submission.id.desc())
        ):
            uploads.setdefault(student_id, []).append((status, expires_on))
            if status == APROBADO and expires_on is not None:
                approvals.setdefault(student_id, []).append(Lapsed(
                    migration_submissions.ALTERNATIVE_LABELS[CEDULA_ALTERNATIVE], expires_on, upload_id))
        result.update({
            student_id: _with_lapse(resolve(uploads.get(student_id, []), today), approvals.get(student_id, []), today)
            for student_id in national_ids})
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
