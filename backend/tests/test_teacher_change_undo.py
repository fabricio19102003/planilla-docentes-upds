from __future__ import annotations

from datetime import date, time
from decimal import Decimal

import pytest

from app.models.academic_management import AcademicSchedulePublishedAssignment
from app.models.activity_log import ActivityLog
from app.models.attendance import AttendanceRecord
from app.models.billing_publication import BillingPublication
from app.models.contract import ContractDocument, ContractLine
from app.models.designation import Designation
from app.models.planilla import PlanillaOutput
from app.models.practice_attendance import PracticeAttendanceLog
from app.models.practice_planilla import PracticePlanillaOutput
from app.models.teacher_change import TeacherChange
from app.services.planilla_generator import PlanillaGenerator
from tests.test_designation_teacher_change import (  # noqa: F401
    PERIOD as LEGACY_PERIOD, URL as LEGACY_URL, _body, _designation, _snapshot, seeded,
)
from tests.test_teacher_change_published import (  # noqa: F401
    PERIOD, URL, Scenario, _active_period, _available, _rows,
)

NOT_FOUND = "Cambio de docente no encontrado"
REVERTED = "El cambio ya fue deshecho."
CANNOT_UNDO = "El cambio de docente no se puede deshacer."


def _undo(client, change_id):
    return client.post(f"{LEGACY_URL}/{change_id}/undo")


def _history(client, period):
    response = client.get(LEGACY_URL, params={"academic_period": period})
    assert response.status_code == 200, response.text
    return response.json()


def _legacy_state(db):
    db.expire_all()
    return (
        _snapshot(db), db.query(TeacherChange).count(), db.query(ActivityLog).count(),
        [(c.id, c.status, c.reverted_at) for c in db.query(TeacherChange).order_by(TeacherChange.id)],
    )


def _refused(client, db, change_id, code, state=_legacy_state):
    before = state(db)
    response = _undo(client, change_id)
    assert response.status_code == 409, response.text
    detail = response.json()["detail"]
    assert detail["message"] == CANNOT_UNDO
    assert code in [item["code"] for item in detail["blockers"]]
    assert state(db) == before
    return next(item for item in detail["blockers"] if item["code"] == code)


def _apply_legacy(client, designation_id, **extra):
    response = client.post(f"{LEGACY_URL}/apply", json=_body(designation_id, **extra))
    assert response.status_code == 201, response.text
    return response.json()


def test_undo_restores_the_designations_and_marks_the_change_reverted(client, seeded):
    old = _designation(seeded, end=date(2026, 6, 30))
    before_rows = PlanillaGenerator()._build_planilla_data(seeded, 5, 2026, discount_mode="full")[0]
    applied = _apply_legacy(client, old.id, reason="licencia", note="Licencia")
    created_id = applied["created_designation_ids"][0]
    assert _snapshot(seeded) == [
        ("CHG-T1", "Anatomia", None, date(2026, 5, 17)), ("CHG-T2", "Anatomia", date(2026, 5, 18), date(2026, 6, 30)),
    ]

    response = _undo(client, applied["change_id"])

    assert response.status_code == 200, response.text
    item = response.json()
    assert item["id"] == applied["change_id"]
    assert (item["status"], item["can_undo"], item["undo_blocked_reason"]) == ("reverted", False, REVERTED)
    assert item["reverted_at"] is not None
    assert (item["reason"], item["note"], item["designation_count"]) == ("licencia", "Licencia", 1)
    assert _history(client, LEGACY_PERIOD) == [item]
    seeded.expire_all()
    assert _snapshot(seeded) == [("CHG-T1", "Anatomia", None, date(2026, 6, 30))]
    assert seeded.get(Designation, created_id) is None
    row = seeded.get(TeacherChange, applied["change_id"])
    assert (row.status, row.reverted_by is not None) == ("reverted", True)
    after_rows = PlanillaGenerator()._build_planilla_data(seeded, 5, 2026, discount_mode="full")[0]
    assert [(r.teacher_ci, r.payable_hours) for r in after_rows] == [(r.teacher_ci, r.payable_hours) for r in before_rows]
    log = seeded.query(ActivityLog).filter(ActivityLog.action == "teacher_change_undo").one()
    assert log.category == "academic_management"
    assert log.details["change_id"] == applied["change_id"]
    assert log.details["restored_designation_ids"] == [old.id]
    assert log.details["deleted_designation_ids"] == [created_id]


