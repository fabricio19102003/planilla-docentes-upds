"""Assistant (practice) contracts take the official designation hours and say Práctica/Teórica."""
from __future__ import annotations

import io
from datetime import date, time
from decimal import Decimal

import openpyxl
import pytest
from pypdf import PdfReader

from app.models.academic_management import (
    AcademicProgram,
    AcademicScheduleDraft,
    AcademicSchedulePublication,
    AcademicSchedulePublishedAssignment,
    AcademicSchedulePublishedBlock,
    AcademicSubject,
)
from app.models.contract import ContractDocument
from app.models.designation import Designation
from app.models.teacher import Teacher
from app.services import contract_ledger_service as ledger
from app.services.contract_pdf import _subject_rows

PERIOD = "II/2026"
SUBJECT = "Anatomía Humana I"
PRACTICE_SUBJECT = "ANATOMÍA HUMANA I PRACTICA"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@pytest.fixture(autouse=True)
def rates(monkeypatch):
    monkeypatch.setattr(ledger.app_settings_service, "get_hourly_rate", lambda _db: 70.0)
    monkeypatch.setattr(ledger.app_settings_service, "get_practice_hourly_rate", lambda _db: 50.0)


@pytest.fixture
def world(db_session):
    teacher = Teacher(ci="ASSIST-1", full_name="Nataly Irigoyen Shimokawa")
    program = AcademicProgram(code="MED-ASSIST", name="Medicina", active=True)
    subject = AcademicSubject(code="ANA 0100", name=SUBJECT, active=True)
    db_session.add_all([teacher, program, subject])
    db_session.flush()
    return teacher, program, subject


def _publish(
    db_session, program, teacher, subject, *, sequence, effective_from,
    effective_to=None, activity="practice", group="T-2", weekday="monday",
    start=time(8, 0), end=time(9, 30),
):
    draft = AcademicScheduleDraft(
        program_id=program.id, academic_period=PERIOD, name=f"Schedule {sequence}",
        normalized_name=f"assist-schedule-{activity}-{group}-{sequence}", status="published",
    )
    db_session.add(draft)
    db_session.flush()
    publication = AcademicSchedulePublication(
        program_id=program.id, academic_period=PERIOD, effective_from=effective_from,
        sequence=sequence, content_digest=f"{sequence:x}".rjust(64, "0"),
        source_draft_id=draft.id,
    )
    db_session.add(publication)
    db_session.flush()
    block = AcademicSchedulePublishedBlock(
        publication_id=publication.id, source_block_id=sequence, source_offering_id=1,
        source_subject_id=subject.id, source_group_id=1, source_classroom_id=1,
        subject_code="ANA 0100", subject_name=SUBJECT, group_code=group, semester=1,
        classroom_code="A1", classroom_name="Room A1", activity_type=activity,
        weekday=weekday, start_time=start, end_time=end, academic_hours=2,
    )
    db_session.add(block)
    db_session.flush()
    db_session.add(AcademicSchedulePublishedAssignment(
        publication_block_id=block.id, source_assignment_id=sequence, teacher_ci=teacher.ci,
        teacher_name=teacher.full_name, effective_from=effective_from, effective_to=effective_to,
    ))
    db_session.flush()
    return block


def _designation(
    db_session, teacher, *, subject=PRACTICE_SUBJECT, group="T-02", semester="PRIMERO",
    kind="practice", hours=60, day="lunes",
):
    designation = Designation(
        teacher_ci=teacher.ci, subject=subject, semester=semester, group_code=group,
        academic_period=PERIOD, designation_type=kind, semester_hours=hours,
        schedule_json=[{
            "dia": day, "hora_inicio": "08:00", "hora_fin": "09:30", "horas_academicas": 2,
        }],
    )
    db_session.add(designation)
    db_session.flush()
    return designation


