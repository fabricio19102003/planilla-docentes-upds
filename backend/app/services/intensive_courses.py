"""Intensive (summer/winter) courses: opening, class schedule, enrollment with capacity locking, price, minimum
enrollment and closing (phase 3 S1, S2; intensive-tickets S1-S3)."""
from __future__ import annotations

import hashlib
from datetime import date, datetime, time
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Optional

from fastapi import HTTPException
from sqlalchemy import func, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload, selectinload

from app.models.academic_management import AcademicSubject, Classroom
from app.models.intensive_courses import (
    IntensiveCourse, IntensiveCourseBlock, IntensiveCourseSettings, IntensiveEnrollment,
)
from app.models.student_portal import StudentAccount
from app.models.teacher import Teacher
from app.models.user import User
from app.services import academic_records_service
from app.services import intensive_payments, intensive_tickets, notification_copy, push_notifications
from app.services import subject_categories
from app.services import reenrollment_eligibility as eligibility
from app.services.reenrollment import bolivia_today

NOT_CONFIGURED = "Configurá las tarifas de cursos intensivos antes de abrir un curso"
NOT_FOUND = "Curso intensivo no encontrado"
NOT_OPEN = "La inscripción al curso intensivo no está abierta"
CLOSED = "El curso intensivo está cerrado"
NO_HOURS = "Las horas de teoría y práctica no pueden ser ambas cero"
BAD_DATES = "La fecha de fin debe ser igual o posterior a la de inicio"
NOT_ELIGIBLE = "{code} no está entre tus materias a recursar o pendientes"
ALREADY_ENROLLED = "Ya enviaste una solicitud para este curso."
NO_SEATS = "El curso intensivo ya no tiene cupos"
UNCLASSIFIED_COURSE = ("Falta clasificar la materia {code} como troncal o complementaria en Gestión académica "
                       "antes de abrir su curso intensivo")
UNCLASSIFIED_ENROLL = ("La materia {code} aún no está clasificada como troncal o complementaria; podrás "
                       "inscribirte cuando Registro la clasifique")
LIMIT_RULE = "En un curso de invierno o verano puedes llevar una materia troncal o hasta dos complementarias."
LIMIT_TRONCAL_HELD = LIMIT_RULE + " Ya tienes inscrita la troncal {held} en {term}: no puedes sumar otra materia."
LIMIT_COMPLEMENTARIA_HELD = (
    LIMIT_RULE + " Ya tienes inscrita la complementaria {held} en {term}: una troncal no se combina con complementarias.")
LIMIT_COMPLEMENTARIAS_HELD = (
    LIMIT_RULE + " Ya tienes inscritas las complementarias {held} en {term}: una troncal no se combina con "
                 "complementarias.")
LIMIT_COMPLEMENTARIAS_FULL = (
    LIMIT_RULE + " Ya tienes inscritas las complementarias {held} en {term}: el máximo es dos.")
NOT_ENROLLED = "No estás inscrito en este curso intensivo"
CANCELLED = "El curso intensivo fue cancelado"
CANCEL_REASON = "Curso cancelado por no alcanzar el mínimo"
DECISION_REQUIRED = "El curso no alcanzó el mínimo de inscritos: elige confirmarlo o cancelarlo"
CLASS_DATES_PAIR = "Indica la fecha de inicio y la de fin de clases, o ninguna"
CLASS_DATES_ORDER = "La fecha de fin de clases debe ser igual o posterior a la de inicio"
CLASS_BEFORE_ENROLLMENT = "Las clases no pueden empezar antes de la inscripción"
BLOCKS_NEED_DATES = "Indica las fechas de clases antes de definir el horario"
WEEKDAY_NAMES = ("lunes", "martes", "miércoles", "jueves", "viernes", "sábado")
SETTINGS_ID = 1
# What a closed course still lets staff fill in; the rest of it (capacity, teacher, hours...) is frozen.
SCHEDULE_FIELDS = frozenset({"payment_plantilla", "classes_start_on", "classes_end_on", "blocks"})
NULLABLE_FIELDS = frozenset({"payment_plantilla", "classes_start_on", "classes_end_on"})


