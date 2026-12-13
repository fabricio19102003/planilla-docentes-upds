from __future__ import annotations

import itertools
from datetime import date, datetime, time
from decimal import Decimal

import pytest

from app.models.attendance import AttendanceRecord
from app.models.billing_publication import BillingPublication
from app.models.designation import Designation
from app.models.practice_attendance import PracticeAttendanceLog
from app.models.teacher import Teacher
from app.models.user import User
from app.services.auth_service import auth_service
from tests.routers.test_docente_portal_billing import _authenticate_docente, _set_docente

URL = "/api/portal/attendance"
_group_numbers = itertools.count(1)


def _designation(db, ci: str, *, subject: str = "Anatomía", group: str | None = None,
                kind: str = "regular") -> Designation:
    designation = Designation(
        teacher_ci=ci,
        subject=subject,
        semester="I",
        group_code=group or f"M-{next(_group_numbers)}",
        academic_period="I/2026",
        designation_type=kind,
        schedule_json=[],
        monthly_hours=10,
    )
    db.add(designation)
    db.flush()
    return designation


def _record(
    db,
    designation: Designation,
    day: date,
    status: str,
    *,
    month: int = 3,
    year: int = 2026,
    start: time = time(8, 0),
    end: time = time(9, 30),
    entry: time | None = None,
    exit_: time | None = None,
    late: int = 0,
    hours: int = 2,
    observation: str | None = "internal explanation",
) -> AttendanceRecord:
    record = AttendanceRecord(
        teacher_ci=designation.teacher_ci,
        designation_id=designation.id,
        date=day,
        scheduled_start=start,
        scheduled_end=end,
        actual_entry=entry,
        actual_exit=exit_,
        status=status,
        academic_hours=hours,
        late_minutes=late,
        observation=observation,
        month=month,
        year=year,
    )
    db.add(record)
    db.flush()
    return record


def _practice_log(
    db,
    designation: Designation,
    day: date,
    status: str,
    *,
    hours: int = 3,
    start: time = time(14, 0),
    end: time = time(16, 15),
    observation: str | None = "admin note",
) -> PracticeAttendanceLog:
    log = PracticeAttendanceLog(
        teacher_ci=designation.teacher_ci,
        designation_id=designation.id,
        date=day,
        scheduled_start=start,
        scheduled_end=end,
        actual_start=start if status in ("attended", "late") else None,
        actual_end=end if status in ("attended", "late") else None,
        academic_hours=hours,
        status=status,
        observation=observation,
    )
    db.add(log)
    db.flush()
    return log


def _publish(db, teacher_ci: str | None, month: int, year: int, *, planilla_type: str = "regular",
             status: str = "published", start: str = "2026-02-21", end: str = "2026-03-20",
             discount_mode: str | None = None, hours: int = 1) -> BillingPublication:
    details = [{"teacher_ci": teacher_ci, "total_hours": hours, "gross_payment": 70,
                "final_payment": 70, "total_payment": 70, "designations": []}] if teacher_ci else []
    extra = {"discount_mode": discount_mode} if discount_mode else {}
    publication = BillingPublication(
        month=month,
        year=year,
        planilla_type=planilla_type,
        status=status,
        version=1,
        total_teachers=len(details),
        total_payment=Decimal("70.00"),
        published_at=datetime(2026, 3, 30, 12, 0, 0),
        billing_snapshot={"rate_per_hour": 70, "start_date": start, "end_date": end,
                          "teacher_details": details, **extra},
    )
    db.add(publication)
    db.flush()
    return publication


def _other_teacher(db, ci: str = "OTHER-DOC-1") -> Teacher:
    teacher = Teacher(ci=ci, full_name="Otro Docente")
    db.add(teacher)
    db.flush()
    return teacher


# ── Access control ────────────────────────────────────────────────────────────

def test_admin_token_is_refused(client):
    response = client.get(URL, params={"month": 3, "year": 2026})
    assert response.status_code == 403


def test_missing_and_invalid_tokens_are_refused(client):
    client.headers.pop("Authorization")
    assert client.get(URL, params={"month": 3, "year": 2026}).status_code == 401
    client.headers["Authorization"] = "Bearer not-a-real-token"
    assert client.get(URL, params={"month": 3, "year": 2026}).status_code == 401


