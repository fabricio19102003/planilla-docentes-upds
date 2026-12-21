"""Payment control of re-enrollment from the payment-portal report (payment-plantillas-by-period S3-S5).

The portal reports one plantilla per scholarship category (and others for recursado and rotación) and puts the period
in «Año» / «Periodo». A student is *al día* for a window when every plantilla of the window's payment period in which
they have a live cuota (not annulled, or ever paid) has its «Cuota 1» paid, and no cuota of an earlier period is
overdue (VENCIDO) without ever having been paid. Annulled unpaid cuotas of a live plantilla of the period are left for
manual review: they neither pay nor block. A plantilla annulled as a whole is ignored.
"""
from __future__ import annotations

import re
from datetime import datetime
from typing import Any, Iterable, Optional

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.academic_records import Student
from app.models.payment_portal import PaymentPortalImport, PaymentPortalInstallment
from app.models.student_portal import ReenrollmentWindow
from app.models.user import User
from app.services.payment_portal_report import ReportRow, normalize_document, read_report

__all__ = [
    "normalize_document", "payment_status", "paid_summary", "period_of_term", "status_for_students", "last_import_at",
    "window_config", "set_config", "import_report", "list_imports", "due_lines", "due_for_student",
    "status_and_due_for_student",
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


def _key(plantilla: str) -> str:
    return plantilla.strip().casefold()


def _live(cuota: Any) -> bool:
    return cuota.ever_paid or cuota.estado_reportado != "ANULADO"


def not_controlled(reason: str) -> dict[str, Any]:
    return {"status": "sin_configurar", "reasons": [reason], "manual_review": []}


def payment_status(period: Optional[Period], installments: Iterable[Any]) -> dict[str, Any]:
    """Pure rule over the student's cuotas (objects with ``plantilla``, ``anio``, ``periodo``, ``numero_cuota``,
    ``estado_reportado``, ``ever_paid`` and ``codigo_cuota``) for the window's payment period."""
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
        if not any(c.ever_paid for c in current if _key(c.plantilla) == key and c.numero_cuota == 1):
            reasons.append(FIRST_UNPAID.format(plantilla=names[key]))
    overdue: dict[tuple[int, int, str], int] = {}
    for cuota in cuotas:
        if (cuota.anio, cuota.periodo) < period and cuota.estado_reportado == "VENCIDO" and not cuota.ever_paid:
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
        paid = [c for c in own if c.ever_paid]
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
        if any(c.ever_paid and c.numero_cuota == 1 for c in own):
            continue
        pending = sorted((c for c in own if not c.ever_paid), key=lambda c: (c.numero_cuota, c.codigo_cuota))
        first = next((c for c in pending if c.numero_cuota == 1), pending[0] if pending else None)
        if first is not None:
            lines.append({"label": names[key], "amount": _money(first.monto)})
    overdue: dict[tuple[int, int, str], list[Any]] = {}
    for cuota in cuotas:
        if (cuota.anio, cuota.periodo) < period and cuota.estado_reportado == "VENCIDO" and not cuota.ever_paid:
            overdue.setdefault((cuota.anio, cuota.periodo, cuota.plantilla.strip()), []).append(cuota)
    for (year, number, plantilla), owed in sorted(
            overdue.items(), key=lambda kv: (kv[0][0], kv[0][1], kv[0][2].casefold())):
        lines.append({"label": OVERDUE.format(count=len(owed), plantilla=plantilla, year=year, number=number),
                      "amount": _money(sum(c.monto for c in owed))})
    return bool(current), lines


def _window_period(window: Optional[ReenrollmentWindow]) -> Optional[Period]:
    if window is None or window.payment_year is None or window.payment_period is None:
        return None
    return window.payment_year, window.payment_period


def last_import_at(db: Session) -> Optional[datetime]:
    return db.query(func.max(PaymentPortalImport.imported_at)).scalar()


def _installments_by_document(db: Session, period: Optional[Period], imported_at: Optional[datetime],
                             students: list[Student]) -> dict[str, list[PaymentPortalInstallment]]:
    by_document: dict[str, list[PaymentPortalInstallment]] = {}
    if period is not None and imported_at is not None and students:
        documents = sorted({normalize_document(s.document_number) for s in students})
        for start in range(0, len(documents), LOOKUP_CHUNK):
            for cuota in db.query(PaymentPortalInstallment).filter(
                PaymentPortalInstallment.documento_normalizado.in_(documents[start:start + LOOKUP_CHUNK])
            ):
                by_document.setdefault(cuota.documento_normalizado, []).append(cuota)
    return by_document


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
    period = _window_period(window)
    return _statuses(period, imported_at, _installments_by_document(db, period, imported_at, students), students)


def due_for_student(db: Session, window: Optional[ReenrollmentWindow], student: Student) -> tuple[bool, list[dict[str, Any]]]:
    """``due_lines`` of the student's cuotas in the last import (no cuotas without a period or an import)."""
    return status_and_due_for_student(db, window, student)[1]


def status_and_due_for_student(
    db: Session, window: Optional[ReenrollmentWindow], student: Student,
) -> tuple[dict[str, Any], tuple[bool, list[dict[str, Any]]]]:
    """The payment status and the ``due_lines`` of one student from a single read of the last import."""
    imported_at = last_import_at(db)
    period = _window_period(window)
    by_document = _installments_by_document(db, period, imported_at, [student])
    due = due_lines(period, by_document.get(normalize_document(student.document_number), []))
    return _statuses(period, imported_at, by_document, [student])[student.id], due


# ── Window configuration ─────────────────────────────────────────────────────

def window_config(window: ReenrollmentWindow) -> dict[str, Any]:
    return {"year": window.payment_year, "period": window.payment_period}


def set_config(window: ReenrollmentWindow, year: Optional[int], period: Optional[int]) -> None:
    """Both values or none; a window without a payment period cannot complete requests."""
    if (year is None) != (period is None):
        raise HTTPException(status_code=422, detail="Indica el año y el periodo de pago, o ninguno de los dos")
    if year is not None and not (MIN_YEAR <= year <= MAX_YEAR and 1 <= period <= MAX_PERIOD):
        raise HTTPException(status_code=422, detail="El año va de 2000 a 2100 y el periodo de 1 a 9")
    window.payment_year, window.payment_period = year, period


# ── Import ───────────────────────────────────────────────────────────────────

def _apply(db: Session, rows: list[ReportRow], now: datetime) -> dict[str, Any]:
    codes = [row.code for row in rows]
    known = {
        cuota.codigo_cuota: cuota
        for start in range(0, len(codes), LOOKUP_CHUNK)
        for cuota in db.query(PaymentPortalInstallment).filter(
            PaymentPortalInstallment.codigo_cuota.in_(codes[start:start + LOOKUP_CHUNK])
        )
    }
    created = updated = paid_now = 0
    alerts: list[dict[str, str]] = []
    for row in rows:
        cuota = known.get(row.code)
        if cuota is None:
            db.add(PaymentPortalInstallment(
                codigo_cuota=row.code, plantilla=row.plantilla, anio=row.year, periodo=row.period,
                numero_cuota=row.cuota, documento_normalizado=row.document_normalized,
                documento_original=row.document_original, monto=row.amount, estado_reportado=row.estado,
                ever_paid=row.estado == "PAGADO", fecha_pago=row.paid_at, first_seen_at=now, updated_at=now,
            ))
            created += 1
            paid_now += row.estado == "PAGADO"
            continue
        changes = {
            "plantilla": row.plantilla, "anio": row.year, "periodo": row.period, "numero_cuota": row.cuota,
            "documento_normalizado": row.document_normalized,
            "documento_original": row.document_original, "monto": row.amount, "estado_reportado": row.estado,
        }
        if row.estado == "PAGADO" and not cuota.ever_paid:
            changes.update(ever_paid=True, fecha_pago=row.paid_at)
            paid_now += 1
        changed = {field: value for field, value in changes.items() if getattr(cuota, field) != value}
        for field, value in changed.items():
            setattr(cuota, field, value)
        if changed:
            cuota.updated_at = now
            updated += 1
        if cuota.ever_paid and row.estado != "PAGADO":  # a payment is never reverted, but staff must know
            alerts.append({"documento": cuota.documento_original, "codigo_cuota": cuota.codigo_cuota,
                           "estado": row.estado})
    return {"nuevas": created, "actualizadas": updated, "pagadas_nuevas": paid_now, "alertas": alerts}


def import_report(db: Session, content: bytes, file_name: Optional[str], actor: User) -> dict[str, Any]:
    """Apply the report whole or not at all (``ReportError`` before anything is written). Flushes only."""
    rows = read_report(content)
    now = datetime.utcnow()
    try:
        result = _apply(db, rows, now)
        db.flush()
    except IntegrityError as exc:  # another import wrote the same cuota code meanwhile
        db.rollback()
        raise HTTPException(status_code=409, detail="Otra importación está en curso; vuelve a intentarlo") from exc
    known_documents = {normalize_document(document) for (document,) in db.query(Student.document_number)}
    unknown: dict[str, str] = {}
    for row in rows:
        if row.document_normalized not in known_documents:
            unknown.setdefault(row.document_normalized, row.document_original)
    summary = {"filas_leidas": len(rows), **result, "documentos_no_reconocidos": list(unknown.values()),
               "imported_at": now}
    db.add(PaymentPortalImport(
        file_name=file_name[:255] if file_name else None, actor_id=actor.id, imported_at=now,
        counts={"filas_leidas": len(rows), "nuevas": result["nuevas"], "actualizadas": result["actualizadas"],
                "pagadas_nuevas": result["pagadas_nuevas"], "alertas": len(result["alertas"]),
                "documentos_no_reconocidos": len(unknown)},
    ))
    db.flush()
    return summary


def list_imports(db: Session, limit: int = 20) -> list[dict[str, Any]]:
    rows = (
        db.query(PaymentPortalImport, User.full_name).outerjoin(User, User.id == PaymentPortalImport.actor_id)
        .order_by(PaymentPortalImport.imported_at.desc(), PaymentPortalImport.id.desc()).limit(limit).all()
    )
    return [
        {"id": receipt.id, "file_name": receipt.file_name, "user": name, "counts": receipt.counts,
         "imported_at": receipt.imported_at}
        for receipt, name in rows
    ]
