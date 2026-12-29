"""«Esperando pago»: the chosen requests Registro does not see yet (enrollment-order S15)."""
from __future__ import annotations

from datetime import date
from typing import Any, Optional

from sqlalchemy import func, or_
from sqlalchemy.orm import Session, contains_eager, joinedload

from app.models.academic_records import Student
from app.models.financial_tickets import EXPIRED_TERM
from app.models.student_portal import WAITING_STATUS, ReenrollmentRequest
from app.services import (
    reenrollment, reenrollment_payments, reenrollment_progress, reenrollment_seat as seat, student_documents,
)
from app.services import reenrollment_situation as situations


def waiting_list(db: Session, window_id: Optional[int], search: Optional[str], page: int,
                 page_size: int) -> dict[str, Any]:
    """One page of the window's waiting requests, the ones whose term ends first at the top (stopped ones last)."""
    window = reenrollment.get_window(db, window_id) if window_id else reenrollment.current_window(db)
    if window is None:
        return {"window": None, "items": [], "total": 0, "page": page, "page_size": page_size,
                "waiting_for_mapping": 0}
    query = (
        db.query(ReenrollmentRequest).join(Student, Student.id == ReenrollmentRequest.student_id)
        .filter(ReenrollmentRequest.window_id == window.id, ReenrollmentRequest.status == WAITING_STATUS)
    )
    mapping_waits = query.filter(ReenrollmentRequest.term_paused == situations.BY_MAPPING) \
        .with_entities(func.count(ReenrollmentRequest.id)).scalar()  # of the whole window, whatever is searched
    if search and search.strip():
        like = f"%{search.strip()}%"
        query = query.filter(or_(Student.document_number.ilike(like), Student.first_names.ilike(like),
                                 Student.last_names.ilike(like)))
    total = query.with_entities(func.count(ReenrollmentRequest.id)).scalar()
    last_day = reenrollment_progress.last_payment_day_sql(reenrollment_progress.deadline_of(window))
    rows = (
        query.options(contains_eager(ReenrollmentRequest.student), joinedload(ReenrollmentRequest.main_group))
        .order_by(last_day.is_(None), last_day, ReenrollmentRequest.id)
        .offset((page - 1) * page_size).limit(page_size).all()
    )
    facts = reenrollment_progress.Facts(db, rows)
    today = reenrollment.bolivia_today()
    documents = student_documents.statuses(db, [r.student for r in rows], today)
    return {
        "window": reenrollment.window_payload(window), "total": total, "page": page, "page_size": page_size,
        "waiting_for_mapping": mapping_waits,
        "items": [_item(request, facts, today, documents[request.student_id].status) for request in rows],
    }


def _item(request: ReenrollmentRequest, facts: reenrollment_progress.Facts, today: date,
          document: str) -> dict[str, Any]:
    # An approval expires by the calendar, so the stored term may not have stopped for the document yet (S16).
    paused = request.term_paused or seat.pause_reason(None, request.student.is_foreign, document)
    due = facts.situation(request)
    if facts.review(request, due):
        due = None  # nothing to ask for until Registro has looked at it
    plan = reenrollment.semester_plan_of(request)
    period = reenrollment_payments.window_period(request.window)
    chosen = {label for _code, label, _amount in (facts.choice(request, period) if due else [])}
    return {
        "id": request.id, "student_id": request.student_id, "document_number": request.student.document_number,
        "full_name": request.student.full_name, "is_foreign": request.student.is_foreign,
        "target_semester": request.target_semester, "main_group_code": request.main_group.code,
        "main_group_shift": request.main_group.shift,
        "plan": {"category": plan.get("category"), "label": plan.get("label")},
        # An accepted plan stands in for the chosen one: the list says which is charged (S47).
        "charged_instead": [line.label for line in (due.lines if due else ())
                            if line.source == situations.CHOICE and line.label not in chosen],
        "first_payment": (request.snapshot or {}).get("first_payment"),
        "term_ends_on": None if paused else reenrollment_progress.last_payment_day(request),
        # An expired term waiting for Registro's decision says so (S48), whatever else stops it.
        "paused_reason": EXPIRED_TERM if EXPIRED_TERM in facts.open_tickets(request) else paused,
        "term_over": not paused and facts.term_over(request, today),
        "chosen_at": request.submitted_at, "to_pay": None if due is None else due.payload(),
    }
