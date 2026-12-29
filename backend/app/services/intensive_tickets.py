"""Ticket-style management of intensive-course enrollments: lifecycle, history, assignee, notes and the staff list.

Mirrors ``reenrollment_tickets`` and the re-enrollment handling: a request is *por_pagar* until it is paid and the
document approved (``intensive_progress``); then it is a ticket, *pendiente* until Registro marks it *realizada* (course
closed and paid) or *observada*. *Anulada* requests were cancelled, expired or belonged to a course that did not open.
"""
from __future__ import annotations

from datetime import datetime
from typing import Any, Iterable, Literal, Optional, Union

from fastapi import HTTPException
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload

from app.models.academic_records import Student
from app.models.intensive_courses import IntensiveCourse, IntensiveEnrollment, IntensiveEnrollmentEvent
from app.models.user import User
from app.services import (
    financial_tickets, intensive_payments, notification_copy, push_notifications, reenrollment_tickets,
)
from app.services.reenrollment import bolivia_today

SYSTEM_ACTOR = "UPDS Cobija"
NOT_PAID_YET = "La solicitud todavía no está pagada: no es una inscripción"
NOT_FOUND = "Inscripción no encontrada"
TAKEN = "{name} ya la tomó: revisa quién la tiene antes de cambiarla"
ANULADA = "La inscripción fue anulada"
SAME_STATE = "La inscripción ya está en ese estado"
ALREADY_PENDING = "La inscripción ya está pendiente"
NOT_CLOSED = "No se puede realizar: cierra primero la inscripción al curso"
NO_CONTROL = ("No se puede realizar: el curso no tiene control de pagos "
              "(indica la plantilla y sube el reporte del portal de pagos)")
NOT_PAID = "No se puede realizar: el estudiante aún no pagó el curso"
OBSERVATION_LABELS = {
    "documentos": "Documentos del estudiante", "pago_pendiente": "Pago pendiente", "otro": "Otro",
    "curso_cancelado": "Cancelación del curso",
}
NOTE_MAX_LENGTH = reenrollment_tickets.NOTE_MAX_LENGTH
Assignee = Union[int, Literal["none"], None]

assignee_payload = reenrollment_tickets.assignee_payload
staff_list = reenrollment_tickets.staff_list
event_payload = reenrollment_tickets.event_payload


# ── History ──────────────────────────────────────────────────────────────────

def new_event(enrollment: IntensiveEnrollment, kind: str, *, actor: Optional[User] = None,
              actor_name: Optional[str] = None, message: Optional[str] = None,
              details: Optional[dict[str, Any]] = None) -> IntensiveEnrollmentEvent:
    """One entry of the ticket's history, not yet added. Student actions pass ``actor_name`` (the student's name)."""
    return IntensiveEnrollmentEvent(
        enrollment_id=enrollment.id, kind=kind, actor_user_id=actor.id if actor else None,
        actor_name=actor.full_name if actor else (actor_name or "Registro"), message=message, details=details,
        created_at=datetime.utcnow(),
    )


def record_event(db: Session, enrollment: IntensiveEnrollment, kind: str, **facts: Any) -> IntensiveEnrollmentEvent:
    """Append one entry to the ticket's history (see ``new_event``)."""
    event = new_event(enrollment, kind, **facts)
    db.add(event)
    db.flush()
    return event


def list_events(db: Session, enrollment: IntensiveEnrollment) -> list[dict[str, Any]]:
    rows = (
        db.query(IntensiveEnrollmentEvent).filter(IntensiveEnrollmentEvent.enrollment_id == enrollment.id)
        .order_by(IntensiveEnrollmentEvent.created_at, IntensiveEnrollmentEvent.id).all()
    )
    return [event_payload(event) for event in rows]


def add_note(db: Session, enrollment: IntensiveEnrollment, actor: User, message: str) -> dict[str, Any]:
    text = message.strip()
    if not text or len(text) > NOTE_MAX_LENGTH:
        raise HTTPException(status_code=422, detail=f"La nota debe tener entre 1 y {NOTE_MAX_LENGTH} caracteres")
    return event_payload(record_event(db, enrollment, "note", actor=actor, message=text))


# ── Assignee ─────────────────────────────────────────────────────────────────

def set_assignee(db: Session, enrollment: IntensiveEnrollment, actor: User, user_id: Optional[int],
                 taking: Optional[tuple[Optional[int]]] = None) -> Optional[User]:
    """Assign the locked ticket to an active staff user, or free it with ``None``; unchanged assignments record
    nothing. ``taking``: who the screen showed, when taking it."""
    target = None
    if user_id is not None:
        target = db.get(User, user_id)
        if target is None or not target.is_active or target.role != reenrollment_tickets.STAFF_ROLE:
            raise HTTPException(status_code=422, detail="Solo se puede asignar a personal de Registro activo")
    previous = enrollment.assignee
    if taking is not None and user_id is not None:
        reenrollment_tickets.refuse_if_taken(previous, taking[0], user_id, TAKEN)
    if (previous.id if previous else None) == user_id:
        return target
    enrollment.assigned_to_id = user_id
    db.flush()
    db.refresh(enrollment)
    details = {"previous_id": previous.id if previous else None,
               "previous_name": previous.full_name if previous else None}
    if target is None:
        record_event(db, enrollment, "unassigned", actor=actor, details=details)
    else:
        record_event(db, enrollment, "assigned", actor=actor, details={**details, "assignee_id": target.id,
                                                                      "assignee_name": target.full_name})
    return target


