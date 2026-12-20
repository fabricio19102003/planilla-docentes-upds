"""UX wave 1 (T2): catalog reactivation and usage, and the practice attendance «pending» state.

S6 (ACA H1) reactivation + usage; S7 (FIN H11 / ACA H2) pending practice attendance whose pay is identical to «absent».
"""
from __future__ import annotations

from datetime import date, time

import pytest
from openpyxl import load_workbook

from app.models.activity_log import ActivityLog
from app.models.app_setting import AppSetting
from app.models.designation import Designation
from app.models.practice_attendance import PracticeAttendanceLog
from app.models.teacher import Teacher
from app.models.user import User
from app.services.auth_service import auth_service
from app.services.planilla_generator import _expand_schedule_to_slots
from app.services.practice_planilla_generator import PracticePlanillaGenerator
from app.services.report_generator import ReportGenerator
from tests.routers.test_docente_portal_attendance import _designation, _practice_log, _publish
from tests.routers.test_docente_portal_billing import _set_docente
from tests.test_academic_management import BASE, _program, _subject
from tests.test_academic_schedule_publication import _assign, _preview, _publish as _publish_draft, _seed

PRACTICE = "/api/practice-attendance"


# ── S6: reactivation ─────────────────────────────────────────────────────────

def _offering(client, program, subject, period="II/2026"):
    response = client.post(f"{BASE}/offerings", json={
        "subject_id": subject["id"], "program_id": program["id"], "academic_period": period,
        "semester": 1, "theory_hours": 4, "practice_hours": 0,
    })
    assert response.status_code == 201, response.text
    return response.json()


def _group(client, program, code="A"):
    response = client.post(f"{BASE}/groups", json={
        "program_id": program["id"], "academic_period": "II/2026", "semester": 1,
        "shift": "Mañana", "code": code, "expected_size": 20,
    })
    assert response.status_code == 201, response.text
    return response.json()


def _classroom(client, code="R-1"):
    response = client.post(f"{BASE}/classrooms", json={
        "code": code, "name": "Aula 1", "campus": "Central", "capacity": 30,
        "classroom_type": "classroom", "resources": [],
    })
    assert response.status_code == 201, response.text
    return response.json()


def test_reactivate_restores_every_catalog_record_and_is_audited(client, db_session):
    program = _program(client, "rea")
    subject = _subject(client, "rea-101")
    offering = _offering(client, program, subject)
    group = _group(client, program)
    classroom = _classroom(client)
    teacher = Teacher(ci="REA-T1", full_name="Docente Reactivar")
    db_session.add(teacher)
    db_session.flush()
    availability = client.post(f"{BASE}/availability", json={
        "teacher_ci": teacher.ci, "academic_period": "II/2026", "weekday": "monday",
        "start_time": "08:00", "end_time": "10:00",
    }).json()

    for resource, item in (("offerings", offering), ("groups", group), ("classrooms", classroom),
                           ("availability", availability)):
        assert client.post(f"{BASE}/{resource}/{item['id']}/deactivate").json()["active"] is False
        response = client.post(f"{BASE}/{resource}/{item['id']}/reactivate")
        assert response.status_code == 200, (resource, response.text)
        assert response.json()["active"] is True
        assert response.json()["id"] == item["id"]

    for resource, item in (("subjects", subject), ("programs", program)):
        # The parent stays unreachable until its dependants are gone, as the existing guards say.
        if resource == "subjects":
            client.post(f"{BASE}/offerings/{offering['id']}/deactivate")
        else:
            client.post(f"{BASE}/groups/{group['id']}/deactivate")
        assert client.post(f"{BASE}/{resource}/{item['id']}/deactivate").json()["active"] is False
        response = client.post(f"{BASE}/{resource}/{item['id']}/reactivate")
        assert response.status_code == 200, (resource, response.text)
        assert response.json()["active"] is True

    actions = {row.action for row in db_session.query(ActivityLog).filter(ActivityLog.category == "academic_management")}
    assert {"reactivate_academic_program", "reactivate_academic_subject", "reactivate_subject_offering",
            "reactivate_academic_group", "reactivate_classroom", "reactivate_teacher_availability"} <= actions
    log = db_session.query(ActivityLog).filter(ActivityLog.action == "reactivate_classroom").one()
    assert log.description == "Aula reactivado"


