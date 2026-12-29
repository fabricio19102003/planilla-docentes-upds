"""Intensive (summer/winter) courses: opening, class schedule, requests and closing (enrollment-order S7-S13;
intensive-tickets S1-S3). What moves a request on its own lives in ``intensive_progress``."""
from __future__ import annotations

from datetime import date, datetime, time, timedelta
from typing import Any, Optional

from fastapi import HTTPException
from sqlalchemy import or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload, selectinload

from app.models.academic_management import AcademicSubject, Classroom
from app.models.financial_tickets import REASON_MAX, REASON_MIN
from app.models.intensive_courses import (
    ENROLLED_STATUSES, IntensiveCourse, IntensiveCourseBlock, IntensiveCourseSettings, IntensiveEnrollment,
)
from app.models.payment_portal import PaymentPortalInstallment
from app.models.student_portal import StudentAccount
from app.models.teacher import Teacher
from app.models.user import User
from app.services import academic_records_service, enrollment_progress, financial_tickets
from app.services import intensive_payments, intensive_pricing, intensive_progress, intensive_tickets
from app.services import notification_copy, payment_cuts, payment_mapping, student_documents, subject_categories
from app.services import reenrollment_eligibility as eligibility
from app.services.payment_portal_report import plantilla_key
from app.services.reenrollment import bolivia_today

NOT_FOUND = "Curso intensivo no encontrado"
NOT_OPEN = "La inscripción al curso intensivo no está abierta"
CLOSED = "El curso intensivo está cerrado"
NO_HOURS = "Las horas de teoría y práctica no pueden ser ambas cero"
BAD_DATES = "La fecha de fin debe ser igual o posterior a la de inicio"
NOT_ELIGIBLE = "{code} no está entre tus materias a recursar o pendientes"
PAYMENT_SETTLED = "Registro revisa o ya resolvió tu pago de este curso. Consulta con Registro para inscribirte."
ALREADY_ENROLLED = "Ya enviaste una solicitud para este curso."
DOCUMENT_REQUIRED = "Sube tu documento de identidad antes de solicitar un curso intensivo"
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
CANCEL_REASON = "El curso no se abrió por falta de inscritos"
DECIDED_REASON = "Registro decidió no abrir el curso"
REOPENED_REASON = "Registro reabrió la inscripción"
NOT_ANNULLED = "La inscripción no está anulada"
NOT_OPENED_NO_REOPEN = ("El curso no se abrió: no se puede reabrir la inscripción. Resuelve el pago con Finanzas "
                        "(devolución o traslado) y ciérralo en su ticket")
NOTHING_TO_REOPEN = ("Se reabre solo con un pago que Registro pueda usar: cierra el ticket del pago como utilizable; "
                     "sin pago, el estudiante puede volver a solicitar el curso mientras la inscripción esté abierta")
PLANTILLA_PAID = ("No se puede cambiar ni quitar la plantilla «{plantilla}»: ya hay pagos registrados en ella y "
                  "dejarían de contar para este curso")
ALREADY_PAID = "Ya registramos tu pago: solo Registro puede anular esta inscripción"
PLANTILLA_TAKEN = ("La plantilla «{plantilla}» ya la usa el curso intensivo de {subject} para {term}: cada curso "
                   "necesita su propia plantilla")
PLANTILLA_MAPPED = ("La plantilla «{plantilla}» está asignada a un concepto de pago ({year}/{period}): quita la "
                    "asignación o usa otra plantilla")
DECISION_REQUIRED = "Elige si confirmas el curso o si no se abre"
DEADLINE_NOT_PASSED = ("El plazo de pago vence el {date}: cierra después, o antes solo para confirmar un curso que "
                       "ya cubre su costo")
NO_PLANTILLA_CLOSE = ("El curso no tiene plantilla de pago: {count} solicitud(es) nunca podrían pagarse. Indica la "
                      "plantilla antes de confirmar")