def _three_segments(db_session, program, teacher, subject, **kwargs):
    for sequence, start in enumerate((date(2026, 8, 10), date(2026, 9, 7), date(2026, 10, 5)), 1):
        _publish(db_session, program, teacher, subject, sequence=sequence,
                 effective_from=start, **kwargs)


def _issue(db_session, teacher):
    return ledger.issue_contract(
        db_session, teacher_ci=teacher.ci, academic_period=PERIOD, department="Cobija"
    )


def _term_hours(document, activity):
    return [
        Decimal(line["term_hours"]) for line in document.full_snapshot["lines"]
        if line["activity_kind"] == activity
    ]


def _pdf_text(document) -> str:
    reader = PdfReader(io.BytesIO(bytes(document.artifact_content)))
    return " ".join(" ".join((page.extract_text() or "") for page in reader.pages).split())


# ── S2: contract hours ──────────────────────────────────────────────────────────


def test_practice_line_takes_the_official_hours_once_despite_several_segments(db_session, world):
    teacher, program, subject = world
    _three_segments(db_session, program, teacher, subject)
    _designation(db_session, teacher)

    document = _issue(db_session, teacher)

    lines = document.full_snapshot["lines"]
    assert [line["activity_kind"] for line in lines] == ["practice"] * 3
    assert sorted(_term_hours(document, "practice")) == [Decimal("0"), Decimal("0"), Decimal("60")]
    assert sum(_term_hours(document, "practice")) == Decimal("60")
    assert {line["rate_class"] for line in lines} == {"practice"}
    assert {line["hourly_rate"] for line in lines} == {"50.00"}


def test_practice_line_without_a_practice_designation_keeps_the_schedule_hours(db_session, world):
    teacher, program, subject = world
    _publish(db_session, program, teacher, subject, sequence=1,
             effective_from=date(2026, 8, 10), effective_to=date(2026, 8, 31))

    document = _issue(db_session, teacher)

    # Mondays 10, 17, 24 and 31 of August, two academic hours each.
    assert _term_hours(document, "practice") == [Decimal("8")]


def test_practice_designation_does_not_zero_or_suppress_the_theory_of_the_same_subject(
    db_session, world
):
    teacher, program, subject = world
    _three_segments(db_session, program, teacher, subject)
    _designation(db_session, teacher)
    _designation(db_session, teacher, subject=SUBJECT, kind="regular", hours=140, day="martes")

    document = _issue(db_session, teacher)

    assert sum(_term_hours(document, "practice")) == Decimal("60")
    assert _term_hours(document, "theory") == [Decimal("140")]


def test_practice_designation_without_a_published_block_still_appears(db_session, world):
    teacher, _program, _subject = world
    _designation(db_session, teacher, subject="ANATOMÍA HUMANA II PRACTICA", group="M-04",
                 semester="SEGUNDO")

    document = _issue(db_session, teacher)

    lines = document.full_snapshot["lines"]
    assert [(line["activity_kind"], line["rate_class"], line["source_kind"]) for line in lines] == [
        ("practice", "practice", "legacy")
    ]
    assert _term_hours(document, "practice") == [Decimal("60")]


def test_official_hours_match_group_semester_and_teacher_only(db_session, world):
    teacher, program, subject = world
    other = Teacher(ci="ASSIST-2", full_name="Otro Asistencial")
    db_session.add(other)
    db_session.flush()
    _publish(db_session, program, teacher, subject, sequence=1,
             effective_from=date(2026, 8, 10), effective_to=date(2026, 8, 31))
    # Another group and another teacher's group do not lend their hours: the teacher's own designation
    # (T-03) is the only practice line, and the published T-2 block it does not match is left out.
    _designation(db_session, teacher, group="T-03")
    _designation(db_session, other, group="T-02")

    document = _issue(db_session, teacher)

    by_group = {
        line["group_label"]: Decimal(line["term_hours"]) for line in document.full_snapshot["lines"]
    }
    assert by_group == {"T-03": Decimal("60")}


