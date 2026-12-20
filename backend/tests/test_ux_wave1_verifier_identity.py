"""Verifier probe (S7/S10): logs created as «pending» by the generate endpoint pay exactly like the same logs in «absent»,
through the payroll, detail and salary-report endpoints, in both discount modes."""
import pytest
from app.models.app_setting import AppSetting
from app.models.practice_attendance import PracticeAttendanceLog
from tests.test_phase1_planilla_golden import _designation, _dump_workbook, _teacher


def _seed(db):
    for key, value in (("HOURLY_RATE", "70"), ("PRACTICE_HOURLY_RATE", "50"), ("ACTIVE_ACADEMIC_PERIOD", "II/2026")):
        db.add(AppSetting(key=key, value=value, description="t"))
    _teacher(db, "P2001", "ESPINOZA ELSA", "RETENCION")
    _teacher(db, "P2002", "FUENTES FABIO", "FACTURA")
    db.flush()
    _designation(db, "P2001", "Clínica Médica", "6", "P1", [("jueves", "08:00", "12:15", 6)], 24, practice=True)
    _designation(db, "P2002", "Cirugía", "8", "P1", [("viernes", "08:00", "11:00", 4)], 16, practice=True)
    db.flush()


def _outputs(client, mode, path):
    generated = client.post("/api/practice-planilla/generate", json={"month": 6, "year": 2026, "discount_mode": mode})
    assert generated.status_code == 200, generated.text
    detail = client.get("/api/practice-planilla/6/2026/detail", params={"discount_mode": mode})
    assert detail.status_code == 200, detail.text
    detail = detail.json()
    salary = client.post("/api/practice-planilla/salary-report", json={"month": 6, "year": 2026, "discount_mode": mode})
    assert salary.status_code == 200, salary.text
    path.write_bytes(salary.content)
    return generated.json()["total_payment"], detail, _dump_workbook(path)


@pytest.mark.parametrize("mode", ["attendance", "full"])
def test_generated_pending_logs_pay_like_absent_through_the_api(client, db_session, tmp_path, monkeypatch, mode):
    # The endpoint writes its workbook to a fixed shared path; under xdist another worker may overwrite it mid-read.
    output = tmp_path / "output"
    output.mkdir()
    monkeypatch.setattr("app.routers.practice_planilla._output_dir", lambda: output)
    _seed(db_session)
    assert client.post("/api/practice-attendance/generate", json={"month": 6, "year": 2026}).status_code == 200
    logs = db_session.query(PracticeAttendanceLog).order_by(PracticeAttendanceLog.id).all()
    assert logs and {log.status for log in logs} == {"pending"}
    assert client.put(f"/api/practice-attendance/{logs[0].id}", json={"status": "attended"}).status_code == 200

    pending = _outputs(client, mode, tmp_path / "pending.xlsx")
    db_session.query(PracticeAttendanceLog).filter(PracticeAttendanceLog.status == "pending").update(
        {"status": "absent"}, synchronize_session=False)
    db_session.flush()
    absent = _outputs(client, mode, tmp_path / "absent.xlsx")

    assert pending == absent