def test_a_reverted_change_can_be_applied_again(client, seeded):
    old = _designation(seeded)
    first = _apply_legacy(client, old.id)
    assert _undo(client, first["change_id"]).status_code == 200
    second = _apply_legacy(client, old.id)
    assert second["change_id"] != first["change_id"]
    assert [item["status"] for item in _history(client, LEGACY_PERIOD)] == ["applied", "reverted"]


def test_unknown_change_is_404(client, seeded):
    response = _undo(client, 987654)
    assert response.status_code == 404
    assert response.json()["detail"] == NOT_FOUND


def test_undoing_twice_is_refused_as_already_reverted_and_changes_nothing(client, seeded):
    old = _designation(seeded)
    applied = _apply_legacy(client, old.id)
    assert _undo(client, applied["change_id"]).status_code == 200
    blocker = _refused(client, seeded, applied["change_id"], "already_reverted")
    assert blocker["message"] == REVERTED
    assert blocker["designation_id"] is None and blocker["dates"] == []


def test_approved_payroll_from_the_change_date_blocks_the_undo_until_it_is_rejected(client, seeded):
    old = _designation(seeded)
    applied = _apply_legacy(client, old.id)
    payroll = PlanillaOutput(month=5, year=2026, file_path="x.xlsx", total_teachers=1, total_hours=8,
                             total_payment=560, status="approved")
    seeded.add(payroll)
    seeded.flush()
    blocker = _refused(client, seeded, applied["change_id"], "payroll_approved")
    assert blocker["message"] == (
        "No se puede deshacer: la planilla de teoría de mayo 2026 ya está aprobada. "
        "Rechazala para poder deshacer el cambio."
    )
    listed = _history(client, LEGACY_PERIOD)[0]
    assert (listed["can_undo"], listed["undo_blocked_reason"]) == (False, blocker["message"])

    payroll.status = "generated"
    seeded.flush()
    listed = _history(client, LEGACY_PERIOD)[0]
    assert (listed["can_undo"], listed["undo_blocked_reason"]) == (True, None)
    assert _undo(client, applied["change_id"]).status_code == 200


def _generated(db, month, year):
    payroll = PlanillaOutput(month=month, year=year, file_path="x.xlsx", total_teachers=1, total_hours=8,
                             total_payment=560, status="generated")
    db.add(payroll)
    db.flush()
    return payroll


def test_undo_lists_the_generated_payrolls_to_regenerate(client, seeded):
    old = _designation(seeded)
    applied = _apply_legacy(client, old.id)
    _generated(seeded, 4, 2026)  # ends before the change date: not affected
    _generated(seeded, 5, 2026)
    seeded.add(PracticePlanillaOutput(month=5, year=2026, file_path="p.xlsx", total_teachers=1,
                                      total_hours=8, total_payment=400, status="generated"))
    seeded.flush()
    assert [item["regenerate"] for item in _history(client, LEGACY_PERIOD)] == [[]]

    response = _undo(client, applied["change_id"])

    assert response.status_code == 200, response.text
    assert response.json()["regenerate"] == [{"planilla": "regular", "month": 5, "year": 2026, "status": "generated"}]
    assert [item["regenerate"] for item in _history(client, LEGACY_PERIOD)] == [[]]


def test_undo_without_generated_payrolls_lists_nothing_to_regenerate(client, seeded):
    old = _designation(seeded)
    applied = _apply_legacy(client, old.id)
    response = _undo(client, applied["change_id"])
    assert response.status_code == 200, response.text
    assert response.json()["regenerate"] == []


