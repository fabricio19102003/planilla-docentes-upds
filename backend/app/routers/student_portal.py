"""Student portal API: login, password change, own profile and academic history."""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.student_portal import StudentAccount
from app.schemas.auth import PasswordChange
from app.services import academic_records_queries as records_queries
from app.services import (
    exams_sso_service, intensive_courses, migration_documents, reenrollment, reenrollment_receipt_pdf, student_accounts, student_history,
    student_i18n, student_schedule,
)
from app.services.activity_logger import log_activity
from app.utils.student_auth import require_student, require_student_session

router = APIRouter(prefix="/api/student-portal", tags=["student-portal"])

CATEGORY = "student_portal"


def _localized(request: Request, payload):
    """The prose of a student payload in the language the request asks for (Spanish unless pt-BR)."""
    return student_i18n.localize(payload, student_i18n.language_from(request))


class StudentLoginRequest(BaseModel):
    document_number: str = Field(..., min_length=1, max_length=30)
    password: str = Field(..., min_length=1, max_length=128)


@router.post("/auth/login")
def login(payload: StudentLoginRequest, request: Request, db: Session = Depends(get_db)):
    result = student_accounts.login(db, payload.document_number, payload.password)
    account = student_accounts.account_from_token(db, result["access_token"])
    log_activity(
        db, action="student_login", category=CATEGORY, description="Ingreso al portal de estudiante",
        details={"student_id": account.student_id}, request=request,
    )
    db.commit()
    return result


@router.put("/auth/change-password")
def change_password(
    payload: PasswordChange, request: Request, db: Session = Depends(get_db),
    account: StudentAccount = Depends(require_student_session),
):
    result = student_accounts.change_password(db, account, payload.current_password, payload.new_password)
    log_activity(
        db, action="student_change_password", category=CATEGORY, description="Cambio de contraseña del estudiante",
        details={"student_id": account.student_id}, request=request,
    )
    db.commit()
    return result


@router.post("/exams/handoff")
def exams_handoff(account: StudentAccount = Depends(require_student)):
    return exams_sso_service.student_handoff(account.student)


@router.get("/me")
def me(db: Session = Depends(get_db), account: StudentAccount = Depends(require_student_session)):
    profile = records_queries.student_detail(db, account.student)["student"]
    return {**profile, "must_change_password": account.must_change_password}


@router.get("/history")
def history(db: Session = Depends(get_db), account: StudentAccount = Depends(require_student)):
    return student_history.student_history(db, account.student)


class RequestItem(BaseModel):
    subject_code: str = Field(..., min_length=1, max_length=30)
    group_id: Optional[int] = None


class SubjectChoice(BaseModel):
    """The regular and recursado subject codes the student takes; an absent list means every one offered."""
    regular: Optional[list[str]] = Field(default=None, max_length=60)
    recursado: Optional[list[str]] = Field(default=None, max_length=60)


class ReenrollmentSubmission(SubjectChoice):
    """The student chooses the main group and optionally the subjects; ``items`` is accepted for old clients and
    ignored (Registro schedules)."""
    main_group_id: int
    items: list[RequestItem] = Field(default_factory=list, max_length=30)


@router.get("/reenrollment")
def reenrollment_view(request: Request, db: Session = Depends(get_db),
                      account: StudentAccount = Depends(require_student)):
    return _localized(request, reenrollment.student_view(db, account))


@router.post("/reenrollment/quote")
def quote_reenrollment(payload: SubjectChoice, request: Request, db: Session = Depends(get_db),
                       account: StudentAccount = Depends(require_student)):
    """Plans and amount due of a subject choice; nothing is stored and the student need not be al día yet."""
    return _localized(request, reenrollment.quote(db, account, payload.regular, payload.recursado))


@router.post("/reenrollment/request")
def submit_reenrollment(
    payload: ReenrollmentSubmission, request: Request, db: Session = Depends(get_db),
    account: StudentAccount = Depends(require_student),
):
    submitted = reenrollment.submit(
        db, account, payload.main_group_id, regular=payload.regular, recursado=payload.recursado)
    log_activity(
        db, action="submit_reenrollment_request", category="reenrollment",
        description=f"Envió su solicitud de rematrícula para {submitted.window.term_code}",
        details={"request_id": submitted.id, "student_id": account.student_id}, request=request,
    )
    db.commit()
    return _localized(request, reenrollment.serialize_request(submitted, db))


