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

PAUSED_BY_TICKET, PAUSED_BY_DOCUMENT = "ticket", "documento"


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


def pause_reason(ticket_open: bool, is_foreign: bool, document_status: str) -> Optional[str]:
    """Why the term does not run. A review only stops it for foreign students, who cannot be sent before the approval;
    a rejected document does not stop it."""
    if ticket_open:
        return PAUSED_BY_TICKET
    return PAUSED_BY_DOCUMENT if is_foreign and document_status == EN_REVISION else None


def may_choose(document_status: str) -> bool:
    return document_status in (EN_REVISION, APROBADO)


def document_allows_sending(is_foreign: bool, document_status: str) -> bool:
    """Foreign students need the approval; nationals an uploaded cédula that was not rejected."""
    return document_status == APROBADO if is_foreign else may_choose(document_status)


def _dated_within(cuota: Any, last_day: Optional[date]) -> bool:
    """A payment the report does not date is not taken as late: nothing is released on a doubt."""
    return cuota.ever_paid and (last_day is None or cuota.fecha_pago is None
                                or reenrollment_payments.paid_by(cuota, last_day))


def first_cuotas_paid(period: tuple[int, int], cuotas: Iterable[Any], last_day: Optional[date]) -> bool:
    """Every live plantilla of the period had its «Cuota 1» paid in time."""
    current = [c for c in cuotas if (c.anio, c.periodo) == period
               and (c.ever_paid or c.estado_reportado != "ANULADO")]
    wanted = {plantilla_key(c.plantilla) for c in current}
    paid = {plantilla_key(c.plantilla) for c in current if c.numero_cuota == 1 and _dated_within(c, last_day)}
    return bool(wanted) and wanted == paid


def paid_late(period: tuple[int, int], cuotas: Iterable[Any], last_day: date) -> bool:
    """Some «Cuota 1» of the period was paid after the last day."""
    return any((c.anio, c.periodo) == period and c.numero_cuota == 1 and c.ever_paid
               and not _dated_within(c, last_day) for c in cuotas)


def valid_payment(period: tuple[int, int], cuotas: list[Any], last_day: Optional[date]) -> bool:
    """What sending needs: al día in the portal (today's rule) and the first cuotas paid in time."""
    return (reenrollment_payments.payment_status(period, cuotas)["status"] == "al_dia"
            and first_cuotas_paid(period, cuotas, last_day))


def money_paid(period: tuple[int, int], cuotas: Iterable[Any]) -> bool:
    """Any «Cuota 1» of the period is money of the request, whatever it charges (S26)."""
    return any((c.anio, c.periodo) == period and c.numero_cuota == 1 and c.ever_paid for c in cuotas)


def freezes_choice(period: tuple[int, int], cuotas: Iterable[Any], mapping: Mapping[str, str]) -> bool:
    """Whether the money paid fixes the choice: a semester or reprobada plan, or a plantilla without a concept, which
    cannot be told apart. A carnet or rotación alone does not (S26)."""
    return money_paid(period, (c for c in cuotas
                               if mapping.get(plantilla_key(c.plantilla)) in (None, *PLAN_CODES)))
