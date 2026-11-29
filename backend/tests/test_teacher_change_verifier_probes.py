from __future__ import annotations

from datetime import date, time

import pytest
import sqlalchemy as sa

from app.database import Base
from app.models.academic_management import AcademicSchedulePublishedAssignment
from app.models.attendance import AttendanceRecord
from app.models.designation import Designation
from app.models.planilla import PlanillaOutput
from app.services import designation_change_service
from app.services.payroll_schedule_source_service import payroll_schedule_sources
from tests.test_teacher_change_published import (  # noqa: F401
    BASE, PERIOD, URL, Scenario, _active_period, _available, _designation, _rows,
)


def _wednesday_block(s, start="08:00", end="09:00", activity="theory"):
    _available(s.client, "PUB-T1", "wednesday")
    _available(s.client, "PUB-T2", "wednesday")
    b = s.block
    resp = s.client.post(f"{BASE}/schedule-drafts/{s.draft['id']}/blocks", json={
        "offering_id": b["offering_id"], "group_id": b["group_id"], "classroom_id": b["classroom_id"],
        "activity_type": activity, "weekday": "wednesday", "start_time": start, "end_time": end,
    })
    assert resp.status_code == 201, resp.text
    a = s.client.post(f"{BASE}/schedule-drafts/{s.draft['id']}/blocks/{resp.json()['id']}/assignments",
                      json={"teacher_ci": "PUB-T1", "effective_from": "2027-01-01", "effective_to": None})
    assert a.status_code == 201, a.text
    if activity == "theory":
        s.designation.weekly_hours = 2
        s.designation.monthly_hours = 8
        s.designation.schedule_json = [
            {"dia": "lunes", "hora_inicio": "08:00", "hora_fin": "09:00", "horas_academicas": 1},
            {"dia": "miercoles", "hora_inicio": "08:00", "hora_fin": "09:00", "horas_academicas": 1}]
        s.db.flush()


def _dump(db, skip=()):
    db.expire_all()
    out = {}
    conn = db.connection()
    for table in Base.metadata.sorted_tables:
        if table.name in skip:
            continue
        rows = conn.execute(sa.select(table).order_by(*table.primary_key.columns)).all()
        out[table.name] = [tuple(r) for r in rows]
    return out


def _sources(db, month, kind="theory"):
    start = date(2027, month, 1)
    end = date(2027, month + 1, 1) - __import__("datetime").timedelta(days=1)
    return payroll_schedule_sources(db, academic_period=PERIOD, period_start=start, period_end=end,
                                    activity_kind=kind)


def _by_teacher(rows):
    out = {}
    for r in rows:
        if r.payable_hours:
            out[r.teacher_ci] = out.get(r.teacher_ci, 0) + r.payable_hours
    return out


def _paid_dates(sources):
    return sorted((slot.date, slot.scheduled_start, src.teacher_ci) for src in sources for slot in src.payable_slots)


def test_probe_midweek_change_two_weekdays_no_gap_no_double(client, db_session):
    s = Scenario(client, db_session, extra=_wednesday_block)
    before = _paid_dates(_sources(db_session, 3))
    assert len(before) == 10 and {t for *_, t in before} == {"PUB-T1"}
    assert _by_teacher(_rows(db_session)) == {"PUB-T1": 10}
    r = s.apply(effective_from="2027-03-17")
    assert r.status_code == 201, r.text
    assert len(r.json()["reassigned_assignment_ids"]) == 2
    after = _paid_dates(_sources(db_session, 3))
    assert [(d, st) for d, st, _ in after] == [(d, st) for d, st, _ in before]  # same slots, none lost/duplicated
    assert all(t == "PUB-T1" for d, _, t in after if d <= date(2027, 3, 16))
    assert all(t == "PUB-T2" for d, _, t in after if d >= date(2027, 3, 17))
    assert _by_teacher(_rows(db_session)) == {"PUB-T1": 5, "PUB-T2": 5}
    assert _by_teacher(_rows(db_session, month=4)) == {"PUB-T2": 8}
    assert _by_teacher(_rows(db_session, month=2)) == {"PUB-T1": 8}


@pytest.mark.parametrize("orig_to,des_end", [(None, None), (date(2027, 6, 30), date(2027, 6, 30))])
def test_probe_undo_restores_every_table_exactly(client, db_session, orig_to, des_end):
    s = Scenario(client, db_session, extra=_wednesday_block)
    db_session.query(AcademicSchedulePublishedAssignment).update({"effective_to": orig_to})
    s.designation.contract_end_date = des_end
    db_session.add(AttendanceRecord(
        teacher_ci="PUB-T1", published_schedule_assignment_id=s.assignment.id, date=date(2027, 3, 8),
        scheduled_start=time(8, 0), scheduled_end=time(9, 0), actual_entry=time(8, 0), actual_exit=time(9, 0),
        status="ATTENDED", academic_hours=1, month=3, year=2027,
    ))
    db_session.flush()
    skip = ("teacher_changes", "activity_logs")
    before = _dump(db_session, skip)
    pay_before = [(r.teacher_ci, r.payable_hours) for r in _rows(db_session)]
    r = s.apply(effective_from="2027-03-17", scope="teacher", designation_id=None, outgoing_teacher_ci="PUB-T1")
    assert r.status_code == 201, r.text
    assert _dump(db_session, skip) != before
    u = client.post(f"{URL}/{r.json()['change_id']}/undo")
    assert u.status_code == 200, u.text
    after = _dump(db_session, skip)
    diffs = {k: (before[k], after[k]) for k in before if before[k] != after[k]}
    assert diffs == {}
    assert [(r.teacher_ci, r.payable_hours) for r in _rows(db_session)] == pay_before


