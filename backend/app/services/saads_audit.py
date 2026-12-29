"""Audit of the re-enrollment tickets against the SAADS registration report (saads-audit S4-S6).

Computed on the fly from the window's current report import: one query each for the registrations, the requests
(with their items, groups and assignee), the letters and the pending changes, whatever the number of tickets.
Waiting and annulled requests are not audited; completed changes are already part of the request.
"""
from __future__ import annotations

import io
from dataclasses import dataclass, field
from typing import Any, Literal, Optional, Union

from fastapi import HTTPException
from openpyxl import Workbook
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter
from sqlalchemy.orm import Session, joinedload

from app.models.reenrollment_changes import GROUP_CHANGE, PENDING, WITHDRAWAL, ReenrollmentChange
from app.models.saads import SaadsReportImport, SaadsReportRegistration
from app.models.academic_records import Student
from app.models.student_portal import ReenrollmentRequest, ReenrollmentRequestItem, ReenrollmentWindow
from app.models.user import User
from app.services import reenrollment, reenrollment_progress, reenrollment_tickets, saads_letters, saads_report
from app.services.payment_portal_report import normalize_document, plantilla_key
from app.services.saads_letters import LetterBook, normalize_code, saads_code

RESULTS = ("coincide", "faltan", "grupo_distinto", "de_mas", "realizada_sin_registro", "sin_letra", "sin_grupo")
RESULT_LABELS = {
    "coincide": "Coincide", "faltan": "Faltan materias", "grupo_distinto": "Grupo distinto",
    "de_mas": "Materias de más", "realizada_sin_registro": "Realizada sin registro en SAADS",
    "sin_letra": "Sin letra configurada", "sin_grupo": "Recursado sin grupo asignado",
}
# Most severe first: the result of a ticket is the first of these among its issues.
SEVERITY = ("realizada_sin_registro", "sin_grupo", "sin_letra", "grupo_distinto", "faltan", "de_mas")
ISSUE_RESULT = {"unscheduled": "sin_grupo", "no_letter": "sin_letra", "no_subject": "sin_letra", "wrong_letter": "grupo_distinto", "missing": "faltan", "extra": "de_mas"}
BULK_STATUSES = ("pendiente", "observada")
NO_REPORT_TO_COMPLETE = "Importa el reporte de SAADS antes de completar en lote"
NOT_MATCHING = "La auditoría de SAADS no coincide con el ticket: no se completó"
NOT_IN_WINDOW = "La solicitud no pertenece a esta ventana"
HEADERS = ["CI", "Nombre", "Semestre", "Grupo", "Estado", "Responsable", "Resultado", "Detalle", "Cambio pendiente"]
EXTRA_HEADERS = ["CI", "Nombre", "Materias en SAADS"]
STATUS_LABELS = {"pendiente": "Pendiente", "realizada": "Realizada", "observada": "Observada"}
CHANGE_LABELS = {GROUP_CHANGE: "Cambio de grupo pendiente", WITHDRAWAL: "Retiro de materia pendiente"}

Assignee = Union[int, Literal["none"], None]


@dataclass
class AuditRow:
    request: ReenrollmentRequest
    result: str
    issues: list[dict[str, Any]]
    expected: list[dict[str, Any]]
    registered: list[dict[str, Any]]
    pending_change: Optional[ReenrollmentChange] = None


@dataclass
class Registry:
    """What the current report says, by normalized document."""

    report: SaadsReportImport
    subjects: dict[str, dict[str, set[str]]]  # document -> subject code -> letters
    identity: dict[str, tuple[str, str]]  # document -> (as written, name)
    names: dict[str, str]  # subject code -> name


@dataclass
class Audit:
    report: SaadsReportImport
    rows: list[AuditRow]
    without_ticket: list[dict[str, Any]] = field(default_factory=list)


def spreadsheet_text(value: Any) -> Any:
    """Text from SAADS or students never starts a spreadsheet formula (=, +, -, @)."""
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@"):
        return "'" + value
    return value


def _issue(kind: str, code: str, name: str, expected: Optional[str], found: Optional[str]) -> dict[str, Any]:
    return {"kind": kind, "subject_code": code, "name": name, "expected_letter": expected, "found_letter": found}


