"""Server-to-server API for the exam system (UPDS Cobija S7): the signature, the courses and rosters it reads, the
session status it revalidates and the notices it asks us to send.

Every request is signed with HMAC-SHA256 over ``<unix-ts>.<METHOD>.<path>.<sha256-hex(body)>``, where the path keeps
the raw query string exactly as sent and an empty body hashes the empty string.
"""
from __future__ import annotations

import hashlib
import hmac
import unicodedata
from collections import Counter
from datetime import datetime
from typing import Any, Optional

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.config import settings
from app.models.academic_management import AcademicSubject
from app.models.academic_records import AcademicTerm, Student, StudentSubjectRecord
from app.models.activity_log import ActivityLog
from app.models.designation import Designation
from app.models.student_portal import StudentAccount
from app.models.user import User
from app.services import app_settings_service, notification_copy, push_notifications
from app.services.activity_logger import log_activity
from app.services.reenrollment import BOLIVIA
from app.services.teacher_workload_service import active_period_effective_date, effective_workloads

WINDOW_SECONDS = 300
MAX_RECIPIENTS = 500
NOT_CONFIGURED = "integración no configurada"
BAD_SIGNATURE = "Firma inválida"
COURSE_NOT_FOUND = "Curso no encontrado"
EVENT_ACTION = "exams_integration_event"
STAFF_ROLES = ("admin", "docente")


# ── Signature ────────────────────────────────────────────────────────────────


def signature(secret: str, timestamp: int | str, method: str, path: str, body: bytes) -> str:
    message = f"{timestamp}.{method}.{path}.{hashlib.sha256(body).hexdigest()}"
    return hmac.new(secret.encode(), message.encode(), hashlib.sha256).hexdigest()


def configured_secret() -> Optional[str]:
    value = (settings.EXAMS_INTEGRATION_SECRET or "").strip()
    return value or None


def verify(*, method: str, path: str, body: bytes, timestamp: Optional[str], received: Optional[str], now: float) -> None:
    """Raises 503 without a configured secret and 401 for a missing, old, future or wrong signature."""
    secret = configured_secret()
    if secret is None:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=NOT_CONFIGURED)
    refused = HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=BAD_SIGNATURE)
    if not timestamp or not received:
        raise refused
    try:
        sent_at = int(timestamp)
    except ValueError:
        raise refused from None
    if abs(now - sent_at) > WINDOW_SECONDS:
        raise refused
    expected = signature(secret, sent_at, method, path, body)
    if not hmac.compare_digest(expected.encode(), received.strip().lower().encode()):
        raise refused


# ── Courses and roster ───────────────────────────────────────────────────────


def _normalize(value: object) -> str:
    """Case, accents and spacing never decide whether two subject names are the same."""
    text = unicodedata.normalize("NFKD", str(value or "").strip().casefold())
    return " ".join("".join(character for character in text if not unicodedata.combining(character)).split())


def _active_term(db: Session, period: str) -> Optional[AcademicTerm]:
    return db.query(AcademicTerm).filter(AcademicTerm.code == period).first()


def _records(db: Session, term: AcademicTerm, teacher_ci: str):
    """Records of the term given by the teacher, still in the course (retirado never counts), with the subject name."""
    return (
        db.query(StudentSubjectRecord, AcademicSubject.name)
        .join(AcademicSubject, AcademicSubject.id == StudentSubjectRecord.subject_id)
        .filter(
            StudentSubjectRecord.term_id == term.id,
            StudentSubjectRecord.teacher_ci == teacher_ci,
            StudentSubjectRecord.status != "retirado",
        )
    )


def courses(db: Session, teacher_ci: str) -> list[dict[str, Any]]:
    period = app_settings_service.get_active_academic_period(db)
    workloads = effective_workloads(
        db, academic_period=period, target_date=active_period_effective_date(period), teacher_ci=teacher_ci,
    )
    sections: dict[str, dict[str, dict[str, Any]]] = {}
    term = _active_term(db, period)
    if term is not None:
        for record, subject_name in _records(db, term, teacher_ci):
            section = sections.setdefault(_normalize(subject_name), {}).setdefault(
                record.group_code or "", {"students": set(), "shifts": Counter()}
            )
            section["students"].add(record.student_id)
            if record.shift:
                section["shifts"][record.shift] += 1
    items: dict[int, dict[str, Any]] = {}
    for workload in workloads:
        if workload.designation_id is None or workload.designation_id in items:
            continue
        found = sections.get(_normalize(workload.subject), {})
        items[workload.designation_id] = {
            "designation_id": workload.designation_id,
            "subject": workload.subject,
            "semester": workload.semester,
            "group_code": workload.group_code,
            "period": period,
            "sections": [
                {
                    "section": name,
                    "shift": data["shifts"].most_common(1)[0][0] if data["shifts"] else None,
                    "students": len(data["students"]),
                }
                for name, data in sorted(found.items()) if name
            ],
        }
    return sorted(items.values(), key=lambda item: (_normalize(item["subject"]), item["group_code"], item["designation_id"]))


