"""SAADS letters: the official letter the old SAADS gives each subject of each SIPAD group in a window (saads-audit S1, S2).

Registro registers a student subject by subject in SAADS, where every opened subject has a letter instead of SIPAD's
group. A letter row is (window, group, subject) -> letter, or (window, group, no subject) -> the group's default letter.
The letter of a subject is the subject-specific one, else the group default, else none.
"""
from __future__ import annotations

import io
import re
import zipfile
from datetime import datetime
from typing import Any, Iterable, Optional

from fastapi import HTTPException
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter
from sqlalchemy.orm import Session

from app.models.academic_management import AcademicGroup
from app.models.academic_records import CurriculumPlan
from app.models.reenrollment_changes import PENDING, WITHDRAWAL, ReenrollmentChange
from app.models.saads import GROUP_DEFAULT, ReenrollmentSaadsLetter
from app.models.student_portal import REQUEST_STATUSES, WAITING_STATUS, ReenrollmentRequest, ReenrollmentWindow
from app.models.user import User
from app.services import reenrollment, reenrollment_electives
from app.services.reenrollment_eligibility import SUBJECT_EQUIVALENCES

LETTER = re.compile(r"[A-Z]{1,3}")
BAD_LETTER = "La letra debe tener de 1 a 3 letras de la A a la Z"
HEADERS = ["Semestre", "Grupo", "Código materia", "Materia", "Letra SAADS"]
WIDTHS = [10, 10, 16, 48, 14]
ALL_SUBJECTS = "Todas las materias del grupo"
UNREADABLE = "No se pudo leer el archivo: sube el Excel (.xlsx) de letras"
MAX_ERRORS = 100
MAX_ROWS = 5000
# Waiting for payment and annulled requests are not registered in SAADS.
REGISTRABLE_STATUSES = tuple(s for s in REQUEST_STATUSES if s not in (WAITING_STATUS, "anulada"))

SubjectKey = Optional[str]  # none is the group default


def saads_code(code: str) -> str:
    """SIPAD's «MRF 0100» as SAADS shows it: «MRF-0100»."""
    return code.replace(" ", "-")


def normalize_code(code: str) -> str:
    """A SIPAD or SAADS subject code as the curriculum writes it («MRF 0100»), with the legacy equivalences applied."""
    text = " ".join(re.split(r"[\s-]+", (code or "").strip().upper()))
    return SUBJECT_EQUIVALENCES.get(text, text)


def clean_letter(value: Any) -> Optional[str]:
    """The uppercase letter, none for a blank value; a ``ValueError`` when it is not 1 to 3 letters."""
    text = "" if value is None else str(value).strip().upper()
    if not text:
        return None
    if not LETTER.fullmatch(text):
        raise ValueError(BAD_LETTER)
    return text


class LetterBook:
    """Every letter of a window, to resolve a (group, subject) without further queries."""

    def __init__(self, rows: Iterable[ReenrollmentSaadsLetter]):
        self._subject: dict[tuple[int, str], str] = {}
        self._group: dict[int, str] = {}
        for row in rows:
            if row.subject_code == GROUP_DEFAULT:
                self._group[row.group_id] = row.letter
            else:
                self._subject[(row.group_id, normalize_code(row.subject_code))] = row.letter

    @classmethod
    def load(cls, db: Session, window_id: int) -> "LetterBook":
        return cls(db.query(ReenrollmentSaadsLetter).filter(ReenrollmentSaadsLetter.window_id == window_id).all())

    def default(self, group_id: int) -> Optional[str]:
        return self._group.get(group_id)

    def source(self, group_id: Optional[int], subject_code: str) -> tuple[Optional[str], Optional[str]]:
        """``(letter, "subject" | "group" | None)`` of the subject in the group."""
        if group_id is None:
            return None, None
        specific = self._subject.get((group_id, normalize_code(subject_code)))
        if specific is not None:
            return specific, "subject"
        default = self._group.get(group_id)
        return (default, "group") if default is not None else (None, None)

    def letter(self, group_id: Optional[int], subject_code: str) -> Optional[str]:
        return self.source(group_id, subject_code)[0]


