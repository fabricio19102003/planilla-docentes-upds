"""Seat term and payment rules of a re-enrollment choice (enrollment-order S16-S19). Pure: no database, no clock.

A term is ``term_ends_on`` plus whether it was restarted. A term that starts from the student's own choice never goes
beyond the payment deadline; one restarted after a pause (Registro's review, a financial ticket) runs complete.
``last_payment_day`` is the only answer to «until when does a payment count».
"""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Iterable, Mapping, Optional

from app.models.payment_concepts import PLAN_CODES
from app.services import reenrollment_payments
from app.services.payment_portal_report import plantilla_key
from app.services.student_documents import APROBADO, EN_REVISION

PAUSED_BY_DOCUMENT = "documento"


def payment_deadline(window_ends_on: date, payment_days: int) -> date:
    return window_ends_on + timedelta(days=payment_days)


def term_end(started_on: date, seat_days: int) -> date:
    """The full term; ``last_payment_day`` applies the cap."""
    return started_on + timedelta(days=seat_days)


def last_payment_day(term_ends_on: Optional[date], restarted: bool, deadline: date) -> Optional[date]:
    """The last day (Bolivia) a payment counts; none while the term is stopped (every payment counts)."""
    if term_ends_on is None or restarted:
        return term_ends_on
    return min(term_ends_on, deadline)


def term_over(last_day: Optional[date], today: date, paid_in_time: bool) -> bool:
    """The term ran out without everything paid by its last day. The seat stays until a complete report releases it
    (S16), and a payment made meanwhile does not count: Registro reviews it then (S17)."""
    return last_day is not None and today > last_day and not paid_in_time


def pause_reason(review: Optional[str], is_foreign: bool, document_status: str) -> Optional[str]:
    """Why the term does not run: Registro is looking at the payments (``reenrollment_situation.under_review``), or the
    document. A document review only stops it for foreign students, who cannot be sent before the approval; a rejected
    document does not stop it."""
    if review:
        return review
    return PAUSED_BY_DOCUMENT if is_foreign and document_status == EN_REVISION else None


def may_choose(document_status: str) -> bool:
    return document_status in (EN_REVISION, APROBADO)


def document_allows_sending(is_foreign: bool, document_status: str) -> bool:
    """Foreign students need the approval; nationals an uploaded cédula that was not rejected."""
    return document_status == APROBADO if is_foreign else may_choose(document_status)


def paid_late(period: tuple[int, int], cuotas: Iterable[Any], last_day: date) -> bool:
    """Some «Cuota 1» of the period was paid after the last day; a payment without a date is not taken as late."""
    return any((c.anio, c.periodo) == period and c.numero_cuota == 1 and c.ever_paid and c.fecha_pago is not None
               and not reenrollment_payments.paid_by(c, last_day) for c in cuotas)


def money_paid(period: tuple[int, int], cuotas: Iterable[Any]) -> bool:
    """Any «Cuota 1» of the period is money of the request, whatever it charges (S26)."""
    return any((c.anio, c.periodo) == period and c.numero_cuota == 1 and c.ever_paid for c in cuotas)


def freezes_choice(period: tuple[int, int], cuotas: Iterable[Any], mapping: Mapping[str, str]) -> bool:
    """Whether the money paid fixes the choice: a semester or reprobada plan, or a plantilla without a concept, which
    cannot be told apart. A carnet or rotación alone does not (S26)."""
    return money_paid(period, (c for c in cuotas
                               if mapping.get(plantilla_key(c.plantilla)) in (None, *PLAN_CODES)))