def test_docente_without_linked_teacher_gets_400(client, db_session):
    user = User(
        ci="UNLINKED-USER",
        full_name="Sin docente",
        password_hash=auth_service.hash_password("CurrentPass1"),
        role="docente",
        teacher_ci=None,
        is_active=True,
    )
    db_session.add(user)
    db_session.flush()
    _authenticate_docente(client, user)

    response = client.get(URL, params={"month": 3, "year": 2026})

    assert response.status_code == 400
    assert response.json()["detail"] == "Tu cuenta no tiene un docente vinculado"


# ── Scope ─────────────────────────────────────────────────────────────────────

def test_only_own_rows_are_returned_even_when_a_teacher_parameter_is_sent(client, db_session):
    teacher = _set_docente(client, db_session, ci="ATT-OWN-1")
    other = _other_teacher(db_session)
    mine = _designation(db_session, teacher.ci, subject="Mi materia")
    theirs = _designation(db_session, other.ci, subject="Materia ajena")
    _record(db_session, mine, date(2026, 3, 2), "ATTENDED", entry=time(7, 58), exit_=time(9, 31))
    _record(db_session, theirs, date(2026, 3, 2), "ABSENT", hours=0)
    practice_mine = _designation(db_session, teacher.ci, subject="Mi práctica", kind="practice")
    practice_theirs = _designation(db_session, other.ci, subject="Práctica ajena", kind="practice")
    _practice_log(db_session, practice_mine, date(2026, 3, 3), "attended")
    _practice_log(db_session, practice_theirs, date(2026, 3, 3), "absent")
    db_session.commit()

    for params in (
        {"month": 3, "year": 2026},
        {"month": 3, "year": 2026, "teacher_ci": other.ci},
        {"month": 3, "year": 2026, "ci": other.ci},
    ):
        response = client.get(URL, params=params)
        assert response.status_code == 200
        body = response.json()
        assert [r["subject"] for r in body["theory"]["records"]] == ["Mi materia"]
        assert [r["subject"] for r in body["practice"]["records"]] == ["Mi práctica"]
        assert body["theory"]["summary"]["absent"] == 0
        assert body["practice"]["summary"]["absent"] == 0
        assert other.ci not in response.text


def test_other_teacher_months_do_not_appear_in_the_selector(client, db_session):
    teacher = _set_docente(client, db_session, ci="ATT-OWN-2")
    other = _other_teacher(db_session, "OTHER-DOC-2")
    _record(db_session, _designation(db_session, teacher.ci), date(2026, 3, 2), "ATTENDED")
    _record(db_session, _designation(db_session, other.ci), date(2026, 5, 4), "ATTENDED", month=5)
    db_session.commit()

    body = client.get(URL, params={"month": 3, "year": 2026}).json()

    assert (5, 2026) not in {(m["month"], m["year"]) for m in body["months"]}


# ── Theory section ────────────────────────────────────────────────────────────

def test_theory_records_and_summary(client, db_session):
    teacher = _set_docente(client, db_session, ci="ATT-THEORY-1")
    desig = _designation(db_session, teacher.ci, subject="Fisiología", group="T-2")
    _record(db_session, desig, date(2026, 3, 2), "ATTENDED", entry=time(7, 55), exit_=time(9, 35), hours=2)
    _record(db_session, desig, date(2026, 3, 3), "LATE", entry=time(8, 12), exit_=time(9, 40), late=12, hours=2)
    _record(db_session, desig, date(2026, 3, 4), "LATE", entry=time(8, 5), exit_=time(9, 40), late=5, hours=2)
    _record(db_session, desig, date(2026, 3, 5), "NO_EXIT", entry=time(8, 0), exit_=None, hours=2)
    _record(db_session, desig, date(2026, 3, 6), "ABSENT", hours=0)
    db_session.commit()

    response = client.get(URL, params={"month": 3, "year": 2026})

    assert response.status_code == 200
    body = response.json()
    assert (body["month"], body["year"], body["month_name"]) == (3, 2026, "Marzo")
    assert body["theory"]["summary"] == {
        "scheduled": 5, "attended": 1, "late": 2, "late_minutes": 17,
        "no_exit": 1, "absent": 1, "paid_hours": 8,
    }
    records = body["theory"]["records"]
    assert [r["date"] for r in records] == [
        "2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06",
    ]
    assert records[1] == {
        "date": "2026-03-03", "scheduled_start": "08:00", "scheduled_end": "09:30",
        "subject": "Fisiología", "group": "T-2", "semester": "I", "activity_type": "theory",
        "entry": "08:12", "exit": "09:40", "status": "LATE", "late_minutes": 12, "academic_hours": 2,
    }
    assert records[3]["status"] == "NO_EXIT" and records[3]["exit"] is None
    assert records[4]["status"] == "ABSENT" and records[4]["entry"] is None