# ── Lifecycle ────────────────────────────────────────────────────────────────

def submit(db: Session, enrollment: IntensiveEnrollment, student_name: str) -> IntensiveEnrollment:
    """The student's request starts (or goes back to being) por_pagar, with its «submitted» event.

    A new row is added by the caller; an annulled one is reactivated here and forgets its previous handling.
    """
    reactivated = enrollment.id is not None
    enrollment.status = "por_pagar"
    enrollment.observation_reason = None
    enrollment.observation_message = None
    enrollment.handled_by = None
    enrollment.handled_at = None
    if reactivated:
        enrollment.enrolled_at = datetime.utcnow()  # the ticket re-enters the queue as a new request
    db.flush()
    record_event(db, enrollment, "submitted", actor_name=student_name,
                 details={"reactivated": True} if reactivated else None)
    return enrollment


def annul_many(db: Session, enrollments: Iterable[IntensiveEnrollment], *, actor: Optional[User] = None,
               actor_name: Optional[str] = None, reason: Optional[str] = None, message: Optional[str] = None,
               details: Optional[dict[str, Any]] = None) -> None:
    """Annul requests with one flush: cancelled, expired, or the course did not open (``reason`` explains it)."""
    enrollments = list(enrollments)
    financial_tickets.close_document_tickets(db, [e.id for e in enrollments], datetime.utcnow())
    for enrollment in enrollments:
        enrollment.status = "anulada"
        enrollment.observation_reason = reason
        enrollment.observation_message = message
        enrollment.handled_by = actor.id if actor else None
        enrollment.handled_at = datetime.utcnow() if actor else None
        db.add(new_event(enrollment, "cancelled", actor=actor, actor_name=actor_name or (None if actor else SYSTEM_ACTOR),
                         message=message, details=details))
    db.flush()


def restore(db: Session, enrollment: IntensiveEnrollment, actor: User, status: str) -> None:
    """An annulled enrollment is ``status`` again, with its «reopened» event."""
    enrollment.status, enrollment.handled_by, enrollment.handled_at = status, actor.id, datetime.utcnow()
    enrollment.observation_reason = enrollment.observation_message = None
    db.flush()
    record_event(db, enrollment, "reopened", actor=actor)


def _ensure_realizable(db: Session, enrollment: IntensiveEnrollment) -> None:
    """The course must be closed and the enrollment paid in the imported report."""
    if enrollment.course.status != "closed":
        raise HTTPException(status_code=409, detail=NOT_CLOSED)
    payment = intensive_payments.status_for_enrollments(db, [enrollment], bolivia_today())[enrollment.id]
    if payment["status"] == "sin_control":
        raise HTTPException(status_code=409, detail=NO_CONTROL)
    if payment["status"] != "pagado":
        raise HTTPException(status_code=409, detail=NOT_PAID)


def handle(db: Session, enrollment: IntensiveEnrollment, actor: User, status: str,
           reason: Optional[str] = None, message: Optional[str] = None) -> IntensiveEnrollment:
    """Staff move a ticket to ``realizada``, ``observada`` or back to ``pendiente`` (reopen)."""
    if enrollment.status == "anulada":
        raise HTTPException(status_code=409, detail=ANULADA)
    if enrollment.status == "por_pagar":
        raise HTTPException(status_code=409, detail=NOT_PAID_YET)
    if status == "pendiente" and enrollment.status == "pendiente":
        raise HTTPException(status_code=409, detail=ALREADY_PENDING)
    if status != "pendiente" and enrollment.status == status:
        raise HTTPException(status_code=409, detail=SAME_STATE)
    if status == "realizada":
        _ensure_realizable(db, enrollment)
    enrollment.status = status
    enrollment.observation_reason = reason
    enrollment.observation_message = message
    enrollment.handled_by = actor.id
    enrollment.handled_at = datetime.utcnow()
    db.flush()
    if status == "realizada":
        record_event(db, enrollment, "completed", actor=actor)
        push_notifications.notify_student(
            db, enrollment.student_id, title=notification_copy.INTENSIVE_COMPLETED_TITLE,
            message=notification_copy.INTENSIVE_COMPLETED.format(
                subject=notification_copy.subject_label(enrollment.course.subject)),
            notification_type="intensive_enrollment_completed", url=notification_copy.STUDENT_INTENSIVE_URL)
    elif status == "observada":
        record_event(db, enrollment, "observed", actor=actor, message=message,
                     details={"reason": reason, "label": OBSERVATION_LABELS.get(reason or "")})
    else:
        record_event(db, enrollment, "reopened", actor=actor)
    return enrollment


