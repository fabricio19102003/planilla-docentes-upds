"""What moves intensive-course requests on their own: payment, document approval, the payment deadline and the
coverage of the teacher's pay (enrollment-order S8, S12, S13, S21).

Every change locks the course rows (in id order) and then the enrollment rows. Each step loads all it needs with a
fixed number of queries; only the exceptional financial tickets are written one by one.
"""
from __future__ import annotations

from datetime import date, datetime
from typing import Any, Iterable

from sqlalchemy import func, text
from sqlalchemy.orm import Session, joinedload

from app.models.financial_tickets import FinancialTicket
from app.models.intensive_courses import ENROLLED_STATUSES, IntensiveCourse, IntensiveEnrollment
from app.models.payment_portal import PaymentPortalImport
from app.models.student_portal import StudentAccount
from app.services import (
    financial_tickets, intensive_payments, intensive_pricing, intensive_tickets, migration_rules, notification_copy,
    push_notifications, student_documents,
)
from app.services.intensive_payments import CoursePayment
from app.services.payment_portal_report import plantilla_key

LATE_TICKET, NOT_OPENED_TICKET = "pago_fuera_de_plazo", "curso_no_abierto"
CUT_COUNTS = ("intensivo_inscritos", "intensivo_anulados", "intensivo_fuera_de_plazo", "intensivo_no_abierto")
DEADLINE_MESSAGE = "No registramos el pago hasta el {date}"


def lock_student(db: Session, student_id: int) -> None:
    """Serialize what one student's requests depend on (the category limit, a document approval in flight) until the
    transaction ends. Take it before any course lock. A no-op on SQLite, which serializes writers anyway."""
    if db.get_bind().dialect.name == "postgresql":
        db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:key))"), {"key": f"intensive-student:{student_id}"})


def lock_courses(db: Session, course_ids: Iterable[int]) -> list[IntensiveCourse]:
    ids = sorted(set(course_ids))
    if not ids:
        return []
    return (
        db.query(IntensiveCourse).options(joinedload(IntensiveCourse.subject))
        .filter(IntensiveCourse.id.in_(ids)).order_by(IntensiveCourse.id)
        .with_for_update(of=IntensiveCourse).populate_existing().all()
    )


def lock_enrollments(db: Session, *criteria: Any) -> list[IntensiveEnrollment]:
    """The matching enrollments, locked and freshly read; their courses must already be locked."""
    return (
        db.query(IntensiveEnrollment).options(joinedload(IntensiveEnrollment.student)).filter(*criteria)
        .order_by(IntensiveEnrollment.id).with_for_update(of=IntensiveEnrollment).populate_existing().all()
    )


def counts(db: Session, course_ids: Iterable[int]) -> dict[int, dict[str, int]]:
    """Course id -> paid (enrolled) and requested (por_pagar) students."""
    result = {course_id: {"paid": 0, "requested": 0} for course_id in course_ids}
    if not result:
        return result
    for course_id, status, count in (
        db.query(IntensiveEnrollment.course_id, IntensiveEnrollment.status, func.count())
        .filter(IntensiveEnrollment.course_id.in_(result), IntensiveEnrollment.status != "anulada")
        .group_by(IntensiveEnrollment.course_id, IntensiveEnrollment.status)
    ):
        result[course_id]["paid" if status in ENROLLED_STATUSES else "requested"] += count
    return result


def notify(db: Session, enrollments: list[IntensiveEnrollment], *, title: str, message: str,
           notification_type: str) -> None:
    """The same notice to the students of these enrollments."""
    if not enrollments:
        return
    accounts = db.query(StudentAccount).filter(
        StudentAccount.student_id.in_([e.student_id for e in enrollments]), StudentAccount.is_active.is_(True)
    ).all()
    push_notifications.notify_accounts(
        db, accounts, title=title, message=message, notification_type=notification_type,
        url=notification_copy.STUDENT_INTENSIVE_URL)


# ── Coverage ─────────────────────────────────────────────────────────────────

