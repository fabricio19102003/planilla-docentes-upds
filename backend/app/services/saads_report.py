"""Reads and imports the registration report of the old SAADS (saads-audit S3).

The workbook has one sheet per opened subject. Each sheet holds «Código:  2926» (SAADS offering code), a period like
«2 / 1 / 2026» (first number 1 = I, 2 = II, then the year) with the teacher, «MRF-0100      D» (subject code and
letter) with the subject name, a schedule line and one row ``N | document | name`` per registered student. Cells are
found by what they say, not by position, because SAADS moves the columns between exports. Nothing is written when
anything is wrong: the import is all-or-nothing.
"""
from __future__ import annotations

import io
import re
import zipfile
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Optional

from sqlalchemy.orm import Session

from app.models.academic_records import Student
from app.models.saads import SaadsReportImport, SaadsReportRegistration
from app.models.student_portal import ReenrollmentWindow
from app.models.user import User
from app.services.payment_portal_report import ReportError, normalize_document
from app.services.saads_letters import normalize_code

OFFERING_CODE = re.compile(r"c[oó]digo\s*:\s*([0-9]{1,20})", re.IGNORECASE)
PERIOD = re.compile(r"([0-9]{1,2})\s*/\s*([0-9]{1,2})\s*/\s*([0-9]{4})")
SUBJECT = re.compile(r"([A-Za-z]{2,5})[\s-]*([0-9]{3,4})\s*([A-Za-z]{1,3})")
DIGITS = re.compile(r"[0-9]{1,5}")
TERMS = {1: "I", 2: "II"}
MAX_ERRORS = 200
# A real SAADS report has ~650 sheets of ~60 rows; these caps refuse oversized uploads before they exhaust memory.
MAX_SHEETS = 2000
MAX_ROWS_PER_SHEET = 5000
MAX_LENGTH = 80

ERR_EMPTY = "El archivo está vacío"
ERR_UNREADABLE = "No se pudo leer el archivo: sube el reporte como Excel (.xlsx)"
ERR_NO_SHEETS = "El reporte no tiene hojas con materias"
ERR_SHEETS = "El reporte tiene hojas inválidas: no se importó nada"
ERR_NO_CODE = "No se encontró el código de la oferta («Código: 1234»)"
ERR_NO_PERIOD = "No se encontró el período («1 / 1 / 2027»)"
ERR_NO_SUBJECT = "No se encontró la materia y la letra («MRF-0100  D»)"


@dataclass
class Registration:
    document_normalized: str
    document_original: str
    name: str


@dataclass
class Offering:
    sheet: str
    code: str
    subject_code: str  # SIPAD-normalized
    letter: str
    name: str
    registrations: list[Registration] = field(default_factory=list)


@dataclass
class ParsedReport:
    period_code: str
    offerings: list[Offering]

    @property
    def students(self) -> int:
        return len({r.document_normalized for o in self.offerings for r in o.registrations})


def _text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def _error(sheet: Optional[str], row: Optional[int], message: str) -> dict[str, Any]:
    return {"sheet": sheet, "row": row, "message": message}


def _sheet_rows(content: bytes):
    """Every sheet as ``(name, rows)``; the workbook is closed once all are read."""
    from openpyxl import load_workbook

    if not content:
        raise ReportError(ERR_EMPTY)
    try:
        workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    except (zipfile.BadZipFile, KeyError, ValueError, OSError) as exc:
        raise ReportError(ERR_UNREADABLE) from exc
    try:
        if len(workbook.worksheets) > MAX_SHEETS:
            raise ReportError(f"El reporte tiene demasiadas hojas (máximo {MAX_SHEETS})")
        sheets = []
        for sheet in workbook.worksheets:
            sheet.reset_dimensions()
            rows = []
            for row in sheet.iter_rows(values_only=True):
                if len(rows) >= MAX_ROWS_PER_SHEET:
                    raise ReportError(f"La hoja {sheet.title} tiene demasiadas filas (máximo {MAX_ROWS_PER_SHEET})")
                rows.append([_text(c) for c in row])
            sheets.append((sheet.title, rows))
        return sheets
    except (zipfile.BadZipFile, KeyError, ValueError, OSError, IndexError) as exc:
        raise ReportError(ERR_UNREADABLE) from exc
    finally:
        workbook.close()


