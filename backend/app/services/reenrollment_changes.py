"""Changes after a completed re-enrollment (enrollment-changes C1-C13): asking, cancelling, rejecting and completing
them, and how students and staff read them.

The request stays ``realizada`` all along; only completing a change touches it. Lock order, as everywhere: payment
data, request, the change, groups, tickets.
"""
from __future__ import annotations

from datetime import datetime
from functools import partial
from typing import Any, Literal, Optional, Union

from fastapi import HTTPException
from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, contains_eager, joinedload

from app.models.academic_management import AcademicGroup
from app.models.academic_records import Student
from app.models.financial_tickets import FinancialTicket
from app.models.reenrollment_changes import (
    CANCELLED, DONE, GROUP_CHANGE, PENDING, REASON_MAX, REASON_MIN, REJECTED, WITHDRAWAL, ReenrollmentChange,
    ReenrollmentChangeEvent,
)
from app.models.student_portal import ReenrollmentRequest, ReenrollmentRequestItem, StudentAccount
from app.models.user import User
from app.services import (
    notification_copy, push_notifications, reenrollment, reenrollment_change_amounts as money,
    reenrollment_change_history as history,
    reenrollment_change_rules as rules, reenrollment_change_targets as targets, reenrollment_payments,
    reenrollment_progress, reenrollment_tickets,
)

NOT_FOUND = "Cambio no encontrado"
ALREADY_RESOLVED = "El cambio ya fue resuelto"
SAADS_REQUIRED = "Confirma que ya hiciste el cambio en el SAADS antiguo"
TARGET_REQUIRED = "Indica el grupo al que se quiere cambiar"
ITEM_NOT_FOUND = "Esa materia ya no está en la solicitud"
SUBJECTS_REQUIRED = "Elige al menos una materia para retirar"
SUBJECT_NOT_IN_REQUEST = "La materia {code} no está en la solicitud"
ALL_WITHDRAWN = ("No puedes retirar todas tus materias: eso es anular la rematrícula. Acércate a Registro.")
ALL_WITHDRAWN_STAFF = ("No se pueden retirar todas las materias: eso es anular la rematrícula (reábrela y anúlala)")
GROUP_MOVED = "El grupo de la solicitud cambió desde que se pidió el cambio"
ADJUSTMENT_OPEN = "Primero cierra el ticket financiero del cambio anterior"


# ── Locks and reading ────────────────────────────────────────────────────────

def get_change(db: Session, change_id: int) -> ReenrollmentChange:
    change = db.get(ReenrollmentChange, change_id)
    if change is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    return change


def _lock(db: Session, change: ReenrollmentChange) -> tuple[ReenrollmentRequest, ReenrollmentChange]:
    """The request, then the change, as they are now."""
    request = reenrollment_progress.lock_request(db, change.request_id)
    locked = (db.query(ReenrollmentChange).filter(ReenrollmentChange.id == change.id)
              .with_for_update().populate_existing().one())
    return request, locked


def _lock_pending(db: Session, change: ReenrollmentChange) -> tuple[ReenrollmentRequest, ReenrollmentChange]:
    request, locked = _lock(db, change)
    if locked.status != PENDING:
        raise HTTPException(status_code=409, detail=ALREADY_RESOLVED)
    return request, locked


def pending_of(db: Session, request_id: int) -> Optional[ReenrollmentChange]:
    return db.query(ReenrollmentChange).filter(
        ReenrollmentChange.request_id == request_id, ReenrollmentChange.status == PENDING).one_or_none()


def _record(db: Session, change: ReenrollmentChange, kind: str, *, actor: Optional[User] = None,
            actor_name: Optional[str] = None, message: Optional[str] = None,
            details: Optional[dict[str, Any]] = None) -> ReenrollmentChangeEvent:
    event = ReenrollmentChangeEvent(
        change_id=change.id, kind=kind, actor_user_id=actor.id if actor else None,
        actor_name=actor.full_name if actor else actor_name, message=message, details=details,
        created_at=datetime.utcnow())
    db.add(event)
    db.flush()
    return event


