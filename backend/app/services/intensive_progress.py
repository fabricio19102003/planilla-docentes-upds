"""What moves intensive-course requests on their own: payment, document approval, the payment deadline and the
coverage of the teacher's pay (enrollment-order S8, S12, S13, S21).

Every change locks the course rows (in id order) and then the enrollment rows. Each step loads all it needs with a
fixed number of queries; only the exceptional financial tickets are written one by one.
"""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Iterable, Optional

from sqlalchemy import func, or_, text
from sqlalchemy.orm import Session, joinedload

from app.models.financial_tickets import DOCUMENT_LAPSED, FinancialTicket
from app.models.academic_records import Student
from app.models.intensive_courses import ENROLLED_STATUSES, IntensiveCourse, IntensiveEnrollment
from app.models.payment_portal import PaymentPortalImport, PaymentPortalInstallment
from app.models.student_portal import StudentAccount
from app.models.user import User
from app.services import (
    financial_tickets, intensive_payments, intensive_pricing, intensive_tickets, migration_rules, notification_copy,
    push_notifications, reenrollment_payments, student_documents,
)
from app.services.intensive_payments import CoursePayment
from app.services.payment_portal_report import normalize_document, plantilla_key

LATE_TICKET, NOT_OPENED_TICKET = "pago_fuera_de_plazo", "curso_no_abierto"
UNENROLLED_TICKET = "pago_sin_inscripcion"
# The kinds that already account for the money of a student in a course: any of them stops a second ticket.
ACCOUNTED_BY = {
    LATE_TICKET: (LATE_TICKET,),
    NOT_OPENED_TICKET: (NOT_OPENED_TICKET, UNENROLLED_TICKET),
    UNENROLLED_TICKET: (UNENROLLED_TICKET, NOT_OPENED_TICKET, LATE_TICKET),
}
CUT_COUNTS = ("intensivo_inscritos", "intensivo_anulados", "intensivo_fuera_de_plazo", "intensivo_no_abierto",
              "intensivo_sin_inscripcion")
EXPIRED_REASON = "pago_pendiente"  # the observation reason of the requests the payment deadline annuls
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
    """Course id -> enrolled students who paid (``paid``, the ones that cover the teacher's pay), enrolled ones charged
    0 Bs (``free``, S46) and ``requested`` (por_pagar) ones."""
    result = {course_id: {"paid": 0, "free": 0, "requested": 0} for course_id in course_ids}
    if not result:
        return result
    for course_id, status, count in (
        db.query(IntensiveEnrollment.course_id, IntensiveEnrollment.status, func.count())
        .filter(IntensiveEnrollment.course_id.in_(result), IntensiveEnrollment.status != "anulada")
        .group_by(IntensiveEnrollment.course_id, IntensiveEnrollment.status)
    ):
        result[course_id]["paid" if status in ENROLLED_STATUSES else "requested"] += count
    for course_id, count in _free_enrolled(db, list(result)).items():
        result[course_id]["paid"] -= count
        result[course_id]["free"] = count
    return result


def _free_enrolled(db: Session, course_ids: list[int]) -> Counter:
    """Course id -> enrolled students charged 0 Bs who paid nothing. Such charges are rare: with none, one query."""
    cuota = PaymentPortalInstallment
    zero = {(document, plantilla_key(plantilla)) for document, plantilla in db.query(
        cuota.documento_normalizado, cuota.plantilla).filter(cuota.monto == 0, cuota.numero_cuota == 1)}
    if not zero:
        return Counter()
    charged_nothing = [
        e for e in db.query(IntensiveEnrollment)
        .options(joinedload(IntensiveEnrollment.student), joinedload(IntensiveEnrollment.course))
        .filter(IntensiveEnrollment.course_id.in_(course_ids),
                IntensiveEnrollment.status.in_(ENROLLED_STATUSES))
        if (normalize_document(e.student.document_number),
            plantilla_key(e.course.payment_plantilla or "")) in zero
    ]
    payments = intensive_payments.payments_for(db, charged_nothing)
    return Counter(e.course_id for e in charged_nothing if not payments[e.id].amount)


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