def _parse_sheet(name: str, rows: list[list[str]], errors: list[dict[str, Any]]) -> Optional[tuple[str, Offering]]:
    """``(period text, offering)`` of one sheet, or none (with its errors added) when it is not a valid one."""
    code = period = subject = None
    subject_name = ""
    registrations: list[Registration] = []
    problems: list[dict[str, Any]] = []
    seen: set[str] = set()
    for number, row in enumerate(rows, start=1):
        cells = [(index, text) for index, text in enumerate(row) if text]
        if not cells:
            continue
        for position, (index, text) in enumerate(cells):
            if code is None and (match := OFFERING_CODE.fullmatch(text)):
                code = match.group(1)
            elif period is None and (match := PERIOD.fullmatch(text)):
                period = match
            elif subject is None and (match := SUBJECT.fullmatch(text)):
                subject = match
                subject_name = cells[position + 1][1] if position + 1 < len(cells) else ""
        index, first = cells[0]
        if subject is not None and DIGITS.fullmatch(first) and not SUBJECT.fullmatch(first):
            document = _text(row[index + 1]) if index + 1 < len(row) else ""
            student_name = _text(row[index + 2]) if index + 2 < len(row) else ""
            normalized = normalize_document(document)
            if not normalized or len(document) > MAX_LENGTH or len(normalized) > MAX_LENGTH:
                problems.append(_error(name, number, f"El estudiante {first} no tiene documento"
                                       if not normalized else f"Documento inválido del estudiante {first}"))
            elif normalized not in seen:
                seen.add(normalized)
                registrations.append(Registration(normalized, document, " ".join(student_name.split())))
    if not any(any(row) for row in rows):
        return None  # an empty sheet is skipped
    if code is None:
        problems.insert(0, _error(name, None, ERR_NO_CODE))
    if period is None:
        problems.insert(1 if code is None else 0, _error(name, None, ERR_NO_PERIOD))
    if subject is None:
        problems.insert(sum(1 for p in problems if p["row"] is None), _error(name, None, ERR_NO_SUBJECT))
    if problems:
        errors.extend(problems)
        return None
    offering = Offering(name, code, normalize_code(f"{subject.group(1)} {subject.group(2)}"),
                        subject.group(3).upper(), " ".join(subject_name.split()), registrations)
    return period.group(0), offering


def _term(period_text: str) -> Optional[str]:
    match = PERIOD.fullmatch(period_text)
    term = TERMS.get(int(match.group(1))) if match else None
    return f"{term}/{match.group(3)}" if term else None


def parse_report(content: bytes) -> ParsedReport:
    """The offerings of the report and their period; a ``ReportError`` (with sheet errors) when anything is wrong."""
    errors: list[dict[str, Any]] = []
    offerings: list[tuple[str, Offering]] = []
    for name, rows in _sheet_rows(content):
        parsed = _parse_sheet(name, rows, errors)
        if parsed is not None:
            offerings.append(parsed)
    if not offerings and not errors:
        raise ReportError(ERR_NO_SHEETS)
    terms: dict[str, str] = {}
    seen_codes: set[str] = set()
    for period_text, offering in offerings:
        term = _term(period_text)
        if term is None:
            errors.append(_error(offering.sheet, None, f"Período no reconocido: «{period_text}»"))
            continue
        terms.setdefault(term, offering.sheet)
        if offering.code in seen_codes:
            errors.append(_error(offering.sheet, None,
                                 f"El código de oferta {offering.code} se repite (hoja {offering.sheet})"))
        seen_codes.add(offering.code)
    if errors:
        raise ReportError(ERR_SHEETS, errors[:MAX_ERRORS])
    if len(terms) > 1:
        raise ReportError(f"El reporte mezcla períodos: {' y '.join(terms)}",
                          [_error(sheet, None, f"Período {term}") for term, sheet in terms.items()])
    return ParsedReport(next(iter(terms)), [offering for _period, offering in offerings])


