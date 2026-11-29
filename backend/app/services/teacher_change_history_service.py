"""History of applied teacher changes (``teacher_changes``) and its listing for the admin."""

from __future__ import annotations

from datetime import date, timedelta

from sqlalchemy.orm import Session

from app.models.teacher import Teacher
from app.models.teacher_change import TeacherChange
from app.models.user import User
from app.schemas.designation_change import TeacherChangeHistoryItem


def record_change(
    db: Session,
    *,
    academic_period: str,
    effective_from: date,
    outgoing_teacher_ci: str,
    incoming_teacher_ci: str,
    scope: str,
    reason: str,
    note: str | None,
    created_by: int | None,
    ended_designations: list[dict],
    created_designation_ids: list[int],
    ended_assignments: list[dict],
    created_assignment_ids: list[int],
) -> TeacherChange:
    change = TeacherChange(
        academic_period=academic_period,
        effective_from=effective_from,
        outgoing_teacher_ci=outgoing_teacher_ci,
        incoming_teacher_ci=incoming_teacher_ci,
        scope=scope,
        reason=reason,
        note=note,
        status="applied",
        created_by=created_by,
        ended_designations=ended_designations,
        created_designation_ids=created_designation_ids,
        ended_assignments=ended_assignments,
        created_assignment_ids=created_assignment_ids,
    )
    db.add(change)
    db.flush()
    return change


def _item(change: TeacherChange, names: dict[str, str], users: dict[int, str]) -> TeacherChangeHistoryItem:
    return TeacherChangeHistoryItem(
        id=change.id,
        created_at=change.created_at,
        created_by_name=users.get(change.created_by) if change.created_by is not None else None,
        academic_period=change.academic_period,
        effective_from=change.effective_from,
        outgoing_teacher_ci=change.outgoing_teacher_ci,
        outgoing_teacher_name=names.get(change.outgoing_teacher_ci, change.outgoing_teacher_ci),
        incoming_teacher_ci=change.incoming_teacher_ci,
        incoming_teacher_name=names.get(change.incoming_teacher_ci, change.incoming_teacher_ci),
        scope=change.scope,
        reason=change.reason,
        note=change.note,
        designation_count=len(change.ended_designations),
        block_count=len(change.ended_assignments),
        status=change.status,
        reverted_at=change.reverted_at,
        can_undo=change.status == "applied",
        undo_blocked_reason=None,
    )


def list_history(db: Session, academic_period: str) -> list[TeacherChangeHistoryItem]:
    changes = (
        db.query(TeacherChange)
        .filter(TeacherChange.academic_period == academic_period)
        .order_by(TeacherChange.created_at.desc(), TeacherChange.id.desc())
        .all()
    )
    cis = {ci for change in changes for ci in (change.outgoing_teacher_ci, change.incoming_teacher_ci)}
    names = {ci: name for ci, name in db.query(Teacher.ci, Teacher.full_name).filter(Teacher.ci.in_(cis))} if cis else {}
    user_ids = {change.created_by for change in changes if change.created_by is not None}
    users = {uid: name for uid, name in db.query(User.id, User.full_name).filter(User.id.in_(user_ids))} if user_ids else {}
    return [_item(change, names, users) for change in changes]