NO_PLANTILLA_WARNING = "El curso no tiene plantilla de pago: nadie puede pagarlo ni quedar inscrito"
PRICE_LOCKED = "No se puede cambiar el precio: ya hay estudiantes que pagaron"
NO_ENROLLMENT_DATES = "Indica las fechas de inscripción del curso"
BAD_PAYMENT_DATE = "El plazo de pago no puede terminar antes que la inscripción"
CLASS_DATES_PAIR = "Indica la fecha de inicio y la de fin de clases, o ninguna"
CLASS_DATES_ORDER = "La fecha de fin de clases debe ser igual o posterior a la de inicio"
CLASS_BEFORE_ENROLLMENT = "Las clases no pueden empezar antes de la inscripción"
BLOCKS_NEED_DATES = "Indica las fechas de clases antes de definir el horario"
WEEKDAY_NAMES = ("lunes", "martes", "miércoles", "jueves", "viernes", "sábado")
CONFIRM, NOT_OPENED = "confirm", "not_open"
# What a closed course still lets staff fill in; the rest of it (price, teacher, hours...) is frozen.
SCHEDULE_FIELDS = frozenset({"payment_plantilla", "classes_start_on", "classes_end_on", "blocks"})
NULLABLE_FIELDS = frozenset({"payment_plantilla", "classes_start_on", "classes_end_on"})


# ── Settings ─────────────────────────────────────────────────────────────────

def _number(value: Any) -> Optional[float]:
    return None if value is None else float(value)


def _iso(value: Optional[date]) -> Optional[str]:
    return value.isoformat() if value else None


def settings_payload(settings: IntensiveCourseSettings) -> dict[str, Any]:
    return {
        "theory_hourly_rate": _number(settings.theory_hourly_rate),
        "practice_hourly_rate": _number(settings.practice_hourly_rate),
        "price": float(settings.price),
        # ISO text: the activity log stores this payload as JSON.
        "enrollment_starts_on": _iso(settings.enrollment_starts_on),
        "enrollment_ends_on": _iso(settings.enrollment_ends_on),
        "payment_days": settings.payment_days, "is_configured": intensive_pricing.is_configured(settings),
    }


def update_settings(db: Session, values: dict[str, Any], actor: User) -> tuple[dict[str, Any], dict[str, Any]]:
    """Replace the settings; returns the payloads before and after. New rates may cover open courses."""
    settings = intensive_pricing.get_settings(db)
    before = settings_payload(settings)
    for field in ("theory_hourly_rate", "practice_hourly_rate", "price", "enrollment_starts_on",
                  "enrollment_ends_on", "payment_days"):
        setattr(settings, field, values[field])
    settings.updated_by = actor.id
    db.flush()
    open_ids = db.query(IntensiveCourse.id).filter(
        IntensiveCourse.status == "open", IntensiveCourse.covered_at.is_(None))
    intensive_progress.check_coverage(
        db, intensive_progress.lock_courses(db, [course_id for (course_id,) in open_ids]), datetime.utcnow())
    return before, settings_payload(settings)


# ── Payloads ─────────────────────────────────────────────────────────────────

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


def _base_payload(course: IntensiveCourse, settings: IntensiveCourseSettings, paid: int) -> dict[str, Any]:
    """``paid``: the enrolled students whose money covers the teacher's pay; one charged 0 Bs is not among them."""
    pay = intensive_pricing.teacher_pay(settings, course.theory_hours, course.practice_hours)
    required = intensive_pricing.required_enrolled(pay, course.price)
    return {
        "id": course.id, "term_code": course.term_code,
        "subject": {"id": course.subject.id, "code": course.subject.code, "name": course.subject.name,
                    "category": course.subject.category},
        "price": float(course.price), "required_enrolled": required, "paid_enrolled": paid,
        "missing_enrolled": max(required - paid, 0), "is_covered": course.covered_at is not None,
        "enrollment_starts_on": course.enrollment_starts_on, "enrollment_ends_on": course.enrollment_ends_on,
        "payment_ends_on": course.payment_ends_on, "is_enrollment_open": _is_enrollment_open(course),
        "theory_hours": course.theory_hours, "practice_hours": course.practice_hours, "status": course.status,
        "classes_start_on": course.classes_start_on, "classes_end_on": course.classes_end_on,
        "blocks": blocks_payload(course), "cancel_reason": course.cancel_reason,
    }


