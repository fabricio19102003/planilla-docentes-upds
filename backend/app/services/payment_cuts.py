"""The import of the payment-portal report as a cut: one or several plantilla files applied together
(enrollment-order S4).

A cut is previewed by applying it inside a savepoint that is rolled back, then confirmed with the digest of the files
and of the state they were previewed against. Files are read before anything touches the database; writing uses a fixed
number of queries plus the upsert batches.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import date, datetime, time
from typing import Any, Mapping, Optional, Sequence

from sqlalchemy import func, text
from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.orm import Session

from app.models.academic_records import Student
from app.models.payment_portal import PaymentPortalCutPeriod, PaymentPortalImport, PaymentPortalInstallment
from app.models.user import User
from app.services import (
    payment_concepts, payment_effects, payment_mapping, reenrollment_payments, reenrollment_progress,
)
from app.services.payment_concepts import Period
from app.services.payment_portal_report import (
    MAX_ERRORS, ROWS_INVALID, ReportError, ReportRow, normalize_document, plantilla_key, read_report,
)

MAX_FILES = 20
CHUNK = 5000
REQUIRED_FOR = ("plan", "todos")
NO_FILES = "Sube al menos un archivo del reporte"
TOO_MANY_FILES = f"Sube como máximo {MAX_FILES} archivos a la vez"
REPEATED_ACROSS = "Código de cuota repetido en otro archivo"
CHANGED = "Los datos cambiaron desde la vista previa: revísala de nuevo antes de confirmar"

# What a new report can change in a stored cuota.
CUOTA_COLUMNS = (
    "plantilla", "anio", "periodo", "numero_cuota", "documento_normalizado", "documento_original", "monto",
    "estado_reportado", "ever_paid", "fecha_pago",
)


@dataclass(frozen=True)
class ReadFile:
    name: str
    sha256: str
    rows: list[ReportRow]


class CutChanged(Exception):
    """What was previewed is no longer what would be applied; ``preview`` is the new one."""

    def __init__(self, preview: dict[str, Any]):
        super().__init__(CHANGED)
        self.preview = preview


def _sha256(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


def read_files(files: Sequence[tuple[str, bytes]]) -> list[ReadFile]:
    """Every file read and validated (``ReportError`` naming the file); a cuota code appears in one file only."""
    if not files:
        raise ReportError(NO_FILES)
    if len(files) > MAX_FILES:
        raise ReportError(TOO_MANY_FILES)
    result: list[ReadFile] = []
    codes: set[str] = set()
    for name, content in files:
        try:
            rows = read_report(content)
        except ReportError as exc:
            errors = exc.errors or [{"row": None, "message": exc.message}]
            raise ReportError(f"{name}: {exc.message}", [{"file": name, **error} for error in errors]) from exc
        repeated = [{"file": name, "row": row.number, "message": REPEATED_ACROSS} for row in rows if row.code in codes]
        if repeated:
            raise ReportError(ROWS_INVALID, repeated[:MAX_ERRORS])
        codes.update(row.code for row in rows)
        result.append(ReadFile(name, _sha256(content), rows))
    return result


def lock(db: Session) -> None:
    """Cuts, concept edits and mapping edits run one at a time (PostgreSQL; SQLite already serializes writers)."""
    if db.get_bind().dialect.name == "postgresql":
        db.execute(text("SELECT pg_advisory_xact_lock(hashtext('payment_portal_cut'))"))


def completeness(in_cut: set[str], seen: set[str], mapping: Mapping[str, str],
                 concepts: Mapping[str, Any]) -> tuple[bool, list[str]]:
    """Whether a cut brings what one period needs, and the plantilla keys missing.

    Required are the mapped plantillas of active concepts that apply to a plan or to everyone: every one that already
    had rows must come again, and every such concept needs one of its plantillas. Nothing mapped is never complete.
    """
    required = {key: code for key, code in mapping.items()
                if concepts[code].active and concepts[code].applies_to in REQUIRED_FOR}
    brought = {code for key, code in required.items() if key in in_cut}
    missing = sorted(key for key, code in required.items()
                     if key not in in_cut and (key in seen or code not in brought))
    return bool(required) and not missing, missing


# ── State ────────────────────────────────────────────────────────────────────

def _files_digest(files: list[ReadFile]) -> str:
    return _sha256("".join(sorted(f.sha256 for f in files)).encode())


def _periods_of(files: list[ReadFile]) -> list[Period]:
    return sorted({(row.year, row.period) for f in files for row in f.rows})


@dataclass(frozen=True)
class _State:
    """What is read before writing a cut."""

    digest: str  # the files plus everything that changes what applying them does
    intensive: set[str]
    older_than_last_cut: bool


def _state(db: Session, files: list[ReadFile], report_date: Optional[date]) -> _State:
    """The digest covers the files, their date, concepts, mapping and the last cut."""
    found = sorted(payment_mapping.mappings(db, _periods_of(files)).items())
    mappings = [[*period, key, row.concept_code] for period, rows in found for key, row in sorted(rows.items())]
    concepts = [  # they only matter where something is mapped
        [*period, c.code, format(c.amount, ".2f"), c.cuotas, c.active, c.applies_to]
        for period, rows in found if rows for c in payment_concepts.for_period(db, period).values()
    ]
    intensive = payment_mapping.intensive_keys(db)
    last_import, last_report = db.query(
        func.max(PaymentPortalImport.id), func.max(PaymentPortalImport.report_date)).one()
    state = {
        "files": _files_digest(files), "report_date": report_date and report_date.isoformat(), "concepts": concepts,
        "mappings": mappings, "intensive": sorted(intensive), "last_import": last_import,
    }
    older = bool(report_date and last_report and report_date < last_report.date())
    return _State(_sha256(json.dumps(state, sort_keys=True).encode()), intensive, older)


# ── Writing ──────────────────────────────────────────────────────────────────

def _upsert(db: Session, rows: list[ReportRow], now: datetime) -> dict[str, Any]:
    """Store the cuotas: read the known ones in chunks and write only the new and changed ones, in batches. A payment
    is never reverted; a later payment date is a new payment of a cuota Finance had returned (S39), and an older
    report never brings an older date back."""
    cuota = PaymentPortalInstallment
    codes = [row.code for row in rows]
    known = {
        found.codigo_cuota: found
        for start in range(0, len(codes), CHUNK)
        for found in db.query(cuota.codigo_cuota, *(getattr(cuota, name) for name in CUOTA_COLUMNS))
        .filter(cuota.codigo_cuota.in_(codes[start:start + CHUNK]))
    }
    writes: list[dict[str, Any]] = []
    created = updated = paid_now = 0
    alerts: list[dict[str, str]] = []
    for row in rows:
        old = known.get(row.code)
        was_paid = old is not None and old.ever_paid
        paid_again = bool(was_paid and row.paid_at and (old.fecha_pago is None or row.paid_at > old.fecha_pago))
        values = {
            "plantilla": row.plantilla, "anio": row.year, "periodo": row.period, "numero_cuota": row.cuota,
            "documento_normalizado": row.document_normalized, "documento_original": row.document_original,
            "monto": row.amount, "estado_reportado": row.estado,
            "ever_paid": was_paid or row.estado == "PAGADO",
            "fecha_pago": old.fecha_pago if was_paid and not paid_again else row.paid_at,
        }
        paid_now += paid_again or (values["ever_paid"] and not was_paid)
        if values["ever_paid"] and row.estado != "PAGADO":  # a payment is never reverted, but staff must know
            alerts.append({"documento": row.document_original, "codigo_cuota": row.code, "estado": row.estado})
        if old is None:
            created += 1
        elif all(getattr(old, name) == value for name, value in values.items()):
            continue
        else:
            updated += 1
        writes.append({"codigo_cuota": row.code, **values, "first_seen_at": now, "updated_at": now})
    if writes:
        dialect = postgresql if db.get_bind().dialect.name == "postgresql" else sqlite
        statement = dialect.insert(cuota.__table__)
        db.execute(statement.on_conflict_do_update(
            index_elements=["codigo_cuota"],
            set_={name: statement.excluded[name] for name in (*CUOTA_COLUMNS, "updated_at")}), writes)
        for instance in list(db.identity_map.values()):
            if isinstance(instance, cuota):
                db.expire(instance)
    return {"nuevas": created, "actualizadas": updated, "pagadas_nuevas": paid_now, "alertas": alerts}


def _unknown_documents(db: Session, rows: list[ReportRow]) -> list[str]:
    known = {normalize_document(document) for (document,) in db.query(Student.document_number)}
    unknown: dict[str, str] = {}
    for row in rows:
        if row.document_normalized not in known:
            unknown.setdefault(row.document_normalized, row.document_original)
    return list(unknown.values())


def _period_reports(db: Session, rows: list[ReportRow], intensive: set[str]) -> list[dict[str, Any]]:
    """Per payment period of the cut: complete or partial, and the unmapped and missing plantillas."""
    in_cut: dict[Period, dict[str, str]] = {}
    for row in rows:
        key = plantilla_key(row.plantilla)
        if key not in intensive:
            in_cut.setdefault((row.year, row.period), {}).setdefault(key, row.plantilla)
    if not in_cut:
        return []
    cuota = PaymentPortalInstallment
    seen: dict[Period, set[str]] = {}
    for year, period, name in db.query(cuota.anio, cuota.periodo, cuota.plantilla).filter(
        cuota.anio.in_({year for year, _ in in_cut})
    ).distinct():
        seen.setdefault((year, period), set()).add(plantilla_key(name))
    mappings = payment_mapping.mappings(db, in_cut)
    reports = []
    for period, names in sorted(in_cut.items()):
        mapped = {key: row for key, row in mappings[period].items() if key not in intensive}
        is_complete, missing = completeness(
            set(names), seen.get(period, set()), {key: row.concept_code for key, row in mapped.items()},
            payment_concepts.for_period(db, period) if mapped else {})
        unmapped = sorted(name for key, name in names.items() if key not in mapped)
        reports.append({
            "year": period[0], "period": period[1], "is_complete": is_complete, "unmapped_plantillas": unmapped,
            # A guess by name the person has to accept: nothing is stored from here.
            "unmapped_suggestions": {name: payment_mapping.suggest(name) for name in unmapped},
            "missing_plantillas": [{"plantilla": mapped[key].plantilla, "concept": mapped[key].concept_code}
                                   for key in missing],
        })
    return reports


def _write(db: Session, files: list[ReadFile], file_name: Optional[str], state: _State, digest: str, actor: User,
           now: datetime, report_date: Optional[date]) -> tuple[PaymentPortalImport, dict[str, Any]]:
    """The cut's data and its batch, without effects."""
    rows = [row for f in files for row in f.rows]
    written = _upsert(db, rows, now)
    unknown = _unknown_documents(db, rows)
    periods = _period_reports(db, rows, state.intensive)
    batch = PaymentPortalImport(
        file_name=file_name[:255] if file_name else None, actor_id=actor.id, imported_at=now,
        report_date=datetime.combine(report_date, time()) if report_date else None,
        digest=digest, files_digest=_files_digest(files),
        files=[{"name": f.name, "sha256": f.sha256, "rows": len(f.rows),
                "plantillas": sorted({row.plantilla for row in f.rows})} for f in files],
        counts={"filas_leidas": len(rows), "nuevas": written["nuevas"], "actualizadas": written["actualizadas"],
                "pagadas_nuevas": written["pagadas_nuevas"], "alertas": len(written["alertas"]),
                "documentos_no_reconocidos": len(unknown)},
        periods=[PaymentPortalCutPeriod(payment_year=p["year"], payment_period=p["period"], is_complete=p["is_complete"])
                 for p in periods],
    )
    db.add(batch)
    db.flush()
    summary = {
        "files": [{"name": f.name, "rows": len(f.rows)} for f in files], "rows": len(rows),
        "new": written["nuevas"], "updated": written["actualizadas"], "newly_paid": written["pagadas_nuevas"],
        "alerts": written["alertas"], "alerts_count": len(written["alertas"]),
        "unknown_documents": unknown, "unknown_documents_count": len(unknown), "periods": periods,
        "older_than_last_cut": state.older_than_last_cut,
    }
    return batch, summary