def test_payload_hides_raw_biometric_and_admin_only_fields(client, db_session):
    teacher = _set_docente(client, db_session, ci="ATT-HIDE-1")
    _record(db_session, _designation(db_session, teacher.ci), date(2026, 3, 2), "ABSENT", hours=0)
    _practice_log(db_session, _designation(db_session, teacher.ci, kind="practice"), date(2026, 3, 3), "absent")
    db_session.commit()

    response = client.get(URL, params={"month": 3, "year": 2026})

    assert "internal explanation" not in response.text
    assert "admin note" not in response.text
    for record in response.json()["theory"]["records"]:
        assert not {"observation", "biometric_record_id", "id", "teacher_ci"} & set(record)
    for record in response.json()["practice"]["records"]:
        assert not {"observation", "registered_by", "id", "teacher_ci"} & set(record)


# ── processed vs no classes ───────────────────────────────────────────────────

def test_processed_is_decided_per_teacher_and_per_section(client, db_session):
    teacher = _set_docente(client, db_session, ci="ATT-PROC-1")
    other = _other_teacher(db_session, "OTHER-DOC-3")
    _record(db_session, _designation(db_session, other.ci), date(2026, 3, 2), "ATTENDED")
    _practice_log(db_session, _designation(db_session, other.ci, kind="practice"), date(2026, 3, 3), "attended")
    _record(db_session, _designation(db_session, teacher.ci), date(2026, 4, 2), "ATTENDED", month=4)
    db_session.commit()

    other_teacher_only = client.get(URL, params={"month": 3, "year": 2026}).json()
    theory_only = client.get(URL, params={"month": 4, "year": 2026}).json()
    never_processed = client.get(URL, params={"month": 7, "year": 2026}).json()

    assert other_teacher_only["processed"] is False
    assert other_teacher_only["theory"]["processed"] is False
    assert other_teacher_only["practice"]["processed"] is False
    assert other_teacher_only["theory"]["records"] == []
    assert theory_only["processed"] is True
    assert theory_only["theory"]["processed"] is True
    assert theory_only["practice"]["processed"] is False
    assert never_processed["processed"] is False
    assert never_processed["theory"]["summary"]["scheduled"] == 0


# ── Provisional flag ──────────────────────────────────────────────────────────

def test_provisional_until_the_payroll_is_published_for_the_teacher(client, db_session):
    teacher = _set_docente(client, db_session, ci="ATT-PROV-1")
    _record(db_session, _designation(db_session, teacher.ci), date(2026, 3, 2), "ATTENDED")
    _record(db_session, _designation(db_session, teacher.ci), date(2026, 4, 2), "ATTENDED", month=4)
    _record(db_session, _designation(db_session, teacher.ci), date(2026, 5, 2), "ATTENDED", month=5)
    _record(db_session, _designation(db_session, teacher.ci), date(2026, 6, 2), "ATTENDED", month=6)
    _publish(db_session, teacher.ci, 3, 2026)
    _publish(db_session, teacher.ci, 4, 2026, status="draft")
    _publish(db_session, "SOMEONE-ELSE", 5, 2026)
    db_session.commit()

    flags = {
        month: client.get(URL, params={"month": month, "year": 2026}).json()["provisional"]
        for month in (3, 4, 5, 6)
    }

    assert flags == {3: False, 4: True, 5: True, 6: True}


def test_provisional_follows_the_planilla_type_of_each_section(client, db_session):
    teacher = _set_docente(client, db_session, ci="ATT-PROV-2")
    _record(db_session, _designation(db_session, teacher.ci), date(2026, 3, 2), "ATTENDED")
    _practice_log(db_session, _designation(db_session, teacher.ci, kind="practice"), date(2026, 3, 3), "attended")
    _publish(db_session, teacher.ci, 3, 2026, planilla_type="regular")
    db_session.commit()

    body = client.get(URL, params={"month": 3, "year": 2026}).json()

    assert body["theory"]["provisional"] is False
    assert body["practice"]["provisional"] is True
    assert body["provisional"] is True