# ── Settings and price ───────────────────────────────────────────────────────

def get_settings(db: Session) -> IntensiveCourseSettings:
    """The single settings row; the migration creates it, databases built from the models get it on first read."""
    settings = db.get(IntensiveCourseSettings, SETTINGS_ID)
    if settings is None:
        settings = IntensiveCourseSettings(id=SETTINGS_ID, margin_factor=Decimal("1.10"), min_price=1200,
                                           max_price=1600)
        db.add(settings)
        db.flush()
    return settings


def _number(value: Any) -> Optional[float]:
    return None if value is None else float(value)


def settings_payload(settings: IntensiveCourseSettings) -> dict[str, Any]:
    return {
        "theory_hourly_rate": _number(settings.theory_hourly_rate),
        "practice_hourly_rate": _number(settings.practice_hourly_rate),
        "margin_factor": _number(settings.margin_factor),
        "min_price": settings.min_price, "max_price": settings.max_price,
        "is_configured": is_configured(settings),
    }


def is_configured(settings: IntensiveCourseSettings) -> bool:
    return settings.theory_hourly_rate is not None and settings.practice_hourly_rate is not None


def update_settings(db: Session, values: dict[str, Any], actor: User) -> tuple[dict[str, Any], dict[str, Any]]:
    """Replace the settings; returns the payloads before and after for the activity log."""
    settings = get_settings(db)
    before = settings_payload(settings)
    settings.theory_hourly_rate = values["theory_hourly_rate"]
    settings.practice_hourly_rate = values["practice_hourly_rate"]
    settings.margin_factor = values["margin_factor"]
    settings.min_price = values["min_price"]
    settings.max_price = values["max_price"]
    settings.updated_by = actor.id
    db.flush()
    return before, settings_payload(settings)


def _require_configured(settings: IntensiveCourseSettings) -> None:
    if not is_configured(settings):
        raise HTTPException(status_code=409, detail=NOT_CONFIGURED)


def teacher_pay(settings: IntensiveCourseSettings, theory_hours: int, practice_hours: int) -> Decimal:
    _require_configured(settings)
    return (theory_hours * Decimal(str(settings.theory_hourly_rate))
            + practice_hours * Decimal(str(settings.practice_hourly_rate)))


def compute_price(pay: Decimal, enrolled: int, factor: Decimal, minimum: int, maximum: int) -> int:
    """Price per student: pay with margin shared among the enrolled, rounded half up to whole bolivianos and clamped.

    With nobody enrolled yet the price shown is the one for a single student.
    """
    share = pay * Decimal(str(factor)) / max(enrolled, 1)
    return max(minimum, min(maximum, int(share.quantize(Decimal(1), rounding=ROUND_HALF_UP))))


def _price(settings: IntensiveCourseSettings, course: IntensiveCourse, enrolled: int) -> dict[str, Any]:
    if course.status != "open":  # closed or cancelled: the figures fixed at closing
        return {"amount": course.final_price, "is_final": True}
    amount = compute_price(teacher_pay(settings, course.theory_hours, course.practice_hours), enrolled,
                           settings.margin_factor, settings.min_price, settings.max_price)
    return {"amount": amount, "is_final": False}


# ── Payloads ─────────────────────────────────────────────────────────────────

def _enrolled_counts(db: Session, course_ids: list[int]) -> dict[int, int]:
    """Seats taken per course: every enrollment but the annulled ones."""
    if not course_ids:
        return {}
    return dict(
        db.query(IntensiveEnrollment.course_id, func.count())
        .filter(IntensiveEnrollment.course_id.in_(course_ids), IntensiveEnrollment.status != "anulada")
        .group_by(IntensiveEnrollment.course_id).all()
    )


def _is_enrollment_open(course: IntensiveCourse) -> bool:
    return course.status == "open" and course.enrollment_starts_on <= bolivia_today() <= course.enrollment_ends_on


def _hhmm(value: time) -> str:
    return value.strftime("%H:%M")