def _tell_course(db: Session, course: IntensiveCourse, title: str, message: str, notification_type: str) -> None:
    """One notice to every active request of the course."""
    notify(db, db.query(IntensiveEnrollment).filter(
        IntensiveEnrollment.course_id == course.id, IntensiveEnrollment.status != "anulada").all(),
        title=title, message=message.format(subject=notification_copy.subject_label(course.subject)),
        notification_type=notification_type)


def confirm_course(db: Session, course: IntensiveCourse, now: datetime) -> None:
    """Registro confirmed a locked course (S54): tell every active request. A course is closed only once."""
    course.covered_at = course.covered_at or now
    db.flush()
    _tell_course(db, course, notification_copy.INTENSIVE_CONFIRMED_TITLE, notification_copy.INTENSIVE_CONFIRMED,
                 "intensive_course_confirmed")


def check_coverage(db: Session, courses: Iterable[IntensiveCourse], now: datetime) -> None:
    """Mark the locked open courses whose paid enrollments cover the teacher's pay for the first time, and tell
    every active request, once. It is not Registro's confirmation (S54)."""
    db.flush()
    pending = [c for c in courses if c.status == "open" and c.covered_at is None]
    if not pending:
        return
    settings = intensive_pricing.get_settings(db)
    taken = counts(db, [c.id for c in pending])
    for course in pending:
        pay = intensive_pricing.teacher_pay(settings, course.theory_hours, course.practice_hours)
        if taken[course.id]["paid"] >= intensive_pricing.required_enrolled(pay, course.price):
            course.covered_at = now
            db.flush()
            _tell_course(db, course, notification_copy.INTENSIVE_COVERED_TITLE, notification_copy.INTENSIVE_COVERED,
                         "intensive_course_covered")


# ── Financial tickets ────────────────────────────────────────────────────────

@dataclass(frozen=True)
class CourseMoney:
    """What a student paid for one course, with their enrollment when they have one."""

    student_id: int
    course: IntensiveCourse
    payment: CoursePayment
    enrollment: Optional[IntensiveEnrollment] = None


def _money(enrollments: list[IntensiveEnrollment], payments: dict[int, CoursePayment]) -> list[CourseMoney]:
    return [CourseMoney(e.student_id, e.course, payments[e.id], e) for e in enrollments]


def open_money_ticket(db: Session, kind: str, money: CourseMoney, now: datetime) -> None:
    """The open ticket of ``kind`` about this money, with what the course charges and what was paid."""
    course, payment, enrollment = money.course, money.payment, money.enrollment
    never_requested = {} if enrollment else {"course": course, "student_id": money.student_id}
    financial_tickets.open_ticket(
        db, kind=kind, now=now, enrollment=enrollment, **never_requested,
        expected=[{"concept": "intensivo", "label": notification_copy.subject_label(course.subject),
                   "amount": float(course.price), "cuotas": 1}],
        assigned=[{"concept": "intensivo", "plantilla": course.payment_plantilla,
                   "amount": float(payment.amount), "cuotas": payment.cuotas}])