def admin_payload(course: IntensiveCourse, settings: IntensiveCourseSettings,
                  taken: dict[str, int]) -> dict[str, Any]:
    room = min((b.classroom.capacity for b in course.blocks if b.classroom is not None), default=None)
    return {
        **_base_payload(course, settings, taken["paid"]),
        "teacher": {"ci": course.teacher.ci, "full_name": course.teacher.full_name},
        "teacher_pay": float(intensive_pricing.teacher_pay(settings, course.theory_hours, course.practice_hours)),
        "requested": taken["requested"], "waiting_document_paid": taken["waiting_document_paid"],
        "free_enrolled": taken["free"],
        "final_enrolled": course.final_enrolled,
        "room_capacity": room, "over_room_capacity": room is not None and taken["paid"] + taken["free"] > room,
        "covered_at": course.covered_at, "closed_at": course.closed_at,
        "payment_plantilla": course.payment_plantilla,
        "payment_warning": None if course.payment_plantilla else NO_PLANTILLA_WARNING,
    }


def student_payload(course: IntensiveCourse, settings: IntensiveCourseSettings, paid: int) -> dict[str, Any]:
    # Teacher pay and the plantilla stay out of the portal: students see how many enrollments are missing.
    return {**_base_payload(course, settings, paid), "teacher_name": course.teacher.full_name}


def _courses(db: Session):
    return db.query(IntensiveCourse).options(
        joinedload(IntensiveCourse.subject), joinedload(IntensiveCourse.teacher),
        selectinload(IntensiveCourse.blocks).joinedload(IntensiveCourseBlock.classroom),
    )


def _one(db: Session, course_id: int, *, lock: bool = False) -> IntensiveCourse:
    query = _courses(db).filter(IntensiveCourse.id == course_id)
    if lock:
        # The row lock serializes requests, payments, closing and price changes of one course (no-op on SQLite,
        # which serializes writers anyway). Counting only happens after it is held.
        query = query.with_for_update(of=IntensiveCourse).populate_existing()
    course = query.one_or_none()
    if course is None:
        raise HTTPException(status_code=404, detail=NOT_FOUND)
    return course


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
    settings = intensive_pricing.get_settings(db)
    taken = intensive_progress.staff_counts(db, [c.id for c in courses], datetime.utcnow())
    return [admin_payload(c, settings, taken[c.id]) for c in courses]