def test_reactivating_an_active_record_is_a_noop_without_a_new_audit_row(client, db_session):
    classroom = _classroom(client, "R-NOOP")
    response = client.post(f"{BASE}/classrooms/{classroom['id']}/reactivate")
    assert response.status_code == 200
    assert response.json()["active"] is True
    assert db_session.query(ActivityLog).filter(ActivityLog.action == "reactivate_classroom").count() == 0


def test_reactivate_unknown_record_is_404_with_the_catalog_message(client):
    response = client.post(f"{BASE}/groups/999999/reactivate")
    assert response.status_code == 404
    assert response.json()["detail"] == "No se encontró el grupo académico solicitado."


def test_reactivate_requires_an_admin(client, db_session):
    classroom = _classroom(client, "R-AUTH")
    client.post(f"{BASE}/classrooms/{classroom['id']}/deactivate")
    authorization = client.headers.pop("Authorization")
    try:
        assert client.post(f"{BASE}/classrooms/{classroom['id']}/reactivate").status_code in (401, 403)
        docente = User(
            ci="REA-DOCENTE", full_name="Docente", password_hash=auth_service.hash_password("testpass123"),
            role="docente", is_active=True,
        )
        db_session.add(docente)
        db_session.flush()
        token = auth_service.create_access_token(data={"sub": str(docente.id), "role": "docente"})
        client.headers["Authorization"] = f"Bearer {token}"
        assert client.post(f"{BASE}/classrooms/{classroom['id']}/reactivate").status_code == 403
        assert client.get(f"{BASE}/classrooms/{classroom['id']}/usage").status_code == 403
    finally:
        client.headers["Authorization"] = authorization
    assert next(i for i in client.get(f"{BASE}/classrooms").json() if i["id"] == classroom["id"])["active"] is False


def test_reactivating_a_child_under_an_inactive_parent_is_refused(client):
    program = _program(client, "par")
    subject = _subject(client, "par-101")
    offering = _offering(client, program, subject)
    group = _group(client, program)
    client.post(f"{BASE}/offerings/{offering['id']}/deactivate")
    client.post(f"{BASE}/groups/{group['id']}/deactivate")
    client.post(f"{BASE}/subjects/{subject['id']}/deactivate")
    client.post(f"{BASE}/programs/{program['id']}/deactivate")

    refused_group = client.post(f"{BASE}/groups/{group['id']}/reactivate")
    assert refused_group.status_code == 409
    assert refused_group.json()["detail"] == "No se puede reactivar el grupo porque su programa está inactivo."
    refused_offering = client.post(f"{BASE}/offerings/{offering['id']}/reactivate")
    assert refused_offering.status_code == 409
    assert refused_offering.json()["detail"] == (
        "No se puede reactivar la oferta porque su programa o su asignatura están inactivos."
    )
    groups = {item["id"]: item for item in client.get(f"{BASE}/groups").json()}
    assert groups[group["id"]]["active"] is False

    assert client.post(f"{BASE}/programs/{program['id']}/reactivate").status_code == 200
    assert client.post(f"{BASE}/subjects/{subject['id']}/reactivate").status_code == 200
    assert client.post(f"{BASE}/groups/{group['id']}/reactivate").status_code == 200
    assert client.post(f"{BASE}/offerings/{offering['id']}/reactivate").status_code == 200


def test_reactivating_an_overlapping_availability_is_refused(client, db_session):
    teacher = Teacher(ci="REA-T2", full_name="Docente Solape")
    db_session.add(teacher)
    db_session.flush()
    payload = {"teacher_ci": teacher.ci, "academic_period": "II/2026", "weekday": "tuesday",
               "start_time": "08:00", "end_time": "10:00"}
    first = client.post(f"{BASE}/availability", json=payload).json()
    client.post(f"{BASE}/availability/{first['id']}/deactivate")
    client.post(f"{BASE}/availability", json={**payload, "start_time": "09:00", "end_time": "11:00"})

    response = client.post(f"{BASE}/availability/{first['id']}/reactivate")
    assert response.status_code == 409
    assert "se superpone" in response.json()["detail"]