# ── Groups and their subjects ────────────────────────────────────────────────

def ready_groups(db: Session, window: ReenrollmentWindow) -> list[AcademicGroup]:
    groups = [group for group, reasons in reenrollment.group_readiness(db, window.term_code) if not reasons]
    return sorted(groups, key=lambda g: (g.semester, g.code, g.id))


class _Plans:
    """The curriculum subjects of each semester per program, plus the electives fixed for the window."""

    def __init__(self, db: Session, window: ReenrollmentWindow, program_ids: set[int]):
        electives = reenrollment_electives.assigned_subjects(db, window.id)
        self._by_program: dict[int, dict[int, list[tuple[str, str]]]] = {}
        plans = (
            db.query(CurriculumPlan).filter(CurriculumPlan.program_id.in_(program_ids), CurriculumPlan.active.is_(True))
            .order_by(CurriculumPlan.id).all() if program_ids else []
        )
        for plan in plans:
            semesters = self._by_program.setdefault(plan.program_id, {})
            for slot in plan.subjects:
                subject = slot.subject or electives.get(slot.id)
                if subject is None:
                    continue
                entries = semesters.setdefault(slot.semester, [])
                if all(code != subject.code for code, _name in entries):
                    entries.append((subject.code, slot.slot_name if slot.subject is None else subject.name))

    def subjects(self, group: AcademicGroup) -> list[tuple[str, str]]:
        return self._by_program.get(group.program_id, {}).get(group.semester, [])

    def known_codes(self, group: AcademicGroup) -> dict[str, str]:
        """Normalized code -> plan code of every subject of the group's program."""
        return {normalize_code(code): code
                for entries in self._by_program.get(group.program_id, {}).values() for code, _name in entries}


def letter_table(db: Session, window: ReenrollmentWindow) -> dict[str, Any]:
    """Every ready group of the window with its regular subjects and the letter each one resolves to."""
    groups = ready_groups(db, window)
    book = LetterBook.load(db, window.id)
    plans = _Plans(db, window, {g.program_id for g in groups})
    result = []
    for group in groups:
        subjects = [
            {"subject_code": code, "saads_code": saads_code(code), "name": name,
             "letter": letter, "source": source}
            for code, name in plans.subjects(group)
            for letter, source in [book.source(group.id, code)]
        ]
        result.append({"group_id": group.id, "group_code": group.code, "semester": group.semester,
                       "shift": group.shift, "default_letter": book.default(group.id), "subjects": subjects})
    return {"groups": result}


# ── Editing ──────────────────────────────────────────────────────────────────

def _apply(db: Session, window: ReenrollmentWindow, actor: User,
           entries: list[tuple[int, SubjectKey, Optional[str]]]) -> None:
    existing = {
        (row.group_id, row.subject_code): row
        for row in db.query(ReenrollmentSaadsLetter).filter(ReenrollmentSaadsLetter.window_id == window.id)
    }
    now = datetime.utcnow()
    for group_id, subject, letter in entries:
        key = (group_id, GROUP_DEFAULT if subject is None else subject)
        row = existing.get(key)
        if letter is None:
            if row is not None:
                db.delete(row)
                del existing[key]
        elif row is None:
            row = ReenrollmentSaadsLetter(window_id=window.id, group_id=group_id, subject_code=key[1],
                                          letter=letter, updated_by=actor.id, updated_at=now)
            db.add(row)
            existing[key] = row
        else:
            row.letter, row.updated_by, row.updated_at = letter, actor.id, now
    db.flush()