def test_practice_payroll_and_earlier_months_are_judged_by_the_change_date(client, seeded):
    theory = _designation(seeded)
    practice = _designation(seeded, subject="Clinica", group="P-1", kind="practice", weekday="martes")
    first = _apply_legacy(client, theory.id)
    second = _apply_legacy(client, practice.id, incoming_teacher_ci="CHG-T3")
    # April is before the change date (2026-05-18) and is not a reason to refuse.
    seeded.add(PlanillaOutput(month=4, year=2026, file_path="a", total_teachers=1, total_hours=8,
                              total_payment=1, status="approved"))
    seeded.add(PracticePlanillaOutput(month=6, year=2026, file_path="p", total_teachers=1, total_hours=8,
                                      total_payment=1, status="approved"))
    seeded.flush()
    blocker = _refused(client, seeded, second["change_id"], "payroll_approved")
    assert blocker["message"].startswith("No se puede deshacer: la planilla de práctica de junio 2026 ya está aprobada")
    # The practice payroll does not concern a theory change.
    assert _undo(client, first["change_id"]).status_code == 200


def test_published_billing_blocks_the_undo(client, seeded):
    old = _designation(seeded)
    applied = _apply_legacy(client, old.id)
    seeded.add(BillingPublication(month=5, year=2026, planilla_type="regular", status="published"))
    seeded.flush()
    blocker = _refused(client, seeded, applied["change_id"], "billing_published")
    assert blocker["message"] == "No se puede deshacer: la facturación de teoría de mayo 2026 ya está publicada."
    assert _history(client, LEGACY_PERIOD)[0]["undo_blocked_reason"] == blocker["message"]


def _attend(db, teacher_ci, day, *, designation_id=None, assignment_id=None, status="ATTENDED"):
    db.add(AttendanceRecord(
        teacher_ci=teacher_ci, designation_id=designation_id, published_schedule_assignment_id=assignment_id,
        date=day, scheduled_start=time(8, 0), scheduled_end=time(9, 30),
        actual_entry=None if status == "ABSENT" else time(8, 0),
        actual_exit=None if status == "ABSENT" else time(9, 30),
        status=status, academic_hours=2, month=day.month, year=day.year,
    ))
    db.flush()


def test_incoming_attendance_on_the_created_designation_blocks_the_undo(client, seeded):
    old = _designation(seeded)
    applied = _apply_legacy(client, old.id)
    created_id = applied["created_designation_ids"][0]
    _attend(seeded, "CHG-T2", date(2026, 5, 25), designation_id=created_id)
    blocker = _refused(client, seeded, applied["change_id"], "incoming_attendance")
    assert blocker["dates"] == ["2026-05-25"]
    assert blocker["message"] == (
        "No se puede deshacer: DOCENTE CHG-T2 ya tiene asistencia registrada en las clases que recibió con este "
        "cambio (25 de mayo de 2026)."
    )
    assert seeded.get(Designation, created_id) is not None
    assert seeded.query(AttendanceRecord).count() == 1


def test_an_absence_record_of_the_incoming_teacher_also_blocks_the_undo(client, seeded):
    old = _designation(seeded)
    applied = _apply_legacy(client, old.id)
    _attend(seeded, "CHG-T2", date(2026, 5, 25), designation_id=applied["created_designation_ids"][0],
            status="ABSENT")
    _refused(client, seeded, applied["change_id"], "incoming_attendance")


def test_incoming_practice_attendance_blocks_the_undo(client, seeded):
    old = _designation(seeded, kind="practice")
    applied = _apply_legacy(client, old.id)
    seeded.add(PracticeAttendanceLog(
        teacher_ci="CHG-T2", designation_id=applied["created_designation_ids"][0], date=date(2026, 5, 26),
        scheduled_start=time(8, 0), scheduled_end=time(9, 30), status="attended", academic_hours=2,
    ))
    seeded.flush()
    blocker = _refused(client, seeded, applied["change_id"], "incoming_attendance")
    assert blocker["dates"] == ["2026-05-26"]