def test_probe_refused_undo_leaves_database_identical(client, db_session):
    s = Scenario(client, db_session)
    r = s.apply()
    assert r.status_code == 201, r.text
    created = r.json()["reassigned_assignment_ids"][0]
    db_session.add(PlanillaOutput(month=4, year=2027, file_path="x", total_teachers=1, total_hours=1,
                                  total_payment=1, status="approved"))
    db_session.add(AttendanceRecord(
        teacher_ci="PUB-T2", published_schedule_assignment_id=created, date=date(2027, 3, 22),
        scheduled_start=time(8, 0), scheduled_end=time(9, 0), actual_entry=None, actual_exit=None,
        status="ABSENT", academic_hours=1, month=3, year=2027,
    ))
    db_session.flush()
    before = _dump(db_session)
    u = client.post(f"{URL}/{r.json()['change_id']}/undo")
    assert u.status_code == 409, u.text
    body = u.json()["detail"]
    assert set(body) == {"message", "blockers"}
    assert {b["code"] for b in body["blockers"]} == {"payroll_approved", "incoming_attendance"}
    assert _dump(db_session) == before
    listed = client.get(URL, params={"academic_period": PERIOD}).json()[0]
    assert listed["can_undo"] is False and listed["undo_blocked_reason"]


def test_probe_concurrent_attendance_during_undo_is_409_and_rolls_back(client, db_session, monkeypatch):
    if db_session.bind.dialect.name != "postgresql":
        pytest.skip("RESTRICT enforcement probe runs on PostgreSQL")
    s = Scenario(client, db_session)
    r = s.apply()
    created = r.json()["reassigned_assignment_ids"][0]
    db_session.add(AttendanceRecord(
        teacher_ci="PUB-T2", published_schedule_assignment_id=created, date=date(2027, 3, 22),
        scheduled_start=time(8, 0), scheduled_end=time(9, 0), actual_entry=time(8, 0), actual_exit=time(9, 0),
        status="ATTENDED", academic_hours=1, month=3, year=2027,
    ))
    db_session.commit()
    before = _dump(db_session, ("activity_logs",))
    monkeypatch.setattr(designation_change_service, "_undo_blockers", lambda db, change: [])
    u = client.post(f"{URL}/{r.json()['change_id']}/undo")
    assert u.status_code in (409, 500)
    assert _dump(db_session, ("activity_logs",)) == before


def test_probe_note_boundary(client, db_session):
    s = Scenario(client, db_session)
    assert s.apply(reason="otro", note="x" * 500).status_code == 201


def test_probe_practice_published_block_split(client, db_session):
    from tests.test_academic_schedule_publication import _post

    def extra(s):
        _available(client, "PUB-T1", "wednesday")
        _available(client, "PUB-T2", "wednesday")
        subject = _post(client, "/subjects", {"code": "PRC-101", "name": "Practice Subject"})
        offering = _post(client, "/offerings", {
            "subject_id": subject["id"], "program_id": s.program["id"], "academic_period": PERIOD, "semester": 1,
            "theory_hours": 10, "practice_hours": 10})
        block = _post(client, f"/schedule-drafts/{s.draft['id']}/blocks", {
            "offering_id": offering["id"], "group_id": s.block["group_id"], "classroom_id": s.block["classroom_id"],
            "activity_type": "practice", "weekday": "wednesday", "start_time": "08:00", "end_time": "09:00"})
        a = client.post(f"{BASE}/schedule-drafts/{s.draft['id']}/blocks/{block['id']}/assignments",
                        json={"teacher_ci": "PUB-T1", "effective_from": "2027-01-01", "effective_to": None})
        assert a.status_code == 201, a.text
        _designation(db_session, subject="Practice Subject", group_code="A", designation_type="practice",
                     schedule_json=[{"dia": "miercoles", "hora_inicio": "08:00", "hora_fin": "09:00",
                                     "horas_academicas": 1}])

    s = Scenario(client, db_session, extra=extra)
    practice = db_session.query(Designation).filter(Designation.designation_type == "practice").one()
    before = _paid_dates(_sources(db_session, 3, "practice"))
    assert len(before) == 5
    r = client.post(f"{URL}/apply", json=s.body(designation_id=practice.id, effective_from="2027-03-17"))
    assert r.status_code == 201, r.text
    assert len(r.json()["reassigned_assignment_ids"]) == 1
    after = _paid_dates(_sources(db_session, 3, "practice"))
    assert [(d, t) for d, _, t in after] == [
        (date(2027, 3, 3), "PUB-T1"), (date(2027, 3, 10), "PUB-T1"), (date(2027, 3, 17), "PUB-T2"),
        (date(2027, 3, 24), "PUB-T2"), (date(2027, 3, 31), "PUB-T2")]
    assert {t for *_, t in _paid_dates(_sources(db_session, 3))} == {"PUB-T1"}
    u = client.post(f"{URL}/{r.json()['change_id']}/undo")
    assert u.status_code == 200, u.text
    assert _paid_dates(_sources(db_session, 3, "practice")) == before
