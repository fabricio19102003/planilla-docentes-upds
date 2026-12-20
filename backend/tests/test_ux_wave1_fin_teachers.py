"""UX wave 1 (S1): reversible «dar de baja» and guarded permanent deletion of teachers."""
from __future__ import annotations

from datetime import date, time

import pytest

from app.models.activity_log import ActivityLog
from app.models.attendance import AttendanceRecord
from app.models.designation import Designation
from app.models.teacher import Teacher
from app.models.user import User
from app.services.auth_service import auth_service

PERIOD = "II/2026"


def _teacher(db, ci: str, name: str) -> Teacher:
    teacher = Teacher(ci=ci, full_name=name)
    db.add(teacher)
    db.flush()
    return teacher


def _designation(db, ci: str) -> Designation:
    item = Designation(
        teacher_ci=ci, subject="ANATOMIA", semester="PRIMERO", group_code="M-1", academic_period=PERIOD,
        designation_type="regular",
        schedule_json=[{"dia": "lunes", "hora_inicio": "08:00", "hora_fin": "09:30",
                        "duracion_minutos": 90, "horas_academicas": 2}],
        monthly_hours=8, weekly_hours=2, weekly_hours_calculated=2, semester_hours=40,
        schedule_raw="Lunes: 08:00-09:30",
    )
    db.add(item)
    db.flush()
    return item


def _attendance(db, designation: Designation) -> None:
    db.add(AttendanceRecord(
        teacher_ci=designation.teacher_ci, designation_id=designation.id, date=date(2026, 9, 7),
        scheduled_start=time(8, 0), scheduled_end=time(9, 30), actual_entry=time(8, 0),
        actual_exit=time(9, 30), status="ATTENDED", academic_hours=2, month=9, year=2026,
    ))
    db.flush()


def _actions(db) -> list[ActivityLog]:
    return db.query(ActivityLog).order_by(ActivityLog.id).all()


# ── Baja / alta ────────────────────────────────────────────────────────────────────────────────

def test_new_teachers_are_active_and_the_list_exposes_the_flag(client, db_session):
    _teacher(db_session, "BAJA-1", "ANA ACTIVA")
    db_session.commit()

    body = client.get("/api/teachers").json()

    assert [item["is_active"] for item in body["items"]] == [True]


def test_bulk_status_deactivates_and_reactivates_and_audits_each_change(client, db_session):
    _teacher(db_session, "BAJA-1", "ANA ACTIVA")
    _teacher(db_session, "BAJA-2", "BRUNO ROJAS")
    db_session.commit()

    response = client.post("/api/teachers/bulk-status", json={"teacher_cis": ["BAJA-1", "BAJA-2"], "is_active": False})

    assert response.status_code == 200
    assert response.json() == {"updated": 2, "unchanged": 0, "errors": []}
    assert {t.ci: t.is_active for t in db_session.query(Teacher).all()} == {"BAJA-1": False, "BAJA-2": False}
    entry = [a for a in _actions(db_session) if a.action == "deactivate_teachers"]
    assert len(entry) == 1
    assert entry[0].details["teachers"] == [
        {"ci": "BAJA-1", "full_name": "ANA ACTIVA"}, {"ci": "BAJA-2", "full_name": "BRUNO ROJAS"},
    ]

    response = client.post("/api/teachers/bulk-status", json={"teacher_cis": ["BAJA-1", "BAJA-2"], "is_active": True})

    assert response.json() == {"updated": 2, "unchanged": 0, "errors": []}
    assert all(t.is_active for t in db_session.query(Teacher).all())
    assert len([a for a in _actions(db_session) if a.action == "reactivate_teachers"]) == 1


def test_bulk_status_counts_unchanged_and_reports_unknown_cis(client, db_session):
    _teacher(db_session, "BAJA-1", "ANA ACTIVA")
    db_session.commit()

    response = client.post("/api/teachers/bulk-status", json={"teacher_cis": ["BAJA-1", "NOPE"], "is_active": True})

    assert response.status_code == 200
    assert response.json() == {"updated": 0, "unchanged": 1, "errors": ["CI NOPE: no encontrado"]}
    assert _actions(db_session) == []