def _without_ticket(db: Session, kind: str, found: list[CourseMoney], again: bool) -> list[CourseMoney]:
    """Whose money nothing accounts for yet: no open ticket, and no ticket Registro closed about these very payments
    (S34). ``again``: Registro just took an action that leaves even decided money stranded, so only an open one stops
    it. A ticket closed because the student requested the course again never counts."""
    if not found:
        return []
    course_id = func.coalesce(FinancialTicket.intensive_course_id, IntensiveEnrollment.course_id)
    waiting: set[tuple[int, int]] = set()
    decided: dict[tuple[int, int], set[str]] = {}
    for student_id, course, status, covered in (
        db.query(FinancialTicket.student_id, course_id, FinancialTicket.status, FinancialTicket.covered_payments)
        .outerjoin(IntensiveEnrollment, IntensiveEnrollment.id == FinancialTicket.intensive_enrollment_id)
        .filter(FinancialTicket.kind.in_(ACCOUNTED_BY[kind]),
                FinancialTicket.student_id.in_([m.student_id for m in found]),
                course_id.in_({m.course.id for m in found}),
                or_(FinancialTicket.resolved_via.is_(None), FinancialTicket.resolved_via != "eleccion"))
    ):
        if status == "abierto":
            waiting.add((student_id, course))
        else:
            decided.setdefault((student_id, course), set()).update(covered or [])

    def stranded(money: CourseMoney) -> bool:
        key = (money.student_id, money.course.id)
        if key in waiting:
            return False
        return again or key not in decided or not money.payment.payments <= decided[key]

    return [money for money in found if stranded(money)]


def _open_missing(db: Session, kind: str, found: list[CourseMoney], now: datetime, again: bool = False) -> int:
    """One ticket of ``kind`` per student and course whose money nothing accounts for."""
    missing = _without_ticket(db, kind, found, again)
    for money in missing:
        open_money_ticket(db, kind, money, now)
    return len(missing)


def open_missing_tickets(db: Session, kind: str, enrollments: list[IntensiveEnrollment],
                         payments: dict[int, CoursePayment], now: datetime, again: bool = False) -> int:
    return _open_missing(db, kind, _money(enrollments, payments), now, again)


def _never_requested(db: Session, batch: PaymentPortalImport, courses: list[IntensiveCourse]) -> list[CourseMoney]:
    """The paid «Cuota 1» of these locked courses whose student has no enrollment row at all (S24). A document of no
    student is left to the cut's list of unknown documents. A fixed number of queries."""
    by_key = {plantilla_key(c.payment_plantilla): c for c in courses if c.payment_plantilla}
    names = {name for file in batch.files or [] for name in file["plantillas"] if plantilla_key(name) in by_key}
    if not names:
        return []
    cuotas: dict[tuple[int, str], list[PaymentPortalInstallment]] = {}
    for cuota in db.query(PaymentPortalInstallment).filter(
        PaymentPortalInstallment.ever_paid.is_(True), PaymentPortalInstallment.plantilla.in_(names)
    ).order_by(PaymentPortalInstallment.id):
        course = by_key[plantilla_key(cuota.plantilla)]
        cuotas.setdefault((course.id, cuota.documento_normalizado), []).append(cuota)
    requested = {
        (course_id, normalize_document(document))
        for course_id, document in db.query(IntensiveEnrollment.course_id, Student.document_number)
        .join(Student, Student.id == IntensiveEnrollment.student_id)
        .filter(IntensiveEnrollment.course_id.in_([c.id for c in courses]))
    }
    orphans = {key: own for key, own in cuotas.items() if key not in requested}
    if not orphans:
        return []
    students = {normalize_document(document): student_id
                for student_id, document in db.query(Student.id, Student.document_number)}
    by_id = {c.id: c for c in courses}
    found = [
        CourseMoney(students[document], by_id[course_id],
                    intensive_payments.course_payment(own, by_id[course_id].payment_ends_on))
        for (course_id, document), own in orphans.items() if document in students
    ]
    return [m for m in found if m.payment.paid]


# ── Payment and document ─────────────────────────────────────────────────────

def _tickets_of(db: Session, enrollments: list[IntensiveEnrollment]) -> dict[int, list[FinancialTicket]]:
    """Enrollment id -> its tickets, locked."""
    found: dict[int, list[FinancialTicket]] = {}
    if enrollments:
        for ticket in db.query(FinancialTicket).filter(
            FinancialTicket.intensive_enrollment_id.in_([e.id for e in enrollments])
        ).order_by(FinancialTicket.id).with_for_update().populate_existing():
            found.setdefault(ticket.intensive_enrollment_id, []).append(ticket)
    return found