def update_entries(db: Session, window: ReenrollmentWindow, actor: User, entries: list[dict[str, Any]]) -> int:
    """Set or delete letters; every entry is validated first and nothing is stored if one is refused."""
    groups = {g.id: g for g in ready_groups(db, window)}
    plans = _Plans(db, window, {g.program_id for g in groups.values()})
    checked: list[tuple[int, SubjectKey, Optional[str]]] = []
    for entry in entries:
        group = groups.get(entry["group_id"])
        if group is None:
            raise HTTPException(status_code=422, detail=f"El grupo {entry['group_id']} no está listo en esta ventana")
        try:
            letter = clean_letter(entry.get("letter"))
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        subject = entry.get("subject_code")
        if subject is not None:
            known = plans.known_codes(group).get(normalize_code(subject))
            if known is None:
                raise HTTPException(status_code=422, detail=f"La materia {subject} no está en el plan del grupo")
            subject = known
        checked.append((group.id, subject, letter))
    _apply(db, window, actor, checked)
    return len(checked)


# ── Excel template and import ────────────────────────────────────────────────

def template_workbook(db: Session, window: ReenrollmentWindow) -> bytes:
    table = letter_table(db, window)
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Letras SAADS"
    sheet.append(HEADERS)
    for cell in sheet[1]:
        cell.font = Font(bold=True)
    for group in table["groups"]:
        sheet.append([group["semester"], group["group_code"], None, ALL_SUBJECTS, group["default_letter"]])
        for subject in group["subjects"]:
            letter = subject["letter"] if subject["source"] == "subject" else None
            sheet.append([group["semester"], group["group_code"], subject["subject_code"], subject["name"], letter])
    for index, width in enumerate(WIDTHS, start=1):
        sheet.column_dimensions[get_column_letter(index)].width = width
    sheet.freeze_panes = "A2"
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def _cell(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


class OversizedFile(ValueError):
    pass


def _rows(content: bytes) -> list[tuple[Any, ...]]:
    if not content:
        raise ValueError(UNREADABLE)
    try:
        workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    except (zipfile.BadZipFile, KeyError, ValueError, OSError) as exc:
        raise ValueError(UNREADABLE) from exc
    try:
        sheet = workbook.worksheets[0]
        sheet.reset_dimensions()
        rows = []
        for row in sheet.iter_rows(values_only=True):
            if len(rows) > MAX_ROWS:  # the header plus MAX_ROWS
                raise OversizedFile(f"El archivo tiene demasiadas filas (máximo {MAX_ROWS})")
            rows.append(row)
        return rows
    except OversizedFile:
        raise
    except (zipfile.BadZipFile, KeyError, ValueError, OSError, IndexError) as exc:
        raise ValueError(UNREADABLE) from exc
    finally:
        workbook.close()


def import_workbook(db: Session, window: ReenrollmentWindow, actor: User, content: bytes) -> tuple[int, list[str]]:
    """Apply the filled template; returns ``(applied, errors)``. With any error nothing is stored.

    A blank letter leaves that row as it is (the screen is where a letter is removed).
    """
    try:
        table = _rows(content)
    except ValueError as exc:
        return 0, [str(exc)]
    header = [_cell(c) for c in table[0]] if table else []
    missing = [f"Falta la columna «{name}»" for name in HEADERS if name not in header]
    if missing:
        return 0, missing
    index = {name: header.index(name) for name in HEADERS}

    groups = {(g.semester, g.code): g for g in ready_groups(db, window)}
    plans = _Plans(db, window, {g.program_id for g in groups.values()})
    errors: list[str] = []
    seen: dict[tuple[int, str], int] = {}
    entries: list[tuple[int, SubjectKey, Optional[str]]] = []

    def fail(number: int, message: str) -> None:
        if len(errors) < MAX_ERRORS:
            errors.append(f"Fila {number}: {message}")

    for number, cells in enumerate(table[1:], start=2):
        values = {name: (cells[i] if i < len(cells) else None) for name, i in index.items()}
        if not any(_cell(v) for v in values.values()):
            continue
        semester_text, code = _cell(values["Semestre"]), _cell(values["Grupo"])
        if not semester_text.isascii() or not semester_text.isdigit():
            fail(number, "el semestre debe ser un número")
            continue
        group = groups.get((int(semester_text), code))
        if group is None:
            fail(number, f"el grupo {code} del semestre {semester_text} no existe en esta ventana")
            continue
        subject_text = _cell(values["Código materia"])
        subject: SubjectKey = None
        if subject_text:
            subject = plans.known_codes(group).get(normalize_code(subject_text))
            if subject is None:
                fail(number, f"la materia {subject_text} no está en el plan del grupo")
                continue
        key = (group.id, GROUP_DEFAULT if subject is None else normalize_code(subject))
        if key in seen:
            fail(number, f"el grupo y la materia se repiten en la fila {seen[key]}")
            continue
        seen[key] = number
        try:
            letter = clean_letter(values["Letra SAADS"])
        except ValueError:
            fail(number, "la letra debe tener de 1 a 3 letras de la A a la Z")
            continue
        if letter is not None:
            entries.append((group.id, subject, letter))
    if errors:
        return 0, errors
    _apply(db, window, actor, entries)
    return len(entries), []


# ── The letters of a ticket (S2) ─────────────────────────────────────────────

def request_subjects(request: ReenrollmentRequest) -> list[dict[str, Any]]:
    """Every subject the student must be registered in, in registration order: regular, then recursado, pendiente.

    ``group`` is the group the subject is taken in (none for an item Registro has not scheduled yet).
    """
    subjects = [
        {"subject_code": s["code"], "name": s.get("name") or s["code"], "kind": "regular", "group": request.main_group}
        for s in (request.snapshot or {}).get("regular", []) if s.get("code")
    ]
    for kind in ("recursado", "pendiente"):
        subjects += [
            {"subject_code": i.subject_code, "name": i.subject_name, "kind": kind, "group": i.group}
            for i in request.items if i.kind == kind
        ]
    return subjects


def plan_for_request(request: ReenrollmentRequest, book: LetterBook) -> list[dict[str, Any]]:
    """The ticket's «saads_plan»: subject, SAADS code, name, kind, SIPAD group and SAADS letter (or none)."""
    return [
        {"subject_code": s["subject_code"], "saads_code": saads_code(s["subject_code"]), "name": s["name"],
         "kind": s["kind"], "group_code": s["group"].code if s["group"] else None,
         "letter": book.letter(s["group"].id if s["group"] else None, s["subject_code"])}
        for s in request_subjects(request)
    ]


def ticket_plan(request: ReenrollmentRequest, book: LetterBook) -> Optional[list[dict[str, Any]]]:
    """The plan of a request Registro may register in SAADS; none while it waits for payment or once annulled."""
    return plan_for_request(request, book) if request.status in REGISTRABLE_STATUSES else None


def change_steps(request: ReenrollmentRequest, change: ReenrollmentChange, book: LetterBook) -> list[dict[str, Any]]:
    """What to type in SAADS to apply a pending change: each subject that moves or leaves, before and after."""
    if change.status != PENDING:
        return []

    def step(code: str, name: str, before: tuple[Optional[int], Optional[str]],
             after: Optional[tuple[int, str]]) -> dict[str, Any]:
        def side(group_id: Optional[int], group_code: Optional[str]) -> dict[str, Any]:
            return {"group_code": group_code, "letter": book.letter(group_id, code)}

        return {"subject_code": code, "saads_code": saads_code(code), "name": name, "before": side(*before),
                "after": None if after is None else side(*after)}

    subjects = request_subjects(request)
    if change.kind == WITHDRAWAL:
        return [step(s["subject_code"], s["name"],
                     (s["group"].id, s["group"].code) if s["group"] else (None, None), None)
                for s in subjects if s["subject_code"] in change.subject_codes]
    if change.scope == "main":
        moved = [s for s in subjects if s["kind"] == "regular"]
        before, after = change.before["main_group"], change.after["main_group"]
    else:
        item = next((i for i in request.items if i.id == change.item_id), None)
        moved = [s for s in subjects if item is not None and s["subject_code"] == item.subject_code]
        before, after = change.before["items"][0]["group"], change.after["items"][0]["group"]
    return [step(s["subject_code"], s["name"], (change.from_group_id, before["code"] if before else None),
                 (change.to_group_id, after["code"])) for s in moved]