def test_incoming_contract_on_the_created_designation_blocks_the_undo(client, seeded):
    old = _designation(seeded)
    applied = _apply_legacy(client, old.id)
    created = seeded.get(Designation, applied["created_designation_ids"][0])
    document = ContractDocument(
        public_id="00000000-0000-0000-0000-000000000001", teacher_ci="CHG-T2", teacher_name="DOCENTE CHG-T2",
        teacher_snapshot={}, academic_period=LEGACY_PERIOD, period_snapshot={}, document_kind="original",
        effective_date=date(2026, 5, 18), source_digest="0" * 64, template_version="test", department="PANDO",
        full_snapshot={}, artifact_filename="c.pdf", artifact_media_type="application/pdf",
        artifact_sha256="0" * 64, artifact_size=1, artifact_content=b"x",
    )
    seeded.add(document)
    seeded.flush()
    seeded.add(ContractLine(
        contract_id=document.id, line_number=1, activity_kind="theory", rate_class="regular",
        hourly_rate=Decimal("70"), hours=Decimal("8"), hour_basis="weekly", subject_label="Anatomia",
        group_label="M-1", semester_label="1", schedule_label="Lunes", effective_from=date(2026, 5, 18),
        effective_to=date(2026, 12, 18), source_kind="legacy", source_id=created.id, designation_id=created.id,
        authority_effective_from=date(2026, 5, 18), change_kind="full",
    ))
    seeded.flush()
    blocker = _refused(client, seeded, applied["change_id"], "incoming_contract")
    assert blocker["message"] == (
        "No se puede deshacer: DOCENTE CHG-T2 ya tiene un contrato emitido con las clases que recibió con este "
        "cambio."
    )


def test_a_later_change_on_the_created_designation_must_be_undone_first(client, seeded):
    old = _designation(seeded)
    first = _apply_legacy(client, old.id)
    second = _apply_legacy(
        client, first["created_designation_ids"][0], incoming_teacher_ci="CHG-T3", effective_from="2026-06-01")
    blocker = _refused(client, seeded, first["change_id"], "changed_since")
    assert blocker["message"] == (
        "No se puede deshacer: hay un cambio posterior sobre las mismas clases. Deshacé primero ese cambio."
    )
    assert _undo(client, second["change_id"]).status_code == 200
    assert _undo(client, first["change_id"]).status_code == 200
    assert _snapshot(seeded) == [("CHG-T1", "Anatomia", None, None)]


def test_a_designation_edited_after_the_change_blocks_the_undo(client, seeded):
    old = _designation(seeded)
    applied = _apply_legacy(client, old.id)
    old.contract_end_date = date(2026, 5, 31)
    seeded.flush()
    blocker = _refused(client, seeded, applied["change_id"], "changed_since")
    assert blocker["message"] == (
        "No se puede deshacer: las designaciones o los horarios de este cambio se modificaron después. "
        "Revisalos antes de deshacer."
    )


def test_undo_requires_an_admin(client, seeded):
    old = _designation(seeded)
    applied = _apply_legacy(client, old.id)
    headers = client.headers.pop("Authorization")
    try:
        assert _undo(client, applied["change_id"]).status_code in (401, 403)
    finally:
        client.headers["Authorization"] = headers
    assert seeded.get(TeacherChange, applied["change_id"]).status == "applied"


# --- published schedule -------------------------------------------------------------------------------


def _published_state(s):
    return s.state() + ([(c.id, c.status) for c in s.db.query(TeacherChange)],)


def test_undo_restores_the_published_assignments_and_the_payroll_split(client, db_session):
    s = Scenario(client, db_session)
    s.assignment.effective_to = date(2027, 6, 30)
    db_session.flush()
    original = s.state()
    payroll_before = [(r.teacher_ci, r.payable_hours) for r in _rows(db_session)]
    applied = s.apply()
    assert applied.status_code == 201, applied.text
    assert [(r.teacher_ci, r.payable_hours) for r in _rows(db_session)] == [("PUB-T1", 2), ("PUB-T2", 3)]
    created_assignment = applied.json()["reassigned_assignment_ids"][0]

    response = _undo(client, applied.json()["change_id"])

    assert response.status_code == 200, response.text
    assert response.json()["status"] == "reverted" and response.json()["block_count"] == 1
    db_session.expire_all()
    assert db_session.get(AcademicSchedulePublishedAssignment, created_assignment) is None
    rows = s.assignments_of(s.block_of("Publication Subject"))
    assert [(a.id, a.teacher_ci, a.effective_from, a.effective_to) for a in rows] == [
        (s.assignment.id, "PUB-T1", date(2027, 1, 1), date(2027, 6, 30))]
    assert [(r.teacher_ci, r.payable_hours) for r in _rows(db_session)] == payroll_before
    assert s.state()[:2] == original[:2]
    log = db_session.query(ActivityLog).filter(ActivityLog.action == "teacher_change_undo").one()
    assert log.details["restored_assignment_ids"] == [s.assignment.id]
    assert log.details["deleted_assignment_ids"] == [created_assignment]