def _count_waiting(db: Session, summary: dict[str, Any]) -> None:
    """Per period, how many waiting requests have money the mapping cannot place (S33)."""
    for report in summary["periods"]:
        report["waiting_mapping"] = reenrollment_progress.waiting_for_mapping(db, (report["year"], report["period"]))


def _shown_digest(state: str, lost: set) -> str:
    """What a preview showed: the state it read and who loses a place (S31), in the 64 characters of a digest."""
    return state[:32] + _sha256(json.dumps(sorted(lost)).encode())[:32]


def _commit_cut(db: Session, files: list[ReadFile], file_name: Optional[str], state: _State, digest: str, actor: User,
                now: datetime, report_date: Optional[date],
                lost: set) -> tuple[PaymentPortalImport, dict[str, Any]]:
    batch, summary = _write(db, files, file_name, state, digest, actor, now, report_date)
    # Taken only now, so choices are not held while the cuotas are written. One saved meanwhile read the earlier data
    # and has committed, so the effects below find it and advance it with this cut's (S31).
    reenrollment_payments.data_lock(db, exclusive=True)
    summary["effects"] = payment_effects.apply(db, batch, now, lost)
    _count_waiting(db, summary)
    # Stored to answer a repeated confirm; document numbers are not kept twice.
    batch.summary = {**summary, "alerts": [], "unknown_documents": []}
    db.flush()
    return batch, summary