def test_reissue_after_importing_the_designation_is_an_amendment_and_keeps_the_original(
    db_session, world
):
    teacher, program, subject = world
    _three_segments(db_session, program, teacher, subject)
    original = _issue(db_session, teacher)
    original_bytes, original_sha = bytes(original.artifact_content), original.artifact_sha256
    assert sum(_term_hours(original, "practice")) != Decimal("60")

    _designation(db_session, teacher)
    amended = _issue(db_session, teacher)
    replay = _issue(db_session, teacher)

    assert (amended.document_kind, amended.amendment_sequence) == ("amendment", 1)
    assert amended.predecessor_contract_id == original.id
    assert replay.id == amended.id
    assert sum(_term_hours(amended, "practice")) == Decimal("60")
    assert db_session.query(ContractDocument).count() == 2
    db_session.refresh(original)
    assert bytes(original.artifact_content) == original_bytes
    assert original.artifact_sha256 == original_sha


# ── S3: Práctica / Teórica label ────────────────────────────────────────────────


def _line(label, activity, hours, semester="I"):
    return {
        "subject_label": label, "activity_kind": activity, "term_hours": f"{hours}.00",
        "hours": f"{hours}.00", "semester_label": semester,
    }


def test_pdf_rows_separate_practice_and_theory_of_the_same_subject():
    rows = _subject_rows([
        _line(SUBJECT, "theory", 140), _line(SUBJECT, "practice", 60),
        _line(SUBJECT, "practice", 60),
    ])

    assert rows == [
        ("Anatomía Humana I Práctica", "I", "120"),
        ("Anatomía Humana I Teórica", "I", "140"),
    ]


@pytest.mark.parametrize("label", [
    "ANATOMÍA HUMANA I PRACTICA", "INTRODUCCIÓN A LA CIRUGÍA I - PRACTICA", "Anatomía Humana I práctica",
])
def test_pdf_practice_label_never_repeats_the_practice_suffix(label):
    [(row, _semester, _hours)] = _subject_rows([_line(label, "practice", 60)])

    assert row.endswith(" Práctica")
    assert row.lower().count("practica") + row.lower().count("práctica") == 1
    assert not row.rstrip().endswith("- Práctica")


def test_contract_pdf_names_each_subject_row_practice_or_theory(db_session, world):
    teacher, program, subject = world
    _three_segments(db_session, program, teacher, subject)
    _designation(db_session, teacher)
    _designation(db_session, teacher, subject=SUBJECT, kind="regular", hours=140, day="martes")

    text = _pdf_text(_issue(db_session, teacher))

    assert "Anatomía Humana I Práctica" in text
    assert "ANATOMÍA HUMANA I Teórica" in text or "Anatomía Humana I Teórica" in text
    assert "Práctica Práctica" not in text


# ── S1: practice sheet import ───────────────────────────────────────────────────

PRACTICE_HEADER = ["N°", "DOCENTE", "MATERIAS", "SEMESTRE", "GRUPO", "HORARIO", "CARGA HORARIA ", "REAL"]
THEORY_HEADER = ["N°", None, "MATERIAS", "SEMESTRE", "GRUPO", "AULA", "HORARIO", "CARGA HORARIA",
                 "MES", "SEMANA", "REAL"]


def _workbook(practice_rows, *, active="DOCENTES ASISTENCIALES") -> bytes:
    workbook = openpyxl.Workbook()
    theory = workbook.active
    theory.title = "DOCENTES TEORICOS"
    # The real sheet is 63 columns wide.
    theory.append(THEORY_HEADER + [None] * 4)
    theory.append([None, "NATALY IRIGOYEN SHIMOKAWA", "ANATOMÍA HUMANA I", "PRIMERO", "T-02", 1,
                   "Martes: 13: 40 pm- 15: 10 pm", 140, 28, 7, 133, None, None, None, None])
    practice = workbook.create_sheet("DOCENTES ASISTENCIALES")
    practice.append(PRACTICE_HEADER)
    for row in practice_rows:
        practice.append(row)
    workbook.active = workbook.sheetnames.index(active)
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def _preview(client, content):
    return client.post(
        f"/api/uploads/designations/preview?academic_period={PERIOD}",
        files={"file": ("designacion.xlsx", content, XLSX)},
    )