def blocks_payload(course: IntensiveCourse) -> list[dict[str, Any]]:
    return [
        {"id": b.id, "weekday": b.weekday, "start_time": _hhmm(b.start_time), "end_time": _hhmm(b.end_time),
         "classroom": None if b.classroom is None else {"id": b.classroom.id, "code": b.classroom.code,
                                                        "name": b.classroom.name}}
        for b in course.blocks
    ]


def _base_payload(course: IntensiveCourse, settings: IntensiveCourseSettings, enrolled: int) -> dict[str, Any]:
    return {
        "id": course.id, "term_code": course.term_code,
        "subject": {"id": course.subject.id, "code": course.subject.code, "name": course.subject.name,
                    "category": course.subject.category},
        "capacity": course.capacity, "enrolled": enrolled, "free": max(course.capacity - enrolled, 0),
        "is_full": enrolled >= course.capacity,
        "enrollment_starts_on": course.enrollment_starts_on, "enrollment_ends_on": course.enrollment_ends_on,
        "is_enrollment_open": _is_enrollment_open(course), "theory_hours": course.theory_hours,
        "practice_hours": course.practice_hours, "status": course.status, "price": _price(settings, course, enrolled),
        "classes_start_on": course.classes_start_on, "classes_end_on": course.classes_end_on,
        "blocks": blocks_payload(course), "min_enrolled": course.min_enrolled,
        # Only an open course can still fall short: closing settles it (confirmed, or cancelled).
        "below_minimum": course.status == "open" and enrolled < course.min_enrolled,
        "cancel_reason": course.cancel_reason,
    }


def admin_payload(course: IntensiveCourse, settings: IntensiveCourseSettings, enrolled: int) -> dict[str, Any]:
    return {
        **_base_payload(course, settings, enrolled),
        "teacher": {"ci": course.teacher.ci, "full_name": course.teacher.full_name},
        "teacher_pay": float(teacher_pay(settings, course.theory_hours, course.practice_hours)),
        "closed_at": course.closed_at, "payment_plantilla": course.payment_plantilla,
    }


def student_payload(course: IntensiveCourse, settings: IntensiveCourseSettings, enrolled: int) -> dict[str, Any]:
    # Teacher pay and the plantilla stay out of the portal: students only see the resulting price.
    return {**_base_payload(course, settings, enrolled), "teacher_name": course.teacher.full_name}


def price_amounts(db: Session, courses: list[IntensiveCourse]) -> dict[int, Optional[int]]:
    """What the students of each course owe: the final price once closed, the current one before; none if cancelled."""
    if not courses:
        return {}
    settings = get_settings(db)
    counts = _enrolled_counts(db, [c.id for c in courses])
    return {c.id: None if c.status == "cancelled" else _price(settings, c, counts.get(c.id, 0))["amount"]
            for c in courses}


def _courses(db: Session):
    return db.query(IntensiveCourse).options(
        joinedload(IntensiveCourse.subject), joinedload(IntensiveCourse.teacher),
        selectinload(IntensiveCourse.blocks).joinedload(IntensiveCourseBlock.classroom),
    )


def _one(db: Session, course_id: int, *, lock: bool = False) -> IntensiveCourse:
    query = _courses(db).filter(IntensiveCourse.id == course_id)
    if lock:
        # The row lock serializes enroll, cancel, close and capacity changes of one course (no-op on SQLite,
        # which serializes writers anyway). Counting only happens after it is held.
        query = query.with_for_update(of=IntensiveCourse).populate_existing()
    course = query.one_or_none()
    if course is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    return course


def _enrolled(db: Session, course_id: int) -> int:
    return (
        db.query(func.count(IntensiveEnrollment.id))
        .filter(IntensiveEnrollment.course_id == course_id, IntensiveEnrollment.status != "anulada").scalar()
    )


# ── Category limit per student and term ──────────────────────────────────────

def _describe(subject: AcademicSubject) -> str:
    return f"{subject.code} {subject.name}"


def _held_subjects(db: Session, student_id: int, term_code: str) -> list[AcademicSubject]:
    """The subjects the student holds in the term: every enrollment but the annulled ones (paid or not)."""
    return (
        db.query(AcademicSubject)
        .join(IntensiveCourse, IntensiveCourse.subject_id == AcademicSubject.id)
        .join(IntensiveEnrollment, IntensiveEnrollment.course_id == IntensiveCourse.id)
        .filter(IntensiveEnrollment.student_id == student_id, IntensiveEnrollment.status != "anulada",
                IntensiveCourse.term_code == term_code)
        .order_by(IntensiveEnrollment.id).all()
    )


