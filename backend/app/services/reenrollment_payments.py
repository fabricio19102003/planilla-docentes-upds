"""Payment control of re-enrollment from the payment-portal report (payment-plantillas-by-period S3-S5).

The portal reports one plantilla per scholarship category (and others for recursado and rotación) and puts the period
in «Año» / «Periodo». A student is *al día* for a window when every plantilla of the window's payment period in which
they have a live cuota (not annulled, or ever paid) has its «Cuota 1» paid, and no cuota of an earlier period is
overdue (VENCIDO) without ever having been paid. Annulled unpaid cuotas of a live plantilla of the period are left for
manual review: they neither pay nor block. A plantilla annulled as a whole is ignored. Plantillas of intensive courses
never count here (enrollment-order S6). Writing the report is ``payment_cuts``.
"""
from __future__ import annotations

import re
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any, Iterable, Optional

from fastapi import HTTPException
from sqlalchemy import func, text
from sqlalchemy.orm import Session, selectinload

from app.models.academic_records import Student
from app.models.payment_portal import PaymentPortalCutPeriod, PaymentPortalImport, PaymentPortalInstallment
from app.models.student_portal import ReenrollmentRequest, ReenrollmentWindow
from app.models.user import User
from app.services import payment_mapping
from app.services.payment_portal_report import BOLIVIA, normalize_document, plantilla_key as _key

__all__ = [
    "normalize_document", "payment_status", "paid_summary", "period_of_term", "status_for_students", "last_import_at",
    "window_config", "set_config", "list_imports", "due_lines", "due_for_student", "status_and_due_for_student",
    "window_period", "cuotas_by_document", "latest_complete_cut", "paid_by", "first_cuotas_paid_by",
]

LOOKUP_CHUNK = 500
MIN_YEAR, MAX_YEAR, MAX_PERIOD = 2000, 2100, 9
NO_PERIOD = "Configura el período de pago de la ventana antes de completar rematrículas"
NO_IMPORT = "Importa el reporte del portal de pagos antes de completar rematrículas"
NO_QUOTAS = "Sin cuotas del período {year}/{period} en el reporte de pagos"
FIRST_UNPAID = "Cuota 1 de {plantilla} sin pagar"
OVERDUE = "{count} cuota(s) vencida(s) en {plantilla} ({year}/{number})"
TERM = re.compile(r"\s*(I|II)/([0-9]{4})\s*", re.IGNORECASE)

Period = tuple[int, int]


def period_of_term(term_code: str) -> Optional[Period]:
    """The payment-portal period of a regular term: «I/2027» → (2027, 1), «II/2026» → (2026, 2); others have none."""
    match = TERM.fullmatch(term_code or "")
    if match is None:
        return None
    return int(match.group(2)), 1 if match.group(1).upper() == "I" else 2


def _live(cuota: Any) -> bool:
    return cuota.ever_paid or cuota.estado_reportado != "ANULADO"


def settled(cuota: Any) -> bool:
    """Paid, or charged at 0 Bs: nothing is owed on it (enrollment-order S40)."""
    return cuota.ever_paid or (not cuota.monto and cuota.estado_reportado != "ANULADO")


def payment_key(cuota: Any) -> str:
    """A payment is a cuota paid on a date: paid again after Finance returned it, it is another one (S39)."""
    return f"{cuota.codigo_cuota}|{cuota.fecha_pago.isoformat() if cuota.fecha_pago else ''}"


def not_controlled(reason: str) -> dict[str, Any]:
    return {"status": "sin_configurar", "reasons": [reason], "manual_review": []}


def payment_status(period: Optional[Period], installments: Iterable[Any]) -> dict[str, Any]:
    """Pure rule over the student's cuotas (objects with ``plantilla``, ``anio``, ``periodo``, ``numero_cuota``,
    ``monto``, ``estado_reportado``, ``ever_paid`` and ``codigo_cuota``) for the window's payment period."""
    if period is None:
        return not_controlled(NO_PERIOD)
    cuotas = [c for c in installments if c.anio is not None and c.periodo is not None]
    current = [c for c in cuotas if (c.anio, c.periodo) == period]
    names: dict[str, str] = {}
    for cuota in current:
        names.setdefault(_key(cuota.plantilla), cuota.plantilla.strip())
    live = sorted({_key(c.plantilla) for c in current if _live(c)}, key=lambda key: names[key].casefold())

    reasons = []
    if not live:
        reasons.append(NO_QUOTAS.format(year=period[0], period=period[1]))
    for key in live:
        if not any(settled(c) for c in current if _key(c.plantilla) == key and c.numero_cuota == 1):
            reasons.append(FIRST_UNPAID.format(plantilla=names[key]))
    overdue: dict[tuple[int, int, str], int] = {}
    for cuota in cuotas:
        if (cuota.anio, cuota.periodo) < period and cuota.estado_reportado == "VENCIDO" and not settled(cuota):
            slot = (cuota.anio, cuota.periodo, cuota.plantilla.strip())
            overdue[slot] = overdue.get(slot, 0) + 1
    for (year, number, plantilla), count in sorted(overdue.items(), key=lambda kv: (kv[0][0], kv[0][1], kv[0][2].casefold())):
        reasons.append(OVERDUE.format(count=count, plantilla=plantilla, year=year, number=number))
    manual_review = [
        {"plantilla": names[_key(c.plantilla)], "codigo_cuota": c.codigo_cuota}
        for c in current if _key(c.plantilla) in live and c.estado_reportado == "ANULADO" and not c.ever_paid
    ]
    return {"status": "no_al_dia" if reasons else "al_dia", "reasons": reasons, "manual_review": manual_review}