# ── Payloads ─────────────────────────────────────────────────────────────────

def observation_payload(enrollment: IntensiveEnrollment) -> Optional[dict[str, Any]]:
    if enrollment.observation_reason is None and enrollment.observation_message is None:
        return None
    return {"reason": enrollment.observation_reason,
            "label": OBSERVATION_LABELS.get(enrollment.observation_reason or ""),
            "message": enrollment.observation_message}


def student_payload(enrollment: IntensiveEnrollment, payment: dict[str, Any]) -> dict[str, Any]:
    """The ticket as its student sees it: status, observation and what is due; history and notes stay with staff."""
    return {"id": enrollment.id, "status": enrollment.status, "observation": observation_payload(enrollment),
            "payment": intensive_payments.student_payment(payment), "enrolled_at": enrollment.enrolled_at,
            "can_cancel": enrollment.status == "por_pagar" and (payment["status"] != "pagado" or payment["free"])}


def _rows(db: Session, enrollments: list[IntensiveEnrollment]) -> list[dict[str, Any]]:
    payments = intensive_payments.status_for_enrollments(db, enrollments, bolivia_today())
    return [
        {
            "id": e.id,
            "course": {"id": e.course.id, "term_code": e.course.term_code,
                       "subject": {"id": e.course.subject.id, "code": e.course.subject.code,
                                   "name": e.course.subject.name}},
            "student": {"id": e.student.id, "full_name": e.student.full_name,
                        "document_number": e.student.document_number},
            "status": e.status, "observation": observation_payload(e), "payment": payments[e.id],
            # Paid on time and still waiting: only the document holds it. A late payment is Registro's to decide.
            "held_by_document": e.status == "por_pagar" and payments[e.id]["status"] == "pagado"
            and payments[e.id]["label"] != intensive_payments.LATE,
            "assignee": assignee_payload(e), "enrolled_at": e.enrolled_at, "handled_at": e.handled_at,
        }
        for e in enrollments
    ]


def detail(db: Session, enrollment: IntensiveEnrollment) -> dict[str, Any]:
    return {**_rows(db, [enrollment])[0], "events": list_events(db, enrollment)}


# ── Queries ──────────────────────────────────────────────────────────────────

def _query(db: Session):
    return (
        db.query(IntensiveEnrollment)
        .join(IntensiveCourse, IntensiveCourse.id == IntensiveEnrollment.course_id)
        .join(Student, Student.id == IntensiveEnrollment.student_id)
        .options(joinedload(IntensiveEnrollment.course).joinedload(IntensiveCourse.subject),
                 joinedload(IntensiveEnrollment.student), joinedload(IntensiveEnrollment.assignee))
    )


def get_enrollment(db: Session, enrollment_id: int, *, lock: bool = False) -> IntensiveEnrollment:
    query = _query(db).filter(IntensiveEnrollment.id == enrollment_id)
    if lock:  # before a change that depends on its status
        query = query.with_for_update(of=IntensiveEnrollment).populate_existing()
    found = query.one_or_none()
    if found is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    return found


def list_tickets(db: Session, *, term_code: Optional[str] = None, course_id: Optional[int] = None,
                 status: Optional[str] = None, payment: Optional[str] = None, search: Optional[str] = None,
                 assignee: Assignee = None, page: int = 1, page_size: Optional[int] = 25) -> dict[str, Any]:
    """The staff list, oldest first; requests waiting for their payment only when asked by ``status``.
    ``page_size`` ``None`` returns everything on one page.

    The payment state comes from the imported report, not from a column, so filtering by it reads every match first.
    """
    query = _query(db)
    if term_code:
        query = query.filter(IntensiveCourse.term_code == term_code)
    if course_id:
        query = query.filter(IntensiveEnrollment.course_id == course_id)
    query = query.filter(IntensiveEnrollment.status == status if status
                         else IntensiveEnrollment.status != "por_pagar")
    if assignee == "none":
        query = query.filter(IntensiveEnrollment.assigned_to_id.is_(None))
    elif assignee is not None:
        query = query.filter(IntensiveEnrollment.assigned_to_id == assignee)
    if search and search.strip():
        like = f"%{search.strip()}%"
        query = query.filter(or_(Student.document_number.ilike(like), Student.first_names.ilike(like),
                                 Student.last_names.ilike(like)))
    query = query.order_by(IntensiveEnrollment.enrolled_at, IntensiveEnrollment.id)

    def window(items: list) -> list:
        return items if page_size is None else items[(page - 1) * page_size:page * page_size]

    if payment:
        rows = _rows(db, query.all())
        rows = [r for r in rows if r["payment"]["status"] == payment]
        total, items = len(rows), window(rows)
    else:
        total = query.count()
        found = query.all() if page_size is None else query.offset((page - 1) * page_size).limit(page_size).all()
        items = _rows(db, found)
    return {"items": items, "total": total, "page": page, "page_size": page_size if page_size is not None else total}