def _notify(db: Session, request: ReenrollmentRequest, kind: str, title: str, template: str, **fields) -> None:
    push_notifications.notify_student(
        db, request.student_id, title=title, message=template.format(term_code=request.window.term_code, **fields),
        notification_type=f"reenrollment_change_{kind}", url=notification_copy.STUDENT_REENROLLMENT_URL)


# ── Asking ───────────────────────────────────────────────────────────────────

def _refuse(status: int, detail: str) -> None:
    raise HTTPException(status_code=status, detail=detail)


def _reason(reason: str) -> str:
    text = reason.strip()
    if not REASON_MIN <= len(text) <= REASON_MAX:
        _refuse(422, rules.BAD_REASON)
    return text


def _item(request: ReenrollmentRequest, item_id: Optional[int]) -> Optional[ReenrollmentRequestItem]:
    return next((i for i in request.items if i.id == item_id), None)


def _moving(subject: ReenrollmentRequestItem, group) -> dict[str, Any]:
    return {"items": [{"code": subject.subject_code, "name": subject.subject_name, "group": targets.group_ref(group)}]}


def _group_fields(db: Session, request: ReenrollmentRequest, target: Optional[dict[str, Any]]) -> dict[str, Any]:
    if not target or target.get("group_id") is None:
        _refuse(422, TARGET_REQUIRED)
    item = None
    if target["scope"] == "item":
        item = _item(request, target.get("item_id"))
        if item is None:
            _refuse(422, ITEM_NOT_FOUND)
    group = reenrollment._lock_groups(db, {target["group_id"]}).get(target["group_id"])
    found = targets.problem(db, request, item, group)
    if found:
        _refuse(*found)
    current = targets.current_group(request, item)
    if item is None:
        before, after = ({"main_group": targets.group_ref(g)} for g in (current, group))
    else:
        before, after = _moving(item, current), _moving(item, group)
    return {"scope": target["scope"], "item_id": item.id if item else None,
            "from_group_id": current.id if current else None, "to_group_id": group.id,
            "before": before, "after": after}


def _subjects(request: ReenrollmentRequest, gone: set[str]) -> dict[str, Any]:
    snapshot = request.snapshot or {}
    listed = [(s.get("code"), s.get("name") or "") for s in snapshot.get("regular") or []]
    items = sorted(request.items, key=lambda i: i.id)
    listed += [(i.subject_code, i.subject_name) for i in items]
    result = {"subjects": [{"code": code, "name": name} for code, name in listed if code not in gone]}
    # A withdrawn retake is paid all the same (C23): the screens say so.
    still_paid = [{"code": i.subject_code, "name": i.subject_name}
                  for i in items if i.kind == "recursado" and i.subject_code in gone]
    return {**result, "still_paid": still_paid} if still_paid else result


def _withdrawal_problem(request: ReenrollmentRequest, codes: list[str], by_staff: bool) -> Optional[tuple[int, str]]:
    mine = {s["code"] for s in targets.withdrawable(request)}
    unknown = next((code for code in codes if code not in mine), None)
    if unknown is not None:
        return 422, SUBJECT_NOT_IN_REQUEST.format(code=unknown)
    if not reenrollment.has_own_subject(*money.subjects_left(request, codes)):
        return 422, ALL_WITHDRAWN_STAFF if by_staff else ALL_WITHDRAWN
    return None


def _withdrawal_fields(db: Session, request: ReenrollmentRequest, subject_codes: Optional[list[str]],
                       by_staff: bool) -> dict[str, Any]:
    codes = list(dict.fromkeys(subject_codes or []))
    if not codes:
        _refuse(422, SUBJECTS_REQUIRED)
    found = _withdrawal_problem(request, codes, by_staff)
    if found:
        _refuse(*found)
    amounts, plan_change = money.withdrawal(db, request, codes)
    return {"subject_codes": codes, "before": _subjects(request, set()), "after": _subjects(request, set(codes)),
            "amounts": amounts, "plan_change": plan_change}