# ── Practice section ──────────────────────────────────────────────────────────

def test_practice_records_and_summary(client, db_session):
    teacher = _set_docente(client, db_session, ci="ATT-PRAC-1")
    desig = _designation(db_session, teacher.ci, subject="Internado", group="G-1", kind="practice")
    _practice_log(db_session, desig, date(2026, 2, 23), "attended", hours=3)
    _practice_log(db_session, desig, date(2026, 3, 2), "late", hours=3)
    _practice_log(db_session, desig, date(2026, 3, 3), "justified", hours=2)
    _practice_log(db_session, desig, date(2026, 3, 4), "absent", hours=3)
    _practice_log(db_session, desig, date(2026, 3, 20), "attended", hours=1)
    _practice_log(db_session, desig, date(2026, 3, 21), "attended", hours=9)  # next corte
    _practice_log(db_session, desig, date(2026, 2, 20), "attended", hours=9)  # previous corte
    db_session.commit()

    body = client.get(URL, params={"month": 3, "year": 2026}).json()

    assert body["corte_start"] == "2026-02-21"
    assert body["corte_end"] == "2026-03-20"
    assert body["practice"]["summary"] == {
        "scheduled": 5, "attended": 2, "late": 1, "justified": 1, "absent": 0, "unregistered": 1,
        "paid_hours": 9,
    }
    assert body["practice"]["records"][0] == {
        "date": "2026-02-23", "start": "14:00", "end": "16:15",
        "actual_start": "14:00", "actual_end": "16:15",
        "subject": "Internado", "group": "G-1", "semester": "I",
        "status": "ATTENDED", "hours": 3,
    }
    assert [r["status"] for r in body["practice"]["records"]] == [
        "ATTENDED", "LATE", "JUSTIFIED", "UNREGISTERED", "ATTENDED",
    ]
    assert body["practice"]["paid_without_attendance_discount"] is False
    assert body["practice"]["records"][3]["actual_start"] is None


def test_practice_window_follows_the_published_cutoff(client, db_session):
    teacher = _set_docente(client, db_session, ci="ATT-PRAC-2")
    desig = _designation(db_session, teacher.ci, kind="practice")
    _practice_log(db_session, desig, date(2026, 3, 2), "attended")   # before the exceptional cutoff
    _practice_log(db_session, desig, date(2026, 3, 5), "attended")
    _publish(db_session, teacher.ci, 3, 2026, planilla_type="practice", start="2026-03-02", end="2026-03-20")
    db_session.commit()

    body = client.get(URL, params={"month": 3, "year": 2026}).json()

    assert (body["corte_start"], body["corte_end"]) == ("2026-03-02", "2026-03-20")
    assert body["practice"]["summary"]["scheduled"] == 2
    assert body["practice"]["provisional"] is False


# ── Month selector and defaults ───────────────────────────────────────────────

def test_months_selector_lists_months_with_attendance_or_payroll(client, db_session):
    teacher = _set_docente(client, db_session, ci="ATT-MONTHS-1")
    desig = _designation(db_session, teacher.ci)
    _record(db_session, desig, date(2026, 3, 2), "ATTENDED")
    _record(db_session, desig, date(2026, 12, 22), "ATTENDED", month=1, year=2027)
    _practice_log(db_session, _designation(db_session, teacher.ci, kind="practice"), date(2026, 4, 25), "attended")
    _publish(db_session, teacher.ci, 2, 2026, start="2026-01-21", end="2026-02-20")
    db_session.commit()

    body = client.get(URL, params={"month": 3, "year": 2026}).json()

    by_key = {(m["year"], m["month"]): m for m in body["months"]}
    assert {(2027, 1), (2026, 5), (2026, 3), (2026, 2)} <= set(by_key)
    keys = [(m["year"], m["month"]) for m in body["months"]]
    assert keys == sorted(keys, reverse=True)
    assert by_key[(2026, 2)]["provisional"] is False
    assert by_key[(2026, 3)]["provisional"] is True
    assert by_key[(2026, 3)]["month_name"] == "Marzo"


