"""A practice contract lists only the teacher's practice designations when it has any."""
from __future__ import annotations

import io
from datetime import date, time
from decimal import Decimal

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
AH1, AH2, ICI = "Anatomía Humana I", "Anatomía Humana II", "Introducción a la Cirugía I"
# Practice scopes: (subject, group, semester number, weekday)
SCOPE_A = (AH1, "T-02", 1, "monday")
SCOPE_B = (AH2, "M-02", 2, "tuesday")
SCOPE_C = (ICI, "N-01", 1, "wednesday")


@pytest.fixture(autouse=True)
def rates(monkeypatch):
    monkeypatch.setattr(ledger.app_settings_service, "get_hourly_rate", lambda _db: 70.0)
    monkeypatch.setattr(ledger.app_settings_service, "get_practice_hourly_rate", lambda _db: 50.0)


@pytest.fixture
def world(db_session):
    teacher = Teacher(ci="PRACTICE-1", full_name="Docente Asistencial")
    program = AcademicProgram(code="MED-PRACTICE", name="Medicina", active=True)
    subjects = {
        name: AcademicSubject(code=f"SUB {index}", name=name, active=True)
        for index, name in enumerate((AH1, AH2, ICI, "Anatomía Mal Rotulada"), 1)
    }
    db_session.add_all([teacher, program, *subjects.values()])
    db_session.flush()
    return teacher, program, subjects


