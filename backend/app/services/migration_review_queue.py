"""Staff review queue of the identity documents students upload: filters, counters and the student's context (S9)."""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Optional

from fastapi import HTTPException
from sqlalchemy import and_, case, func, or_, select, true
from sqlalchemy.orm import Session, joinedload

from app.models.academic_management import AcademicProgram
from app.models.academic_records import CurriculumPlan, CurriculumSubject, Student, StudentSubjectRecord
from app.models.migration_documents import StudentMigrationSubmission as Submission, StudentMigrationTicket as Ticket
from app.models.student_portal import WAITING_STATUS, ReenrollmentRequest
from app.models.user import User
from app.services import (
    app_settings_service, migration_documents, migration_tickets, migration_verifications, reenrollment,
    reenrollment_payments,
)
from app.services import reenrollment_eligibility as eligibility
from app.services.academic_records_queries import term_sort_key
from app.services.migration_submissions import ALTERNATIVES_BY_KIND, payload

STATUSES = ("en_revision", "rechazado", "aprobado", "por_vencer", "vencido", "con_ticket")
DEFAULT_PAGE_SIZE = 25
MAX_PAGE_SIZE = 100
EXPIRING_DAYS = 30
UNKNOWN_STATUS = "Estado desconocido"
ALL_KINDS = "all"
UNKNOWN_KIND = "Tipo de documento desconocido"
# A request that is done or cancelled is no longer stopped by a missing document.
SETTLED_REQUESTS = ("realizada", "anulada")


def _conditions(today: date) -> dict[str, Any]:
    """The SQL condition of each filter: approved documents split into vigentes, por vencer and vencidos; in review
    with an open ticket is also its own filter."""
    limit = today + timedelta(days=EXPIRING_DAYS)
    approved = Submission.status == "aprobado"
    return {
        "en_revision": Submission.status == "en_revision",
        "rechazado": Submission.status == "rechazado",
        "aprobado": and_(approved, or_(Submission.expires_on.is_(None), Submission.expires_on > limit)),
        "por_vencer": and_(approved, Submission.expires_on >= today, Submission.expires_on <= limit),
        "vencido": and_(approved, Submission.expires_on < today),
        "con_ticket": and_(Submission.status == "en_revision", Submission.id.in_(
            select(Ticket.submission_id).where(Ticket.status == migration_tickets.OPEN))),
    }


def effective_status(item: Submission, today: date) -> str:
    if item.status != "aprobado" or item.expires_on is None:
        return item.status
    if item.expires_on < today:
        return "vencido"
    return "por_vencer" if item.expires_on <= today + timedelta(days=EXPIRING_DAYS) else "aprobado"


def _kind_condition(kind: str):
    if kind == ALL_KINDS:
        return true()
    if kind not in ALTERNATIVES_BY_KIND:
        raise HTTPException(status_code=422, detail=UNKNOWN_KIND)
    return Submission.alternative.in_(ALTERNATIVES_BY_KIND[kind])


def counts(db: Session, today: date, kind: str = ALL_KINDS) -> dict[str, int]:
    conditions = _conditions(today)
    columns = [func.coalesce(func.sum(case((conditions[status], 1), else_=0)), 0) for status in STATUSES]
    row = db.query(*columns).select_from(Submission).filter(_kind_condition(kind)).one()
    return {status: int(value) for status, value in zip(STATUSES, row)}


def _ordering(status: str) -> list[Any]:
    if status in ("en_revision", "con_ticket"):
        return [Submission.created_at.asc(), Submission.id.asc()]
    if status == "por_vencer":
        return [Submission.expires_on.asc(), Submission.id.asc()]
    if status == "vencido":
        return [Submission.expires_on.desc(), Submission.id.desc()]
    return [Submission.reviewed_at.desc(), Submission.id.desc()]


def _matches(search: str):
    """Every word of the search is part of the student's name or document."""
    clauses = []
    for word in search.split():
        term = word.lower()
        clauses.append(or_(
            func.lower(Student.first_names).contains(term, autoescape=True),
            func.lower(Student.last_names).contains(term, autoescape=True),
            func.lower(Student.document_number).contains(term, autoescape=True),
        ))
    return and_(*clauses)


def _careers(db: Session, students: list[Student]) -> dict[int, Optional[str]]:
    ids = {s.program_id for s in students if s.program_id is not None}
    names = dict(db.query(AcademicProgram.id, AcademicProgram.name).filter(AcademicProgram.id.in_(ids)).all()) if ids else {}
    return {s.id: names.get(s.program_id) for s in students}