def test_previous_deactivate_behaviour_and_inactive_edit_are_unchanged(client):
    program = _program(client, "prv")
    group = _group(client, program, "P-1")
    _group(client, program, "P-2")
    deactivated = client.post(f"{BASE}/groups/{group['id']}/deactivate")
    assert deactivated.status_code == 200
    assert deactivated.json()["active"] is False
    edited = client.put(f"{BASE}/groups/{group['id']}", json={
        "program_id": program["id"], "academic_period": "II/2026", "semester": 2,
        "shift": "Noche", "code": "P-1", "expected_size": 22,
    })
    assert edited.status_code == 200
    assert edited.json()["active"] is False
    assert edited.json()["semester"] == 2
    assert client.post(f"{BASE}/programs/{program['id']}/deactivate").status_code == 409


# ── S6: usage shown in the confirmation ──────────────────────────────────────

def test_usage_of_a_catalog_record_without_schedule_is_all_zero(client):
    program = _program(client, "use")
    subject = _subject(client, "use-101")
    _offering(client, program, subject)
    group = _group(client, program)
    classroom = _classroom(client, "R-USE")
    empty = {"published_blocks": 0, "draft_blocks": 0, "active_offerings": 0, "active_groups": 0}
    assert client.get(f"{BASE}/groups/{group['id']}/usage").json() == empty
    assert client.get(f"{BASE}/classrooms/{classroom['id']}/usage").json() == empty
    assert client.get(f"{BASE}/subjects/{subject['id']}/usage").json() == empty | {"active_offerings": 1}
    assert client.get(f"{BASE}/programs/{program['id']}/usage").json() == empty | {
        "active_offerings": 1, "active_groups": 1,
    }


def test_usage_counts_draft_and_published_blocks_per_record(client, db_session):
    program, subject, offering, group, room, draft, block, _teacher = _seed(client, db_session, name="Uso")
    _assign(client, draft["id"], block["id"])

    drafting = client.get(f"{BASE}/groups/{group['id']}/usage").json()
    assert (drafting["draft_blocks"], drafting["published_blocks"]) == (1, 0)

    preview = _preview(client, draft["id"])
    assert _publish_draft(client, draft["id"], preview).status_code == 201

    for resource, item in (("groups", group), ("classrooms", room), ("offerings", offering)):
        usage = client.get(f"{BASE}/{resource}/{item['id']}/usage").json()
        assert usage["published_blocks"] == 1, resource
    assert client.get(f"{BASE}/subjects/{subject['id']}/usage").json()["published_blocks"] == 1
    assert client.get(f"{BASE}/programs/{program['id']}/usage").json()["active_offerings"] == 1


def test_usage_of_an_unknown_record_is_404(client):
    assert client.get(f"{BASE}/classrooms/999999/usage").status_code == 404


# ── S7: practice attendance «pending» ────────────────────────────────────────

def _practice_setup(db, ci="PEND-1", designation_type="practice"):
    for key, value in (("HOURLY_RATE", "70"), ("PRACTICE_HOURLY_RATE", "50"), ("ACTIVE_ACADEMIC_PERIOD", "I/2026")):
        setting = db.query(AppSetting).filter(AppSetting.key == key).first()
        if setting is None:
            db.add(AppSetting(key=key, value=value, description="test"))
        else:
            setting.value = value
    teacher = Teacher(ci=ci, full_name=f"DOCENTE {ci}", invoice_retention=None)
    db.add(teacher)
    db.flush()
    designation = Designation(
        teacher_ci=ci, subject="Materia", semester="1", group_code="A", academic_period="I/2026",
        designation_type=designation_type,
        schedule_json=[{"dia": "lunes", "hora_inicio": "08:00", "hora_fin": "10:00", "horas_academicas": 2}],
        monthly_hours=8, weekly_hours=2,
    )
    db.add(designation)
    db.flush()
    return teacher, designation


def _logs(db, designation, statuses, start=date(2026, 5, 4), end=date(2026, 5, 31)):
    slots = _expand_schedule_to_slots(designation.schedule_json, start, end, designation_id=designation.id)
    assert len(slots) >= len(statuses)
    created = []
    for slot, status in zip(slots, statuses):
        log = PracticeAttendanceLog(
            teacher_ci=designation.teacher_ci, designation_id=designation.id, date=slot.slot_date,
            scheduled_start=slot.scheduled_start, scheduled_end=slot.scheduled_end,
            academic_hours=slot.academic_hours, status=status,
        )
        db.add(log)
        created.append(log)
    db.flush()
    return created