def create(db: Session, request_id: int, *, kind: str, reason: str, target: Optional[dict[str, Any]] = None,
           subject_codes: Optional[list[str]] = None, account: Optional[StudentAccount] = None,
           staff: Optional[User] = None) -> ReenrollmentChange:
    """A pending change of a completed request, asked by its student (``account``) or by Registro (``staff``). A group
    change reserves its place from here on. Flushes only."""
    reenrollment_payments.data_lock(db)
    request = reenrollment_progress.lock_request(db, request_id)
    until = request.window.group_changes_until if kind == GROUP_CHANGE else request.window.withdrawals_until
    refusal = rules.ask_refusal(kind, request.status, pending_of(db, request.id) is not None, until,
                                reenrollment.bolivia_today(), staff is not None)
    if refusal:
        _refuse(409, refusal)
    text = _reason(reason)
    fields = _group_fields(db, request, target) if kind == GROUP_CHANGE else _withdrawal_fields(
        db, request, subject_codes, staff is not None)
    change = ReenrollmentChange(
        request_id=request.id, kind=kind, status=PENDING, reason=text, created_at=datetime.utcnow(),
        created_by_staff=staff is not None, created_by_id=staff.id if staff else None, **fields)
    db.add(change)
    try:
        db.flush()
    except IntegrityError as exc:  # asked twice at once
        db.rollback()
        raise HTTPException(status_code=409, detail=rules.PENDING_EXISTS) from exc
    _record(db, change, "created", actor=staff, actor_name=None if staff else account.student.full_name,
            message=text)
    _notify(db, request, "received", notification_copy.CHANGE_RECEIVED_TITLE,
            notification_copy.CHANGE_REGISTERED if staff else notification_copy.CHANGE_RECEIVED)
    return change


# ── Resolving ────────────────────────────────────────────────────────────────

def _close(change: ReenrollmentChange, status: str, actor: Optional[User], reason: Optional[str] = None) -> None:
    change.status, change.resolution_reason = status, reason
    change.resolved_by_id, change.resolved_at = actor.id if actor else None, datetime.utcnow()


def cancel(db: Session, account: StudentAccount, change_id: int) -> ReenrollmentChange:
    """The student gives up their own pending change; the reserved place is free again. Flushes only."""
    change = get_change(db, change_id)
    if change.request.student_id != account.student_id:
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    _request, change = _lock_pending(db, change)
    _close(change, CANCELLED, None)
    db.flush()
    _record(db, change, "cancelled", actor_name=account.student.full_name)
    return change


def _hand_over(db: Session, change: ReenrollmentChange, target: Optional[User], actor: User) -> None:
    reenrollment_tickets.reassign(db, change, target, actor, partial(_record, db, change))


def reject(db: Session, change_id: int, actor: User, reason: str) -> ReenrollmentChange:
    text = _reason(reason)
    request, change = _lock_pending(db, get_change(db, change_id))
    _close(change, REJECTED, actor, text)
    db.flush()
    _record(db, change, "rejected", actor=actor, message=text)
    _notify(db, request, "rejected", notification_copy.CHANGE_REJECTED_TITLE, notification_copy.CHANGE_REJECTED,
            reason=text)
    _hand_over(db, change, actor, actor)
    return change


def problems(db: Session, request: ReenrollmentRequest, change: ReenrollmentChange) -> list[tuple[int, str]]:
    """Why the pending change cannot be applied to the request as it is now; none when it can."""
    if request.status != "realizada":
        return [(409, rules.NOT_COMPLETED)]
    if change.kind == GROUP_CHANGE:
        item = None
        if change.scope == "item":
            item = _item(request, change.item_id)
            if item is None:
                return [(409, ITEM_NOT_FOUND)]
        current = targets.current_group(request, item)
        if (current.id if current else None) != change.from_group_id:
            return [(409, GROUP_MOVED)]
        group = db.get(AcademicGroup, change.to_group_id)
        found = targets.problem(db, request, item, group)
        return [found] if found else []
    found = _withdrawal_problem(request, change.subject_codes, by_staff=True)
    result = [found] if found else []
    if history.has_open_adjustment(db, request.id):
        result.append((409, ADJUSTMENT_OPEN))
    return result


def _move(db: Session, request: ReenrollmentRequest, change: ReenrollmentChange) -> None:
    if change.scope == "main":
        request.main_group_id = change.to_group_id
    else:
        _item(request, change.item_id).group_id = change.to_group_id
    db.flush()
    db.expire(request, ["main_group", "items"])