def course_detail(db: Session, course_id: int) -> dict[str, Any]:
    course = _one(db, course_id)
    enrollments = (
        db.query(IntensiveEnrollment).options(joinedload(IntensiveEnrollment.student))
        .filter(IntensiveEnrollment.course_id == course.id, IntensiveEnrollment.status != "anulada")
        .order_by(IntensiveEnrollment.id).all()
    )
    taken = intensive_progress.staff_counts(db, [course.id], datetime.utcnow())[course.id]
    return {
        **admin_payload(course, intensive_pricing.get_settings(db), taken),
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


def _check_enrollment_dates(starts: date, ends: date, payment_ends: date) -> None:
    if ends < starts:
        raise HTTPException(status_code=422, detail=BAD_DATES)
    if payment_ends < ends:
        raise HTTPException(status_code=422, detail=BAD_PAYMENT_DATE)


def _check_plantilla(db: Session, plantilla: str, course_id: Optional[int] = None) -> None:
    """A plantilla charges one course only, and never a payment concept. The caller holds ``payment_cuts.lock``."""
    key, name = plantilla_key(plantilla), " ".join(plantilla.split())
    other = _courses(db).filter(
        IntensiveCourse.payment_plantilla_key == key, IntensiveCourse.id != course_id).first()
    if other is not None:
        raise HTTPException(status_code=409, detail=PLANTILLA_TAKEN.format(
            plantilla=name, subject=notification_copy.subject_label(other.subject), term=other.term_code))
    mapped = payment_mapping.mapping_of(db, key)
    if mapped is not None:
        raise HTTPException(status_code=409, detail=PLANTILLA_MAPPED.format(
            plantilla=name, year=mapped.payment_year, period=mapped.payment_period))


def create_course(db: Session, data: dict[str, Any], actor: User) -> IntensiveCourse:
    """The price is the settings one; the dates omitted are prefilled from the settings."""
    settings = intensive_pricing.get_settings(db)
    intensive_pricing.require_configured(settings)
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
                status_code=422, detail=f"La materia {subject.code} no está en el plan de estudios; indica las horas")
        theory = slot.theory_hours if theory is None else theory
        practice = slot.practice_hours if practice is None else practice
    _check_hours(theory, practice)
    starts = data.get("enrollment_starts_on") or settings.enrollment_starts_on
    ends = data.get("enrollment_ends_on") or settings.enrollment_ends_on
    if starts is None or ends is None:
        raise HTTPException(status_code=422, detail=NO_ENROLLMENT_DATES)
    payment_ends = data.get("payment_ends_on") or ends + timedelta(days=settings.payment_days)
    _check_enrollment_dates(starts, ends, payment_ends)
    blocks = data.get("blocks") or []
    class_starts, class_ends = data.get("classes_start_on"), data.get("classes_end_on")
    _check_class_dates(class_starts, class_ends, starts, bool(blocks))
    _check_blocks(db, blocks)
    duplicate = f"Ya existe un curso intensivo de {subject.code} para {data['term_code']}"
    if data.get("payment_plantilla"):
        payment_cuts.lock(db)
        enrollment_progress.before_course_plantilla_change(db)
    if db.query(IntensiveCourse.id).filter_by(term_code=data["term_code"], subject_id=subject.id).first():
        raise HTTPException(status_code=409, detail=duplicate)
    reclassified: list[int] = []
    if data.get("payment_plantilla"):
        _check_plantilla(db, data["payment_plantilla"])
        reclassified = enrollment_progress.before_course_takes(db, data["payment_plantilla"], data.get("confirm"))
    course = IntensiveCourse(
        term_code=data["term_code"], subject_id=subject.id, teacher_ci=teacher.ci, price=settings.price,
        enrollment_starts_on=starts, enrollment_ends_on=ends, payment_ends_on=payment_ends,
        theory_hours=theory, practice_hours=practice, status="open", created_by=actor.id,
        classes_start_on=class_starts, classes_end_on=class_ends,
        payment_plantilla=data.get("payment_plantilla"), blocks=_new_blocks(blocks),
    )
    db.add(course)
    try:
        db.flush()
    except IntegrityError as exc:  # the same course opened twice at once
        db.rollback()
        raise HTTPException(status_code=409, detail=duplicate) from exc
    if course.payment_plantilla:
        enrollment_progress.after_course_plantilla_change(db, datetime.utcnow(), reclassified, course.payment_plantilla)
    db.refresh(course)
    return course


def _anyone_paid(db: Session, course_id: int) -> bool:
    enrollments = (
        db.query(IntensiveEnrollment).options(joinedload(IntensiveEnrollment.student))
        .filter(IntensiveEnrollment.course_id == course_id).all()
    )
    if any(e.status in ENROLLED_STATUSES for e in enrollments):
        return True
    return any(payment.settled for payment in intensive_payments.payments_for(db, enrollments).values())


def _ensure_plantilla_free_to_leave(db: Session, course: IntensiveCourse, plantilla: Optional[str]) -> None:
    """A course keeps the plantilla people already paid. The caller holds ``payment_cuts.lock``."""
    old = course.payment_plantilla_key
    if not old or (plantilla and plantilla_key(plantilla) == old):
        return
    cuota = PaymentPortalInstallment
    if any(plantilla_key(name) == old  # paid, or settled at 0 Bs
           for (name,) in db.query(cuota.plantilla).filter(or_(cuota.ever_paid.is_(True), cuota.monto == 0))
           .distinct()):
        raise HTTPException(status_code=409, detail=PLANTILLA_PAID.format(plantilla=course.payment_plantilla))


def _requests(db: Session, course_id: int) -> list[IntensiveEnrollment]:
    return db.query(IntensiveEnrollment).filter(
        IntensiveEnrollment.course_id == course_id, IntensiveEnrollment.status == "por_pagar").all()


