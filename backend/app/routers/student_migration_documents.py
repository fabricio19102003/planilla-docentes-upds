"""Student API: upload the identity document (migratory or cédula) and follow its review (S6; enrollment-order S1)."""
from __future__ import annotations

from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.student_portal import StudentAccount
from app.routers.migration_documents_admin import Side, inline_file
from app.services import migration_submissions as submissions
from app.services import reenrollment, student_documents, student_i18n
from app.services.activity_logger import log_activity
from app.utils.student_auth import require_student

router = APIRouter(prefix="/api/student-portal", tags=["student-portal"])

CATEGORY = "student_portal"
_UPLOADED = {submissions.MIGRATORY_KIND: "Subió un documento migratorio",
             submissions.CEDULA_KIND: "Subió su cédula de identidad"}


def _localized(request: Request, payload):
    return student_i18n.localize(payload, student_i18n.language_from(request))


def _listing(db: Session, student) -> dict:
    kind = submissions.kind_for(student)
    document = student_documents.status(db, student, reenrollment.bolivia_today())
    return {
        "alternatives": [{"value": key, "label": submissions.ALTERNATIVE_LABELS[key], "sides": submissions.sides_of(key)}
                         for key in submissions.ALTERNATIVES_BY_KIND[kind]],
        "max_bytes": submissions.MAX_BYTES,
        "consent_version": submissions.CONSENT_VERSIONS[kind],
        "document_kind": kind,
        "document_status": {"status": document.status, "expires_on": document.expires_on},
        "items": [submissions.payload(item) for item in submissions.list_for_student(db, student.id)],
    }


@router.get("/migration-submissions")
def list_submissions(request: Request, db: Session = Depends(get_db),
                     account: StudentAccount = Depends(require_student)):
    return _localized(request, _listing(db, account.student))


@router.post("/migration-submissions", status_code=201)
def upload_submission(request: Request, alternative: str = Form(...), file: UploadFile = File(...),
                      consent_version: str = Form(""),  # the service refuses a missing consent in Spanish
                      file_back: Optional[UploadFile] = File(None),  # the reverse side of a two-sided document
                      db: Session = Depends(get_db), account: StudentAccount = Depends(require_student)):
    item = submissions.create(db, account.student, alternative, file, consent_version, datetime.utcnow(), file_back)
    log_activity(db, action="student_upload_migration_document", category=CATEGORY,
                 description=_UPLOADED[submissions.kind_of(item)],
                 details={"student_id": account.student_id, "submission_id": item.id, "alternative": alternative},
                 request=request)
    paths = submissions.stored_paths(item)
    try:
        db.commit()
    except Exception:
        # Never leave a stored file without its row.
        submissions.discard_files(paths)
        raise
    return _localized(request, submissions.payload(item))


@router.get("/migration-submissions/{submission_id}/file")
def own_file(submission_id: int, side: Side = "front", db: Session = Depends(get_db),
             account: StudentAccount = Depends(require_student)):
    return inline_file(submissions.get(db, submission_id, account.student_id), side)