def _apply(client, content, digest):
    return client.post(
        f"/api/uploads/designations?academic_period={PERIOD}&confirmation_digest={digest}",
        files={"file": ("designacion.xlsx", content, XLSX)},
    )


PRACTICE_ROW = [1, "Nataly Irigoyen Shimokawa", "ANATOMÍA HUMANA I PRACTICA", "PRIMERO ", "T-02",
                "JUEVES: 09: 50 AM- 12: 05 PM", 60, 57]


def test_practice_sheet_import_creates_practice_designations_with_the_official_hours(
    client, db_session, world
):
    content = _workbook([PRACTICE_ROW])

    preview = _preview(client, content).json()
    assert preview["errors"] == []
    assert preview["designations"]["creates"] == 2
    assert _apply(client, content, preview["digest"]).status_code == 201

    stored = db_session.query(Designation).filter_by(subject=PRACTICE_SUBJECT).one()
    assert (stored.designation_type, stored.semester_hours) == ("practice", 60)
    # The practice sheet has no MES/SEMANA columns: they follow the theory sheet's split (60 -> 12 -> 3).
    assert (stored.monthly_hours, stored.weekly_hours) == (12, 3)
    assert (stored.teacher_ci, stored.semester, stored.group_code) == ("ASSIST-1", "PRIMERO", "T-2")
    assert [(s["dia"], s["hora_inicio"], s["hora_fin"]) for s in stored.schedule_json] == [
        ("jueves", "09:50", "12:05")
    ]
    theory = db_session.query(Designation).filter_by(subject="ANATOMÍA HUMANA I").one()
    assert (theory.designation_type, theory.semester_hours) == ("regular", 140)


def test_practice_sheet_reimport_is_idempotent(client, db_session, world):
    content = _workbook([PRACTICE_ROW])
    first = _preview(client, content).json()
    assert _apply(client, content, first["digest"]).status_code == 201

    again = _preview(client, content).json()

    assert again["designations"] == {"creates": 0, "updates": 0, "noops": 2, "conflicts": 0}
    assert _apply(client, content, again["digest"]).status_code == 201
    assert db_session.query(Designation).count() == 2


def test_practice_sheet_name_that_matches_no_teacher_blocks_the_import(client, db_session, world):
    content = _workbook([
        PRACTICE_ROW,
        [3, "Marien Rashell Melena Nosa/ desde el 22 de octubre", "ANATOMÍA HUMANA I PRACTICA",
         "PRIMERO", "T-01", "JUEVES: 15: 10 PM- 17: 25 PM", 60, 57],
    ])

    preview = _preview(client, content).json()

    assert preview["can_apply"] is False
    assert any("docente real existente" in error for error in preview["errors"])
    assert _apply(client, content, preview["digest"]).status_code == 400
    assert db_session.query(Designation).count() == 0


def test_pdf_rows_merge_spellings_of_one_subject_and_prefer_the_readable_label_and_number():
    # An imported practice designation reads «ANATOMÍA HUMANA II PRACTICA» / «SEGUNDO»; the published block of the
    # same subject reads «Anatomía Humana II» / «2». The contract shows one row, readable, with the semester number.
    from app.services.contract_pdf import _subject_rows
    lines = [
        {"subject_label": "ANATOMÍA HUMANA II PRACTICA", "activity_kind": "practice", "semester_label": "SEGUNDO",
         "hours": "3", "term_hours": "60"},
        {"subject_label": "Anatomía Humana II", "activity_kind": "practice", "semester_label": "2",
         "hours": "3", "term_hours": "55"},
        {"subject_label": "Anatomía Humana I", "activity_kind": "practice", "semester_label": "1",
         "hours": "3", "term_hours": "60"},
        {"subject_label": "ANATOMÍA HUMANA II", "activity_kind": "theory", "semester_label": "SEGUNDO",
         "hours": "7", "term_hours": "140"},
    ]

    assert _subject_rows(lines) == [
        ("ANATOMÍA HUMANA II Teórica", "SEGUNDO", "140"),
        ("Anatomía Humana I Práctica", "1", "60"),
        ("Anatomía Humana II Práctica", "2", "115"),
    ]