def _ticket_lapsed(db: Session, blocked: list[IntensiveEnrollment], payments: dict[int, CoursePayment],
                   documents: dict[int, student_documents.DocumentStatus], now: datetime) -> int:
    """Paid requests of open courses waiting for a document whose approval expired (enrollment-changes C18): one ticket
    per lapsed document, and none beside another open one. Returns how many it opened."""
    lapsed = [e for e in blocked if documents[e.student_id].lapsed and e.course.status == "open"
              and payments[e.id].paid]
    tickets = _tickets_of(db, lapsed)
    opened = 0
    for enrollment in lapsed:
        document, own = documents[enrollment.student_id], tickets.get(enrollment.id, [])
        if any(t.status == "abierto" for t in own) or financial_tickets.lapse_told(own, document.lapsed):
            continue
        financial_tickets.open_ticket(db, kind=DOCUMENT_LAPSED, now=now, enrollment=enrollment,
                                      lapsed_document=document.lapsed.record())
        template = (notification_copy.INTENSIVE_DOCUMENT_LAPSED_IN_REVIEW
                    if document.status == student_documents.EN_REVISION
                    else notification_copy.INTENSIVE_DOCUMENT_LAPSED)
        notify(db, [enrollment], title=notification_copy.DOCUMENT_LAPSED_TITLE,
               message=template.format(subject=notification_copy.subject_label(enrollment.course.subject),
                                       date=notification_copy.day(document.lapsed.expires_on)),
               notification_type="intensive_document_lapsed")
        opened += 1
    return opened


def _advance(db: Session, enrollments: list[IntensiveEnrollment], payments: dict[int, CoursePayment],
             now: datetime, today: Optional[date] = None) -> tuple[int, int, int]:
    """Enroll the locked por_pagar requests paid on time with an approved document; ticket the late payments and the
    lapsed documents. Returns how many enrolled and how many late and lapsed-document tickets were opened."""
    late = [e for e in enrollments if payments[e.id].late]
    tickets = open_missing_tickets(db, LATE_TICKET, late, payments, now)
    paid = [e for e in enrollments if payments[e.id].on_time]
    if not paid:
        return 0, tickets, 0
    documents = student_documents.statuses(
        db, [e.student for e in paid], today or migration_rules.bolivia_date(now))
    ready = [e for e in paid if documents[e.student_id].status == student_documents.APROBADO]
    for own in _tickets_of(db, ready).values():
        for ticket in own:
            if ticket.kind == DOCUMENT_LAPSED:
                financial_tickets.resolve_by_document(ticket, now)
    lapsed = _ticket_lapsed(db, [e for e in paid if e not in ready], payments, documents, now)
    for enrollment in ready:
        enrollment.status = "pendiente"
        db.add(intensive_tickets.new_event(enrollment, "enrolled", actor_name=intensive_tickets.SYSTEM_ACTOR))
    if ready:  # the money has somewhere to go
        for ticket in db.query(FinancialTicket).filter(
            FinancialTicket.intensive_enrollment_id.in_([e.id for e in ready]),
            FinancialTicket.kind == UNENROLLED_TICKET, FinancialTicket.status == "abierto",
        ).with_for_update().populate_existing():
            financial_tickets.resolve_by_choice(ticket, now)
    db.flush()
    by_text: dict[tuple[int, bool], list[IntensiveEnrollment]] = {}
    for enrollment in ready:
        by_text.setdefault((enrollment.course_id, payments[enrollment.id].free), []).append(enrollment)
    for (_course_id, free), own in by_text.items():
        template = notification_copy.INTENSIVE_ENROLLED_FREE if free else notification_copy.INTENSIVE_ENROLLED
        notify(db, own, title=notification_copy.INTENSIVE_ENROLLED_TITLE,
               message=template.format(subject=notification_copy.subject_label(own[0].course.subject)),
               notification_type="intensive_enrollment_paid")
    return len(ready), tickets, lapsed