def _publication(db_session, program, *, sequence, effective_from):
    draft = AcademicScheduleDraft(
        program_id=program.id, academic_period=PERIOD, name=f"Schedule {sequence}",
        normalized_name=f"practice-lines-{sequence}", status="published",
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
    return publication


def _block(
    db_session, publication, teacher, subjects, scope, *, effective_from=None, effective_to=None,
    catalog=None, order=1,
):
    name, group, semester, weekday = scope
    block = AcademicSchedulePublishedBlock(
        publication_id=publication.id, source_block_id=publication.sequence * 100 + order,
        source_offering_id=1, source_subject_id=subjects[catalog or name].id, source_group_id=1,
        source_classroom_id=1, subject_code="SUB", subject_name=name, group_code=group,
        semester=semester, classroom_code="A1", classroom_name="Room A1",
        activity_type="practice", weekday=weekday, start_time=time(8, 0), end_time=time(9, 30),
        academic_hours=2,
    )
    db_session.add(block)
    db_session.flush()
    db_session.add(AcademicSchedulePublishedAssignment(
        publication_block_id=block.id, source_assignment_id=publication.sequence * 100 + order,
        teacher_ci=teacher.ci, teacher_name=teacher.full_name,
        effective_from=effective_from or publication.effective_from, effective_to=effective_to,
    ))
    db_session.flush()
    return block


def _practice_designation(db_session, teacher, scope, *, hours=60, period=PERIOD):
    name, group, _semester, _weekday = scope
    designation = Designation(
        teacher_ci=teacher.ci, subject=f"{name.upper()} PRACTICA", group_code=group,
        semester={1: "PRIMERO", 2: "SEGUNDO"}[scope[2]], academic_period=period,
        designation_type="practice", semester_hours=hours,
        schedule_json=[{
            "dia": "lunes", "hora_inicio": "08:00", "hora_fin": "09:30", "horas_academicas": 2,
        }],
    )
    db_session.add(designation)
    db_session.flush()
    return designation


def _theory_designation(db_session, teacher):
    designation = Designation(
        teacher_ci=teacher.ci, subject=AH1.upper(), group_code="T-02", semester="PRIMERO",
        academic_period=PERIOD, designation_type="regular", semester_hours=140,
        schedule_json=[{
            "dia": "jueves", "hora_inicio": "08:00", "hora_fin": "09:30", "horas_academicas": 2,
        }],
    )
    db_session.add(designation)
    db_session.flush()
    return designation


@pytest.fixture
def blocks_abc(db_session, world):
    """Published blocks for A and B, and C from an earlier publication segment."""
    teacher, program, subjects = world
    earlier = _publication(db_session, program, sequence=1, effective_from=date(2026, 8, 17))
    _block(db_session, earlier, teacher, subjects, SCOPE_C)
    later = _publication(db_session, program, sequence=2, effective_from=date(2026, 11, 9))
    _block(db_session, later, teacher, subjects, SCOPE_A, order=1)
    _block(db_session, later, teacher, subjects, SCOPE_B, order=2)
    return teacher, program, subjects


def _snapshot(db_session, teacher):
    return ledger.build_contract_snapshot(
        db_session, teacher_ci=teacher.ci, academic_period=PERIOD, department="Cobija",
    )


def _issue(db_session, teacher):
    return ledger.issue_contract(
        db_session, teacher_ci=teacher.ci, academic_period=PERIOD, department="Cobija",
    )


def _subjects(lines):
    return sorted(line["subject_label"] if isinstance(line, dict) else line.subject_label for line in lines)


def _practice_lines(snapshot):
    return [line for line in snapshot.lines if line.activity_kind == "practice"]


def _term_total(lines):
    return sum(Decimal(line.term_hours) for line in lines)


def _pdf_text(document) -> str:
    reader = PdfReader(io.BytesIO(bytes(document.artifact_content)))
    return " ".join(" ".join((page.extract_text() or "") for page in reader.pages).split())


# ── S1: designated scopes only ──────────────────────────────────────────────────


def test_designated_scopes_are_the_only_practice_lines_in_snapshot_and_pdf(db_session, blocks_abc):
    teacher, _program, _subjects_by_name = blocks_abc
    _practice_designation(db_session, teacher, SCOPE_A)
    _practice_designation(db_session, teacher, SCOPE_B)

    snapshot = _snapshot(db_session, teacher)
    document = _issue(db_session, teacher)

    lines = _practice_lines(snapshot)
    assert _subjects(lines) == [AH1, AH2]
    assert [Decimal(line.term_hours) for line in lines] == [Decimal("60"), Decimal("60")]
    assert _term_total(lines) == Decimal("120")
    assert _subjects(document.full_snapshot["lines"]) == [AH1, AH2]
    assert _subject_rows(document.full_snapshot["lines"]) == [
        ("Anatomía Humana I Práctica", "1", "60"),
        ("Anatomía Humana II Práctica", "2", "60"),
    ]
    text = _pdf_text(document)
    assert "Anatomía Humana I Práctica" in text and "Anatomía Humana II Práctica" in text
    assert "Cirugía" not in text


def test_the_same_group_under_an_old_mislabeled_subject_is_left_out(db_session, world):
    teacher, program, subjects = world
    old_subject = ("Anatomía Mal Rotulada", "M-02", 2, "tuesday")
    earlier = _publication(db_session, program, sequence=1, effective_from=date(2026, 8, 17))
    _block(db_session, earlier, teacher, subjects, old_subject, effective_to=date(2026, 11, 30))
    later = _publication(db_session, program, sequence=2, effective_from=date(2026, 11, 9))
    _block(db_session, later, teacher, subjects, SCOPE_B)
    _practice_designation(db_session, teacher, SCOPE_B)

    snapshot = _snapshot(db_session, teacher)

    lines = _practice_lines(snapshot)
    assert _subjects(lines) == [AH2]
    assert [Decimal(line.term_hours) for line in lines] == [Decimal("60")]
    assert _term_total(lines) == Decimal("60")


def test_a_designation_without_hours_or_of_another_period_does_not_filter(db_session, blocks_abc):
    teacher, _program, _subjects_by_name = blocks_abc
    baseline = _snapshot(db_session, teacher)
    _practice_designation(db_session, teacher, SCOPE_A, hours=0)
    _practice_designation(db_session, teacher, SCOPE_B, period="I/2026")

    snapshot = _snapshot(db_session, teacher)

    assert _subjects(snapshot.lines) == [AH1, AH2, ICI]
    assert snapshot.lines == baseline.lines


# ── S2: unchanged behaviour ─────────────────────────────────────────────────────


def test_teacher_without_practice_designations_keeps_every_published_practice_line(
    db_session, blocks_abc
):
    teacher, _program, _subjects_by_name = blocks_abc

    snapshot = _snapshot(db_session, teacher)

    by_subject = {line.subject_label: Decimal(line.term_hours) for line in snapshot.lines}
    # Calendar hours of one weekly 2-hour block: C on Wednesdays 08-19..11-04 (the later publication
    # replaces it), A on Mondays and B on Tuesdays from the 2026-11-09 publication to 12-31.
    assert by_subject == {ICI: Decimal("24"), AH1: Decimal("16"), AH2: Decimal("16")}
    assert {line.activity_kind for line in snapshot.lines} == {"practice"}
    assert _term_total(snapshot.lines) == Decimal("56")


def test_theory_lines_are_the_same_with_or_without_practice_designations(db_session, blocks_abc):
    teacher, _program, _subjects_by_name = blocks_abc
    _theory_designation(db_session, teacher)
    before = [line for line in _snapshot(db_session, teacher).lines if line.activity_kind == "theory"]
    assert [Decimal(line.term_hours) for line in before] == [Decimal("140")]

    _practice_designation(db_session, teacher, SCOPE_A)
    after = _snapshot(db_session, teacher)

    assert [line for line in after.lines if line.activity_kind == "theory"] == before
    assert _subjects(_practice_lines(after)) == [AH1]


# ── S4: issued versions are immutable ───────────────────────────────────────────


def test_reissue_creates_a_new_version_with_the_designated_lines_and_keeps_the_old_one(
    db_session, blocks_abc
):
    teacher, _program, _subjects_by_name = blocks_abc
    original = _issue(db_session, teacher)
    original_bytes, original_sha = bytes(original.artifact_content), original.artifact_sha256
    assert _subjects(original.full_snapshot["lines"]) == [AH1, AH2, ICI]

    _practice_designation(db_session, teacher, SCOPE_A)
    _practice_designation(db_session, teacher, SCOPE_B)
    amended = _issue(db_session, teacher)

    assert (amended.document_kind, amended.amendment_sequence) == ("amendment", 1)
    assert amended.predecessor_contract_id == original.id
    assert _subjects(amended.full_snapshot["lines"]) == [AH1, AH2]
    assert db_session.query(ContractDocument).count() == 2
    db_session.refresh(original)
    assert _subjects(original.full_snapshot["lines"]) == [AH1, AH2, ICI]
    assert bytes(original.artifact_content) == original_bytes
    assert original.artifact_sha256 == original_sha