def _slots_in_may(db, designation):
    slots = _expand_schedule_to_slots(designation.schedule_json, date(2026, 5, 1), date(2026, 5, 31),
                                      designation_id=designation.id)
    return len(slots)


def test_generate_creates_pending_logs_and_stays_idempotent(client, db_session):
    _, designation = _practice_setup(db_session)
    first = client.post(f"{PRACTICE}/generate", json={"month": 5, "year": 2026})
    assert first.status_code == 200, first.text
    assert first.json()["created"] == _slots_in_may(db_session, designation)
    listed = client.get(f"{PRACTICE}/5/2026").json()
    assert listed and {item["status"] for item in listed} == {"pending"}
    assert all(item["actual_start"] is None and item["observation"] is None for item in listed)

    again = client.post(f"{PRACTICE}/generate", json={"month": 5, "year": 2026})
    assert again.json()["created"] == 0
    assert len(client.get(f"{PRACTICE}/5/2026").json()) == len(listed)


def test_generate_does_not_touch_existing_logs(client, db_session):
    _, designation = _practice_setup(db_session, "PEND-KEEP")
    existing = _logs(db_session, designation, ["absent", "attended"])
    client.post(f"{PRACTICE}/generate", json={"month": 5, "year": 2026})
    statuses = {log.id: log.status for log in db_session.query(PracticeAttendanceLog).all()}
    assert statuses[existing[0].id] == "absent"
    assert statuses[existing[1].id] == "attended"


def test_a_log_can_be_marked_and_returned_to_pending(client, db_session):
    _practice_setup(db_session, "PEND-PUT")
    client.post(f"{PRACTICE}/generate", json={"month": 5, "year": 2026})
    entry = client.get(f"{PRACTICE}/5/2026").json()[0]

    marked = client.put(f"{PRACTICE}/{entry['id']}", json={"status": "attended"})
    assert marked.status_code == 200 and marked.json()["status"] == "attended"
    back = client.put(f"{PRACTICE}/{entry['id']}", json={"status": "pending"})
    assert back.status_code == 200 and back.json()["status"] == "pending"
    absent = client.put(f"{PRACTICE}/{entry['id']}", json={"status": "absent"})
    assert absent.status_code == 200 and absent.json()["status"] == "absent"
    assert client.put(f"{PRACTICE}/{entry['id']}", json={"status": "nope"}).status_code == 422
    assert client.get(f"{PRACTICE}/5/2026").json()[0]["status"] == "absent"
    changes = db_session.query(ActivityLog).filter(ActivityLog.action == "update_practice_attendance").count()
    assert changes == 3


def test_summary_counts_pending_apart_and_rates_only_what_was_recorded(client, db_session):
    _, designation = _practice_setup(db_session, "PEND-SUM")
    _logs(db_session, designation, ["attended", "late", "absent", "pending"])
    summary = client.get(f"{PRACTICE}/5/2026/summary").json()
    assert len(summary) == 1
    row = summary[0]
    assert row["total_scheduled"] == 4
    assert row["total_pending"] == 1
    assert row["total_absent"] == 1
    assert row["total_attended"] == 1 and row["total_late"] == 1
    assert row["attendance_rate"] == 66.7  # 2 present of the 3 recorded, not of the 4 scheduled
    assert row["total_hours_scheduled"] == 8 and row["total_hours_attended"] == 4


def test_summary_without_pending_is_unchanged(client, db_session):
    _, designation = _practice_setup(db_session, "PEND-OLD")
    _logs(db_session, designation, ["attended", "absent", "justified", "late"])
    row = client.get(f"{PRACTICE}/5/2026/summary").json()[0]
    assert row["total_pending"] == 0
    assert (row["total_scheduled"], row["total_attended"], row["total_absent"], row["total_late"],
            row["total_justified"]) == (4, 1, 1, 1, 1)
    assert row["attendance_rate"] == 75.0


def test_summary_with_only_pending_has_a_zero_rate(client, db_session):
    _, designation = _practice_setup(db_session, "PEND-ZERO")
    _logs(db_session, designation, ["pending", "pending"])
    row = client.get(f"{PRACTICE}/5/2026/summary").json()[0]
    assert (row["total_pending"], row["total_absent"], row["attendance_rate"]) == (2, 0, 0.0)