def limit_message(held: list[AcademicSubject], subject: AcademicSubject, term_code: str) -> Optional[str]:
    """Why the student cannot take ``subject`` in the term given what they hold; none when they can."""
    if subject.category is None:
        return UNCLASSIFIED_ENROLL.format(code=subject.code)
    if subject_categories.combination_allowed([s.category for s in held] + [subject.category]):
        return None
    troncales = [s for s in held if s.category == subject_categories.TRONCAL]
    if troncales:
        return LIMIT_TRONCAL_HELD.format(held=", ".join(_describe(s) for s in troncales), term=term_code)
    complementarias = [s for s in held if s.category == subject_categories.COMPLEMENTARIA]
    template = (LIMIT_COMPLEMENTARIAS_FULL if subject.category == subject_categories.COMPLEMENTARIA
                else LIMIT_COMPLEMENTARIA_HELD if len(complementarias) == 1 else LIMIT_COMPLEMENTARIAS_HELD)
    return template.format(held=", ".join(_describe(s) for s in complementarias), term=term_code)


def _lock_student_term(db: Session, student_id: int, term_code: str) -> None:
    """Serialize the enrollments of one student in one term (a no-op on SQLite, which serializes writers anyway).

    The course row lock only orders enrollments of the same course; the limit spans courses, so two requests of one
    student for different courses of the term must queue here before counting what the student holds.
    """
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        key = int(hashlib.sha256(f"intensive-limit:{student_id}:{term_code}".encode()).hexdigest()[:16], 16)
        if key >= 2**63:
            key -= 2**64
        db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": key})


# ── Class dates and weekly blocks ────────────────────────────────────────────

def _check_class_dates(starts: Optional[date], ends: Optional[date], enrollment_starts: date, has_blocks: bool) -> None:
    if (starts is None) != (ends is None):
        raise HTTPException(status_code=422, detail=CLASS_DATES_PAIR)
    if starts is not None and ends < starts:
        raise HTTPException(status_code=422, detail=CLASS_DATES_ORDER)
    if starts is not None and starts < enrollment_starts:
        raise HTTPException(status_code=422, detail=CLASS_BEFORE_ENROLLMENT)
    if has_blocks and starts is None:
        raise HTTPException(status_code=422, detail=BLOCKS_NEED_DATES)


def _span(block: dict[str, Any]) -> str:
    return f"{_hhmm(block['start_time'])}-{_hhmm(block['end_time'])}"


def _check_blocks(db: Session, blocks: list[dict[str, Any]]) -> None:
    for block in blocks:
        room_id = block.get("classroom_id")
        if room_id is None:
            continue
        room = db.get(Classroom, room_id)
        if room is None:
            raise HTTPException(status_code=422, detail=f"El aula {room_id} no existe")
        if not room.active:
            raise HTTPException(status_code=422, detail=f"El aula {room.code} no está activa")
    ordered = sorted(blocks, key=lambda b: (b["weekday"], b["start_time"], b["end_time"]))
    for earlier, later in zip(ordered, ordered[1:]):
        if earlier["weekday"] == later["weekday"] and later["start_time"] < earlier["end_time"]:
            raise HTTPException(
                status_code=422,
                detail=f"Los bloques del {WEEKDAY_NAMES[earlier['weekday'] - 1]} se superponen: "
                       f"{_span(earlier)} y {_span(later)}")


def _new_blocks(blocks: list[dict[str, Any]]) -> list[IntensiveCourseBlock]:
    return [IntensiveCourseBlock(weekday=b["weekday"], start_time=b["start_time"], end_time=b["end_time"],
                                 classroom_id=b.get("classroom_id")) for b in blocks]


def _stored_blocks(course: IntensiveCourse) -> list[dict[str, Any]]:
    return [{"weekday": b.weekday, "start_time": b.start_time, "end_time": b.end_time,
             "classroom_id": b.classroom_id} for b in course.blocks]


