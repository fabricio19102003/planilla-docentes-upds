"""Payment control of re-enrollment from the payment-portal report (reenrollment-launch-readiness S3).

A student is *al día* for a window when some cuota of the window's new plantilla was ever paid and no cuota of a
previous plantilla is overdue (VENCIDO) without ever having been paid. Annulled cuotas that never paid are left for
manual review: they neither pay nor block.
"""
from __future__ import annotations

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
    "normalize_document", "payment_status", "status_for_students", "last_import_at", "window_config", "set_config",
    "import_report", "list_imports",
]

MAX_NAME = 80
LOOKUP_CHUNK = 500


def _key(plantilla: str) -> str:
    return plantilla.strip().casefold()


def payment_status(new_plantilla: Optional[str], previous_plantillas: list[str],
                   installments: Iterable[Any]) -> dict[str, Any]:
    """Pure rule over the student's cuotas (objects with ``plantilla``, ``estado_reportado``, ``ever_paid``, ``codigo_cuota``)."""
    if not new_plantilla:
        return {"status": "sin_configurar", "reasons": [], "manual_review": []}
    cuotas = list(installments)
    new_key = _key(new_plantilla)
    reasons = []
    if not any(c.ever_paid for c in cuotas if _key(c.plantilla) == new_key):
        reasons.append(f"Cuota 1 de {new_plantilla} sin pagar")
    for previous in previous_plantillas:
        overdue = sum(1 for c in cuotas
                      if _key(c.plantilla) == _key(previous) and c.estado_reportado == "VENCIDO" and not c.ever_paid)
        if overdue:
            reasons.append(f"{overdue} cuota(s) vencida(s) en {previous}")
    configured = {new_key, *(_key(p) for p in previous_plantillas)}
    manual_review = [
        {"plantilla": c.plantilla, "codigo_cuota": c.codigo_cuota}
        for c in cuotas if _key(c.plantilla) in configured and c.estado_reportado == "ANULADO" and not c.ever_paid
    ]
    return {"status": "no_al_dia" if reasons else "al_dia", "reasons": reasons, "manual_review": manual_review}


def last_import_at(db: Session) -> Optional[datetime]:
    return db.query(func.max(PaymentPortalImport.imported_at)).scalar()


def status_for_students(db: Session, window: Optional[ReenrollmentWindow],
                        students: Iterable[Student]) -> dict[int, dict[str, Any]]:
    """Student id -> payment status of the window, with the time of the last import."""
    students = list(students)
    imported_at = last_import_at(db)
    by_document: dict[str, list[PaymentPortalInstallment]] = {}
    if window is not None and window.new_plantilla and students:
        documents = {normalize_document(s.document_number) for s in students}
        for cuota in db.query(PaymentPortalInstallment).filter(
            PaymentPortalInstallment.documento_normalizado.in_(sorted(documents))
        ):
            by_document.setdefault(cuota.documento_normalizado, []).append(cuota)
    return {
        student.id: {
            **payment_status(window.new_plantilla if window else None,
                             list(window.previous_plantillas or []) if window else [],
                             by_document.get(normalize_document(student.document_number), [])),
            "last_import_at": imported_at,
        }
        for student in students
    }


# ── Window configuration ─────────────────────────────────────────────────────

def window_config(window: ReenrollmentWindow) -> dict[str, Any]:
    return {"new_plantilla": window.new_plantilla, "previous_plantillas": list(window.previous_plantillas or [])}


def set_config(window: ReenrollmentWindow, new_plantilla: Optional[str], previous_plantillas: list[str]) -> None:
    new = (new_plantilla or "").strip() or None
    previous: list[str] = []
    for name in previous_plantillas:
        name = name.strip()
        if name and _key(name) not in {_key(p) for p in previous}:
            previous.append(name)
    if new and _key(new) in {_key(p) for p in previous}:
        raise HTTPException(status_code=422, detail="La plantilla nueva no puede estar entre las anteriores")
    window.new_plantilla, window.previous_plantillas = new, previous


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
                codigo_cuota=row.code, plantilla=row.plantilla, documento_normalizado=row.document_normalized,
                documento_original=row.document_original, monto=row.amount, estado_reportado=row.estado,
                ever_paid=row.estado == "PAGADO", fecha_pago=row.paid_at, first_seen_at=now, updated_at=now,
            ))
            created += 1
            paid_now += row.estado == "PAGADO"
            continue
        changes = {
            "plantilla": row.plantilla, "documento_normalizado": row.document_normalized,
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
        raise HTTPException(status_code=409, detail="Otra importación está en curso; volvé a intentarlo") from exc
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