# Pay: pending must price exactly like absent (S7 RULE).

_PAY_FIELDS = ("base_monthly_hours", "absent_hours", "payable_hours", "final_payment", "discount_amount")


def _pay(db, designation, mode="attendance"):
    rows = PracticePlanillaGenerator()._build_planilla_data(
        db, 5, 2026, discount_mode=mode,
    )[0]
    return [tuple(getattr(row, field, None) for field in _PAY_FIELDS) for row in rows
            if row.designation_id == designation.id]


@pytest.mark.parametrize("mode", ["attendance", "full"])
@pytest.mark.parametrize("statuses", [
    ["pending"] * 4,
    ["attended", "pending", "late", "pending"],
    ["justified", "pending", "attended", "attended"],
])
def test_pending_pays_exactly_like_absent(db_session, mode, statuses):
    absent_teacher, absent_designation = _practice_setup(db_session, f"PAY-A-{mode}-{len(statuses)}-{statuses[1]}")
    pending_teacher, pending_designation = _practice_setup(db_session, f"PAY-P-{mode}-{len(statuses)}-{statuses[1]}")
    _logs(db_session, absent_designation, ["absent" if s == "pending" else s for s in statuses],
          start=date(2026, 5, 4), end=date(2026, 5, 31))
    _logs(db_session, pending_designation, statuses, start=date(2026, 5, 4), end=date(2026, 5, 31))

    absent_pay = _pay(db_session, absent_designation, mode)
    pending_pay = _pay(db_session, pending_designation, mode)
    assert absent_pay and absent_pay == pending_pay
    if mode == "attendance" and "pending" in statuses:
        assert absent_pay[0][1] > 0  # unrecorded still deducts today: the rule this change must not move


def test_pending_logs_satisfy_the_planilla_coverage_check(db_session):
    _, designation = _practice_setup(db_session, "PAY-COV")
    _logs(db_session, designation, ["pending"] * 4)
    # Raises PracticePlanillaCoverageError when a log status is not accepted.
    assert _pay(db_session, designation)


# Every other consumer of the practice status.

def test_exports_label_pending_and_keep_it_out_of_absences_and_the_rate(client, db_session, monkeypatch, tmp_path):
    _, designation = _practice_setup(db_session, "PEND-EXP")
    _logs(db_session, designation, ["attended", "absent", "pending", "pending"])
    monkeypatch.setattr("app.services.practice_attendance_export.OUTPUT_DIR", tmp_path)

    response = client.get(f"{PRACTICE}/5/2026/export/excel")
    assert response.status_code == 200, response.text
    path = tmp_path / "asistencia_practicas_05_2026.xlsx"
    sheet = load_workbook(path).active
    cells = [str(cell.value) for row in sheet.iter_rows() for cell in row if cell.value is not None]
    assert "PENDIENTE" in cells
    assert "Ausentes: 1" in cells
    assert "Pendientes: 2" in cells
    assert "Tasa: 50.0%" in cells  # 1 present of the 2 recorded


def test_excel_export_without_pending_keeps_its_summary(client, db_session, monkeypatch, tmp_path):
    _, designation = _practice_setup(db_session, "PEND-EXP2")
    _logs(db_session, designation, ["attended", "absent"])
    monkeypatch.setattr("app.services.practice_attendance_export.OUTPUT_DIR", tmp_path)
    assert client.get(f"{PRACTICE}/5/2026/export/excel").status_code == 200
    sheet = load_workbook(tmp_path / "asistencia_practicas_05_2026.xlsx").active
    cells = [str(cell.value) for row in sheet.iter_rows() for cell in row if cell.value is not None]
    assert {"Asistidas: 1", "Ausentes: 1", "Tasa: 50.0%"} <= set(cells)
    assert not any(cell.startswith("Pendientes") for cell in cells)


def test_attendance_report_dataset_counts_pending_apart(db_session):
    _, designation = _practice_setup(db_session, "PEND-REP")
    _logs(db_session, designation, ["attended", "absent", "pending", "pending"])
    dataset = ReportGenerator().build_attendance_dataset(db_session, month=5, year=2026)
    assert dataset.practice["total_records"] == 4
    assert dataset.practice["absent"] == 1
    assert dataset.practice["pending"] == 2
    assert dataset.practice["attendance_rate"] == 50.0
    assert dataset.absent == 1
    assert dataset.attendance_rate == 50.0
    preview = dataset.as_preview()
    assert preview["practice"]["pending"] == 2 and preview["absent"] == 1