def _money(value: Any) -> float:
    return round(float(value), 2)


def paid_summary(period: Optional[Period], installments: Iterable[Any]) -> dict[str, Any]:
    """What the student paid in the window's period, per live plantilla (the same notion as ``payment_status``).

    ``plantillas`` lists «plantilla», «cuotas» (live cuotas), «pagadas», «monto_total» and «monto_pagado»; ``totals``
    adds up every plantilla and ``monto_pendiente`` is what is still due. Empty without a period or cuotas.
    """
    current = [c for c in installments if period is not None and (c.anio, c.periodo) == period and _live(c)]
    names: dict[str, str] = {}
    for cuota in current:
        names.setdefault(_key(cuota.plantilla), cuota.plantilla.strip())
    plantillas = []
    for key in sorted(names, key=lambda k: names[k].casefold()):
        own = [c for c in current if _key(c.plantilla) == key]
        paid = [c for c in own if settled(c)]
        plantillas.append({
            "plantilla": names[key], "cuotas": len(own), "pagadas": len(paid),
            "monto_total": _money(sum(c.monto for c in own)), "monto_pagado": _money(sum(c.monto for c in paid)),
        })
    total = _money(sum(p["monto_total"] for p in plantillas))
    paid_total = _money(sum(p["monto_pagado"] for p in plantillas))
    return {"plantillas": plantillas,
            "totals": {"monto_total": total, "monto_pagado": paid_total, "monto_pendiente": _money(total - paid_total)}}


def due_lines(period: Optional[Period], installments: Iterable[Any]) -> tuple[bool, list[dict[str, Any]]]:
    """What the student still owes to be enabled, from the report (the same notion as ``payment_status``).

    Returns whether the report has live cuotas of the period, and the lines: the unpaid «Cuota 1» of each live
    plantilla of the period (its first pending cuota when the plantilla has no cuota 1) and the overdue (VENCIDO,
    never paid) cuotas of earlier periods, one line per plantilla and period, in the order of the reasons.
    """
    if period is None:
        return False, []
    cuotas = [c for c in installments if c.anio is not None and c.periodo is not None]
    current = [c for c in cuotas if (c.anio, c.periodo) == period and _live(c)]
    names: dict[str, str] = {}
    for cuota in current:
        names.setdefault(_key(cuota.plantilla), cuota.plantilla.strip())
    lines: list[dict[str, Any]] = []
    for key in sorted(names, key=lambda k: names[k].casefold()):
        own = [c for c in current if _key(c.plantilla) == key]
        if any(settled(c) and c.numero_cuota == 1 for c in own):
            continue
        pending = sorted((c for c in own if not settled(c)), key=lambda c: (c.numero_cuota, c.codigo_cuota))
        first = next((c for c in pending if c.numero_cuota == 1), pending[0] if pending else None)
        if first is not None:
            lines.append({"label": names[key], "amount": _money(first.monto)})
    overdue: dict[tuple[int, int, str], list[Any]] = {}
    for cuota in cuotas:
        if (cuota.anio, cuota.periodo) < period and cuota.estado_reportado == "VENCIDO" and not settled(cuota):
            overdue.setdefault((cuota.anio, cuota.periodo, cuota.plantilla.strip()), []).append(cuota)
    for (year, number, plantilla), owed in sorted(
            overdue.items(), key=lambda kv: (kv[0][0], kv[0][1], kv[0][2].casefold())):
        lines.append({"label": OVERDUE.format(count=len(owed), plantilla=plantilla, year=year, number=number),
                      "amount": _money(sum(c.monto for c in owed))})
    return bool(current), lines