def confirm_course(db: Session, course: IntensiveCourse, now: datetime) -> None:
    """Mark a locked course as confirmed and tell every active request, once."""
    if course.covered_at is not None:
        return
    course.covered_at = now
    db.flush()
    notify(db, db.query(IntensiveEnrollment).filter(
        IntensiveEnrollment.course_id == course.id, IntensiveEnrollment.status != "anulada").all(),
        title=notification_copy.INTENSIVE_CONFIRMED_TITLE,
        message=notification_copy.INTENSIVE_CONFIRMED.format(
            subject=notification_copy.subject_label(course.subject)),
        notification_type="intensive_course_confirmed")


def check_coverage(db: Session, courses: Iterable[IntensiveCourse], now: datetime) -> None:
    """Confirm the locked open courses whose paid enrollments cover the teacher's pay for the first time."""
    db.flush()
    pending = [c for c in courses if c.status == "open" and c.covered_at is None]
    if not pending:
        return
    settings = intensive_pricing.get_settings(db)
    taken = counts(db, [c.id for c in pending])
    for course in pending:
        pay = intensive_pricing.teacher_pay(settings, course.theory_hours, course.practice_hours)
        if taken[course.id]["paid"] >= intensive_pricing.required_enrolled(pay, course.price):
            confirm_course(db, course, now)


# ── Financial tickets ────────────────────────────────────────────────────────

def open_missing_tickets(db: Session, kind: str, enrollments: list[IntensiveEnrollment],
                         payments: dict[int, CoursePayment], now: datetime) -> int:
    """One ticket of ``kind`` per enrollment, unless it ever had one (a resolved ticket is never reopened)."""
    if not enrollments:
        return 0
    had = {enrollment_id for (enrollment_id,) in db.query(FinancialTicket.intensive_enrollment_id).filter(
        FinancialTicket.kind == kind, FinancialTicket.intensive_enrollment_id.in_([e.id for e in enrollments]))}
    missing = [e for e in enrollments if e.id not in had]
    for enrollment in missing:
        course, payment = enrollment.course, payments[enrollment.id]
        financial_tickets.open_ticket(
            db, kind=kind, now=now, enrollment=enrollment,
            expected=[{"concept": "intensivo", "label": notification_copy.subject_label(course.subject),
                       "amount": float(course.price), "cuotas": 1}],
            assigned=[{"concept": "intensivo", "plantilla": course.payment_plantilla,
                       "amount": float(payment.amount), "cuotas": payment.cuotas}])
    return len(missing)


# ── Payment and document ─────────────────────────────────────────────────────

def _advance(db: Session, enrollments: list[IntensiveEnrollment], payments: dict[int, CoursePayment],
             now: datetime) -> tuple[int, int]:
    """Enroll the locked por_pagar requests paid on time with an approved document; ticket the late payments.
    Returns how many enrolled and how many tickets were opened."""
    late = [e for e in enrollments if payments[e.id].late]
    tickets = open_missing_tickets(db, LATE_TICKET, late, payments, now)
    paid = [e for e in enrollments if payments[e.id].on_time]
    if not paid:
        return 0, tickets
    documents = student_documents.statuses(db, [e.student for e in paid], migration_rules.bolivia_date(now))
    ready = [e for e in paid if documents[e.student_id].status == student_documents.APROBADO]
    for enrollment in ready:
        enrollment.status = "pendiente"
        db.add(intensive_tickets.new_event(enrollment, "enrolled", actor_name=intensive_tickets.SYSTEM_ACTOR))
    db.flush()
    by_course: dict[int, list[IntensiveEnrollment]] = {}
    for enrollment in ready:
        by_course.setdefault(enrollment.course_id, []).append(enrollment)
    for own in by_course.values():
        notify(db, own, title=notification_copy.INTENSIVE_ENROLLED_TITLE,
               message=notification_copy.INTENSIVE_ENROLLED.format(
                   subject=notification_copy.subject_label(own[0].course.subject)),
               notification_type="intensive_enrollment_paid")
    return len(ready), tickets