def test_bulk_status_requires_a_selection(client):
    response = client.post("/api/teachers/bulk-status", json={"teacher_cis": [], "is_active": False})

    assert response.status_code == 400
    assert response.json()["detail"] == "No se seleccionaron docentes"


def test_list_filters_by_status_and_keeps_every_teacher_when_no_status_is_sent(client, db_session):
    _teacher(db_session, "BAJA-1", "ANA ACTIVA")
    _teacher(db_session, "BAJA-2", "BRUNO ROJAS").is_active = False
    db_session.commit()

    def names(query: str) -> list[str]:
        body = client.get(f"/api/teachers{query}").json()
        return [item["full_name"] for item in body["items"]]

    assert names("") == ["ANA ACTIVA", "BRUNO ROJAS"]
    assert names("?status=all") == ["ANA ACTIVA", "BRUNO ROJAS"]
    assert names("?status=active") == ["ANA ACTIVA"]
    assert names("?status=inactive") == ["BRUNO ROJAS"]
    assert client.get("/api/teachers?status=active").json()["total"] == 1
    assert client.get("/api/teachers?status=bogus").status_code == 422


def test_baja_keeps_designations_attendance_and_the_docente_login(client, db_session):
    teacher = _teacher(db_session, "BAJA-1", "ANA ACTIVA")
    designation = _designation(db_session, teacher.ci)
    _attendance(db_session, designation)
    db_session.add(User(
        ci="BAJA-1", full_name="ANA ACTIVA", password_hash=auth_service.hash_password("x"), role="docente",
        teacher_ci="BAJA-1", is_active=True,
    ))
    db_session.commit()

    client.post("/api/teachers/bulk-status", json={"teacher_cis": ["BAJA-1"], "is_active": False})

    assert db_session.query(Designation).count() == 1
    assert db_session.query(AttendanceRecord).count() == 1
    assert db_session.query(User).filter(User.ci == "BAJA-1").one().is_active is True


def test_teacher_detail_reports_the_flag(client, db_session):
    _teacher(db_session, "BAJA-1", "ANA ACTIVA").is_active = False
    db_session.commit()

    assert client.get("/api/teachers/BAJA-1").json()["is_active"] is False


# ── Permanent deletion ────────────────────────────────────────────────────────────────────────

def test_bulk_delete_removes_a_teacher_without_history_and_its_docente_login(client, db_session):
    _teacher(db_session, "DEL-1", "SIN HISTORIAL")
    db_session.add(User(
        ci="DEL-1", full_name="SIN HISTORIAL", password_hash=auth_service.hash_password("x"), role="docente",
        teacher_ci="DEL-1", is_active=True,
    ))
    db_session.commit()

    response = client.post("/api/teachers/bulk-delete", json={"teacher_cis": ["DEL-1"]})

    assert response.status_code == 200
    assert response.json() == {"deleted": 1, "errors": [], "blocked": []}
    assert db_session.query(Teacher).count() == 0
    assert db_session.query(User).filter(User.ci == "DEL-1").count() == 0


def test_bulk_delete_refuses_teachers_with_designations_or_attendance_and_deletes_the_rest(client, db_session):
    with_designation = _teacher(db_session, "DEL-1", "CON DESIGNACION")
    _designation(db_session, with_designation.ci)
    with_attendance = _teacher(db_session, "DEL-2", "CON ASISTENCIA")
    _attendance(db_session, _designation(db_session, with_attendance.ci))
    _teacher(db_session, "DEL-3", "LIMPIO")
    db_session.commit()

    response = client.post("/api/teachers/bulk-delete", json={"teacher_cis": ["DEL-1", "DEL-2", "DEL-3"]})

    assert response.status_code == 200
    body = response.json()
    assert body["deleted"] == 1
    assert body["errors"] == []
    assert body["blocked"] == [
        {"ci": "DEL-1", "full_name": "CON DESIGNACION", "reasons": ["1 designación(es)"]},
        {"ci": "DEL-2", "full_name": "CON ASISTENCIA", "reasons": ["1 designación(es)", "1 registro(s) de asistencia"]},
    ]
    assert {t.ci for t in db_session.query(Teacher).all()} == {"DEL-1", "DEL-2"}
    assert db_session.query(Designation).count() == 2


