"""Ticket-style management of re-enrollment requests: assignee, history, internal notes and period metrics."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from functools import partial
from statistics import median
from typing import Any, Callable, Optional

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session, contains_eager

from app.models.academic_records import Student
from app.models.student_portal import (
    REQUEST_STATUSES,
    WAITING_STATUS,
    ReenrollmentRequest,
    ReenrollmentRequestEvent,
    ReenrollmentWindow,
)
from app.models.user import User
from app.services import reenrollment_payments

BOLIVIA = timezone(timedelta(hours=-4))
PAYMENT_STATES = ("al_dia", "no_al_dia", "sin_configurar")
OPEN_STATUSES = ("pendiente", "observada")
STAFF_ROLE = "admin"
NOTE_MAX_LENGTH = 2000
# A main-group change is stored as a «scheduled» event (the kind column has a check constraint) typed in its details.
MAIN_GROUP_EVENT_KIND = "scheduled"
MAIN_GROUP_CHANGED = "main_group_changed"
CHANGE_REASON_MIN, CHANGE_REASON_MAX = 5, 500


# ── History ──────────────────────────────────────────────────────────────────

def record_event(db: Session, request: ReenrollmentRequest, kind: str, *, actor: Optional[User] = None,
                 actor_name: Optional[str] = None, message: Optional[str] = None,
                 details: Optional[dict[str, Any]] = None) -> ReenrollmentRequestEvent:
    """Append one entry to the request's history. Student actions pass ``actor_name`` (the student's name)."""
    event = new_event(request, kind, actor=actor, actor_name=actor_name, message=message, details=details)
    db.add(event)
    db.flush()
    return event


def new_event(request: ReenrollmentRequest, kind: str, *, actor: Optional[User] = None,
              actor_name: Optional[str] = None, message: Optional[str] = None,
              details: Optional[dict[str, Any]] = None) -> ReenrollmentRequestEvent:
    """An entry not yet added to the session, for batches."""
    return ReenrollmentRequestEvent(
        request_id=request.id, kind=kind, actor_user_id=actor.id if actor else None,
        actor_name=actor.full_name if actor else (actor_name or "Registro"), message=message, details=details,
        created_at=datetime.utcnow(),
    )


def event_payload(event: ReenrollmentRequestEvent) -> dict[str, Any]:
    return {"id": event.id, "kind": event.kind, "actor_user_id": event.actor_user_id, "actor_name": event.actor_name,
            "message": event.message, "details": event.details, "created_at": event.created_at}


def list_events(db: Session, request: ReenrollmentRequest) -> list[dict[str, Any]]:
    rows = (
        db.query(ReenrollmentRequestEvent).filter(ReenrollmentRequestEvent.request_id == request.id)
        .order_by(ReenrollmentRequestEvent.created_at, ReenrollmentRequestEvent.id).all()
    )
    return [event_payload(event) for event in rows]


def add_note(db: Session, request: ReenrollmentRequest, actor: User, message: str) -> dict[str, Any]:
    text = message.strip()
    if not text or len(text) > NOTE_MAX_LENGTH:
        raise HTTPException(status_code=422, detail=f"La nota debe tener entre 1 y {NOTE_MAX_LENGTH} caracteres")
    return event_payload(record_event(db, request, "note", actor=actor, message=text))


# ── Assignee ─────────────────────────────────────────────────────────────────

def user_payload(user: Optional[User]) -> Optional[dict[str, Any]]:
    return {"id": user.id, "full_name": user.full_name} if user else None


def assignee_payload(request: ReenrollmentRequest) -> Optional[dict[str, Any]]:
    return user_payload(request.assignee)


def staff_list(db: Session) -> list[dict[str, Any]]:
    users = (
        db.query(User).filter(User.role == STAFF_ROLE, User.is_active.is_(True)).order_by(User.full_name, User.id).all()
    )
    return [{"id": user.id, "full_name": user.full_name} for user in users]


def staff_target(db: Session, user_id: Optional[int]) -> Optional[User]:
    """The active staff user a request can be assigned to; ``None`` (free the request) passes through."""
    if user_id is None:
        return None
    target = db.get(User, user_id)
    if target is None or not target.is_active or target.role != STAFF_ROLE:
        raise HTTPException(status_code=422, detail="Solo se puede asignar a personal de Registro activo")
    return target


TAKEN = "{name} ya lo tomó: revisa quién lo tiene antes de cambiarlo"


def refuse_if_taken(current: Optional[User], expected_user_id: Optional[int], user_id: int,
                    message: str = TAKEN) -> None:
    """Refuse to take a locked ticket from somebody the screen did not show (``expected_user_id``)."""
    if current is not None and current.id not in (expected_user_id, user_id):
        raise HTTPException(status_code=409, detail=message.format(name=current.full_name))


def reassign(db: Session, ticket: Any, target: Optional[User], actor: User,
             record: Optional[Callable[..., Any]] = None) -> Optional[dict[str, Any]]:
    """The one way a ticket of any kind changes hands (``None`` frees it). ``record`` writes the history of the kinds
    that have one. Returns who had it and who has it now, or ``None`` when nothing changed. The caller locked it.

    Staff actions that resolve or move a ticket pass ``actor`` as the target: who acts takes it (enrollment-changes
    C22). What the system closes by itself never comes here."""
    previous = ticket.assignee
    if (previous.id if previous else None) == (target.id if target else None):
        return None
    moved = {"previous_id": previous.id if previous else None,
             "previous_name": previous.full_name if previous else None}
    if target is not None:
        moved.update(assignee_id=target.id, assignee_name=target.full_name)
    ticket.assigned_to_id = target.id if target else None
    db.flush()
    db.expire(ticket, ["assignee"])
    if record is not None:
        record("assigned" if target else "unassigned", actor=actor, details=moved)
    return moved


def set_assignee(db: Session, request: ReenrollmentRequest, actor: User, user_id: Optional[int]) -> Optional[User]:
    """Assign the request to an active staff user, or free it with ``None``; unchanged assignments record nothing."""
    target = staff_target(db, user_id)
    reassign(db, request, target, actor, partial(record_event, db, request))
    return target


def set_assignee_in_bulk(
    db: Session, actor: User, request_ids: list[int], user_id: Optional[int],
) -> tuple[Optional[User], list[dict[str, Any]]]:
    """Assign several requests in the caller's transaction; one result per distinct id, in the order given.

    The target is checked once up front, so a person who cannot take requests refuses the whole call before anything
    changes. A request that does not exist is reported, never aborts the others. Each row goes through ``set_assignee``
    (same history events as the single endpoint); the caller commits once.
    """
    target = staff_target(db, user_id)
    results: list[dict[str, Any]] = []
    for request_id in dict.fromkeys(request_ids):
        request = db.get(ReenrollmentRequest, request_id)
        if request is None:
            results.append({"id": request_id, "status": "not_found", "detail": "Solicitud de rematrícula no encontrada"})
            continue
        unchanged = (request.assigned_to_id or None) == user_id
        set_assignee(db, request, actor, user_id)
        results.append({"id": request_id, "status": "unchanged" if unchanged else "assigned", "detail": None})
    return target, results


# ── Metrics ──────────────────────────────────────────────────────────────────

def metrics(db: Session, window: ReenrollmentWindow) -> dict[str, Any]:
    requests = (
        db.query(ReenrollmentRequest).join(Student, Student.id == ReenrollmentRequest.student_id)
        .options(contains_eager(ReenrollmentRequest.student))
        .filter(ReenrollmentRequest.window_id == window.id, ReenrollmentRequest.status != WAITING_STATUS).all()
    )
    # Requests waiting for payment are not Registro's yet: they only count in ``waiting_payment``.
    seen_statuses = [status for status in REQUEST_STATUSES if status != WAITING_STATUS]
    waiting = db.query(func.count(ReenrollmentRequest.id)).filter(
        ReenrollmentRequest.window_id == window.id, ReenrollmentRequest.status == WAITING_STATUS).scalar()
    by_status = {status: 0 for status in seen_statuses}
    for request in requests:
        by_status[request.status] += 1

    pending = [r for r in requests if r.status == "pendiente"]
    payments = reenrollment_payments.status_for_students(db, window, [r.student for r in pending]) if pending else {}
    pending_by_payment = {state: 0 for state in PAYMENT_STATES}
    for request in pending:
        pending_by_payment[payments[request.student_id]["status"]] += 1

    names = {u.id: u.full_name for u in db.query(User).filter(
        User.id.in_({r.assigned_to_id for r in requests if r.assigned_to_id}))} if requests else {}
    load: dict[Optional[int], dict[str, int]] = {}
    for request in requests:
        if request.status in OPEN_STATUSES:
            row = load.setdefault(request.assigned_to_id, {"pendiente": 0, "observada": 0})
            row[request.status] += 1
    open_by_assignee = [
        {"user_id": user_id, "full_name": names.get(user_id) if user_id else None, **counts}
        for user_id, counts in sorted(load.items(), key=lambda item: (item[0] is None, names.get(item[0] or 0, "")))
    ]

    per_day: dict[str, int] = {}
    for request in requests:
        if request.status == "realizada" and request.handled_at is not None:
            day = request.handled_at.replace(tzinfo=timezone.utc).astimezone(BOLIVIA).date().isoformat()
            per_day[day] = per_day.get(day, 0) + 1
    hours = [
        (r.handled_at - r.submitted_at).total_seconds() / 3600
        for r in requests if r.status in ("realizada", "observada") and r.handled_at is not None
    ]

    semesters: dict[int, dict[str, int]] = {}
    for request in requests:
        row = semesters.setdefault(request.target_semester, {status: 0 for status in seen_statuses})
        row[request.status] += 1

    return {
        "window_id": window.id, "term_code": window.term_code, "total": len(requests), "by_status": by_status,
        "waiting_payment": waiting,
        "pending_by_payment": pending_by_payment, "pending_unassigned": sum(1 for r in pending if r.assigned_to_id is None),
        "open_by_assignee": open_by_assignee,
        "completed_per_day": [{"date": day, "count": count} for day, count in sorted(per_day.items())],
        "median_hours_to_handle": round(median(hours), 1) if hours else None,
        "by_semester": [{"semester": semester, **counts} for semester, counts in sorted(semesters.items())],
    }