def test_attendance_report_dataset_without_pending_is_unchanged(db_session):
    _, designation = _practice_setup(db_session, "PEND-REP2")
    _logs(db_session, designation, ["attended", "absent", "late", "justified"])
    dataset = ReportGenerator().build_attendance_dataset(db_session, month=5, year=2026)
    assert dataset.practice["pending"] == 0
    assert (dataset.practice["attended"], dataset.practice["late"], dataset.practice["absent"]) == (2, 1, 1)
    assert dataset.practice["attendance_rate"] == 75.0


def test_reconciliation_does_not_report_pending_as_absence(db_session):
    teacher, designation = _practice_setup(db_session, "PEND-REC")
    _logs(db_session, designation, ["pending"] * 4)
    generator = ReportGenerator()
    financial = {"rows": [{
        "teacher_ci": teacher.ci, "planilla_type": "practice", "base_monthly_hours": 8,
        "source_key": f"legacy:{designation.id}",
    }]}
    generator.build_financial_dataset = lambda *_a, **_k: financial
    dataset = generator.build_reconciliation_dataset(db_session, month=5, year=2026)
    kinds = {item["type"] for item in dataset.discrepancies if item["teacher_ci"] == teacher.ci}
    assert "Alta ausencia" not in kinds
    assert "Horas inconsistentes" not in kinds
    assert "Asistencia pendiente" in kinds


def test_reconciliation_still_flags_real_absences(db_session):
    teacher, designation = _practice_setup(db_session, "PEND-REC2")
    _logs(db_session, designation, ["absent"] * 4)
    generator = ReportGenerator()
    generator.build_financial_dataset = lambda *_a, **_k: {"rows": [{
        "teacher_ci": teacher.ci, "planilla_type": "practice", "base_monthly_hours": 8,
        "source_key": f"legacy:{designation.id}",
    }]}
    dataset = generator.build_reconciliation_dataset(db_session, month=5, year=2026)
    kinds = {item["type"] for item in dataset.discrepancies if item["teacher_ci"] == teacher.ci}
    assert "Alta ausencia" in kinds and "Asistencia pendiente" not in kinds


def test_portal_shows_pending_as_unregistered_even_when_the_discount_applies(client, db_session):
    teacher = _set_docente(client, db_session, ci="ATT-PEND-1")
    desig = _designation(db_session, teacher.ci, kind="practice")
    _practice_log(db_session, desig, date(2026, 3, 2), "pending", hours=3)
    _practice_log(db_session, desig, date(2026, 3, 3), "absent", hours=3)
    _practice_log(db_session, desig, date(2026, 3, 4), "attended", hours=2)
    _publish(db_session, teacher.ci, 3, 2026, planilla_type="practice", discount_mode="attendance", hours=2)
    db_session.commit()

    practice = client.get("/api/portal/attendance", params={"month": 3, "year": 2026}).json()["practice"]
    assert [r["status"] for r in practice["records"]] == ["UNREGISTERED", "ABSENT", "ATTENDED"]
    assert practice["summary"]["unregistered"] == 1
    assert practice["summary"]["absent"] == 1
    assert practice["summary"]["paid_hours"] == 2


def test_pdf_export_labels_pending_and_rates_only_recorded(client, db_session, monkeypatch, tmp_path):
    from pypdf import PdfReader

    _, designation = _practice_setup(db_session, "PEND-PDF")
    _logs(db_session, designation, ["attended", "absent", "pending"])
    monkeypatch.setattr("app.services.practice_attendance_export.OUTPUT_DIR", tmp_path)
    response = client.get(f"{PRACTICE}/5/2026/export/pdf")
    assert response.status_code == 200, response.text
    pdf = next(tmp_path.glob("*.pdf"))
    text = "\n".join(page.extract_text() or "" for page in PdfReader(pdf).pages)
    assert "Ausentes: 1 | Pendientes: 1 | Tasa: 50.0%" in text
    assert "PENDIENTE" in text