def _audit_request(request: ReenrollmentRequest, book: LetterBook,
                   registered: dict[str, set[str]], names: dict[str, str]) -> AuditRow:
    """``registered`` is subject code (normalized) -> the letters the student has in SAADS."""
    issues: list[dict[str, Any]] = []
    expected_codes: set[str] = set()
    for subject in saads_letters.request_subjects(request):
        code = normalize_code(subject["subject_code"])
        expected_codes.add(code)
        group = subject["group"]
        letter = book.letter(group.id if group else None, code)
        found = registered.get(code, set())
        args = (subject["subject_code"], subject["name"], letter)
        if group is None:
            # A recursado or pendiente subject Registro has not scheduled yet: assign its group first.
            issues.append(_issue("unscheduled", *args, ",".join(sorted(found)) or None))
        elif letter is None:
            issues.append(_issue("no_letter", *args, ",".join(sorted(found)) or None))
        elif letter in found:
            issues += [_issue("extra", subject["subject_code"], subject["name"], None, other)
                       for other in sorted(found - {letter})]
        elif found:
            issues.append(_issue("wrong_letter", *args, ",".join(sorted(found))))
        else:
            issues.append(_issue("missing", *args, None))
    codeless = [s.get("name") or "Materia sin código"
                for s in (request.snapshot or {}).get("regular", []) if not s.get("code")]
    issues += [_issue("no_subject", "", name, None, None) for name in codeless]  # cannot be verified
    if not expected_codes:
        # Nothing to compare is never a match (bulk completion would otherwise offer it).
        issues.append(_issue("no_letter", "", "Sin materias esperadas en el ticket", None, None))
    for code in sorted(set(registered) - expected_codes):
        issues += [_issue("extra", code, names.get(code, code), None, letter) for letter in sorted(registered[code])]
    kinds = {ISSUE_RESULT[i["kind"]] for i in issues}
    if request.status == "realizada" and not registered:
        result = "realizada_sin_registro"
    else:
        result = next((r for r in SEVERITY if r in kinds), "coincide")
    return AuditRow(
        request, result, issues, saads_letters.plan_for_request(request, book),
        [{"subject_code": code, "saads_code": saads_code(code), "letter": letter}
         for code in sorted(registered) for letter in sorted(registered[code])],
    )


def _registry(db: Session, window: ReenrollmentWindow) -> Optional[Registry]:
    current = saads_report.current_import(db, window.id)
    if current is None:
        return None
    registrations = (
        db.query(SaadsReportRegistration.document_number_normalized, SaadsReportRegistration.document_original,
                 SaadsReportRegistration.student_name, SaadsReportRegistration.subject_code,
                 SaadsReportRegistration.subject_name, SaadsReportRegistration.letter)
        .filter(SaadsReportRegistration.import_id == current.id).all()
    )
    registry = Registry(current, {}, {}, {})
    for document, original, student_name, subject, subject_name, letter in registrations:
        code = normalize_code(subject)
        registry.subjects.setdefault(document, {}).setdefault(code, set()).add(letter)
        registry.identity.setdefault(document, (original, student_name or ""))
        registry.names.setdefault(code, subject_name or code)
    return registry


def _requests(db: Session, window: ReenrollmentWindow):
    return (
        db.query(ReenrollmentRequest)
        .options(joinedload(ReenrollmentRequest.student), joinedload(ReenrollmentRequest.main_group),
                 joinedload(ReenrollmentRequest.items).joinedload(ReenrollmentRequestItem.group),
                 joinedload(ReenrollmentRequest.assignee))
        .filter(ReenrollmentRequest.window_id == window.id)
    )


def _without_ticket(registry: Registry, ticketed: set[str]) -> list[dict[str, Any]]:
    """Students registered in SAADS without an audited request, by name."""
    rows = [
        {"document_number": registry.identity[d][0], "name": registry.identity[d][1],
         "subjects": [f"{saads_code(code)} {letter}" for code in sorted(subjects) for letter in sorted(subjects[code])]}
        for d, subjects in registry.subjects.items() if d not in ticketed
    ]
    return sorted(rows, key=lambda w: (w["name"], w["document_number"]))