# ── Staff ────────────────────────────────────────────────────────────────────

def list_courses(db: Session, term_code: Optional[str], status: Optional[str]) -> list[dict[str, Any]]:
    query = _courses(db)
    if term_code:
        query = query.filter(IntensiveCourse.term_code == term_code)
    if status:
        query = query.filter(IntensiveCourse.status == status)
    courses = query.order_by(IntensiveCourse.term_code.desc(), IntensiveCourse.id).all()
    settings = get_settings(db)
    counts = _enrolled_counts(db, [c.id for c in courses])
    return [admin_payload(c, settings, counts.get(c.id, 0)) for c in courses]


def course_detail(db: Session, course_id: int) -> dict[str, Any]:
    course = _one(db, course_id)
    enrollments = (
        db.query(IntensiveEnrollment).options(joinedload(IntensiveEnrollment.student))
        .filter(IntensiveEnrollment.course_id == course.id, IntensiveEnrollment.status != "anulada")
        .order_by(IntensiveEnrollment.id).all()
    )
    return {
        **admin_payload(course, get_settings(db), len(enrollments)),
        "students": [
            {"student_id": e.student.id, "document_number": e.student.document_number,
             "full_name": e.student.full_name, "is_foreign": e.student.is_foreign, "enrolled_at": e.enrolled_at,
             "enrollment_id": e.id, "status": e.status}
            for e in enrollments
        ],
    }


def course_tickets(db: Session, course_id: int) -> dict[str, Any]:
    """Every ticket of the course (annulled ones included), in the shape of the staff list."""
    _one(db, course_id)
    return intensive_tickets.list_tickets(db, course_id=course_id, page_size=None)


def _teacher(db: Session, teacher_ci: str) -> Teacher:
    teacher = db.get(Teacher, teacher_ci)
    if teacher is None:
        raise HTTPException(status_code=422, detail=f"El docente {teacher_ci} no existe")
    return teacher


def _check_hours(theory: int, practice: int) -> None:
    if theory == 0 and practice == 0:
        raise HTTPException(status_code=422, detail=NO_HOURS)


def create_course(db: Session, data: dict[str, Any], actor: User) -> IntensiveCourse:
    _require_configured(get_settings(db))
    subject = db.query(AcademicSubject).filter(AcademicSubject.code == data["subject_code"]).one_or_none()
    if subject is None:
        raise HTTPException(status_code=422, detail=f"La materia {data['subject_code']} no existe en el catálogo")
    if subject.category is None:
        raise HTTPException(status_code=409, detail=UNCLASSIFIED_COURSE.format(code=subject.code))
    teacher = _teacher(db, data["teacher_ci"])
    theory, practice = data.get("theory_hours"), data.get("practice_hours")
    if theory is None or practice is None:
        slot = next((s for s in academic_records_service.load_default_curriculum(db).subjects
                     if s.subject_id == subject.id), None)
        if slot is None:
            raise HTTPException(
                status_code=422, detail=f"La materia {subject.code} no está en el plan de estudios; indicá las horas")
        theory = slot.theory_hours if theory is None else theory
        practice = slot.practice_hours if practice is None else practice
    _check_hours(theory, practice)
    blocks = data.get("blocks") or []
    class_starts, class_ends = data.get("classes_start_on"), data.get("classes_end_on")
    _check_class_dates(class_starts, class_ends, data["enrollment_starts_on"], bool(blocks))
    _check_blocks(db, blocks)
    duplicate = f"Ya existe un curso intensivo de {subject.code} para {data['term_code']}"
    if db.query(IntensiveCourse.id).filter_by(term_code=data["term_code"], subject_id=subject.id).first():
        raise HTTPException(status_code=409, detail=duplicate)
    course = IntensiveCourse(
        term_code=data["term_code"], subject_id=subject.id, teacher_ci=teacher.ci, capacity=data["capacity"],
        enrollment_starts_on=data["enrollment_starts_on"], enrollment_ends_on=data["enrollment_ends_on"],
        theory_hours=theory, practice_hours=practice, status="open", created_by=actor.id,
        classes_start_on=class_starts, classes_end_on=class_ends, min_enrolled=data.get("min_enrolled", 5),
        payment_plantilla=data.get("payment_plantilla"), blocks=_new_blocks(blocks),
    )
    db.add(course)
    try:
        db.flush()
    except IntegrityError as exc:  # the same course opened twice at once
        db.rollback()
        raise HTTPException(status_code=409, detail=duplicate) from exc
    db.refresh(course)
    return course


