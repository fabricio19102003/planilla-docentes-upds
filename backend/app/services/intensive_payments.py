"""Payment state of intensive-course requests from the imported payment-portal report (enrollment-order S12).

Each course names the plantilla of the portal that charges it (``payment_plantilla``). A request is *pagado* once the
student (document normalized like the report) has the «Cuota 1» of that plantilla paid, whatever its period; it only
enrolls when that payment is dated within the course's deadline. A course without plantilla has *sin_control*: nobody
can pay it.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any, Iterable

from sqlalchemy.orm import Session

from app.models.intensive_courses import IntensiveEnrollment
from app.models.payment_portal import PaymentPortalInstallment
from app.services import financial_tickets, notification_copy, student_documents
from app.services.payment_portal_report import normalize_document, plantilla_key
from app.services.reenrollment_payments import first_cuotas_paid_by, payment_key

PAYMENT_URL = "https://pagos.upds.edu.bo/"
PAID = "Pago registrado"
NO_CONTROL = "Sin control de pagos"
DUE = "Te falta pagar {amount} Bs hasta el {date}"
WAIT_DOCUMENT = "Paga cuando tu documento esté aprobado"
LATE = "Tu pago llegó fuera de plazo; Registro lo revisará"
STATES = ("pagado", "pendiente", "sin_control")
LOOKUP_CHUNK = 500


@dataclass(frozen=True)
class CoursePayment:
    """What the report says a student paid for one course."""

    paid: bool = False  # «Cuota 1» paid, whenever
    on_time: bool = False  # ... within the course's payment deadline
    amount: Decimal = Decimal(0)  # everything paid to the plantilla
    cuotas: int = 0
    payments: frozenset = frozenset()  # «code|date», to know which ones Registro already decided about

    @property
    def late(self) -> bool:
        return self.paid and not self.on_time


def course_payment(cuotas: Iterable[Any], last_day: date, usable: frozenset = frozenset()) -> CoursePayment:
    """Pure rule over the paid cuotas of one student in the course's plantilla. ``usable``: payments Registro said
    may be used, which count however late they were made (S28)."""
    paid = [c for c in cuotas if c.ever_paid]
    return CoursePayment(
        paid=any(c.numero_cuota == 1 for c in paid),
        on_time=(first_cuotas_paid_by(None, paid, last_day)
                 or any(c.numero_cuota == 1 and payment_key(c) in usable for c in paid)),
        amount=sum((c.monto for c in paid), Decimal(0)), cuotas=len(paid),
        payments=frozenset(payment_key(c) for c in paid))


def payments_for(db: Session, enrollments: Iterable[IntensiveEnrollment]) -> dict[int, CoursePayment]:
    """Enrollment id -> its payment, from one read of the report whatever the number of enrollments."""
    enrollments = list(enrollments)
    documents = sorted({normalize_document(e.student.document_number) for e in enrollments})
    cuotas: dict[tuple[str, str], list[PaymentPortalInstallment]] = {}
    for start in range(0, len(documents), LOOKUP_CHUNK):
        for cuota in db.query(PaymentPortalInstallment).filter(
            PaymentPortalInstallment.ever_paid.is_(True),
            PaymentPortalInstallment.documento_normalizado.in_(documents[start:start + LOOKUP_CHUNK]),
        ):
            cuotas.setdefault((cuota.documento_normalizado, plantilla_key(cuota.plantilla)), []).append(cuota)

    student_ids = [e.student_id for e in enrollments]
    refused = financial_tickets.refused_course_payments(db, student_ids) if cuotas else set()

    def of(enrollment: IntensiveEnrollment, usable: frozenset = frozenset()) -> CoursePayment:
        key = plantilla_key(enrollment.course.payment_plantilla or "")
        if not key:
            return CoursePayment()
        document = normalize_document(enrollment.student.document_number)
        own = [c for c in cuotas.get((document, key), []) if payment_key(c) not in refused]
        return course_payment(own, enrollment.course.payment_ends_on, usable)

    payments = {enrollment.id: of(enrollment) for enrollment in enrollments}
    late = [e for e in enrollments if payments[e.id].late]
    if late:
        usable = frozenset(financial_tickets.usable_course_payments(db, [e.student_id for e in late]))
        payments.update({e.id: of(e, usable) for e in late})
    return payments


def money_text(value: Decimal) -> str:
    """Whole bolivianos without decimals: 1650, 1650.50."""
    return f"{value:.0f}" if value == value.to_integral_value() else f"{value:.2f}"


def status_for_enrollments(db: Session, enrollments: Iterable[IntensiveEnrollment],
                           today: date) -> dict[int, dict[str, Any]]:
    """Enrollment id -> ``{status, amount, plantilla, label, url}``; annulled requests and courses that did not open
    owe nothing. Payment is only asked once the document is approved. Staff payloads keep ``plantilla``;
    ``student_payment`` drops it."""
    enrollments = list(enrollments)
    payments = payments_for(db, enrollments)
    waiting = [e.student for e in enrollments if e.status == "por_pagar" and not payments[e.id].paid]
    documents = student_documents.statuses(db, waiting, today) if waiting else {}

    def of(enrollment: IntensiveEnrollment) -> dict[str, Any]:
        course, payment = enrollment.course, payments[enrollment.id]
        plantilla = (course.payment_plantilla or "").strip() or None
        owes_nothing = enrollment.status == "anulada" or course.status == "cancelled"
        if plantilla is None:
            state, label = "sin_control", NO_CONTROL
        elif payment.paid:
            state = "pagado"
            label = LATE if payment.late and enrollment.status in ("por_pagar", "anulada") else PAID
        else:
            state = "pendiente"
            document = documents.get(enrollment.student_id)
            if owes_nothing:
                label = None
            elif document is not None and document.status != student_documents.APROBADO:
                label = WAIT_DOCUMENT
            else:
                label = DUE.format(amount=money_text(course.price),
                                   date=notification_copy.day(course.payment_ends_on))
        return {"status": state, "amount": None if owes_nothing else float(course.price), "plantilla": plantilla,
                "label": label, "url": PAYMENT_URL}

    return {enrollment.id: of(enrollment) for enrollment in enrollments}


def student_payment(payment: dict[str, Any]) -> dict[str, Any]:
    """The payment as the student sees it: the plantilla is staff configuration."""
    return {key: value for key, value in payment.items() if key != "plantilla"}