def update_course(db: Session, course_id: int, changes: dict[str, Any], *, confirm: bool = False) -> IntensiveCourse:
    """Apply the given fields; a closed course only takes the schedule and the plantilla (see ``SCHEDULE_FIELDS``)."""
    if "payment_plantilla" in changes:
        payment_cuts.lock(db)  # before the course row, the order a cut takes them
        enrollment_progress.before_course_plantilla_change(db)
    course = _one(db, course_id, lock=True)
    if course.status == "cancelled":
        raise HTTPException(status_code=409, detail=CANCELLED)
    if course.status == "closed" and not set(changes) <= SCHEDULE_FIELDS:
        raise HTTPException(status_code=409, detail=CLOSED)
    teacher_ci = changes.get("teacher_ci", course.teacher_ci)
    _teacher(db, teacher_ci)
    starts = changes.get("enrollment_starts_on", course.enrollment_starts_on)
    ends = changes.get("enrollment_ends_on", course.enrollment_ends_on)
    # A new enrollment end moves the deadline with it, keeping the days between both.
    payment_ends = changes.get("payment_ends_on", course.payment_ends_on + (ends - course.enrollment_ends_on))
    _check_enrollment_dates(starts, ends, payment_ends)
    theory = changes.get("theory_hours", course.theory_hours)
    practice = changes.get("practice_hours", course.practice_hours)
    _check_hours(theory, practice)
    price = changes.get("price", course.price)
    if price != course.price and _anyone_paid(db, course.id):
        raise HTTPException(status_code=409, detail=PRICE_LOCKED)
    class_starts = changes.get("classes_start_on", course.classes_start_on)
    class_ends = changes.get("classes_end_on", course.classes_end_on)
    blocks = changes["blocks"] if "blocks" in changes else _stored_blocks(course)
    _check_class_dates(class_starts, class_ends, starts, bool(blocks))
    if "blocks" in changes:
        _check_blocks(db, blocks)
    plantilla = changes.get("payment_plantilla", course.payment_plantilla)
    if "payment_plantilla" in changes:
        _ensure_plantilla_free_to_leave(db, course, plantilla)
    reclassified: list[int] = []
    if plantilla and plantilla_key(plantilla) != course.payment_plantilla_key:
        _check_plantilla(db, plantilla, course.id)
        reclassified = enrollment_progress.before_course_takes(db, plantilla, confirm)
    payment_changed = (plantilla, payment_ends) != (course.payment_plantilla, course.payment_ends_on)
    previous_plantilla = course.payment_plantilla
    plantilla_changed = plantilla != previous_plantilla
    if teacher_ci != course.teacher_ci:
        course.teacher_ci = teacher_ci
        db.flush()
        db.refresh(course)  # reload the teacher relationship for the payload
    course.enrollment_starts_on, course.enrollment_ends_on, course.payment_ends_on = starts, ends, payment_ends
    course.theory_hours, course.practice_hours, course.price = theory, practice, price
    course.classes_start_on, course.classes_end_on = class_starts, class_ends
    course.payment_plantilla = plantilla
    if "blocks" in changes:
        course.blocks = _new_blocks(blocks)  # the old rows are deleted as orphans
    db.flush()
    if "blocks" in changes:
        db.expire(course, ["blocks"])
    now = datetime.utcnow()
    if plantilla_changed:
        enrollment_progress.after_course_plantilla_change(db, now, reclassified, plantilla or previous_plantilla)
    if payment_changed:  # a payment already imported may count now
        intensive_progress.advance_many(db, _requests(db, course.id), now)
    intensive_progress.check_coverage(db, [course], now)
    return course


def close_course(db: Session, course_id: int, actor: User, decision: Optional[str] = None,
                 early: bool = False) -> IntensiveCourse:
    """Close the enrollment after the payment deadline: ``confirm`` runs the course (even below the required number),
    ``not_open`` annuls every request, tickets the paid ones and tells every student. ``early`` allows confirming,
    before the deadline, a course that already covers its cost."""
    course = _one(db, course_id, lock=True)
    if course.status == "closed":
        raise HTTPException(status_code=409, detail=CLOSED)
    if course.status == "cancelled":
        raise HTTPException(status_code=409, detail=CANCELLED)
    if decision is None:
        raise HTTPException(status_code=422, detail=DECISION_REQUIRED)
    taken = intensive_progress.counts(db, [course.id])[course.id]
    if bolivia_today() <= course.payment_ends_on:
        pay = intensive_pricing.teacher_pay(
            intensive_pricing.get_settings(db), course.theory_hours, course.practice_hours)
        covered = taken["paid"] >= intensive_pricing.required_enrolled(pay, course.price)
        if not (early and covered and decision == CONFIRM):
            raise HTTPException(status_code=409, detail=DEADLINE_NOT_PASSED.format(
                date=notification_copy.day(course.payment_ends_on)))
    if decision == CONFIRM and not course.payment_plantilla and taken["requested"]:
        raise HTTPException(status_code=409, detail=NO_PLANTILLA_CLOSE.format(count=taken["requested"]))
    now = datetime.utcnow()
    course.final_enrolled = taken["paid"]
    course.closed_at, course.closed_by = now, actor.id
    if decision == CONFIRM:
        course.status = "closed"
        intensive_progress.confirm_course(db, course, now)
        intensive_progress.ticket_closed_course(db, course, now)
    else:
        _do_not_open(db, course, actor, now)
    db.flush()
    return course