def test_delete_teacher_with_history_is_refused_and_the_message_names_the_reason(client, db_session):
    teacher = _teacher(db_session, "DEL-1", "CON DESIGNACION")
    _designation(db_session, teacher.ci)
    db_session.commit()

    response = client.delete("/api/teachers/DEL-1")

    assert response.status_code == 409
    assert response.json()["detail"] == (
        "No se puede eliminar a CON DESIGNACION: tiene 1 designación(es). Dalo de baja para conservar su historial."
    )
    assert db_session.get(Teacher, "DEL-1") is not None


def test_delete_teacher_without_history_still_returns_204(client, db_session):
    _teacher(db_session, "DEL-1", "LIMPIO")
    db_session.commit()

    assert client.delete("/api/teachers/DEL-1").status_code == 204
    assert db_session.get(Teacher, "DEL-1") is None


def test_bulk_delete_audit_entry_lists_names_deleted_and_blocked(client, db_session):
    teacher = _teacher(db_session, "DEL-1", "CON DESIGNACION")
    _designation(db_session, teacher.ci)
    _teacher(db_session, "DEL-2", "LIMPIO")
    db_session.commit()

    client.post("/api/teachers/bulk-delete", json={"teacher_cis": ["DEL-1", "DEL-2"]})

    entry = [a for a in _actions(db_session) if a.action == "bulk_delete_teachers"]
    assert len(entry) == 1
    assert entry[0].details["deleted_teachers"] == [{"ci": "DEL-2", "full_name": "LIMPIO"}]
    assert entry[0].details["blocked_teachers"] == [{"ci": "DEL-1", "full_name": "CON DESIGNACION"}]


# ── Baja blocks only NEW designations ─────────────────────────────────────────────────────────

def _designation_payload(ci: str) -> dict:
    return {
        "teacher_ci": ci, "subject": "ANATOMIA", "semester": "PRIMERO", "group_code": "M-1",
        "academic_period": PERIOD, "monthly_hours": 8, "semester_hours": 40,
        "schedule": [{"dia": "lunes", "hora_inicio": "08:00", "hora_fin": "09:30"}],
        "contract_start_date": "2026-08-10", "contract_end_date": "2026-12-18",
    }


@pytest.fixture
def _settings(db_session):
    from app.models.app_setting import AppSetting
    for key, value in (("HOURLY_RATE", "70"), ("PRACTICE_HOURLY_RATE", "50"), ("ACTIVE_ACADEMIC_PERIOD", PERIOD)):
        existing = db_session.get(AppSetting, key)
        if existing is None:
            db_session.add(AppSetting(key=key, value=value, description="test"))
        else:
            existing.value = value
    db_session.flush()


def test_a_teacher_dado_de_baja_cannot_receive_a_new_designation(client, db_session, _settings):
    _teacher(db_session, "BAJA-1", "ANA ACTIVA").is_active = False
    db_session.commit()

    response = client.post("/api/admin/designations", json=_designation_payload("BAJA-1"))

    assert response.status_code == 422
    assert response.json()["detail"]["errors"] == [
        "El docente está dado de baja; reactívalo para crearle designaciones nuevas."
    ]
    assert db_session.query(Designation).count() == 0


def test_a_teacher_without_baja_still_receives_a_new_designation(client, db_session, _settings):
    _teacher(db_session, "BAJA-1", "ANA ACTIVA")
    db_session.commit()

    response = client.post("/api/admin/designations", json=_designation_payload("BAJA-1"))

    assert response.status_code == 201, response.text
    assert db_session.query(Designation).count() == 1
