"""What staff see next to a student without opening the file: the portal account and the request of the current window."""
from __future__ import annotations

from typing import Any, Iterable, Optional

from sqlalchemy.orm import Session

from app.models.student_portal import WAITING_STATUS, ReenrollmentRequest, StudentAccount
from app.services import reenrollment, student_accounts


def _brief(request: ReenrollmentRequest) -> dict[str, Any]:
    return {"request_id": request.id, "status": request.status, "term_code": request.window.term_code}


def reenrollment_briefs(db: Session, student_ids: Iterable[int]) -> dict[int, dict[str, Any]]:
    """Student id -> request id, status and term of the current window; students without a request are absent."""
    ids = list(student_ids)
    window = reenrollment.current_window(db) if ids else None
    if window is None:
        return {}
    rows = (
        db.query(ReenrollmentRequest)
        .filter(ReenrollmentRequest.window_id == window.id, ReenrollmentRequest.student_id.in_(ids),
                ReenrollmentRequest.status != WAITING_STATUS).all()
    )
    return {row.student_id: _brief(row) for row in rows}


def reenrollment_detail(db: Session, student_id: int) -> Optional[dict[str, Any]]:
    """The request of the current window as the student's file links it (adds the semester and the window)."""
    window = reenrollment.current_window(db)
    request = (
        db.query(ReenrollmentRequest)
        .filter(ReenrollmentRequest.window_id == window.id, ReenrollmentRequest.student_id == student_id,
                ReenrollmentRequest.status != WAITING_STATUS).first()
        if window else None
    )
    if request is None:
        return None
    return {**_brief(request), "target_semester": request.target_semester, "window_id": request.window_id}


def account_summaries(db: Session, student_ids: Iterable[int]) -> dict[int, Optional[dict[str, Any]]]:
    """Student id -> portal account summary (``None`` when the student has no account)."""
    ids = list(student_ids)
    accounts = db.query(StudentAccount).filter(StudentAccount.student_id.in_(ids)).all() if ids else []
    found = {account.student_id: student_accounts.account_summary(account) for account in accounts}
    return {student_id: found.get(student_id) for student_id in ids}