def update_course(db: Session, course_id: int, changes: dict[str, Any]) -> IntensiveCourse:
    """Apply the given fields; a closed course only takes the schedule and the plantilla (see ``SCHEDULE_FIELDS``)."""
    course = _one(db, course_id, lock=True)
    if course.status == "cancelled":
        raise HTTPException(status_code=409, detail=CANCELLED)
    if course.status == "closed" and not set(changes) <= SCHEDULE_FIELDS:
        raise HTTPException(status_code=409, detail=CLOSED)
    teacher_ci = changes.get("teacher_ci", course.teacher_ci)
    _teacher(db, teacher_ci)
    starts = changes.get("enrollment_starts_on", course.enrollment_starts_on)
    ends = changes.get("enrollment_ends_on", course.enrollment_ends_on)
    if ends < starts:
        raise HTTPException(status_code=422, detail=BAD_DATES)
    theory = changes.get("theory_hours", course.theory_hours)
    practice = changes.get("practice_hours", course.practice_hours)
    _check_hours(theory, practice)
    capacity = changes.get("capacity", course.capacity)
    enrolled = _enrolled(db, course.id)
    if capacity < enrolled:
        raise HTTPException(status_code=409, detail=f"La capacidad no puede ser menor a los {enrolled} inscritos")
    class_starts = changes.get("classes_start_on", course.classes_start_on)
    class_ends = changes.get("classes_end_on", course.classes_end_on)
    blocks = changes["blocks"] if "blocks" in changes else _stored_blocks(course)
    _check_class_dates(class_starts, class_ends, starts, bool(blocks))
    if "blocks" in changes:
        _check_blocks(db, blocks)
    if teacher_ci != course.teacher_ci:
        course.teacher_ci = teacher_ci
        db.flush()
        db.refresh(course)  # reload the teacher relationship for the payload
    course.capacity, course.enrollment_starts_on, course.enrollment_ends_on = capacity, starts, ends
    course.theory_hours, course.practice_hours = theory, practice
    course.classes_start_on, course.classes_end_on = class_starts, class_ends
    course.min_enrolled = changes.get("min_enrolled", course.min_enrolled)
    course.payment_plantilla = changes.get("payment_plantilla", course.payment_plantilla)
    if "blocks" in changes:
        course.blocks = _new_blocks(blocks)  # the old rows are deleted as orphans
    db.flush()
    if "blocks" in changes:
        db.expire(course, ["blocks"])
    return course