def _document_blocked(db: Session, enrollments: list[IntensiveEnrollment],
                      payments: dict[int, CoursePayment], now: datetime) -> list[IntensiveEnrollment]:
    """The requests paid on time that their document keeps out."""
    paid = [e for e in enrollments if e.status == "por_pagar" and payments[e.id].on_time]
    if not paid:
        return []
    documents = student_documents.statuses(db, [e.student for e in paid], migration_rules.bolivia_date(now))
    return [e for e in paid if documents[e.student_id].status != student_documents.APROBADO]


def _ticket_document_blocked(db: Session, enrollments: list[IntensiveEnrollment],
                             payments: dict[int, CoursePayment], now: datetime) -> int:
    """Ticket them once the course is closed or its deadline passed (S30). While it is open, a lapsed document Registro
    was already told about is not told twice (C18)."""
    paid = [e for e in _document_blocked(db, enrollments, payments, now) if payments[e.id].paid]
    open_ones = [e for e in paid if e.course.status == "open"]
    if open_ones:
        documents = student_documents.statuses(db, [e.student for e in open_ones], migration_rules.bolivia_date(now))
        tickets = _tickets_of(db, open_ones)
        told = {e.id for e in open_ones if (found := documents[e.student_id].lapsed)
                and financial_tickets.lapse_told(tickets.get(e.id, []), found)}
        paid = [e for e in paid if e.id not in told]
    return open_missing_tickets(db, UNENROLLED_TICKET, paid, payments, now)


def paid_of_a_course(enrollments: list[IntensiveEnrollment],
                     payments: dict[int, CoursePayment]) -> list[IntensiveEnrollment]:
    """Whose money Registro has to solve when a course does not open or an enrollment is annulled."""
    return [e for e in enrollments
            if payments[e.id].paid or (e.status in ENROLLED_STATUSES and not payments[e.id].free)]


def _waiting(db: Session, enrollments: list[IntensiveEnrollment], payments: dict[int, CoursePayment],
             now: datetime) -> tuple[list[IntensiveEnrollment], list[IntensiveEnrollment]]:
    """The requests not yet enrolled that owe their payment, and the ones paid on time their document keeps out."""
    requests = [e for e in enrollments if e.status == "por_pagar"]
    unpaid = [e for e in requests if not payments[e.id].settled]
    return unpaid, _document_blocked(db, requests, payments, now)


def staff_counts(db: Session, course_ids: list[int], now: datetime) -> dict[int, dict[str, int]]:
    """``counts`` as Registro reads them: ``requested`` is only who still has to pay, and ``waiting_document_paid``
    who paid and is held by the document (S37). A fixed number of queries."""
    taken = counts(db, course_ids)
    if not taken:
        return taken
    waiting = (db.query(IntensiveEnrollment)
               .options(joinedload(IntensiveEnrollment.student), joinedload(IntensiveEnrollment.course))
               .filter(IntensiveEnrollment.course_id.in_(taken), IntensiveEnrollment.status == "por_pagar").all())
    unpaid, blocked = _waiting(db, waiting, intensive_payments.payments_for(db, waiting), now)
    for numbers in taken.values():
        numbers.update(requested=0, waiting_document_paid=0)
    for key, found in (("requested", unpaid), ("waiting_document_paid", blocked)):
        for enrollment in found:
            taken[enrollment.course_id][key] += 1
    return taken


def closing_numbers(db: Session, course: IntensiveCourse, now: datetime) -> dict[str, int]:
    """What closing the course would do, counted with the selections the close itself uses (S37). Read only."""
    held = db.query(IntensiveEnrollment).options(joinedload(IntensiveEnrollment.student)).filter(
        IntensiveEnrollment.course_id == course.id, IntensiveEnrollment.status != "anulada").all()
    payments = intensive_payments.payments_for(db, held)
    unpaid, blocked = _waiting(db, held, payments, now)
    stranded = paid_of_a_course(held, payments)
    taken = counts(db, [course.id])[course.id]
    return {
        "paid": taken["paid"], "free": taken["free"],
        "held_by_document": len(blocked),
        "unpaid": len(unpaid),
        "paid_late": sum(1 for e in held if e.status == "por_pagar" and payments[e.id].late),
        "tickets_on_confirm": len(_without_ticket(
            db, UNENROLLED_TICKET, _money([e for e in blocked if payments[e.id].paid], payments), False)),
        "tickets_on_not_open": len(_without_ticket(db, NOT_OPENED_TICKET, _money(stranded, payments), True)),
    }