def evidence_day(batch: PaymentPortalImport) -> Optional[date]:
    """The last day (Bolivia) an applied cut tells about: when its files were exported, never after the import. None
    when nobody said it, and then a missing payment proves nothing."""
    if batch.report_date is None:
        return None
    return min(batch.report_date.date(), batch.imported_at.replace(tzinfo=timezone.utc).astimezone(BOLIVIA).date())


def paid_by(cuota: Any, last_day: date) -> bool:
    """Whether the cuota was paid on ``last_day`` or before (``fecha_pago`` is UTC, the deadline is Bolivia's)."""
    if not cuota.ever_paid or cuota.fecha_pago is None:
        return False
    return cuota.fecha_pago.replace(tzinfo=timezone.utc).astimezone(BOLIVIA).date() <= last_day


def first_cuotas_paid_by(period: Optional[Period], installments: Iterable[Any], last_day: date) -> bool:
    """Whether every live plantilla among the cuotas had its «Cuota 1» paid by ``last_day``. ``period`` narrows the
    cuotas to one payment period; none takes them all (an intensive course's plantilla)."""
    current = [c for c in installments if _live(c) and (period is None or (c.anio, c.periodo) == period)]
    wanted = {_key(c.plantilla) for c in current}
    paid = {_key(c.plantilla) for c in current if c.numero_cuota == 1 and paid_by(c, last_day)}
    return bool(wanted) and wanted == paid


def without_refused(cuotas: Iterable[Any], refused: set[str]) -> list[Any]:
    """The cuotas with the payments Registro refused (refunded or moved) read as still unpaid (S34)."""
    def unpaid(cuota: Any) -> Any:
        state = "PENDIENTE" if cuota.estado_reportado == "PAGADO" else cuota.estado_reportado
        fields = ("codigo_cuota", "plantilla", "anio", "periodo", "numero_cuota", "monto")
        return SimpleNamespace(**{name: getattr(cuota, name) for name in fields}, estado_reportado=state,
                               ever_paid=False, fecha_pago=None)

    return [unpaid(c) if c.ever_paid and payment_key(c) in refused else c for c in cuotas]


def data_lock(db: Session, *, exclusive: bool = False) -> None:
    """Shared while a choice is saved, exclusive while a cut is applied: the choice then reads the cut's data. Previews
    do not take it. Take it before any row lock. PostgreSQL only; SQLite already serializes writers."""
    if db.get_bind().dialect.name == "postgresql":
        kind = "" if exclusive else "_shared"
        db.execute(text(f"SELECT pg_advisory_xact_lock{kind}(hashtext('payment_portal_data'))"))


def window_period(window: Optional[ReenrollmentWindow]) -> Optional[Period]:
    if window is None or window.payment_year is None or window.payment_period is None:
        return None
    return window.payment_year, window.payment_period


def last_import_at(db: Session) -> Optional[datetime]:
    return db.query(func.max(PaymentPortalImport.imported_at)).scalar()


def cuotas_by_document(db: Session, document_numbers: Iterable[str],
                       intensive: Optional[set[str]] = None) -> dict[str, list[PaymentPortalInstallment]]:
    """Normalized document -> its cuotas, without those of intensive courses (S6). ``intensive``: their plantilla
    keys, when the caller already read them."""
    documents = sorted({normalize_document(number) for number in document_numbers})
    by_document: dict[str, list[PaymentPortalInstallment]] = {}
    if not documents:
        return by_document
    if intensive is None:
        intensive = payment_mapping.intensive_keys(db)
    for start in range(0, len(documents), LOOKUP_CHUNK):
        for cuota in db.query(PaymentPortalInstallment).filter(
            PaymentPortalInstallment.documento_normalizado.in_(documents[start:start + LOOKUP_CHUNK])
        ):
            if _key(cuota.plantilla) not in intensive:
                by_document.setdefault(cuota.documento_normalizado, []).append(cuota)
    return by_document


def _installments_by_document(db: Session, period: Optional[Period], imported_at: Optional[datetime],
                             students: list[Student],
                             intensive: Optional[set[str]] = None) -> dict[str, list[PaymentPortalInstallment]]:
    if period is None or imported_at is None:
        return {}
    return cuotas_by_document(db, [s.document_number for s in students], intensive)


def _statuses(period: Optional[Period], imported_at: Optional[datetime],
              by_document: dict[str, list[PaymentPortalInstallment]], students: list[Student]) -> dict[int, dict[str, Any]]:
    def status(student: Student) -> dict[str, Any]:
        if period is not None and imported_at is None:
            return not_controlled(NO_IMPORT)
        return payment_status(period, by_document.get(normalize_document(student.document_number), []))

    def paid(student: Student) -> dict[str, Any]:
        return paid_summary(period, by_document.get(normalize_document(student.document_number), []))

    return {student.id: {**status(student), "paid": paid(student), "last_import_at": imported_at}
            for student in students}