def run(db: Session, window: ReenrollmentWindow) -> Optional[Audit]:
    """The audit of every sent ticket of the window; none while no report was imported."""
    registry = _registry(db, window)
    if registry is None:
        return None
    requests = (
        _requests(db, window).filter(ReenrollmentRequest.status.in_(saads_letters.REGISTRABLE_STATUSES))
        .order_by(ReenrollmentRequest.submitted_at, ReenrollmentRequest.id).all()
    )
    book = LetterBook.load(db, window.id)
    pending = {
        change.request_id: change
        for change in db.query(ReenrollmentChange)
        .join(ReenrollmentRequest, ReenrollmentRequest.id == ReenrollmentChange.request_id)
        .filter(ReenrollmentRequest.window_id == window.id, ReenrollmentChange.status == PENDING)
    }
    rows, ticketed = [], set()
    for request in requests:
        document = normalize_document(request.student.document_number)
        ticketed.add(document)
        row = _audit_request(request, book, registry.subjects.get(document, {}), registry.names)
        row.pending_change = pending.get(request.id)
        rows.append(row)
    return Audit(registry.report, rows, _without_ticket(registry, ticketed))


def without_ticket_page(db: Session, window: ReenrollmentWindow, *, search: Optional[str], page: int,
                        page_size: int) -> dict[str, Any]:
    """One page of «en SAADS sin ticket», searched by name or document."""
    registry = _registry(db, window)
    rows = []
    if registry is not None:
        ticketed = {
            normalize_document(document) for (document,) in
            db.query(Student.document_number).join(ReenrollmentRequest, ReenrollmentRequest.student_id == Student.id)
            .filter(ReenrollmentRequest.window_id == window.id,
                    ReenrollmentRequest.status.in_(saads_letters.REGISTRABLE_STATUSES))
        }
        rows = _without_ticket(registry, ticketed)
    if search and search.strip():
        text, document = plantilla_key(search), normalize_document(search)
        rows = [r for r in rows if text in plantilla_key(r["name"])
                or (document and document in normalize_document(r["document_number"]))]
    return {"items": rows[(page - 1) * page_size: page * page_size], "total": len(rows), "page": page,
            "page_size": page_size}


def _in_group(request: ReenrollmentRequest, group_id: int) -> bool:
    return request.main_group_id == group_id or any(i.group_id == group_id for i in request.items)


def filtered(audit: Audit, *, semester: Optional[int], group_id: Optional[int], assignee: Assignee) -> list[AuditRow]:
    """The rows left by the staff filters (everything but the result)."""
    rows = audit.rows
    if semester:
        rows = [r for r in rows if r.request.target_semester == semester]
    if group_id:
        rows = [r for r in rows if _in_group(r.request, group_id)]
    if assignee == "none":
        rows = [r for r in rows if r.request.assigned_to_id is None]
    elif assignee is not None:
        rows = [r for r in rows if r.request.assigned_to_id == assignee]
    return rows


def _item(row: AuditRow) -> dict[str, Any]:
    request = row.request
    return {
        "request_id": request.id, "student": request.student.full_name,
        "document_number": request.student.document_number, "semester": request.target_semester,
        "group_code": request.main_group.code, "status": request.status,
        "assignee": reenrollment_tickets.assignee_payload(request), "result": row.result, "issues": row.issues,
        "expected": row.expected, "registered": row.registered, "pending_change": _change_payload(row.pending_change),
    }


def _change_payload(change: Optional[ReenrollmentChange]) -> Optional[dict[str, Any]]:
    if change is None:
        return None
    return {"id": change.id, "kind": change.kind, "before": change.before, "after": change.after,
            "created_at": change.created_at}


def audit_payload(db: Session, window: ReenrollmentWindow, *, result: Optional[str], semester: Optional[int],
                  group_id: Optional[int], assignee: Assignee, page: int, page_size: int) -> dict[str, Any]:
    audit = run(db, window)
    if audit is None:
        return {"report": None, "totals": {r: 0 for r in RESULTS}, "items": [], "total": 0, "without_ticket_total": 0}
    rows = filtered(audit, semester=semester, group_id=group_id, assignee=assignee)
    totals = {r: sum(1 for row in rows if row.result == r) for r in RESULTS}
    shown = [row for row in rows if result is None or row.result == result]
    page_rows = shown[(page - 1) * page_size: page * page_size]
    return {"report": saads_report.summary(audit.report), "totals": totals, "items": [_item(r) for r in page_rows],
            "total": len(shown), "without_ticket_total": len(audit.without_ticket)}


# ── Excel ────────────────────────────────────────────────────────────────────