def ticket_closed_course(db: Session, course: IntensiveCourse, now: datetime) -> None:
    """Registro closed the locked course: ticket the paid requests that cannot enroll."""
    requests = lock_enrollments(db, IntensiveEnrollment.course_id == course.id,
                                IntensiveEnrollment.status == "por_pagar")
    # The course starts now: what Registro has to solve is the money (S30).
    financial_tickets.close_document_tickets(db, [e.id for e in requests], now)
    _ticket_document_blocked(db, requests, intensive_payments.payments_for(db, requests), now)


def turn_into_not_opened(db: Session, enrollments: list[IntensiveEnrollment]) -> None:
    """The course of requests already ticketed for their document does not open: that is what Registro has to solve
    now (S13)."""
    for ticket in db.query(FinancialTicket).filter(
        FinancialTicket.intensive_enrollment_id.in_([e.id for e in enrollments]),
        FinancialTicket.kind == UNENROLLED_TICKET, FinancialTicket.status == "abierto",
    ).with_for_update().populate_existing():
        ticket.kind = NOT_OPENED_TICKET
    db.flush()


def lock_ticket_enrollment(db: Session, ticket_id: int) -> None:
    """Before resolving a ticket of an enrollment: its course and it are locked first."""
    found = (db.query(IntensiveEnrollment.id, IntensiveEnrollment.course_id)
             .join(FinancialTicket, FinancialTicket.intensive_enrollment_id == IntensiveEnrollment.id)
             .filter(FinancialTicket.id == ticket_id).first())
    if found is not None:
        lock_courses(db, [found.course_id])
        lock_enrollments(db, IntensiveEnrollment.id == found.id)


def after_ticket_resolved(db: Session, ticket: FinancialTicket, actor: User, now: datetime) -> None:
    """What happens to a waiting request once Registro decided about its money (S28)."""
    enrollment = ticket.enrollment
    if enrollment is None or enrollment.status != "por_pagar":
        return
    if (ticket.payment_outcome != financial_tickets.NOT_USABLE
            or not financial_tickets.refuses_current_money(db, ticket)):  # S45
        advance(db, enrollment, now)
        return
    intensive_tickets.annul_many(db, [enrollment], actor=actor, message=None, details={"reason": "payment_refused"})
    notify(db, [enrollment], title=notification_copy.INTENSIVE_ANNULLED_PAID_TITLE,
           message=notification_copy.INTENSIVE_ANNULLED_PAID.format(
               subject=notification_copy.subject_label(enrollment.course.subject)),
           notification_type="intensive_request_annulled")


def advance_many(db: Session, enrollments: Iterable[IntensiveEnrollment], now: datetime,
                 today: Optional[date] = None) -> int:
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
    advanced, *_tickets = _advance(db, locked, intensive_payments.payments_for(db, locked), now, today)
    check_coverage(db, courses, now)
    return advanced


def advance(db: Session, enrollment: IntensiveEnrollment, now: datetime) -> bool:
    return advance_many(db, [enrollment], now) == 1


def on_document_approved(db: Session, student_id: int, now: datetime) -> None:
    """A request already paid enrolls as soon as the document is approved."""
    lock_student(db, student_id)
    advance_many(db, db.query(IntensiveEnrollment).filter(
        IntensiveEnrollment.student_id == student_id, IntensiveEnrollment.status == "por_pagar").all(), now)