def status_for_students(db: Session, window: Optional[ReenrollmentWindow],
                        students: Iterable[Student]) -> dict[int, dict[str, Any]]:
    """Student id -> payment status of the window, with the time of the last import."""
    students = list(students)
    imported_at = last_import_at(db)
    period = window_period(window)
    return _statuses(period, imported_at, _installments_by_document(db, period, imported_at, students), students)


def due_for_student(db: Session, window: Optional[ReenrollmentWindow], student: Student) -> tuple[bool, list[dict[str, Any]]]:
    """``due_lines`` of the student's cuotas in the last import (no cuotas without a period or an import)."""
    return status_and_due_for_student(db, window, student)[1]


def status_and_due_for_student(
    db: Session, window: Optional[ReenrollmentWindow], student: Student,
) -> tuple[dict[str, Any], tuple[bool, list[dict[str, Any]]]]:
    """The payment status and the ``due_lines`` of one student from a single read of the last import. ``paid`` leaves
    out «Otro cobro»: that is no money of the enrollment (S41)."""
    imported_at = last_import_at(db)
    period = window_period(window)
    intensive, other = payment_mapping.keys_left_out(db, period)
    by_document = _installments_by_document(db, period, imported_at, [student], intensive)
    cuotas = by_document.get(normalize_document(student.document_number), [])
    status = _statuses(period, imported_at, by_document, [student])[student.id]
    status["paid"] = paid_summary(period, [c for c in cuotas if _key(c.plantilla) not in other])
    return status, due_lines(period, cuotas)


# ── Window configuration ─────────────────────────────────────────────────────

def window_config(window: ReenrollmentWindow) -> dict[str, Any]:
    return {"year": window.payment_year, "period": window.payment_period}


def set_config(window: ReenrollmentWindow, year: Optional[int], period: Optional[int]) -> None:
    """Both values or none; a window without a payment period cannot complete requests."""
    if (year is None) != (period is None):
        raise HTTPException(status_code=422, detail="Indica el año y el período de pago, o ninguno de los dos")
    if year is not None and not (MIN_YEAR <= year <= MAX_YEAR and 1 <= period <= MAX_PERIOD):
        raise HTTPException(status_code=422, detail="El año va de 2000 a 2100 y el período de 1 a 9")
    window.payment_year, window.payment_period = year, period


def waiting_with_payments(db: Session, window: ReenrollmentWindow) -> int:
    """The waiting requests of the window whose student paid something of its payment period (not of a course)."""
    period = window_period(window)
    if period is None:
        return 0
    documents = [number for (number,) in db.query(Student.document_number)
                 .join(ReenrollmentRequest, ReenrollmentRequest.student_id == Student.id)
                 .filter(ReenrollmentRequest.window_id == window.id, ReenrollmentRequest.status == "por_pagar")]
    cuotas = cuotas_by_document(db, documents)
    return sum(any(c.ever_paid and (c.anio, c.periodo) == period
                   for c in cuotas.get(normalize_document(number), [])) for number in documents)


def period_change_refusal(count: int) -> str:
    who = "1 solicitud en espera tiene" if count == 1 else f"{count} solicitudes en espera tienen"
    return f"{who} pagos del período actual, que dejarán de contar: confirma para cambiarlo"


# ── Cuts ─────────────────────────────────────────────────────────────────────

def latest_complete_cut(db: Session, period: Period) -> Optional[PaymentPortalImport]:
    """The last cut that brought every required plantilla of ``period``; its ``imported_at`` is the time of the cut."""
    return (
        db.query(PaymentPortalImport).join(PaymentPortalCutPeriod)
        .filter(PaymentPortalCutPeriod.payment_year == period[0], PaymentPortalCutPeriod.payment_period == period[1],
                PaymentPortalCutPeriod.is_complete.is_(True))
        .order_by(PaymentPortalImport.imported_at.desc(), PaymentPortalImport.id.desc()).first()
    )


def list_imports(db: Session, limit: int = 20) -> list[dict[str, Any]]:
    rows = (
        db.query(PaymentPortalImport, User.full_name).outerjoin(User, User.id == PaymentPortalImport.actor_id)
        .options(selectinload(PaymentPortalImport.periods))
        .order_by(PaymentPortalImport.imported_at.desc(), PaymentPortalImport.id.desc()).limit(limit).all()
    )
    return [
        {"id": receipt.id, "file_name": receipt.file_name, "user": name, "counts": receipt.counts,
         "imported_at": receipt.imported_at,
         "periods": [{"year": p.payment_year, "period": p.payment_period, "is_complete": p.is_complete}
                     for p in receipt.periods]}
        for receipt, name in rows
    ]