def test_past_month_without_own_data_is_not_labelled_provisional(client, db_session):
    teacher = _set_docente(client, db_session, ci="ATT-MONTHS-2")
    other = _other_teacher(db_session, ci="OTHER-MONTHS-2")
    _practice_log(db_session, _designation(db_session, teacher.ci, kind="practice"), date(2026, 3, 3), "attended")
    _publish(db_session, other.ci, 2, 2026, start="2026-01-21", end="2026-02-20")
    db_session.commit()

    body = client.get(URL, params={"month": 2, "year": 2026}).json()

    by_key = {(m["year"], m["month"]): m for m in body["months"]}
    assert by_key[(2026, 2)]["provisional"] is False
    assert by_key[(2026, 3)]["provisional"] is True
    current = next(m for m in body["months"] if m["is_current"])
    assert current["provisional"] is True


def test_default_month_is_the_latest_month_with_data(client, db_session):
    teacher = _set_docente(client, db_session, ci="ATT-DEFAULT-1")
    desig = _designation(db_session, teacher.ci)
    _record(db_session, desig, date(2020, 3, 2), "ATTENDED", year=2020)
    _record(db_session, desig, date(2020, 4, 2), "LATE", month=4, year=2020, late=3)
    db_session.commit()

    body = client.get(URL).json()

    assert (body["month"], body["year"]) == (4, 2020)
    assert body["theory"]["summary"]["late"] == 1


def test_default_month_without_any_data_is_the_current_billing_month(client, db_session):
    _set_docente(client, db_session, ci="ATT-DEFAULT-2")
    db_session.commit()

    response = client.get(URL)

    assert response.status_code == 200
    body = response.json()
    assert body["processed"] is False
    today = date.today()
    expected = (today.month % 12 + 1, today.year + (today.month == 12)) if today.day >= 21 else (today.month, today.year)
    assert (body["month"], body["year"]) == expected
    assert any(m["is_current"] and (m["month"], m["year"]) == expected for m in body["months"])


# ── Validation ────────────────────────────────────────────────────────────────

@pytest.mark.parametrize(
    "params",
    [
        {"month": 0, "year": 2026},
        {"month": 13, "year": 2026},
        {"month": 3, "year": 1999},
        {"month": "marzo", "year": 2026},
        {"month": 3},
        {"year": 2026},
    ],
)
def test_invalid_month_or_year_is_422(client, db_session, params):
    _set_docente(client, db_session, ci="ATT-422-1")
    db_session.commit()

    assert client.get(URL, params=params).status_code == 422


def test_payroll_published_under_a_previous_ci_still_closes_the_month(client, db_session):
    from app.models.teacher_ci_alias import TeacherCiAlias

    teacher = _set_docente(client, db_session, ci="ATT-ALIAS-NEW")
    db_session.add(TeacherCiAlias(previous_ci="ATT-ALIAS-OLD", teacher_ci=teacher.ci,
                                  changed_at=datetime(2030, 1, 1)))
    _record(db_session, _designation(db_session, teacher.ci), date(2026, 3, 2), "ATTENDED")
    _publish(db_session, "ATT-ALIAS-OLD", 3, 2026)
    db_session.commit()

    body = client.get(URL, params={"month": 3, "year": 2026}).json()

    assert body["provisional"] is False
    assert body["theory"]["provisional"] is False


# ── Provisional only for sections the teacher has ─────────────────────────────

def test_section_without_own_classes_is_not_provisional_once_the_teacher_payroll_is_published(client, db_session):
    teacher = _set_docente(client, db_session, ci="ATT-PROV-3")
    other = _other_teacher(db_session, "OTHER-DOC-4")
    _record(db_session, _designation(db_session, teacher.ci), date(2026, 3, 2), "ATTENDED")
    _practice_log(db_session, _designation(db_session, other.ci, kind="practice"), date(2026, 3, 3), "attended")
    _publish(db_session, teacher.ci, 3, 2026, planilla_type="regular")
    db_session.commit()

    body = client.get(URL, params={"month": 3, "year": 2026}).json()

    assert body["provisional"] is False
    assert body["theory"]["provisional"] is False
    assert body["practice"]["records"] == []
    assert body["practice"]["provisional"] is False


def test_section_the_teacher_has_is_provisional_while_its_own_payroll_is_not_published(client, db_session):
    teacher = _set_docente(client, db_session, ci="ATT-PROV-4")
    _record(db_session, _designation(db_session, teacher.ci), date(2026, 3, 2), "ATTENDED")
    _practice_log(db_session, _designation(db_session, teacher.ci, kind="practice"), date(2026, 3, 3), "attended")
    _publish(db_session, teacher.ci, 3, 2026, planilla_type="practice")
    db_session.commit()

    body = client.get(URL, params={"month": 3, "year": 2026}).json()

    assert body["theory"]["provisional"] is True
    assert body["practice"]["provisional"] is False
    assert body["provisional"] is True