def close_course(db: Session, course_id: int, actor: User, decision: Optional[str] = None) -> IntensiveCourse:
    """Close the enrollment, fixing the price. Below the minimum Registro decides: ``confirm`` runs the course,
    ``cancel`` cancels it and annuls every ticket (``cancel`` is honored above the minimum too)."""
    course = _one(db, course_id, lock=True)
    if course.status == "closed":
        raise HTTPException(status_code=409, detail=CLOSED)
    if course.status == "cancelled":
        raise HTTPException(status_code=409, detail=CANCELLED)
    enrolled = _enrolled(db, course.id)
    if enrolled < course.min_enrolled and decision is None:
        raise HTTPException(status_code=422, detail=DECISION_REQUIRED)
    price = _price(get_settings(db), course, enrolled)["amount"]
    course.final_enrolled, course.final_price = enrolled, price
    course.closed_at, course.closed_by = datetime.utcnow(), actor.id
    if decision == "cancel":
        course.status, course.cancel_reason = "cancelled", CANCEL_REASON
        held = (
            db.query(IntensiveEnrollment).options(joinedload(IntensiveEnrollment.student))
            .filter(IntensiveEnrollment.course_id == course.id, IntensiveEnrollment.status != "anulada")
            .order_by(IntensiveEnrollment.id).all()
        )
        for enrollment in held:
            intensive_tickets.annul(db, enrollment, actor=actor, reason="curso_cancelado", message=CANCEL_REASON,
                                    details={"reason": "course_cancelled"})
            push_notifications.notify_student(
                db, enrollment.student_id, title=notification_copy.INTENSIVE_CANCELLED_TITLE,
                message=notification_copy.INTENSIVE_CANCELLED.format(
                    subject=notification_copy.subject_label(course.subject), reason=CANCEL_REASON),
                notification_type="intensive_course_cancelled", url=notification_copy.STUDENT_INTENSIVE_URL)
    else:
        course.status = "closed"
        confirmed = (
            db.query(IntensiveEnrollment.student_id)
            .filter(IntensiveEnrollment.course_id == course.id, IntensiveEnrollment.status != "anulada")
            .order_by(IntensiveEnrollment.id).all()
        )
        for (student_id,) in confirmed:
            push_notifications.notify_student(
                db, student_id, title=notification_copy.INTENSIVE_CONFIRMED_TITLE,
                message=notification_copy.INTENSIVE_CONFIRMED.format(
                    subject=notification_copy.subject_label(course.subject)),
                notification_type="intensive_course_confirmed", url=notification_copy.STUDENT_INTENSIVE_URL)
    db.flush()
    return course


# ── Students ─────────────────────────────────────────────────────────────────

def _eligible_codes(db: Session, account: StudentAccount) -> set[str]:
    result = eligibility.evaluate(db, account.student)
    return {item["code"] for item in result["recursado"] + result["pending"] if item["code"]}


def _ticket_view(db: Session, enrollments: list[IntensiveEnrollment]) -> dict[int, dict[str, Any]]:
    """Enrollment id -> the student-facing ticket (status, observation and payment due)."""
    amounts = price_amounts(db, list({e.course_id: e.course for e in enrollments}.values()))
    payments = intensive_payments.status_for_enrollments(db, enrollments, amounts)
    return {e.id: intensive_tickets.student_payload(e, payments[e.id]) for e in enrollments}


def _with_ticket(db: Session, course: IntensiveCourse, enrollment: IntensiveEnrollment, enrolled: int) -> dict[str, Any]:
    ticket = _ticket_view(db, [enrollment])[enrollment.id]
    return {**student_payload(course, get_settings(db), enrolled), "enrollment": ticket}


def _still_running(course: IntensiveCourse, today: date) -> bool:
    """Classes have not ended; a course without class dates (opened before them) stays listed."""
    return course.classes_end_on is None or course.classes_end_on >= today


def student_view(db: Session, account: StudentAccount) -> dict[str, Any]:
    """The courses offered (open, enrollment not ended, subject eligible, not already held) and the student's own.

    Own enrollments stay listed until the classes end; an annulled one is only listed when the course was cancelled
    (the student must see why), never after the student cancelled it themselves.
    """
    settings = get_settings(db)
    today = bolivia_today()
    mine = (
        db.query(IntensiveEnrollment).options(joinedload(IntensiveEnrollment.student))
        .filter(IntensiveEnrollment.student_id == account.student_id).order_by(IntensiveEnrollment.course_id).all()
    )
    held = {e.course_id for e in mine if e.status != "anulada"}
    codes = _eligible_codes(db, account)
    offered = [] if not codes else (
        _courses(db).join(AcademicSubject, AcademicSubject.id == IntensiveCourse.subject_id)
        .filter(IntensiveCourse.status == "open", IntensiveCourse.enrollment_ends_on >= today,
                AcademicSubject.code.in_(codes), IntensiveCourse.id.not_in(held))
        .order_by(IntensiveCourse.term_code.desc(), IntensiveCourse.id).all()
    )
    courses = {c.id: c for c in (_courses(db).filter(IntensiveCourse.id.in_([e.course_id for e in mine])).all()
                                 if mine else [])}
    visible = [e for e in mine if (e.status != "anulada" or courses[e.course_id].status == "cancelled")
               and _still_running(courses[e.course_id], today)]
    counts = _enrolled_counts(db, [c.id for c in offered] + [e.course_id for e in visible])
    tickets = _ticket_view(db, visible) if visible else {}
    holdings: dict[str, list[AcademicSubject]] = {}
    for e in sorted(mine, key=lambda e: e.id):
        if e.status != "anulada":
            holdings.setdefault(courses[e.course_id].term_code, []).append(courses[e.course_id].subject)

    def offered_payload(course: IntensiveCourse) -> dict[str, Any]:
        reason = limit_message(holdings.get(course.term_code, []), course.subject, course.term_code)
        return {**student_payload(course, settings, counts.get(course.id, 0)),
                "limit_blocked": reason is not None, "limit_reason": reason}

    return {
        "courses": [offered_payload(c) for c in offered],
        "holdings": [
            {"term_code": term, "subjects": [{"code": s.code, "name": s.name, "category": s.category} for s in subjects]}
            for term, subjects in sorted(holdings.items())
        ],
        "enrollments": [
            {**student_payload(e.course, settings, counts.get(e.course_id, 0)), "enrolled_at": e.enrolled_at,
             "enrollment": tickets[e.id]}
            for e in sorted(visible, key=lambda e: e.course_id)
        ],
    }