def _withdraw(db: Session, request: ReenrollmentRequest, change: ReenrollmentChange) -> bool:
    """Take the subjects out of the request; returns whether Finance has to say which amount applies."""
    gone = set(change.subject_codes)
    amounts, plan_change = money.withdrawal(db, request, change.subject_codes)
    change.before, change.after = _subjects(request, set()), _subjects(request, gone)
    change.amounts, change.plan_change = amounts, plan_change
    snapshot = dict(request.snapshot or {})
    if plan_change:  # a request sent before the plans were stored keeps them until Finance decides
        snapshot["plans"] = plan_change["before"]
    for key in ("regular", "recursado", "pending"):
        if key in snapshot:
            snapshot[key] = [s for s in snapshot[key] if s.get("code") not in gone]
    request.snapshot = snapshot
    request.items = [item for item in request.items if item.subject_code not in gone]
    db.flush()
    if money.differ(amounts):
        return True
    if plan_change and plan_change["after"] != plan_change["before"]:  # retakes alone leave the request as it was
        money.apply_plans(db, request, plan_change["after"])
    return False


def complete(db: Session, change_id: int, actor: User, saads_done: bool) -> ReenrollmentChange:
    """Apply the change once Registro made it in the old SAADS: all of it, or nothing and the reason why (C8)."""
    if not saads_done:
        _refuse(422, SAADS_REQUIRED)
    reenrollment_payments.data_lock(db)  # the paid amount is not read half way through a cut
    request, change = _lock_pending(db, get_change(db, change_id))
    if change.kind == GROUP_CHANGE:
        reenrollment._lock_groups(db, {change.to_group_id})
    refused = problems(db, request, change)
    if refused:
        _refuse(*refused[0])
    adjust = False
    if change.kind == GROUP_CHANGE:
        _move(db, request, change)
    else:
        adjust = _withdraw(db, request, change)
    _close(change, DONE, actor)
    db.flush()
    if adjust:
        money.open_adjustment(db, request, change, change.resolved_at)
    _record(db, change, "completed", actor=actor)
    _notify(db, request, "completed", notification_copy.CHANGE_COMPLETED_TITLE, notification_copy.CHANGE_COMPLETED)
    _hand_over(db, change, actor, actor)
    return change


# ── Staff management ─────────────────────────────────────────────────────────

def set_assignee(db: Session, change_id: int, actor: User, user_id: Optional[int]) -> Optional[User]:
    _request, change = _lock(db, get_change(db, change_id))
    target = reenrollment_tickets.staff_target(db, user_id)
    _hand_over(db, change, target, actor)
    return target


def add_note(db: Session, change_id: int, actor: User, message: str) -> dict[str, Any]:
    return _event_payload(_record(db, get_change(db, change_id), "note", actor=actor, message=message))


# ── Reading ──────────────────────────────────────────────────────────────────

def _event_payload(event: ReenrollmentChangeEvent) -> dict[str, Any]:
    return {"id": event.id, "kind": event.kind, "actor_user_id": event.actor_user_id, "actor_name": event.actor_name,
            "message": event.message, "details": event.details, "created_at": event.created_at}


def one(db: Session, change: ReenrollmentChange, *, student: bool = False) -> dict[str, Any]:
    return history.payload(change, history.adjustments(db, [change]).get(change.id), student=student)


def _own_request(db: Session, account: StudentAccount) -> Optional[ReenrollmentRequest]:
    window = reenrollment.current_window(db)
    return reenrollment._request_for(db, account.student_id, window) if window else None


def student_options(db: Session, account: StudentAccount) -> dict[str, Any]:
    request = _own_request(db, account)
    window = request.window if request else None
    can_group, can_withdraw, blocked = rules.portal_flags(
        request.status if request else None, request is not None and pending_of(db, request.id) is not None,
        window.group_changes_until if window else None, window.withdrawals_until if window else None,
        reenrollment.bolivia_today())
    if blocked:
        raise HTTPException(status_code=409, detail=blocked)
    return targets.options(db, request, can_group, can_withdraw)