# ── Import ───────────────────────────────────────────────────────────────────

def current_import(db: Session, window_id: int) -> Optional[SaadsReportImport]:
    return db.query(SaadsReportImport).filter_by(window_id=window_id, is_current=True).first()


def _read_for(db: Session, window: ReenrollmentWindow,
              content: bytes) -> tuple[ParsedReport, dict[str, int], list[str]]:
    """The parsed report of the window's period, the known students and the documents that are nobody's."""
    report = parse_report(content)
    if report.period_code != window.term_code:
        message = f"El reporte es de {report.period_code} y la ventana es {window.term_code}"
        raise ReportError(message, [_error(None, None, message)])
    students = {normalize_document(d): sid for sid, d in db.query(Student.id, Student.document_number)}
    unknown = sorted({r.document_original for o in report.offerings for r in o.registrations
                      if r.document_normalized not in students})
    return report, students, unknown


def preview_report(db: Session, window: ReenrollmentWindow, content: bytes) -> dict[str, Any]:
    """What importing the file would store and which report it would replace. Writes nothing."""
    report, _students, unknown = _read_for(db, window, content)
    current = current_import(db, window.id)
    return {
        "period": report.period_code, "offerings": len(report.offerings),
        "subjects": len({o.subject_code for o in report.offerings}), "students": report.students,
        "registrations": sum(len(o.registrations) for o in report.offerings), "unknown_documents": unknown,
        "current": None if current is None else summary(current),
    }


def summary(receipt: SaadsReportImport) -> dict[str, Any]:
    return {"imported_at": receipt.imported_at, "file_name": receipt.file_name, "offerings": receipt.offerings,
            "students": receipt.students}


def import_report(db: Session, window: ReenrollmentWindow, content: bytes, file_name: Optional[str],
                  actor: User) -> dict[str, Any]:
    """Store the report as the window's current one; the previous current import stays as history."""
    report, students, unknown = _read_for(db, window, content)
    # Two uploads at once take turns: each replaces the one before it.
    db.query(ReenrollmentWindow.id).filter(ReenrollmentWindow.id == window.id).with_for_update().one()
    previous = current_import(db, window.id)
    if previous is not None:
        previous.is_current = False
        db.flush()  # the unique «one current import» index must see it before the new one
    receipt = SaadsReportImport(
        window_id=window.id, period_code=report.period_code, file_name=(file_name or None) and file_name[:255],
        offerings=len(report.offerings), students=report.students, unknown_documents=unknown, imported_by=actor.id,
        imported_at=datetime.utcnow(), is_current=True)
    db.add(receipt)
    db.flush()
    db.bulk_insert_mappings(SaadsReportRegistration, [
        {"import_id": receipt.id, "offering_code": o.code, "subject_code": o.subject_code, "subject_name": o.name[:200],
         "letter": o.letter, "document_number_normalized": r.document_normalized, "document_original": r.document_original,
         "student_name": r.name[:200] or None, "student_id": students.get(r.document_normalized)}
        for o in report.offerings for r in o.registrations
    ])
    db.flush()
    return {"import_id": receipt.id, "period": receipt.period_code, "offerings": receipt.offerings,
            "students": receipt.students, "unknown_documents": unknown, "replaced": previous is not None}


def list_imports(db: Session, window_id: int, limit: int = 50) -> list[dict[str, Any]]:
    rows = (
        db.query(SaadsReportImport, User.full_name).outerjoin(User, User.id == SaadsReportImport.imported_by)
        .filter(SaadsReportImport.window_id == window_id)
        .order_by(SaadsReportImport.imported_at.desc(), SaadsReportImport.id.desc()).limit(limit).all()
    )
    return [
        {"id": r.id, "file_name": r.file_name, "period": r.period_code, "offerings": r.offerings,
         "students": r.students, "unknown_documents": len(r.unknown_documents or []), "user": name,
         "imported_at": r.imported_at, "is_current": r.is_current}
        for r, name in rows
    ]