def _last_studied_semesters(db: Session, students: list[Student]) -> dict[int, Optional[int]]:
    """The curriculum semester of each student's last regular term; no query for students with no plan."""
    plan_ids = {s.curriculum_plan_id for s in students if s.curriculum_plan_id is not None}
    if not plan_ids:
        return {}
    plans = {
        plan.id: eligibility.semester_by_code(plan)
        for plan in db.query(CurriculumPlan)
        .options(joinedload(CurriculumPlan.subjects).joinedload(CurriculumSubject.subject))
        .filter(CurriculumPlan.id.in_(plan_ids))
    }
    records: dict[int, list[StudentSubjectRecord]] = {}
    for record in (
        db.query(StudentSubjectRecord).options(joinedload(StudentSubjectRecord.term), joinedload(StudentSubjectRecord.subject))
        .filter(StudentSubjectRecord.student_id.in_([s.id for s in students if s.curriculum_plan_id is not None]))
    ):
        if record.term.kind in eligibility.REGULAR_KINDS:
            records.setdefault(record.student_id, []).append(record)
    result: dict[int, Optional[int]] = {}
    for student in students:
        own = records.get(student.id, [])
        if student.curriculum_plan_id is None or not own:
            continue
        last = max((r.term for r in own), key=term_sort_key)
        result[student.id] = eligibility.studied_semester([r for r in own if r.term_id == last.id], plans[student.curriculum_plan_id])
    return result


def _page_context(db: Session, rows: list[Submission], today: date) -> dict[str, Any]:
    """Everything the rows of one page need, each read with one query for the whole page."""
    students = list({item.student_id: item.student for item in rows}.values())
    window = reenrollment.current_window(db)
    requests: dict[int, ReenrollmentRequest] = {}
    if window is not None and students:
        requests = {r.student_id: r for r in db.query(ReenrollmentRequest).filter(
            ReenrollmentRequest.window_id == window.id, ReenrollmentRequest.student_id.in_([s.id for s in students]),
            ReenrollmentRequest.status != WAITING_STATUS)}
    ids = [item.id for item in rows]
    reviewers = {item.reviewed_by for item in rows if item.reviewed_by is not None}
    history: dict[int, list[Submission]] = {}
    if students:
        for other in db.query(Submission).filter(Submission.student_id.in_([s.id for s in students])):
            history.setdefault(other.student_id, []).append(other)
    return {
        "window": window, "requests": requests, "history": history,
        "tickets": migration_tickets.open_by_submission(db, ids),
        "verifications": migration_verifications.latest_active(db, ids),
        "regularizado": migration_documents.statuses(db, students, today) if students else {},
        "payments": reenrollment_payments.status_for_students(db, window, students) if students else {},
        "careers": _careers(db, students),
        "studied": _last_studied_semesters(db, [s for s in students if s.id not in requests]),
        "reviewers": dict(db.query(User.id, User.full_name).filter(User.id.in_(reviewers)).all()) if reviewers else {},
    }


def _row(item: Submission, today: date, context: dict[str, Any]) -> dict[str, Any]:
    student = item.student
    request = context["requests"].get(student.id)
    request_status = request.status if request is not None else None
    blocked = (
        context["window"] is not None and student.is_foreign and request_status not in SETTLED_REQUESTS
        and not context["regularizado"][student.id]["regularizado"]
    )
    semester = request.target_semester if request is not None else context["studied"].get(student.id)
    earlier = sorted(
        (other for other in context["history"].get(student.id, [])
         if (other.created_at, other.id) < (item.created_at, item.id)),
        key=lambda other: (other.created_at, other.id), reverse=True)
    fields = payload(item)
    return {
        **{key: fields[key] for key in (
            "id", "status", "alternative", "alternative_label", "original_name", "content_type", "size_bytes",
            "rejection_reason", "expires_on", "issued_on", "decision_source", "created_at", "reviewed_at",
            "document_kind", "sides", "has_back", "back_original_name", "back_content_type", "back_size_bytes")},
        "ticket": migration_tickets.payload(context["tickets"].get(item.id)),
        "verification": migration_verifications.payload(context["verifications"].get(item.id)),
        "effective_status": effective_status(item, today),
        "reviewed_by_name": context["reviewers"].get(item.reviewed_by),
        "waiting_since": item.created_at,
        "student": {
            "id": student.id, "full_name": student.full_name, "document_number": student.document_number,
            "nationality": student.nationality, "career": context["careers"].get(student.id), "semester": semester,
        },
        "reenrollment": {"request_status": request_status, "blocked_by_migration": bool(blocked)},
        "payment": {"status": context["payments"][student.id]["status"]},
        "previous_submissions": [
            {"id": other.id, "status": other.status, "created_at": other.created_at,
             "rejection_reason": other.rejection_reason} for other in earlier],
    }


def review_queue(db: Session, status: str, search: Optional[str], page: int, page_size: int,
                 today: date, kind: str = ALL_KINDS) -> dict[str, Any]:
    if status not in STATUSES:
        raise HTTPException(status_code=422, detail=UNKNOWN_STATUS)
    query = (db.query(Submission).join(Student, Student.id == Submission.student_id)
             .filter(_conditions(today)[status], _kind_condition(kind)))
    if search and search.strip():
        query = query.filter(_matches(search.strip()))
    total = query.count()
    rows = query.order_by(*_ordering(status)).offset((page - 1) * page_size).limit(page_size).all()
    context = _page_context(db, rows, today)
    return {
        "items": [_row(item, today, context) for item in rows], "total": total, "page": page,
        "page_size": page_size, "counts": counts(db, today, kind),
        "proof_validity_days": app_settings_service.get_migration_proof_validity_days(db),
    }