def _refuse_unless_open(course: IntensiveCourse) -> None:
    if course.status == "closed":
        raise HTTPException(status_code=409, detail=CLOSED)
    if course.status == "cancelled":
        raise HTTPException(status_code=409, detail=CANCELLED)
    if not _is_enrollment_open(course):
        raise HTTPException(status_code=409, detail=NOT_OPEN)


def enroll(db: Session, account: StudentAccount, course_id: int) -> dict[str, Any]:
    """Take a seat: a new pendiente ticket, or the student's annulled one reactivated (one row per course)."""
    _one(db, course_id)  # 404 before doing the eligibility work
    codes = _eligible_codes(db, account)
    course = _one(db, course_id, lock=True)
    if course.status == "closed":
        raise HTTPException(status_code=409, detail=CLOSED)
    if course.status == "cancelled":
        raise HTTPException(status_code=409, detail=CANCELLED)
    if not _is_enrollment_open(course):
        raise HTTPException(status_code=409, detail=NOT_OPEN)
    if course.subject.code not in codes:
        raise HTTPException(status_code=422,
                            detail=NOT_ELIGIBLE.format(code=course.subject.code))
    already = ALREADY_ENROLLED
    existing = db.query(IntensiveEnrollment).filter_by(course_id=course.id, student_id=account.student_id).first()
    if existing is not None and existing.status != "anulada":
        raise HTTPException(status_code=409, detail=already)
    if course.subject.category is not None:
        _lock_student_term(db, account.student_id, course.term_code)  # before counting what the student holds
    reason = limit_message(_held_subjects(db, account.student_id, course.term_code), course.subject, course.term_code)
    if reason is not None:
        raise HTTPException(status_code=409, detail=reason)
    enrolled = _enrolled(db, course.id)
    if enrolled + 1 > course.capacity:
        raise HTTPException(status_code=409, detail=NO_SEATS)
    enrollment = existing or IntensiveEnrollment(course_id=course.id, student_id=account.student_id)
    if existing is None:
        db.add(enrollment)
    try:
        intensive_tickets.submit(db, enrollment, account.student.full_name)
    except IntegrityError as exc:  # the same student enrolling twice at once
        db.rollback()
        raise HTTPException(status_code=409, detail=already) from exc
    return _with_ticket(db, course, enrollment, enrolled + 1)


def cancel(db: Session, account: StudentAccount, course_id: int) -> dict[str, Any]:
    course = _one(db, course_id, lock=True)
    # Cancelling changes everyone's price, so it follows the enrollment dates like enrolling.
    _refuse_unless_open(course)
    enrollment = db.query(IntensiveEnrollment).filter_by(course_id=course.id, student_id=account.student_id).first()
    if enrollment is None or enrollment.status == "anulada":
        raise HTTPException(status_code=409, detail=NOT_ENROLLED)
    intensive_tickets.annul(db, enrollment, actor_name=account.student.full_name)
    return _with_ticket(db, course, enrollment, _enrolled(db, course.id))
