"""Payment state of intensive-course enrollments from the imported payment-portal report (intensive-tickets S5).

Each course names the plantilla of the portal that charges it (``payment_plantilla``). An enrollment is *pagado* when
the student (document normalized like the report) has a cuota of that plantilla that was ever paid, whatever its period
or the state the portal reports today; otherwise *pendiente*. A course without plantilla, or a database without any
imported report, has *sin_control*: nobody can tell, so staff cannot complete the ticket.
"""
from __future__ import annotations

from typing import Any, Iterable, Optional

from sqlalchemy.orm import Session

from app.models.intensive_courses import IntensiveEnrollment
from app.models.payment_portal import PaymentPortalInstallment
from app.services.payment_portal_report import normalize_document
from app.services.reenrollment_payments import _key as plantilla_key
from app.services.reenrollment_payments import last_import_at

PAYMENT_URL = "https://pagos.upds.edu.bo/"
PAID = "Pago registrado"
NO_CONTROL = "Sin control de pagos"
DUE_FINAL = "Te falta pagar {amount} Bs"
DUE_PROVISIONAL = "Paga cuando Registro cierre la inscripción; precio provisorio {amount} Bs"
STATES = ("pagado", "pendiente", "sin_control")
LOOKUP_CHUNK = 500


def _paid_pairs(db: Session, documents: set[str]) -> set[tuple[str, str]]:
    """(normalized document, plantilla key) of every cuota ever paid by those documents."""
    pairs: set[tuple[str, str]] = set()
    ordered = sorted(documents)
    for start in range(0, len(ordered), LOOKUP_CHUNK):
        for cuota in db.query(PaymentPortalInstallment).filter(
            PaymentPortalInstallment.ever_paid.is_(True),
            PaymentPortalInstallment.documento_normalizado.in_(ordered[start:start + LOOKUP_CHUNK]),
        ):
            pairs.add((cuota.documento_normalizado, plantilla_key(cuota.plantilla)))
    return pairs


def _label(state: str, course_status: str, amount: Optional[int]) -> Optional[str]:
    if state == "pagado":
        return PAID
    if state == "sin_control":
        return NO_CONTROL
    if amount is None:
        return None
    return (DUE_FINAL if course_status == "closed" else DUE_PROVISIONAL).format(amount=amount)


def status_for_enrollments(db: Session, enrollments: Iterable[IntensiveEnrollment],
                           amounts: Optional[dict[int, Optional[int]]] = None) -> dict[int, dict[str, Any]]:
    """Enrollment id -> ``{status, amount, plantilla, label, url}``.

    ``amounts`` maps a course id to what its students owe (the final price once closed, the current price before);
    annulled tickets owe nothing. Staff payloads keep ``plantilla``; ``student_payment`` drops it.
    """
    enrollments = list(enrollments)
    amounts = amounts or {}
    imported = last_import_at(db) is not None
    paid = _paid_pairs(db, {normalize_document(e.student.document_number) for e in enrollments}) if (
        imported and enrollments) else set()
    result: dict[int, dict[str, Any]] = {}
    for enrollment in enrollments:
        course = enrollment.course
        plantilla = (course.payment_plantilla or "").strip() or None
        if plantilla is None or not imported:
            state = "sin_control"
        elif (normalize_document(enrollment.student.document_number), plantilla_key(plantilla)) in paid:
            state = "pagado"
        else:
            state = "pendiente"
        amount = None if enrollment.status == "anulada" else amounts.get(course.id)
        result[enrollment.id] = {"status": state, "amount": amount, "plantilla": plantilla,
                                 "label": _label(state, course.status, amount), "url": PAYMENT_URL}
    return result


def student_payment(payment: dict[str, Any]) -> dict[str, Any]:
    """The payment as the student sees it: the plantilla is staff configuration."""
    return {key: value for key, value in payment.items() if key != "plantilla"}