# ── Practice rows nobody has marked ───────────────────────────────────────────

def test_unmarked_practice_rows_are_unregistered_while_the_month_is_open(client, db_session):
    teacher = _set_docente(client, db_session, ci="ATT-UNREG-1")
    desig = _designation(db_session, teacher.ci, kind="practice")
    _practice_log(db_session, desig, date(2026, 3, 2), "absent", hours=3)
    _practice_log(db_session, desig, date(2026, 3, 3), "absent", hours=3)
    _practice_log(db_session, desig, date(2026, 3, 4), "attended", hours=2)
    _practice_log(db_session, desig, date(2026, 3, 5), "justified", hours=1)
    db_session.commit()

    practice = client.get(URL, params={"month": 3, "year": 2026}).json()["practice"]

    assert [r["status"] for r in practice["records"]] == [
        "UNREGISTERED", "UNREGISTERED", "ATTENDED", "JUSTIFIED",
    ]
    assert practice["summary"] == {
        "scheduled": 4, "attended": 1, "late": 0, "justified": 1, "absent": 0, "unregistered": 2,
        "paid_hours": 3,
    }
    assert practice["provisional"] is True
    assert practice["paid_without_attendance_discount"] is False


def test_practice_paid_in_full_shows_unmarked_rows_as_unregistered_and_the_snapshot_hours(client, db_session):
    teacher = _set_docente(client, db_session, ci="ATT-UNREG-2")
    desig = _designation(db_session, teacher.ci, kind="practice")
    _practice_log(db_session, desig, date(2026, 3, 2), "absent", hours=3)
    _practice_log(db_session, desig, date(2026, 3, 3), "absent", hours=3)
    _practice_log(db_session, desig, date(2026, 3, 4), "attended", hours=2)
    _publish(db_session, teacher.ci, 3, 2026, planilla_type="practice", discount_mode="full", hours=59)
    db_session.commit()

    body = client.get(URL, params={"month": 3, "year": 2026}).json()
    practice = body["practice"]

    assert [r["status"] for r in practice["records"]] == ["UNREGISTERED", "UNREGISTERED", "ATTENDED"]
    assert practice["summary"]["absent"] == 0
    assert practice["summary"]["unregistered"] == 2
    assert practice["summary"]["attended"] == 1
    assert practice["summary"]["paid_hours"] == 59
    assert practice["paid_without_attendance_discount"] is True
    assert practice["provisional"] is False
    assert body["provisional"] is False


def test_practice_paid_with_attendance_discount_keeps_real_absences(client, db_session):
    teacher = _set_docente(client, db_session, ci="ATT-UNREG-3")
    desig = _designation(db_session, teacher.ci, kind="practice")
    _practice_log(db_session, desig, date(2026, 3, 2), "absent", hours=3)
    _practice_log(db_session, desig, date(2026, 3, 4), "attended", hours=2)
    _publish(db_session, teacher.ci, 3, 2026, planilla_type="practice", discount_mode="attendance", hours=2)
    db_session.commit()

    practice = client.get(URL, params={"month": 3, "year": 2026}).json()["practice"]

    assert [r["status"] for r in practice["records"]] == ["ABSENT", "ATTENDED"]
    assert practice["summary"]["absent"] == 1
    assert practice["summary"]["unregistered"] == 0
    assert practice["summary"]["paid_hours"] == 2
    assert practice["paid_without_attendance_discount"] is False


def test_practice_published_without_a_known_discount_mode_never_accuses_an_absence(client, db_session):
    teacher = _set_docente(client, db_session, ci="ATT-UNREG-4")
    _practice_log(db_session, _designation(db_session, teacher.ci, kind="practice"), date(2026, 3, 2), "absent")
    _publish(db_session, teacher.ci, 3, 2026, planilla_type="practice")
    db_session.commit()

    practice = client.get(URL, params={"month": 3, "year": 2026}).json()["practice"]

    assert [r["status"] for r in practice["records"]] == ["UNREGISTERED"]
    assert practice["paid_without_attendance_discount"] is False
