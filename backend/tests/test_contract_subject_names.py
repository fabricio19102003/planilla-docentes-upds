"""Contract lines from published schedules carry the official catalog subject name."""
from __future__ import annotations

from datetime import date, time
from decimal import Decimal

import pytest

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
from app.services.payroll_schedule_source_service import payroll_schedule_sources

PERIOD = "II/2026"
ENGLISH = "Surgery I"
SPANISH = "Introducción a la Cirugía I"


@pytest.fixture(autouse=True)
def rates(monkeypatch):
    monkeypatch.setattr(ledger.app_settings_service, "get_hourly_rate", lambda _db: 70.0)
    monkeypatch.setattr(ledger.app_settings_service, "get_practice_hourly_rate", lambda _db: 85.0)


@pytest.fixture
def world(db_session):
    teacher = Teacher(ci="SUBJ-NAMES-1", full_name="Docente Nombres")
    program = AcademicProgram(code="MED-NAMES", name="Medicina", active=True)
    subject = AcademicSubject(code="CIR 0300", name=SPANISH, active=True)
    db_session.add_all([teacher, program, subject])
    db_session.flush()
    return teacher, program, subject


def _publish(
    db_session,
    program,
    teacher,
    *,
    sequence: int,
    effective_from: date,
    subject_id: int,
    snapshot_name: str,
    weekday: str = "monday",
    effective_to: date | None = None,
) -> AcademicSchedulePublishedBlock:
    draft = AcademicScheduleDraft(
        program_id=program.id,
        academic_period=PERIOD,
        name=f"Schedule {sequence}",
        normalized_name=f"schedule-{sequence}",
        status="published",
    )
    db_session.add(draft)
    db_session.flush()
    publication = AcademicSchedulePublication(
        program_id=program.id,
        academic_period=PERIOD,
        effective_from=effective_from,
        sequence=sequence,
        content_digest=f"{sequence:x}".rjust(64, "0"),
        source_draft_id=draft.id,
    )
    db_session.add(publication)
    db_session.flush()
    block = AcademicSchedulePublishedBlock(
        publication_id=publication.id,
        source_block_id=sequence,
        source_offering_id=1,
        source_subject_id=subject_id,
        source_group_id=1,
        source_classroom_id=1,
        subject_code="CIR 0300",
        subject_name=snapshot_name,
        group_code="M-1",
        semester=3,
        classroom_code="A1",
        classroom_name="Room A1",
        activity_type="theory",
        weekday=weekday,
        start_time=time(8, 0),
        end_time=time(9, 30),
        academic_hours=2,
    )
    db_session.add(block)
    db_session.flush()
    db_session.add(AcademicSchedulePublishedAssignment(
        publication_block_id=block.id,
        source_assignment_id=sequence,
        teacher_ci=teacher.ci,
        teacher_name=teacher.full_name,
        effective_from=effective_from,
        effective_to=effective_to,
    ))
    db_session.flush()
    return block


def _issue(db_session, teacher):
    return ledger.issue_contract(
        db_session, teacher_ci=teacher.ci, academic_period=PERIOD, department="Pando"
    )


def _label_free(line: dict) -> dict:
    return {key: value for key, value in line.items() if key != "subject_label"}


def _total(lines) -> Decimal:
    return sum((Decimal(line.hours) * Decimal(line.hourly_rate) for line in lines), Decimal(0))


def test_published_line_uses_the_catalog_name_not_the_snapshot_name(db_session, world):
    teacher, program, subject = world
    _publish(
        db_session, program, teacher, sequence=1, effective_from=date(2026, 8, 20),
        subject_id=subject.id, snapshot_name=ENGLISH,
    )

    document = _issue(db_session, teacher)

    assert {line.subject_label for line in document.lines} == {SPANISH}
    assert {line["subject_label"] for line in document.full_snapshot["lines"]} == {SPANISH}
    assert ENGLISH.encode() not in bytes(document.artifact_content)


def test_published_line_falls_back_to_the_snapshot_name_when_the_subject_is_gone(
    db_session, world
):
    teacher, program, _subject = world
    _publish(
        db_session, program, teacher, sequence=1, effective_from=date(2026, 8, 20),
        subject_id=987654, snapshot_name=ENGLISH,
    )

    document = _issue(db_session, teacher)

    assert {line.subject_label for line in document.lines} == {ENGLISH}