def _issue_text(issue: dict[str, Any]) -> str:
    code, expected, found = saads_code(issue["subject_code"]), issue["expected_letter"], issue["found_letter"]
    return {
        "missing": f"Falta {code} ({expected})",
        "wrong_letter": f"{code}: esperada {expected}, en SAADS {found}",
        "extra": f"De más {code} ({found})",
        "no_letter": f"{code} sin letra configurada" + (f" (en SAADS {found})" if found else ""),
        "no_subject": f"{issue['name']} sin materia asignada",
        "unscheduled": f"{code} sin grupo asignado" + (f" (en SAADS {found})" if found else ""),
    }[issue["kind"]]


def workbook(db: Session, window: ReenrollmentWindow, *, result: Optional[str], semester: Optional[int],
             group_id: Optional[int], assignee: Assignee) -> tuple[bytes, int]:
    """The audit as Excel (tickets sheet and «en SAADS sin ticket» sheet) and the number of ticket rows."""
    audit = run(db, window)
    if audit is None:
        raise HTTPException(status_code=409, detail="Importa el reporte de SAADS antes de exportar la auditoría")
    rows = [r for r in filtered(audit, semester=semester, group_id=group_id, assignee=assignee)
            if result is None or r.result == result]
    book = Workbook()
    sheet = book.active
    sheet.title = "Auditoría SAADS"
    sheet.append(HEADERS)
    for row in rows:
        request = row.request
        sheet.append([spreadsheet_text(value) for value in (
            request.student.document_number, request.student.full_name, request.target_semester,
            request.main_group.code, STATUS_LABELS.get(request.status, request.status),
            request.assignee.full_name if request.assignee else "", RESULT_LABELS[row.result],
            "; ".join(_issue_text(i) for i in row.issues),
            CHANGE_LABELS[row.pending_change.kind] if row.pending_change else "",
        )])
    extra = book.create_sheet("En SAADS sin ticket")
    extra.append(EXTRA_HEADERS)
    for item in audit.without_ticket:
        extra.append([spreadsheet_text(v) for v in (item["document_number"], item["name"], "; ".join(item["subjects"]))])
    for target, widths in ((sheet, [14, 32, 10, 10, 12, 28, 30, 90, 30]), (extra, [16, 32, 70])):
        for cell in target[1]:
            cell.font = Font(bold=True)
        for index, width in enumerate(widths, start=1):
            target.column_dimensions[get_column_letter(index)].width = width
        target.freeze_panes = "A2"
    buffer = io.BytesIO()
    book.save(buffer)
    return buffer.getvalue(), len(rows)


# ── Bulk completion (S6) ─────────────────────────────────────────────────────

def complete_matching(db: Session, window: ReenrollmentWindow, actor: User,
                      request_ids: list[int]) -> tuple[list[ReenrollmentRequest], list[dict[str, Any]]]:
    """Mark the tickets whose audit result is «coincide» as realizada, each through ``reenrollment.handle``, so
    every guard and effect of completing one by one applies.

    Returns the completed requests and, for every other id, the exact reason it was refused. Flushes, never commits.
    """
    registry = _registry(db, window)
    if registry is None:
        raise HTTPException(status_code=409, detail=NO_REPORT_TO_COMPLETE)
    ids = sorted(set(request_ids))  # one locking order for concurrent batches
    found = {r.id: r for r in _requests(db, window).filter(ReenrollmentRequest.id.in_(ids))}
    book = LetterBook.load(db, window.id)
    completed: list[ReenrollmentRequest] = []
    refused: list[dict[str, Any]] = []

    def refuse(request_id: int, reason: str) -> None:
        refused.append({"request_id": request_id, "reason": reason})

    for request_id in ids:
        request = found.get(request_id)
        if request is None:
            refuse(request_id, NOT_IN_WINDOW)
            continue
        try:
            with db.begin_nested():
                if request.status in BULK_STATUSES:
                    # Match what the locked ticket says now, not what was read before the lock.
                    reenrollment_progress.lock_request(db, request.id)
                    db.expire(request, ["main_group", "items"])
                    document = normalize_document(request.student.document_number)
                    row = _audit_request(request, book, registry.subjects.get(document, {}), registry.names)
                    if row.result != "coincide":
                        refuse(request_id, NOT_MATCHING)
                        continue
                reenrollment.handle(db, request, actor, "realizada")
        except HTTPException as exc:
            refuse(request_id, str(exc.detail))
        else:
            completed.append(request)
    return completed, refused