def closing_numbers(db: Session, course_id: int) -> dict[str, int]:
    return intensive_progress.closing_numbers(db, _one(db, course_id), datetime.utcnow())


def _do_not_open(db: Session, course: IntensiveCourse, actor: User, now: datetime) -> None:
    pay = intensive_pricing.teacher_pay(intensive_pricing.get_settings(db), course.theory_hours, course.practice_hours)
    covered = course.final_enrolled >= intensive_pricing.required_enrolled(pay, course.price)
    reason = DECIDED_REASON if covered else CANCEL_REASON
    course.status, course.cancel_reason = "cancelled", reason
    held = intensive_progress.lock_enrollments(
        db, IntensiveEnrollment.course_id == course.id, IntensiveEnrollment.status != "anulada")
    payments = intensive_payments.payments_for(db, held)
    paid = intensive_progress.paid_of_a_course(held, payments)
    intensive_progress.turn_into_not_opened(db, held)
    intensive_progress.open_missing_tickets(
        db, intensive_progress.NOT_OPENED_TICKET, paid, payments, now, again=True)
    intensive_tickets.annul_many(db, held, actor=actor, reason="curso_cancelado", message=reason,
                                 details={"reason": "course_cancelled"})
    for enrollment in held:  # Registro's decision annuls each of them
        intensive_tickets.take(db, enrollment, actor)
    paid_ids = {e.id for e in paid}
    subject = notification_copy.subject_label(course.subject)
    for students, message in (
        (paid, notification_copy.INTENSIVE_NOT_OPENED_PAID.format(subject=subject)),
        ([e for e in held if e.id not in paid_ids],
         notification_copy.INTENSIVE_CANCELLED.format(subject=subject, reason=reason)),
    ):
        intensive_progress.notify(db, students, title=notification_copy.INTENSIVE_CANCELLED_TITLE, message=message,
                                  notification_type="intensive_course_cancelled")


def annul_request(db: Session, enrollment_id: int, actor: User, reason: str) -> IntensiveEnrollment:
    """Registro annuls a request or an enrollment with a reason. When money is involved it opens a financial ticket
    and the student only hears that Registro will review the payment; the reason stays in the staff history."""
    reason = reason.strip()
    if not REASON_MIN <= len(reason) <= REASON_MAX:
        raise HTTPException(status_code=422, detail=financial_tickets.BAD_REASON)
    found = intensive_tickets.get_enrollment(db, enrollment_id)
    course = _one(db, found.course_id, lock=True)
    enrollment = intensive_tickets.get_enrollment(db, enrollment_id, lock=True)
    if enrollment.status == "anulada":
        raise HTTPException(status_code=409, detail=intensive_tickets.ANULADA)
    payment = intensive_payments.payments_for(db, [enrollment])[enrollment.id]
    paid = bool(intensive_progress.paid_of_a_course([enrollment], {enrollment.id: payment}))
    subject = notification_copy.subject_label(course.subject)
    intensive_tickets.annul_many(db, [enrollment], actor=actor, reason="otro", message=reason)
    if paid:
        enrollment.observation_message = None
        intensive_progress.open_money_ticket(
            db, intensive_progress.UNENROLLED_TICKET,
            intensive_progress.CourseMoney(enrollment.student_id, course, payment, enrollment), datetime.utcnow())
        title = notification_copy.INTENSIVE_ANNULLED_PAID_TITLE
        message = notification_copy.INTENSIVE_ANNULLED_PAID.format(subject=subject)
    else:
        title = notification_copy.INTENSIVE_EXPIRED_TITLE
        message = notification_copy.INTENSIVE_ANNULLED.format(subject=subject, reason=reason)
    intensive_progress.notify(db, [enrollment], title=title, message=message,
                              notification_type="intensive_request_annulled")
    intensive_tickets.take(db, enrollment, actor)
    return enrollment