def after_lapsed_documents(db: Session, student_ids: set[int], now: datetime, today: date) -> None:
    advance_many(db, db.query(IntensiveEnrollment).filter(
        IntensiveEnrollment.student_id.in_(student_ids), IntensiveEnrollment.status == "por_pagar").all(), now, today)


def after_foreign_documents_change(db: Session, now: datetime) -> None:
    advance_many(db, db.query(IntensiveEnrollment).join(Student, Student.id == IntensiveEnrollment.student_id)
                 .filter(IntensiveEnrollment.status == "por_pagar", Student.is_foreign.is_(True)).all(), now)


# ── Cuts ─────────────────────────────────────────────────────────────────────

def _annul_unpaid(db: Session, courses: list[IntensiveCourse], enrollments: list[IntensiveEnrollment],
                  payments: dict[int, CoursePayment], cut_day: Optional[date], now: datetime, annulled: set) -> int:
    """Annul the requests of courses whose deadline passed before the report was exported (``cut_day``) without a
    payment on time. A report of unknown date proves no missing payment."""
    if cut_day is None:
        return 0
    total = 0
    for course in courses:
        if course.status == "cancelled" or cut_day <= course.payment_ends_on:
            continue
        unpaid = [e for e in enrollments
                  if e.course_id == course.id and e.status == "por_pagar" and not payments[e.id].on_time]
        last_day = notification_copy.day(course.payment_ends_on)
        intensive_tickets.annul_many(
            db, unpaid, reason=EXPIRED_REASON, message=DEADLINE_MESSAGE.format(date=last_day),
            details={"reason": "payment_deadline"})
        notify(db, unpaid, title=notification_copy.INTENSIVE_EXPIRED_TITLE,
               message=notification_copy.INTENSIVE_EXPIRED.format(
                   subject=notification_copy.subject_label(course.subject), date=last_day),
               notification_type="intensive_request_expired")
        total += len(unpaid)
        annulled.update(e.id for e in unpaid)
    return total


def _paid_late_and_expired(money: CourseMoney) -> bool:
    """A request the deadline annulled whose payment turns out late keeps the late-payment kind (S17)."""
    enrollment = money.enrollment
    return enrollment is not None and enrollment.observation_reason == EXPIRED_REASON and money.payment.late


def after_cut(db: Session, batch: PaymentPortalImport, now: datetime, annulled_ids: set) -> dict[str, int]:
    """Effects of a cut on the courses whose plantilla it brings; the ids of the requests the deadline annuls are added
    to ``annulled_ids``. Flushes only."""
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
    result["intensivo_inscritos"], result["intensivo_fuera_de_plazo"], result[f"{DOCUMENT_LAPSED}_abiertos"] = _advance(
        db, requests, payments, now)
    result["intensivo_anulados"] = _annul_unpaid(
        db, courses, enrollments, payments, reenrollment_payments.evidence_day(batch), now, annulled_ids)
    # Money without an active enrollment still needs a person (S24).
    annulled = _money([e for e in enrollments if e.status == "anulada" and payments[e.id].paid], payments)
    unrequested = annulled + _never_requested(db, batch, courses)
    open_course = [m for m in unrequested if m.course.id not in cancelled]
    expired_late = [m for m in open_course if _paid_late_and_expired(m)]
    result["intensivo_no_abierto"] = _open_missing(
        db, NOT_OPENED_TICKET, [m for m in unrequested if m.course.id in cancelled], now)
    result["intensivo_fuera_de_plazo"] += _open_missing(db, LATE_TICKET, expired_late, now)
    result["intensivo_sin_inscripcion"] = _open_missing(
        db, UNENROLLED_TICKET, [m for m in open_course if not _paid_late_and_expired(m)], now)
    today = migration_rules.bolivia_date(now)
    past_deadline = {c.id for c in courses if c.id not in cancelled and today > c.payment_ends_on}
    result["intensivo_sin_inscripcion"] += _ticket_document_blocked(
        db, [e for e in requests if e.course_id in past_deadline], payments, now)
    check_coverage(db, courses, now)
    return result