def _receipt_language(request: Request, lang: Optional[str]) -> str:
    """The ``lang`` parameter when given (pt-BR, anything else is Spanish); otherwise the request language."""
    if lang is not None:
        return reenrollment_receipt_pdf.normalize_language(lang)
    return student_i18n.language_from(request)


def _pdf(content: bytes, term_code: str) -> Response:
    return Response(content=content, media_type="application/pdf", headers={
        "Content-Disposition": f'attachment; filename="{reenrollment_receipt_pdf.student_filename(term_code)}"',
        "X-Content-Type-Options": "nosniff",
    })


@router.get("/reenrollment/receipt.pdf")
def reenrollment_receipt(request: Request, lang: Optional[str] = Query(None, max_length=10),
                         db: Session = Depends(get_db), account: StudentAccount = Depends(require_student)):
    """PDF ticket of the student's own request in the current window, from the plans stored when it was sent."""
    own = reenrollment.own_request(db, account)
    due = reenrollment.due_for(db, account.student, own.window, (own.snapshot or {}).get("plans"))
    content = reenrollment_receipt_pdf.generate_receipt_pdf(own, _receipt_language(request, lang), due)
    log_activity(
        db, action="download_reenrollment_receipt", category="reenrollment",
        description=f"Descargó el comprobante de su rematrícula para {own.window.term_code}",
        details={"request_id": own.id, "student_id": account.student_id}, request=request,
    )
    db.commit()
    return _pdf(content, own.window.term_code)


@router.post("/reenrollment/quote/receipt.pdf")
def quote_reenrollment_receipt(payload: SubjectChoice, request: Request, lang: Optional[str] = Query(None, max_length=10),
                               db: Session = Depends(get_db), account: StudentAccount = Depends(require_student)):
    """PDF ticket of a subject choice not sent yet: same validation as the quote, nothing is stored."""
    content, term_code = reenrollment_receipt_pdf.quote_receipt_pdf(
        db, account, payload.regular, payload.recursado, _receipt_language(request, lang))
    return _pdf(content, term_code)


@router.post("/reenrollment/request/cancel")
def cancel_reenrollment(request: Request, db: Session = Depends(get_db),
                        account: StudentAccount = Depends(require_student)):
    cancelled = reenrollment.cancel(db, account)
    log_activity(
        db, action="cancel_reenrollment_request", category="reenrollment",
        description=f"Anuló su solicitud de rematrícula para {cancelled.window.term_code}",
        details={"request_id": cancelled.id, "student_id": account.student_id}, request=request,
    )
    db.commit()
    return _localized(request, reenrollment.serialize_request(cancelled, db))


@router.get("/schedule")
def schedule_view(request: Request, db: Session = Depends(get_db),
                  account: StudentAccount = Depends(require_student)):
    return _localized(request, student_schedule.student_schedule(db, account))


@router.get("/intensive-courses")
def intensive_courses_view(request: Request, db: Session = Depends(get_db),
                           account: StudentAccount = Depends(require_student)):
    return _localized(request, intensive_courses.student_view(db, account))


def _intensive_action(db: Session, request: Request, account: StudentAccount, course_id: int, action: str,
                      description: str, change) -> dict:
    result = change(db, account, course_id)
    log_activity(
        db, action=action, category="intensive_courses",
        description=f"{description} {result['subject']['code']} ({result['term_code']})",
        details={"course_id": course_id, "student_id": account.student_id}, request=request,
    )
    db.commit()
    return _localized(request, result)


@router.post("/intensive-courses/{course_id}/enroll")
def enroll_intensive_course(course_id: int, request: Request, db: Session = Depends(get_db),
                            account: StudentAccount = Depends(require_student)):
    return _intensive_action(db, request, account, course_id, "enroll_intensive_course",
                             "Se inscribió al curso intensivo de", intensive_courses.enroll)


@router.post("/intensive-courses/{course_id}/cancel")
def cancel_intensive_course(course_id: int, request: Request, db: Session = Depends(get_db),
                            account: StudentAccount = Depends(require_student)):
    return _intensive_action(db, request, account, course_id, "cancel_intensive_course",
                             "Canceló su inscripción al curso intensivo de", intensive_courses.cancel)


@router.get("/migration-documents")
def migration_documents_view(db: Session = Depends(get_db), account: StudentAccount = Depends(require_student)):
    """The student's own missing and expired documents; staff notes and the full list stay out."""
    result = migration_documents.status(db, account.student, reenrollment.bolivia_today())
    return {key: result[key] for key in ("applies", "regularizado", "missing", "expired")}