def restore(db: Session, enrollment_id: int, actor: User) -> IntensiveEnrollment:
    """Registro takes back an annulment that left paid money (its own or the payment deadline's), or a cancellation
    whose payment it said is usable (S28, S35), whether the enrollment dates passed or not. The money tickets close; a
    late payment is then the student's to use."""
    found = intensive_tickets.get_enrollment(db, enrollment_id)
    intensive_progress.lock_student(db, found.student_id)
    course = _one(db, found.course_id, lock=True)
    enrollment = intensive_tickets.get_enrollment(db, enrollment_id, lock=True)
    if enrollment.status != "anulada":
        raise HTTPException(status_code=409, detail=NOT_ANNULLED)
    if course.status == "cancelled":
        raise HTTPException(status_code=409, detail=NOT_OPENED_NO_REOPEN)
    if financial_tickets.payment_is_registros(db, enrollment.student_id, course.id, False):
        raise HTTPException(status_code=409, detail=financial_tickets.PAYMENT_NOT_USABLE)
    payment = intensive_payments.payments_for(db, [enrollment])[enrollment.id]
    by_student = enrollment.handled_by is None and enrollment.observation_reason != intensive_progress.EXPIRED_REASON
    if not payment.settled or (by_student and not financial_tickets.payment_is_usable(db, enrollment.student_id, course.id)):
        raise HTTPException(status_code=409, detail=NOTHING_TO_REOPEN)
    reason = limit_message(_held_subjects(db, enrollment.student_id, course.term_code), course.subject, course.term_code)
    if reason is not None:
        raise HTTPException(status_code=409, detail=reason)
    now = datetime.utcnow()
    if payment.late:  # reopening it is Registro's decision that the payment counts
        intensive_progress.open_money_ticket(
            db, intensive_progress.LATE_TICKET,
            intensive_progress.CourseMoney(enrollment.student_id, course, payment, enrollment), now)
        ticket = financial_tickets.open_ticket_of(db, enrollment, intensive_progress.LATE_TICKET)
        financial_tickets.resolve_by_registro(
            db, ticket.id, actor, REOPENED_REASON, now, financial_tickets.USABLE,
            seen=financial_tickets.seen_mark(db, ticket))
    financial_tickets.close_money_tickets(db, enrollment.student_id, course.id, now)
    approved = student_documents.status(db, enrollment.student, bolivia_today()).status == student_documents.APROBADO
    intensive_tickets.restore(db, enrollment, actor, "pendiente" if approved else "por_pagar")
    intensive_tickets.take(db, enrollment, actor)
    if not approved:  # a lapsed approval is told to Registro at once (enrollment-changes C18)
        intensive_progress.advance(db, enrollment, now)
    intensive_progress.check_coverage(db, [course], now)
    return enrollment


# ── Students ─────────────────────────────────────────────────────────────────

def _eligible_codes(db: Session, account: StudentAccount) -> set[str]:
    result = eligibility.evaluate(db, account.student)
    return {item["code"] for item in result["recursado"] + result["pending"] if item["code"]}


def _ticket_view(db: Session, enrollments: list[IntensiveEnrollment]) -> dict[int, dict[str, Any]]:
    """Enrollment id -> the student-facing ticket (status, observation and payment due)."""
    payments = intensive_payments.status_for_enrollments(db, enrollments, bolivia_today())
    return {e.id: intensive_tickets.student_payload(e, payments[e.id]) for e in enrollments}


def _with_ticket(db: Session, course: IntensiveCourse, enrollment: IntensiveEnrollment) -> dict[str, Any]:
    ticket = _ticket_view(db, [enrollment])[enrollment.id]
    paid = intensive_progress.counts(db, [course.id])[course.id]["paid"]
    return {**student_payload(course, intensive_pricing.get_settings(db), paid), "enrollment": ticket}


def _still_running(course: IntensiveCourse, today: date) -> bool:
    """Classes have not ended; a course without class dates (opened before them) stays listed."""
    return course.classes_end_on is None or course.classes_end_on >= today