def roster(db: Session, designation_id: int, section: Optional[str]) -> Optional[list[dict[str, Any]]]:
    """Students of a course of the active period, by name; None when the course does not exist in that period."""
    period = app_settings_service.get_active_academic_period(db)
    designation = db.get(Designation, designation_id)
    if designation is None or designation.academic_period != period:
        return None
    term = _active_term(db, period)
    if term is None:
        return []
    wanted_subject = _normalize(designation.subject)
    wanted_section = (section or "").strip().casefold()
    students: dict[int, Student] = {}
    for record, subject_name in _records(db, term, designation.teacher_ci):
        if _normalize(subject_name) != wanted_subject:
            continue
        if wanted_section and (record.group_code or "").strip().casefold() != wanted_section:
            continue
        students.setdefault(record.student_id, record.student)
    return [
        {
            "sipad_student_id": student.id,
            "document_number": student.document_number,
            "full_name": student.full_name,
            "email": student.academic_email or student.personal_email or None,
        }
        for student in sorted(students.values(), key=lambda item: (_normalize(item.full_name), item.id))
    ]


# ── Session status ───────────────────────────────────────────────────────────


def staff_active(db: Session, ci: str) -> bool:
    user = db.query(User).filter(User.ci == ci, User.role.in_(STAFF_ROLES)).first()
    return bool(user and user.is_active)


def student_active(db: Session, student_id: int) -> bool:
    account = db.query(StudentAccount).filter(StudentAccount.student_id == student_id).first()
    return bool(account and account.is_active)


# ── Notices ──────────────────────────────────────────────────────────────────


def _number(value: float) -> str:
    """78.5 reads «78,5» and 100.0 reads «100», like the amounts of the portals."""
    text = f"{value:.2f}".rstrip("0").rstrip(".")
    return text.replace(".", ",")


def _starts_at(value: datetime) -> str:
    """``dd/mm/yyyy hh:mm`` in Bolivia time; a date that comes without a zone is already Bolivia time."""
    return (value.astimezone(BOLIVIA) if value.tzinfo else value).strftime("%d/%m/%Y %H:%M")


def _copy(event: Any) -> tuple[str, str]:
    fields = {"exam_title": event.exam_title, "subject": event.subject}
    if event.type == "exam_assigned":
        if event.starts_at is not None:
            return notification_copy.EXAM_ASSIGNED_TITLE, notification_copy.EXAM_ASSIGNED_DATED.format(
                **fields, starts_at=_starts_at(event.starts_at))
        return notification_copy.EXAM_ASSIGNED_TITLE, notification_copy.EXAM_ASSIGNED.format(**fields)
    if event.score is not None and event.max_score is not None:
        return notification_copy.EXAM_RESULT_TITLE, notification_copy.EXAM_RESULT_SCORED.format(
            **fields, score=_number(event.score), max_score=_number(event.max_score))
    return notification_copy.EXAM_RESULT_TITLE, notification_copy.EXAM_RESULT.format(**fields)


def _event_description(event_id: str) -> str:
    return f"Aviso de exámenes {event_id}"


def record_event(db: Session, event: Any) -> dict[str, Any]:
    """Stores one notification per active student account (never twice for the same ``event_id``) and answers counts."""
    description = _event_description(event.event_id)
    previous = db.query(ActivityLog).filter(ActivityLog.action == EVENT_ACTION, ActivityLog.description == description).first()
    if previous is not None:
        counts = previous.details or {}
        return {"event_id": event.event_id, "notified": counts.get("notified", 0), "ignored": counts.get("ignored", 0), "duplicate": True}

    ids = list(dict.fromkeys(item.sipad_student_id for item in event.recipients))
    accounts = (
        db.query(StudentAccount).filter(StudentAccount.student_id.in_(ids), StudentAccount.is_active.is_(True)).all()
        if ids else []
    )
    title, message = _copy(event)
    push_notifications.notify_accounts(
        db, accounts, title=title, message=message, notification_type=event.type, url=notification_copy.STUDENT_EXAMS_URL,
    )
    notified, ignored = len(accounts), len(ids) - len(accounts)
    log_activity(
        db, action=EVENT_ACTION, category="integrations", description=description,
        details={"type": event.type, "notified": notified, "ignored": ignored},
    )
    db.commit()
    return {"event_id": event.event_id, "notified": notified, "ignored": ignored, "duplicate": False}