# ── Verifier probes (B1, R1, R2) ─────────────────────────────────────────────

def _practice_sources(db_session, start, end):
    from app.services.payroll_schedule_source_service import payroll_schedule_sources
    return payroll_schedule_sources(db_session, academic_period=PERIOD, period_start=start, period_end=end,
                                    activity_kind="practice")


def test_a_practice_designation_still_pays_the_days_before_its_published_block(db_session, world):
    # Payroll: the published block owns its group only on the days it covers; before it, the designation pays.
    teacher, program, subject = world
    designation = _designation(db_session, teacher, group="T-02")
    designation.contract_start_date = date(2026, 8, 3)
    _publish(db_session, program, teacher, subject, sequence=1, effective_from=date(2026, 8, 17))

    sources = _practice_sources(db_session, date(2026, 8, 3), date(2026, 8, 30))

    shape = sorted((s.source_kind, s.effective_from, len(s.payable_slots)) for s in sources)
    assert shape == [("legacy", date(2026, 8, 3), 2), ("published", date(2026, 8, 17), 2)]


def test_theory_import_of_an_old_layout_with_another_semester_header_still_works(tmp_path):
    from openpyxl import Workbook
    from app.routers.designations import _normalize_designations_excel
    import json as _json
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Hoja1"
    sheet.append(["N", "DOCENTE", "MATERIAS", "SEM", "GRUPO", "SAADS", "AULA", "HORARIO", "CARGA HORARIA",
                  "TOTAL", "MES", "SEMANA", "REAL"])
    sheet.append([1, "X Y", "ANATOMIA I", "PRIMERO", "T-02", "s", "A1", "Martes: 13: 40 pm- 15: 10 pm", 140, 1, 28, 7, 133])
    path = tmp_path / "old.xlsx"
    workbook.save(path)

    out, _warnings, errors = _normalize_designations_excel(path)

    assert errors == []
    assert [row["materias"] for row in _json.loads(out.read_text())] == ["ANATOMIA I"]


def test_theory_rows_with_blank_month_and_week_are_not_derived(tmp_path):
    from openpyxl import Workbook
    from app.routers.designations import _normalize_designations_excel
    import json as _json
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "DOCENTES TEORICOS"
    sheet.append(["N°", None, "MATERIAS", "SEMESTRE", "GRUPO", "AULA", "HORARIO", "CARGA HORARIA", "MES", "SEMANA", "REAL"])
    sheet.append([1, "X Y", "ANATOMIA I", "PRIMERO", "T-02", 1, "Martes: 13: 40 pm- 15: 10 pm", 140, None, None, 133])
    path = tmp_path / "theory.xlsx"
    workbook.save(path)

    out, _warnings, errors = _normalize_designations_excel(path)

    assert errors == []
    assert [(row["mes"], row["semana"]) for row in _json.loads(out.read_text())] == [(None, None)]


def test_a_dateless_practice_designation_starts_with_its_groups_published_schedule(db_session, world):
    # The workbook's practice sheet has no dates: the designation does not pay before its group's first block.
    teacher, program, subject = world
    _designation(db_session, teacher, group="T-02")  # no contract_start_date
    _publish(db_session, program, teacher, subject, sequence=1, effective_from=date(2026, 8, 17))

    sources = _practice_sources(db_session, date(2026, 8, 3), date(2026, 8, 30))

    assert [(s.source_kind, s.effective_from) for s in sources] == [("published", date(2026, 8, 17))]