# ── Entry points ─────────────────────────────────────────────────────────────

def _file_names(files: list[ReadFile]) -> str:
    return ", ".join(f.name for f in files)


def preview(db: Session, files: list[ReadFile], actor: User, now: datetime,
            report_date: Optional[date] = None) -> dict[str, Any]:
    """What confirming these files would do, writing nothing. ``report_date``: the day they were exported."""
    lock(db)
    savepoint = db.begin_nested()
    try:
        state = _state(db, files, report_date)
        batch, summary = _write(db, files, _file_names(files), state, state.digest, actor, now, report_date)
        lost: set = set()
        summary["effects"] = payment_effects.apply(db, batch, now, lost)
        _count_waiting(db, summary)
        return {"digest": _shown_digest(state.digest, lost), **summary}
    finally:
        savepoint.rollback()


def confirm(db: Session, files: list[ReadFile], digest: str, actor: User,
            report_date: Optional[date]) -> tuple[dict[str, Any], bool]:
    """Apply the previewed files. Returns the answer and whether anything was applied: repeating a confirm only
    returns its batch. ``CutChanged`` when the files or the state differ from the preview. Flushes only."""
    lock(db)
    now = datetime.utcnow()  # the time of the cut, taken once no other cut can get in between

    def answer(batch: PaymentPortalImport, summary: dict[str, Any], repeated: bool) -> dict[str, Any]:
        return {**summary, "batch_id": batch.id, "imported_at": batch.imported_at, "already_applied": repeated}

    done = db.query(PaymentPortalImport).filter(
        PaymentPortalImport.digest == digest, PaymentPortalImport.files_digest == _files_digest(files)).one_or_none()
    if done is not None:
        return answer(done, done.summary, True), False
    state = _state(db, files, report_date)
    if digest[:32] == state.digest[:32]:
        savepoint = db.begin_nested()  # a refusal also releases the data lock before the new preview
        lost: set = set()
        batch, summary = _commit_cut(db, files, _file_names(files), state, digest, actor, now, report_date, lost)
        if _shown_digest(state.digest, lost) == digest:
            savepoint.commit()
            return answer(batch, summary, False), True
        savepoint.rollback()
    raise CutChanged(preview(db, files, actor, now, report_date))


def import_report(db: Session, content: bytes, file_name: Optional[str], actor: User) -> dict[str, Any]:
    """The one-file cut of the original import: whole or not at all (``ReportError`` before anything is written).
    Flushes only."""
    files = [ReadFile(file_name or "reporte.xlsx", _sha256(content), read_report(content))]
    lock(db)
    now = datetime.utcnow()
    state = _state(db, files, None)
    _batch, summary = _commit_cut(db, files, file_name, state, state.digest, actor, now, None, set())
    return {"filas_leidas": summary["rows"], "nuevas": summary["new"], "actualizadas": summary["updated"],
            "pagadas_nuevas": summary["newly_paid"], "alertas": summary["alerts"],
            "documentos_no_reconocidos": summary["unknown_documents"], "imported_at": now}