def test_undo_of_a_published_change_lists_the_generated_payroll_to_regenerate(client, db_session):
    s = Scenario(client, db_session)
    applied = s.apply()
    assert applied.status_code == 201, applied.text
    _generated(db_session, 3, 2027)
    _generated(db_session, 2, 2027)  # ends before the change date

    response = _undo(client, applied.json()["change_id"])

    assert response.status_code == 200, response.text
    assert response.json()["regenerate"] == [{"planilla": "regular", "month": 3, "year": 2027, "status": "generated"}]


def test_incoming_attendance_on_the_created_published_assignment_blocks_the_undo(client, db_session):
    s = Scenario(client, db_session)
    applied = s.apply()
    assert applied.status_code == 201, applied.text
    created = applied.json()["reassigned_assignment_ids"][0]
    _attend(db_session, "PUB-T2", date(2027, 3, 22), assignment_id=created)
    before = _published_state(s)
    response = _undo(client, applied.json()["change_id"])
    assert response.status_code == 409, response.text
    blockers = response.json()["detail"]["blockers"]
    assert [(b["code"], b["dates"]) for b in blockers] == [("incoming_attendance", ["2027-03-22"])]
    assert _published_state(s) == before
    assert db_session.query(AttendanceRecord).one().published_schedule_assignment_id == created


def test_incoming_practice_attendance_on_the_created_published_assignment_blocks_the_undo(client, db_session):
    s = Scenario(client, db_session)
    applied = s.apply()
    created = applied.json()["reassigned_assignment_ids"][0]
    db_session.add(PracticeAttendanceLog(
        teacher_ci="PUB-T2", published_schedule_assignment_id=created, date=date(2027, 3, 22),
        scheduled_start=time(8, 0), scheduled_end=time(9, 0), status="late", academic_hours=1,
    ))
    db_session.flush()
    response = _undo(client, applied.json()["change_id"])
    assert response.status_code == 409, response.text
    assert [(b["code"], b["dates"]) for b in response.json()["detail"]["blockers"]] == [
        ("incoming_attendance", ["2027-03-22"])]


def test_attendance_of_the_outgoing_teacher_before_the_change_does_not_block_the_undo(client, db_session):
    s = Scenario(client, db_session)
    _attend(db_session, "PUB-T1", date(2027, 3, 8), assignment_id=s.assignment.id)
    applied = s.apply()
    assert applied.status_code == 201, applied.text
    assert _undo(client, applied.json()["change_id"]).status_code == 200
    assert db_session.query(AttendanceRecord).one().published_schedule_assignment_id == s.assignment.id


def test_published_blocks_of_a_later_change_must_be_undone_first(client, db_session):
    s = Scenario(client, db_session)
    first = s.apply(effective_from="2027-03-15")
    assert first.status_code == 201, first.text
    holder = db_session.get(Designation, first.json()["created_designation_ids"][0])
    from app.models.teacher import Teacher
    db_session.add(Teacher(ci="PUB-T3", full_name="Third Teacher"))
    db_session.flush()
    _available(client, "PUB-T3")
    second = client.post(f"{URL}/apply", json=s.body(
        designation_id=holder.id, incoming_teacher_ci="PUB-T3", effective_from="2027-04-12"))
    assert second.status_code == 201, second.text
    refused = _undo(client, first.json()["change_id"])
    assert refused.status_code == 409
    assert [b["code"] for b in refused.json()["detail"]["blockers"]] == ["changed_since"]
    assert _undo(client, second.json()["change_id"]).status_code == 200
    assert _undo(client, first.json()["change_id"]).status_code == 200
    assert [(a.teacher_ci, a.effective_to) for a in s.assignments_of(s.block_of("Publication Subject"))] == [
        ("PUB-T1", None)]
