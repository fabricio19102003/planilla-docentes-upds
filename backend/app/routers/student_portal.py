"""Student portal API: login, password change, own profile and academic history."""
from __future__ import annotations

from datetime import datetime
from typing import Literal, Optional

import anyio
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.database import get_db, slot_released
from app.models.push_notifications import StudentNotification
from app.models.student_portal import StudentAccount
from app.schemas.auth import NO_NUL_PATTERN, PasswordChange
from app.schemas.push import PublicKeyResponse, PushEndpointPayload, PushSubscriptionPayload
from app.services import academic_records_queries as records_queries
from app.services import (
    app_settings_service, exams_sso_service, intensive_courses, migration_documents, push_notifications, reenrollment,
    reenrollment_changes, reenrollment_receipt_pdf, reenrollment_verification, student_accounts, student_history, student_i18n,
    student_schedule,
)
from app.services.activity_logger import log_activity
from app.services.auth_service import hashing_limiter
from app.utils.student_auth import require_student, require_student_session

router = APIRouter(prefix="/api/student-portal", tags=["student-portal"])

CATEGORY = "student_portal"


def _localized(request: Request, payload):
    """The prose of a student payload in the language the request asks for (Spanish unless pt-BR)."""
    return student_i18n.localize(payload, student_i18n.language_from(request))


class StudentLoginRequest(BaseModel):
    document_number: str = Field(..., min_length=1, max_length=30, pattern=NO_NUL_PATTERN)
    password: str = Field(..., min_length=1, max_length=128, pattern=NO_NUL_PATTERN)


@router.get("/auth/options")
def login_options(response: Response, db: Session = Depends(get_db)):
    """What the login screen needs before any session: whether to explain the birth date. Nothing else."""
    response.headers["Cache-Control"] = "public, max-age=60"
    return {"birth_date_access": app_settings_service.get_student_birth_date_access_enabled(db)}


@router.post("/auth/login")
async def login(payload: StudentLoginRequest, request: Request, db: Session = Depends(get_db)):
    """The request gives its DB slot back while bcrypt runs, so a burst of logins does not answer 503 to the queue."""
    target = await run_in_threadpool(student_accounts.find_login_account, db, payload.document_number)
    async with slot_released(db):
        valid = await anyio.to_thread.run_sync(
            student_accounts.verify_login, payload.password, target, limiter=hashing_limiter())
    return await run_in_threadpool(_finish_login, db, request, target, valid)


def _finish_login(db: Session, request: Request, target, valid: bool):
    entry = student_accounts.finish_login(db, target, valid, request)
    if entry.first_access:
        log_activity(
            db, action="student_first_access", category=CATEGORY,
            description="Primer ingreso de un estudiante con su fecha de nacimiento",
            details={"student_id": entry.student_id}, request=request,
        )
    log_activity(
        db, action="student_login", category=CATEGORY, description="Ingreso al portal de estudiante",
        details={"student_id": entry.student_id}, request=request,
    )
    db.commit()
    return entry.result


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
def exams_handoff(hints: Optional[exams_sso_service.ContinuityHints] = None,
                  account: StudentAccount = Depends(require_student)):
    return exams_sso_service.student_handoff(account.student, hints)


@router.get("/me")
def me(db: Session = Depends(get_db), account: StudentAccount = Depends(require_student_session)):
    if account.birth_date_access:  # nothing about the student until they choose a password
        return {"must_change_password": True, "first_access": True}
    profile = records_queries.student_profile_of(db, account.student)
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


class ChangeTarget(BaseModel):
    scope: Literal["main", "item"]
    item_id: Optional[int] = None
    group_id: int


class ChangeRequest(BaseModel):
    kind: Literal["cambio_grupo", "retiro_materia"]
    target: Optional[ChangeTarget] = None  # of a group change
    subject_codes: Optional[list[str]] = Field(default=None, max_length=30)  # of a withdrawal
    reason: str = Field("", max_length=2000)  # validated by the service, so the refusal is a plain-text 422


def _log_change(db: Session, request: Request, account: StudentAccount, change, action: str, description: str) -> None:
    log_activity(db, action=action, category="reenrollment", description=description,
                 details={"change_id": change.id, "request_id": change.request_id, "student_id": account.student_id},
                 request=request)


@router.get("/reenrollment/changes/options")
def change_options(request: Request, db: Session = Depends(get_db),
                   account: StudentAccount = Depends(require_student)):
    return _localized(request, reenrollment_changes.student_options(db, account))


@router.post("/reenrollment/changes", status_code=201)
def create_change(payload: ChangeRequest, request: Request, db: Session = Depends(get_db),
                  account: StudentAccount = Depends(require_student)):
    """Ask for another group or to withdraw subjects of the completed request (enrollment-changes C3)."""
    change = reenrollment_changes.create(
        db, reenrollment_changes.own_request_id(db, account), kind=payload.kind, reason=payload.reason,
        target=payload.target.model_dump() if payload.target else None, subject_codes=payload.subject_codes,
        account=account)
    _log_change(db, request, account, change, "request_reenrollment_change", "Pidió un cambio de su rematrícula")
    db.commit()
    return _localized(request, reenrollment_changes.one(db, change, student=True))