def test_same_subject_from_two_publications_is_one_subject_with_unchanged_amounts(
    db_session, world
):
    teacher, program, subject = world
    _publish(
        db_session, program, teacher, sequence=1, effective_from=date(2026, 8, 20),
        subject_id=subject.id, snapshot_name=ENGLISH,
    )
    _publish(
        db_session, program, teacher, sequence=2, effective_from=date(2026, 9, 21),
        subject_id=subject.id, snapshot_name=SPANISH,
    )

    document = _issue(db_session, teacher)
    lines = sorted(document.lines, key=lambda line: line.effective_from)

    assert [line.subject_label for line in lines] == [SPANISH, SPANISH]
    assert [(line.effective_from, line.effective_to) for line in lines] == [
        (date(2026, 8, 20), date(2026, 9, 20)),
        (date(2026, 9, 21), date(2026, 12, 31)),
    ]
    assert [(line.hours, line.hourly_rate) for line in lines] == [
        (Decimal("2.00"), Decimal("70.00")), (Decimal("2.00"), Decimal("70.00")),
    ]
    rows = _subject_rows(document.full_snapshot["lines"])
    assert [row[0] for row in rows] == [f"{SPANISH} Teórica"]


def test_reissue_after_english_labels_is_a_label_only_amendment(db_session, world):
    teacher, program, subject = world
    subject.name = ENGLISH
    _publish(
        db_session, program, teacher, sequence=1, effective_from=date(2026, 8, 20),
        subject_id=subject.id, snapshot_name=ENGLISH,
    )
    _publish(
        db_session, program, teacher, sequence=2, effective_from=date(2026, 9, 21),
        subject_id=subject.id, snapshot_name=SPANISH,
    )
    old = _issue(db_session, teacher)
    old_bytes, old_sha = bytes(old.artifact_content), old.artifact_sha256
    assert {line.subject_label for line in old.lines} == {ENGLISH}
    subject.name = SPANISH
    db_session.flush()

    new = _issue(db_session, teacher)
    replay = _issue(db_session, teacher)

    assert new.id != old.id
    assert (new.document_kind, new.amendment_sequence) == ("amendment", 1)
    assert new.predecessor_contract_id == old.id
    assert new.root_contract_id == old.id
    assert new.source_digest != old.source_digest
    assert replay.id == new.id
    assert db_session.query(ContractDocument).count() == 2
    assert {line.subject_label for line in new.lines} == {SPANISH}
    assert {line.change_kind for line in new.lines} == {"full"}
    old_lines = old.full_snapshot["lines"]
    new_lines = new.full_snapshot["lines"]
    assert [_label_free(line) for line in new_lines] == [_label_free(line) for line in old_lines]
    assert [
        (line.hours, line.hourly_rate, line.effective_from, line.effective_to, line.source_kind, line.source_id)
        for line in new.lines
    ] == [
        (line.hours, line.hourly_rate, line.effective_from, line.effective_to, line.source_kind, line.source_id)
        for line in old.lines
    ]
    assert _total(new.lines) == _total(old.lines)
    # The issued document is untouched.
    db_session.refresh(old)
    assert bytes(old.artifact_content) == old_bytes
    assert old.artifact_sha256 == old_sha
    assert {line.subject_label for line in old.lines} == {ENGLISH}


def test_issue_route_emits_the_corrective_amendment_for_one_teacher(
    client, db_session, world
):
    teacher, program, subject = world
    subject.name = ENGLISH
    _publish(
        db_session, program, teacher, sequence=1, effective_from=date(2026, 8, 20),
        subject_id=subject.id, snapshot_name=ENGLISH,
    )
    first = client.post(
        f"/api/contracts/issue/{teacher.ci}",
        json={"department": "Pando", "academic_period": PERIOD},
    )
    subject.name = SPANISH
    db_session.flush()

    second = client.post(
        f"/api/contracts/issue/{teacher.ci}",
        json={"department": "Pando", "academic_period": PERIOD},
    )

    assert (first.status_code, second.status_code) == (200, 200)
    assert second.json()["public_id"] != first.json()["public_id"]
    assert second.json()["amendment_sequence"] == 1
    assert {line["subject_label"] for line in first.json()["lines"]} == {ENGLISH}
    assert {line["subject_label"] for line in second.json()["lines"]} == {SPANISH}


