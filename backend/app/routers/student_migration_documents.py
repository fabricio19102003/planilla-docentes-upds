"""Student API: upload the migration document that clears a foreign student for re-enrollment (S6)."""
from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.student_portal import StudentAccount
from app.routers.migration_documents_admin import inline_file
from app.services import migration_submissions as submissions
from app.services import student_i18n
from app.services.activity_logger import log_activity
from app.utils.student_auth import require_student

router = APIRouter(prefix="/api/student-portal", tags=["student-portal"])

CATEGORY = "student_portal"


def _localized(request: Request, payload):
    return student_i18n.localize(payload, student_i18n.language_from(request))


def _listing(db: Session, student_id: int) -> dict:
    return {
        "alternatives": [{"value": key, "label": label} for key, label in submissions.ALTERNATIVE_LABELS.items()],
        "max_bytes": submissions.MAX_BYTES,
        "consent_version": submissions.CONSENT_VERSION,
        "items": [submissions.payload(item) for item in submissions.list_for_student(db, student_id)],
    }


@router.get("/migration-submissions")
def list_submissions(request: Request, db: Session = Depends(get_db),
                     account: StudentAccount = Depends(require_student)):
    return _localized(request, _listing(db, account.student_id))


@router.post("/migration-submissions", status_code=201)
def upload_submission(request: Request, alternative: str = Form(...), file: UploadFile = File(...),
                      consent_version: str = Form(""),  # the service refuses a missing consent in Spanish
                      db: Session = Depends(get_db), account: StudentAccount = Depends(require_student)):
    item = submissions.create(db, account.student, alternative, file, consent_version, datetime.utcnow())
    log_activity(db, action="student_upload_migration_document", category=CATEGORY,
                 description="Subió un documento migratorio",
                 details={"student_id": account.student_id, "submission_id": item.id, "alternative": alternative},
                 request=request)
    try:
        db.commit()
    except Exception:
        # Never leave a stored file without its row.
        submissions.discard_file(item.file_path)
        raise
    return _localized(request, submissions.payload(item))


@router.get("/migration-submissions/{submission_id}/file")
def own_file(submission_id: int, db: Session = Depends(get_db), account: StudentAccount = Depends(require_student)):
    return inline_file(submissions.get(db, submission_id, account.student_id))