@router.post("/reenrollment/changes/{change_id}/cancel")
def cancel_change(change_id: int, request: Request, db: Session = Depends(get_db),
                  account: StudentAccount = Depends(require_student)):
    change = reenrollment_changes.cancel(db, account, change_id)
    _log_change(db, request, account, change, "cancel_reenrollment_change", "Anuló su pedido de cambio")
    db.commit()
    return _localized(request, reenrollment_changes.one(db, change, student=True))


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
        description=f"Guardó su solicitud de rematrícula para {submitted.window.term_code}",
        details={"request_id": submitted.id, "student_id": account.student_id, "status": submitted.status},
        request=request,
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
    """PDF ticket of the student's own request in the current window, from the plans stored when it was sent; only
    once Registro completed it (409 before), with the QR that verifies it publicly."""
    own = reenrollment.own_completed_request(db, account)
    due = reenrollment.due_for(db, account.student, own.window, (own.snapshot or {}).get("plans"))
    link = reenrollment_verification.link_for(own, reenrollment_verification.public_base_url(request))
    content = reenrollment_receipt_pdf.generate_receipt_pdf(own, _receipt_language(request, lang), due, link)
    log_activity(
        db, action="download_reenrollment_receipt", category="reenrollment",
        description=f"Descargó el comprobante de su rematrícula para {own.window.term_code}",
        details={"request_id": own.id, "student_id": account.student_id}, request=request,
    )
    db.commit()
    return _pdf(content, own.window.term_code)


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


# ── Notifications and Web Push ───────────────────────────────────────────────

class StudentNotificationResponse(BaseModel):
    id: int
    title: str
    message: str
    notification_type: str
    url: Optional[str] = None
    is_read: bool
    created_at: datetime


def _own_notifications(db: Session, account: StudentAccount):
    return db.query(StudentNotification).filter(StudentNotification.student_account_id == account.id)


@router.get("/notifications", response_model=list[StudentNotificationResponse])
def list_notifications(request: Request, limit: int = Query(20, ge=1, le=100), db: Session = Depends(get_db),
                       account: StudentAccount = Depends(require_student)):
    """The newest notifications of the student; their copy follows the portal's language like every other message."""
    language = student_i18n.language_from(request)
    rows = _own_notifications(db, account).order_by(
        StudentNotification.created_at.desc(), StudentNotification.id.desc()).limit(limit).all()
    return [
        StudentNotificationResponse(
            id=n.id, title=student_i18n.translate(n.title, language), message=student_i18n.translate(n.message, language),
            notification_type=n.notification_type, url=n.url, is_read=n.is_read, created_at=n.created_at)
        for n in rows
    ]


@router.get("/notifications/unread-count")
def notifications_unread_count(db: Session = Depends(get_db), account: StudentAccount = Depends(require_student)):
    count = _own_notifications(db, account).filter(StudentNotification.is_read == False).with_entities(  # noqa: E712
        func.count(StudentNotification.id)).scalar()
    return {"count": int(count or 0)}


@router.post("/notifications/read-all")
def mark_all_notifications_read(db: Session = Depends(get_db), account: StudentAccount = Depends(require_student)):
    _own_notifications(db, account).filter(StudentNotification.is_read == False).update(  # noqa: E712
        {"is_read": True}, synchronize_session=False)
    db.commit()
    return {"success": True}


@router.post("/notifications/{notification_id}/read")
def mark_notification_read(notification_id: int, db: Session = Depends(get_db),
                           account: StudentAccount = Depends(require_student)):
    notification = _own_notifications(db, account).filter(StudentNotification.id == notification_id).first()
    if notification is None:
        raise HTTPException(status_code=404, detail="Notificación no encontrada")
    notification.is_read = True
    db.commit()
    return {"success": True}


@router.get("/push/public-key", response_model=PublicKeyResponse)
def push_public_key(account: StudentAccount = Depends(require_student)):
    return PublicKeyResponse(public_key=push_notifications.public_key())


@router.post("/push/subscriptions", status_code=204)
def subscribe_push(payload: PushSubscriptionPayload, request: Request, db: Session = Depends(get_db),
                   account: StudentAccount = Depends(require_student)):
    push_notifications.upsert_subscription(
        db, audience=push_notifications.STUDENT, owner_id=account.id, endpoint=payload.endpoint,
        p256dh=payload.keys.p256dh, auth=payload.keys.auth, language=student_i18n.language_from(request))
    db.commit()
    return Response(status_code=204)


@router.delete("/push/subscriptions", status_code=204)
def unsubscribe_push(payload: PushEndpointPayload, db: Session = Depends(get_db),
                     account: StudentAccount = Depends(require_student)):
    push_notifications.remove_subscription(
        db, audience=push_notifications.STUDENT, owner_id=account.id, endpoint=payload.endpoint)
    db.commit()
    return Response(status_code=204)