def test_legacy_designation_lines_keep_the_designation_subject(db_session, world):
    teacher, program, subject = world
    db_session.add(Designation(
        teacher_ci=teacher.ci,
        subject="Clínica Quirúrgica",
        semester="III",
        group_code="P-1",
        academic_period=PERIOD,
        designation_type="regular",
        schedule_json=[{
            "dia": "martes", "hora_inicio": "08:00", "hora_fin": "09:30",
            "horas_academicas": 2,
        }],
        semester_hours=40,
        contract_start_date=date(2026, 8, 1),
        contract_end_date=date(2026, 12, 15),
    ))
    _publish(
        db_session, program, teacher, sequence=1, effective_from=date(2026, 8, 20),
        subject_id=subject.id, snapshot_name=ENGLISH,
    )

    document = _issue(db_session, teacher)

    assert sorted((line.source_kind, line.subject_label) for line in document.lines) == [
        ("legacy", "Clínica Quirúrgica"),
        ("published", SPANISH),
    ]


def test_payroll_sources_keep_the_snapshot_name(db_session, world):
    teacher, program, subject = world
    _publish(
        db_session, program, teacher, sequence=1, effective_from=date(2026, 8, 20),
        subject_id=subject.id, snapshot_name=ENGLISH,
    )

    sources = payroll_schedule_sources(
        db_session,
        academic_period=PERIOD,
        period_start=date(2026, 7, 1),
        period_end=date(2026, 12, 31),
        activity_kind="theory",
    )

    assert [source.subject for source in sources] == [ENGLISH]


def test_no_issued_published_line_differs_from_its_catalog_name(db_session, world):
    """Guard: a contract never carries a published label other than the catalog name."""
    teacher, program, subject = world
    other = AcademicSubject(code="MRF 0100", name="Anatomía Humana I", active=True)
    program2 = AcademicProgram(code="MED-NAMES-2", name="Medicina 2", active=True)
    db_session.add_all([other, program2])
    db_session.flush()
    _publish(
        db_session, program, teacher, sequence=1, effective_from=date(2026, 8, 20),
        subject_id=subject.id, snapshot_name=ENGLISH,
    )
    _publish(
        db_session, program, teacher, sequence=2, effective_from=date(2026, 9, 21),
        subject_id=subject.id, snapshot_name="Cirugia 1 (importada)",
    )
    _publish(
        db_session, program2, teacher, sequence=3, effective_from=date(2026, 9, 21),
        subject_id=other.id, snapshot_name="Anatomy I", weekday="tuesday",
    )

    document = _issue(db_session, teacher)

    catalog = {row.id: row.name for row in db_session.query(AcademicSubject).all()}
    blocks = {row.id: row for row in db_session.query(AcademicSchedulePublishedBlock).all()}
    published = [line for line in document.lines if line.source_kind == "published"]
    assert published
    for line in published:
        assert line.subject_label == catalog[blocks[line.published_block_id].source_subject_id]


def test_pdf_subject_row_sums_the_hours_of_both_publications(db_session, world):
    from app.services.contract_pdf import _hours_text, _line_term_hours

    teacher, program, subject = world
    _publish(
        db_session, program, teacher, sequence=1, effective_from=date(2026, 8, 20),
        subject_id=subject.id, snapshot_name=ENGLISH,
    )
    _publish(
        db_session, program, teacher, sequence=2, effective_from=date(2026, 9, 21),
        subject_id=subject.id, snapshot_name=SPANISH,
    )

    document = _issue(db_session, teacher)
    lines = document.full_snapshot["lines"]

    assert len(lines) == 2
    assert _subject_rows(lines) == [(
        f"{SPANISH} Teórica", "3", _hours_text(sum((_line_term_hours(line) for line in lines), Decimal(0))),
    )]