def student_view(db: Session, account: StudentAccount) -> dict[str, Any]:
    """The courses offered (open, enrollment not ended, subject eligible, not already held) and the student's own.

    Own enrollments stay listed until the classes end; an annulled one is only listed when the course was cancelled
    (the student must see why), never after the student cancelled it themselves.
    """
    settings = intensive_pricing.get_settings(db)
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
    taken = intensive_progress.counts(db, [c.id for c in offered] + [e.course_id for e in visible])
    tickets = _ticket_view(db, visible) if visible else {}
    holdings: dict[str, list[AcademicSubject]] = {}
    for e in sorted(mine, key=lambda e: e.id):
        if e.status != "anulada":
            holdings.setdefault(courses[e.course_id].term_code, []).append(courses[e.course_id].subject)

    def offered_payload(course: IntensiveCourse) -> dict[str, Any]:
        reason = limit_message(holdings.get(course.term_code, []), course.subject, course.term_code)
        return {**student_payload(course, settings, taken[course.id]["paid"]),
                "limit_blocked": reason is not None, "limit_reason": reason}

    return {
        "document_status": student_documents.status(db, account.student, today).status,
        "courses": [offered_payload(c) for c in offered],
        "holdings": [
            {"term_code": term, "subjects": [{"code": s.code, "name": s.name, "category": s.category} for s in subjects]}
            for term, subjects in sorted(holdings.items())
        ],
        "enrollments": [
            {**student_payload(e.course, settings, taken[e.course_id]["paid"]), "enrolled_at": e.enrolled_at,
             "enrollment": tickets[e.id]}
            for e in sorted(visible, key=lambda e: e.course_id)
        ],
    }


def enroll(db: Session, account: StudentAccount, course_id: int) -> dict[str, Any]:
    """Request a course: a new por_pagar request, or the student's annulled one reactivated (one row per course).
    It enrolls at once when it is already paid and the document approved."""
    _one(db, course_id)  # 404 before doing the eligibility work
    codes = _eligible_codes(db, account)
    intensive_progress.lock_student(db, account.student_id)  # before counting what the student holds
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
    document = student_documents.status(db, account.student, bolivia_today()).status
    if document not in (student_documents.EN_REVISION, student_documents.APROBADO):
        raise HTTPException(status_code=409, detail=DOCUMENT_REQUIRED)
    already = ALREADY_ENROLLED
    existing = db.query(IntensiveEnrollment).filter_by(course_id=course.id, student_id=account.student_id).first()
    if existing is not None and existing.status != "anulada":
        raise HTTPException(status_code=409, detail=already)
    if financial_tickets.payment_is_registros(
            db, account.student_id, course.id, existing is not None and existing.handled_by is not None):
        raise HTTPException(status_code=409, detail=PAYMENT_SETTLED)
    reason = limit_message(_held_subjects(db, account.student_id, course.term_code), course.subject, course.term_code)
    if reason is not None:
        raise HTTPException(status_code=409, detail=reason)
    enrollment = existing or IntensiveEnrollment(course_id=course.id, student_id=account.student_id)
    if existing is None:
        db.add(enrollment)
    try:
        intensive_tickets.submit(db, enrollment, account.student.full_name)
    except IntegrityError as exc:  # the same student enrolling twice at once
        db.rollback()
        raise HTTPException(status_code=409, detail=already) from exc
    now = datetime.utcnow()
    financial_tickets.close_money_tickets(db, account.student_id, course.id, now)
    intensive_progress.advance(db, enrollment, now)
    return _with_ticket(db, course, enrollment)


def cancel(db: Session, account: StudentAccount, course_id: int) -> dict[str, Any]:
    """A request can be cancelled until its payment reaches the report."""
    course = _one(db, course_id, lock=True)
    if course.status == "cancelled":
        raise HTTPException(status_code=409, detail=CANCELLED)
    enrollment = db.query(IntensiveEnrollment).filter_by(
        course_id=course.id, student_id=account.student_id).with_for_update().first()
    if enrollment is None or enrollment.status == "anulada":
        raise HTTPException(status_code=409, detail=NOT_ENROLLED)
    if enrollment.status != "por_pagar" or intensive_payments.payments_for(db, [enrollment])[enrollment.id].paid:
        raise HTTPException(status_code=409, detail=ALREADY_PAID)
    intensive_tickets.annul_many(db, [enrollment], actor_name=account.student.full_name)
    return _with_ticket(db, course, enrollment)