def staff_options(db: Session, request_id: int) -> dict[str, Any]:
    request = reenrollment.get_request(db, request_id)
    if request.status != "realizada":
        raise HTTPException(status_code=409, detail=rules.NOT_COMPLETED)
    return targets.options(db, request, True, True)


def own_request_id(db: Session, account: StudentAccount) -> int:
    request = _own_request(db, account)
    if request is None:
        raise HTTPException(status_code=409, detail=rules.NOT_COMPLETED)
    return request.id


def _staff_row(change: ReenrollmentChange, ticket: Optional[FinancialTicket]) -> dict[str, Any]:
    student = change.request.student
    return {
        **history.payload(change, ticket), "request_id": change.request_id,
        "student": {"id": student.id, "full_name": student.full_name, "document_number": student.document_number},
        "assignee": reenrollment_tickets.user_payload(change.assignee),
    }


def _staff_query(db: Session):
    return (
        db.query(ReenrollmentChange)
        .join(ReenrollmentRequest, ReenrollmentRequest.id == ReenrollmentChange.request_id)
        .join(Student, Student.id == ReenrollmentRequest.student_id)
        .options(contains_eager(ReenrollmentChange.request).contains_eager(ReenrollmentRequest.student),
                 joinedload(ReenrollmentChange.assignee))
    )


def board(db: Session, *, window_id: Optional[int], status: Optional[str], kind: Optional[str],
          assignee: Union[int, Literal["none"], None], search: Optional[str], page: int,
          page_size: int) -> dict[str, Any]:
    """One page of a window's changes, oldest first; cancelled ones only when their status is asked for."""
    window = reenrollment.get_window(db, window_id) if window_id else reenrollment.current_window(db)
    if window is None:
        return {"items": [], "total": 0, "page": page, "page_size": page_size}
    filters = [ReenrollmentRequest.window_id == window.id,
               ReenrollmentChange.status == status if status else ReenrollmentChange.status != CANCELLED]
    if kind:
        filters.append(ReenrollmentChange.kind == kind)
    if assignee == "none":
        filters.append(ReenrollmentChange.assigned_to_id.is_(None))
    elif assignee is not None:
        filters.append(ReenrollmentChange.assigned_to_id == assignee)
    if search and search.strip():
        like = f"%{search.strip()}%"
        filters.append(or_(Student.document_number.ilike(like), Student.first_names.ilike(like),
                           Student.last_names.ilike(like)))
    query = _staff_query(db).filter(*filters)
    total = query.count()
    rows = (query.order_by(ReenrollmentChange.created_at, ReenrollmentChange.id)
            .offset((page - 1) * page_size).limit(page_size).all())
    tickets = history.adjustments(db, rows)
    return {"items": [_staff_row(c, tickets.get(c.id)) for c in rows], "total": total, "page": page,
            "page_size": page_size}


def pending_count(db: Session, window_id: Optional[int]) -> int:
    window = reenrollment.get_window(db, window_id) if window_id else reenrollment.current_window(db)
    if window is None:
        return 0
    return (db.query(func.count(ReenrollmentChange.id))
            .join(ReenrollmentRequest, ReenrollmentRequest.id == ReenrollmentChange.request_id)
            .filter(ReenrollmentRequest.window_id == window.id, ReenrollmentChange.status == PENDING).scalar())


def staff_row(db: Session, change_id: int) -> dict[str, Any]:
    change = _staff_query(db).filter(ReenrollmentChange.id == change_id).populate_existing().one_or_none()
    if change is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    return _staff_row(change, history.adjustments(db, [change]).get(change.id))


def detail(db: Session, change_id: int) -> dict[str, Any]:
    row = staff_row(db, change_id)
    change = get_change(db, change_id)
    events = (db.query(ReenrollmentChangeEvent).filter(ReenrollmentChangeEvent.change_id == change.id)
              .order_by(ReenrollmentChangeEvent.id).all())
    blocks = []
    if change.status == PENDING:
        blocks = [message for _status, message in problems(db, change.request, change)]
        if change.kind == WITHDRAWAL and change.request.status == "realizada" and not blocks:
            row["amounts"], _plans = money.withdrawal(db, change.request, change.subject_codes)
    return {**row, "events": [_event_payload(e) for e in events], "blocks": blocks}