def advance_many(db: Session, enrollments: Iterable[IntensiveEnrollment], now: datetime) -> int:
    """Move every por_pagar request that now meets both conditions to pendiente. Idempotent; returns how many."""
    enrollments = list(enrollments)
    if not enrollments:
        return 0
    db.flush()
    courses = lock_courses(db, [e.course_id for e in enrollments])
    running = [c.id for c in courses if c.status != "cancelled"]
    locked = lock_enrollments(db, IntensiveEnrollment.id.in_([e.id for e in enrollments]),
                              IntensiveEnrollment.course_id.in_(running), IntensiveEnrollment.status == "por_pagar")
    if not locked:
        return 0
    advanced, _tickets = _advance(db, locked, intensive_payments.payments_for(db, locked), now)
    check_coverage(db, courses, now)
    return advanced


def advance(db: Session, enrollment: IntensiveEnrollment, now: datetime) -> bool:
    return advance_many(db, [enrollment], now) == 1


def on_document_approved(db: Session, student_id: int, now: datetime) -> None:
    """A request already paid enrolls as soon as the document is approved."""
    lock_student(db, student_id)
    advance_many(db, db.query(IntensiveEnrollment).filter(
        IntensiveEnrollment.student_id == student_id, IntensiveEnrollment.status == "por_pagar").all(), now)


# ── Cuts ─────────────────────────────────────────────────────────────────────

def _annul_unpaid(db: Session, courses: list[IntensiveCourse], enrollments: list[IntensiveEnrollment],
                  payments: dict[int, CoursePayment], cut_day: date, now: datetime) -> int:
    """Annul the requests of courses whose deadline passed before this cut without a payment on time."""
    total = 0
    for course in courses:
        if course.status == "cancelled" or cut_day <= course.payment_ends_on:
            continue
        unpaid = [e for e in enrollments
                  if e.course_id == course.id and e.status == "por_pagar" and not payments[e.id].on_time]
        last_day = notification_copy.day(course.payment_ends_on)
        intensive_tickets.annul_many(
            db, unpaid, reason="pago_pendiente", message=DEADLINE_MESSAGE.format(date=last_day),
            details={"reason": "payment_deadline"})
        notify(db, unpaid, title=notification_copy.INTENSIVE_EXPIRED_TITLE,
               message=notification_copy.INTENSIVE_EXPIRED.format(
                   subject=notification_copy.subject_label(course.subject), date=last_day),
               notification_type="intensive_request_expired")
        total += len(unpaid)
    return total


def after_cut(db: Session, batch: PaymentPortalImport, now: datetime) -> dict[str, int]:
    """Effects of a cut on the courses whose plantilla it brings. Flushes only."""
    result = dict.fromkeys(CUT_COUNTS, 0)
    brought = {plantilla_key(name) for file in batch.files or [] for name in file["plantillas"]}
    ids = [course_id for course_id, plantilla in db.query(IntensiveCourse.id, IntensiveCourse.payment_plantilla)
           .filter(IntensiveCourse.payment_plantilla.isnot(None)) if plantilla_key(plantilla) in brought]
    if not ids:
        return result
    courses = lock_courses(db, ids)
    enrollments = lock_enrollments(db, IntensiveEnrollment.course_id.in_(ids),
                                   IntensiveEnrollment.status.in_(("por_pagar", "anulada")))
    payments = intensive_payments.payments_for(db, enrollments)
    cancelled = {c.id for c in courses if c.status == "cancelled"}
    requests = [e for e in enrollments if e.status == "por_pagar" and e.course_id not in cancelled]
    result["intensivo_inscritos"], result["intensivo_fuera_de_plazo"] = _advance(db, requests, payments, now)
    result["intensivo_anulados"] = _annul_unpaid(
        db, courses, enrollments, payments, migration_rules.bolivia_date(batch.imported_at), now)
    # Money that reaches the report after its request was annulled still needs a person.
    annulled = [e for e in enrollments if e.status == "anulada" and payments[e.id].paid]
    result["intensivo_no_abierto"] = open_missing_tickets(
        db, NOT_OPENED_TICKET, [e for e in annulled if e.course_id in cancelled], payments, now)
    result["intensivo_fuera_de_plazo"] += open_missing_tickets(
        db, LATE_TICKET, [e for e in annulled if e.course_id not in cancelled and payments[e.id].late], payments, now)
    check_coverage(db, courses, now)
    return result
