from __future__ import annotations

from datetime import date, time

import pytest

from app.models.academic_management import AcademicSchedulePublishedAssignment
from app.models.activity_log import ActivityLog
from app.models.attendance import AttendanceRecord
from app.models.designation import Designation
from app.models.teacher import Teacher
from app.models.teacher_change import TeacherChange
from app.services.planilla_generator import PlanillaGenerator
from tests.test_academic_schedule_publication import BASE, _assign, _post, _preview, _publish, _seed
from tests.test_publication_payroll_simulation import _rates

URL = f"{BASE}/designation-changes"
PERIOD = "I/2027"


def _available(client, teacher_ci, weekday="monday"):
    response = client.post(f"{BASE}/availability", json={
        "teacher_ci": teacher_ci, "academic_period": PERIOD, "weekday": weekday,
        "start_time": "07:00", "end_time": "12:00",
    })
    assert response.status_code == 201, response.text


def _extra_block(client, db, draft, program, code, *, teacher_ci, weekday="monday", start="08:00", end="09:00"):
    """Another subject/group/room in the same draft, assigned (open ended) to ``teacher_ci``."""
    subject = _post(client, "/subjects", {"code": f"{code}-101", "name": f"Subject {code}"})
    offering = _post(client, "/offerings", {
        "subject_id": subject["id"], "program_id": program["id"], "academic_period": PERIOD, "semester": 1,
        "theory_hours": 10, "practice_hours": 10,
    })
    group = _post(client, "/groups", {
        "program_id": program["id"], "academic_period": PERIOD, "semester": 1,
        "shift": "Morning", "code": code, "expected_size": 20,
    })
    room = _post(client, "/classrooms", {
        "code": f"R-{code}", "name": f"Room {code}", "campus": "Central", "capacity": 30,
        "classroom_type": "classroom", "resources": [],
    })
    block = _post(client, f"/schedule-drafts/{draft['id']}/blocks", {
        "offering_id": offering["id"], "group_id": group["id"], "classroom_id": room["id"],
        "activity_type": "theory", "weekday": weekday, "start_time": start, "end_time": end,
    })
    assigned = client.post(
        f"{BASE}/schedule-drafts/{draft['id']}/blocks/{block['id']}/assignments",
        json={"teacher_ci": teacher_ci, "effective_from": "2027-01-01", "effective_to": None},
    )
    assert assigned.status_code == 201, assigned.text
    return block


def _designation(db, teacher_ci="PUB-T1", **overrides):
    values = dict(
        teacher_ci=teacher_ci, subject="Publication Subject", semester="1", group_code="A",
        academic_period=PERIOD, designation_type="regular", weekly_hours=1, monthly_hours=4,
        schedule_json=[{"dia": "lunes", "hora_inicio": "08:00", "hora_fin": "09:00", "horas_academicas": 1}],
        contract_start_date=date(2027, 1, 1), contract_end_date=date(2027, 6, 30),
    )
    values.update(overrides)
    item = Designation(**values)
    db.add(item)
    db.flush()
    return item


class Scenario:
    def __init__(self, client, db, *, t2_available=True, extra=None, publish=True):
        _rates(db)
        self.client, self.db = client, db
        (self.program, _subject, _offering, _group, _room, self.draft, self.block, _t1) = _seed(client, db)
        _assign(client, self.draft["id"], self.block["id"])
        db.add(Teacher(ci="PUB-T2", full_name="Replacement Teacher"))
        db.flush()
        if t2_available:
            _available(client, "PUB-T2")
        self.designation = _designation(db)
        if extra:
            extra(self)
        if publish:
            preview = _preview(client, self.draft["id"])
            assert preview["can_publish"] is True, preview
            response = _publish(client, self.draft["id"], preview)
            assert response.status_code == 201, response.text
            self.publication = response.json()
            self.assignment = self.assignments_of(self.block_of("Publication Subject"))[0]

    def block_of(self, subject_name):
        from app.models.academic_management import AcademicSchedulePublishedBlock
        return self.db.query(AcademicSchedulePublishedBlock).filter(
            AcademicSchedulePublishedBlock.subject_name == subject_name
        ).order_by(AcademicSchedulePublishedBlock.id.desc()).first()

    def assignments_of(self, block):
        self.db.expire_all()
        return self.db.query(AcademicSchedulePublishedAssignment).filter(
            AcademicSchedulePublishedAssignment.publication_block_id == block.id
        ).order_by(AcademicSchedulePublishedAssignment.effective_from, AcademicSchedulePublishedAssignment.id).all()

    def body(self, **extra):
        body = {
            "academic_period": PERIOD, "effective_from": "2027-03-15", "incoming_teacher_ci": "PUB-T2",
            "reason": "reasignacion", "scope": "designation", "designation_id": self.designation.id,
        }
        body.update(extra)
        return body

    def state(self):
        self.db.expire_all()
        return (
            sorted((a.id, a.teacher_ci, a.effective_from, a.effective_to)
                   for a in self.db.query(AcademicSchedulePublishedAssignment)),
            sorted((d.id, d.teacher_ci, d.contract_start_date, d.contract_end_date)
                   for d in self.db.query(Designation)),
            self.db.query(TeacherChange).count(),
            self.db.query(ActivityLog).count(),
        )

    def preview(self, **extra):
        response = self.client.post(f"{URL}/preview", json=self.body(**extra))
        assert response.status_code == 200, response.text
        return response.json()

    def apply(self, **extra):
        return self.client.post(f"{URL}/apply", json=self.body(**extra))

    def assert_refused(self, code, **extra):
        before = self.state()
        preview = self.preview(**extra)
        assert preview["can_apply"] is False
        applied = self.apply(**extra)
        assert applied.status_code == 409, applied.text
        assert code in [item["code"] for item in preview["blockers"]]
        assert code in [item["code"] for item in applied.json()["detail"]["blockers"]]
        assert self.state() == before
        return next(item for item in preview["blockers"] if item["code"] == code)


def _rows(db, month=3, year=2027):
    return PlanillaGenerator()._build_planilla_data(db, month=month, year=year, discount_mode="full")[0]


@pytest.fixture(autouse=True)
def _active_period(monkeypatch):
    monkeypatch.setattr("app.services.app_settings_service.get_active_academic_period", lambda _db: PERIOD)


def test_one_step_change_cuts_the_published_assignment_and_splits_payroll(client, db_session):
    s = Scenario(client, db_session)
    old = s.assignment
    old_source = old.source_assignment_id
    assert [(row.teacher_ci, row.payable_hours) for row in _rows(db_session)] == [("PUB-T1", 5)]
    db_session.add(AttendanceRecord(
        teacher_ci="PUB-T1", published_schedule_assignment_id=old.id, date=date(2027, 3, 8),
        scheduled_start=time(8, 0), scheduled_end=time(9, 0), actual_entry=time(8, 0), actual_exit=time(9, 0),
        status="ATTENDED", academic_hours=1, month=3, year=2027,
    ))
    db_session.flush()

    preview = s.preview()
    assert preview["can_apply"] is True
    assert preview["blockers"] == [] and preview["warnings"] == []
    assert preview["published_blocks"] == [{
        "published_assignment_id": old.id, "publication_id": s.publication["id"],
        "designation_id": s.designation.id, "weekday": "monday", "start_time": "08:00:00",
        "end_time": "09:00:00", "subject": "Publication Subject", "group_code": "A", "semester": "1",
        "classroom_code": "PUB-A", "activity_type": "theory",
    }]
    assert preview["incoming_load"] == {"hours_before": 0, "hours_after": 1, "threshold": 40}
    assert [(t["teacher_ci"], t["hours_before"], t["hours_after"]) for t in preview["impact"]["teachers"]] == [
        ("PUB-T1", 5, 2), ("PUB-T2", 0, 3),
    ]
    # Preview writes nothing.
    assert [(a.teacher_ci, a.effective_to) for a in s.assignments_of(s.block_of("Publication Subject"))] == [
        ("PUB-T1", None)]
    assert db_session.query(TeacherChange).count() == 0

    applied = s.apply()
    assert applied.status_code == 201, applied.text
    result = applied.json()
    rows = s.assignments_of(s.block_of("Publication Subject"))
    assert [(a.teacher_ci, a.teacher_name, a.effective_from, a.effective_to) for a in rows] == [
        ("PUB-T1", "Publication Teacher", date(2027, 1, 1), date(2027, 3, 14)),
        ("PUB-T2", "Replacement Teacher", date(2027, 3, 15), None),
    ]
    assert rows[0].id == old.id and rows[0].source_assignment_id == old_source
    assert result["reassigned_assignment_ids"] == [rows[1].id]
    assert rows[1].source_assignment_id < 0
    assert len({a.source_assignment_id for a in rows}) == 2
    assert result["ended_designation_ids"] == [s.designation.id]
    assert [(d.teacher_ci, d.contract_start_date, d.contract_end_date) for d in
            db_session.query(Designation).order_by(Designation.id)] == [
        ("PUB-T1", date(2027, 1, 1), date(2027, 3, 14)), ("PUB-T2", date(2027, 3, 15), date(2027, 6, 30)),
    ]

    # Payroll reads the published rows: March splits 2 + 3 mondays and nothing else changed.
    assert [(row.teacher_ci, row.base_monthly_hours, row.payable_hours) for row in _rows(db_session)] == [
        ("PUB-T1", 2, 2), ("PUB-T2", 3, 3),
    ]
    # Attendance before the change stays on the outgoing row.
    record = db_session.query(AttendanceRecord).one()
    assert (record.teacher_ci, record.published_schedule_assignment_id) == ("PUB-T1", old.id)

    row = db_session.get(TeacherChange, result["change_id"])
    assert row.ended_assignments == [{"id": old.id, "effective_to": None}]
    assert row.created_assignment_ids == [rows[1].id]
    history = client.get(URL, params={"academic_period": PERIOD}).json()
    assert [(item["id"], item["designation_count"], item["block_count"]) for item in history] == [
        (result["change_id"], 1, 1)]
    log = db_session.query(ActivityLog).filter(ActivityLog.action == "teacher_change_designation").one()
    assert log.details["reassigned_assignment_ids"] == [rows[1].id]


def test_the_incoming_row_keeps_the_original_effective_to(client, db_session):
    s = Scenario(client, db_session)
    s.assignment.effective_to = date(2027, 6, 30)
    db_session.flush()
    assert s.apply().status_code == 201
    rows = s.assignments_of(s.block_of("Publication Subject"))
    assert [(a.teacher_ci, a.effective_from, a.effective_to) for a in rows] == [
        ("PUB-T1", date(2027, 1, 1), date(2027, 3, 14)), ("PUB-T2", date(2027, 3, 15), date(2027, 6, 30)),
    ]
    change = db_session.query(TeacherChange).one()
    assert change.ended_assignments == [{"id": s.assignment.id, "effective_to": "2027-06-30"}]


def test_an_earlier_change_on_an_already_cut_row_gets_a_distinct_source_assignment_id(client, db_session):
    s = Scenario(client, db_session)
    db_session.add(Teacher(ci="PUB-T3", full_name="Third Teacher"))
    db_session.flush()
    _available(client, "PUB-T3")
    assert s.apply(effective_from="2027-04-12").status_code == 201
    # Same original designation and published row, an earlier date and another incoming teacher.
    second = s.apply(effective_from="2027-03-01", incoming_teacher_ci="PUB-T3")
    assert second.status_code == 201, second.text
    rows = s.assignments_of(s.block_of("Publication Subject"))
    assert [(a.teacher_ci, a.effective_from, a.effective_to) for a in rows] == [
        ("PUB-T1", date(2027, 1, 1), date(2027, 2, 28)),
        ("PUB-T3", date(2027, 3, 1), date(2027, 4, 11)),
        ("PUB-T2", date(2027, 4, 12), None),
    ]
    assert len({a.source_assignment_id for a in rows}) == 3
    assert all(a.source_assignment_id < 0 for a in rows[1:])


def test_outgoing_attendance_on_the_published_row_after_the_change_blocks(client, db_session):
    s = Scenario(client, db_session)
    for day, status in ((date(2027, 3, 8), "ATTENDED"), (date(2027, 3, 22), "LATE"), (date(2027, 3, 29), "ABSENT")):
        db_session.add(AttendanceRecord(
            teacher_ci="PUB-T1", published_schedule_assignment_id=s.assignment.id, date=day,
            scheduled_start=time(8, 0), scheduled_end=time(9, 0),
            actual_entry=None if status == "ABSENT" else time(8, 0),
            actual_exit=None if status == "ABSENT" else time(9, 0),
            status=status, academic_hours=1, month=3, year=2027,
        ))
    db_session.flush()
    blocker = s.assert_refused("outgoing_attendance_after_change")
    assert blocker["dates"] == ["2027-03-22"]
    assert blocker["designation_id"] == s.designation.id


def test_only_blocks_of_the_changed_designations_are_reassigned(client, db_session):
    def extra(s):
        _available(client, "PUB-T1", "tuesday")
        s.other = _extra_block(client, db_session, s.draft, s.program, "OTH", teacher_ci="PUB-T1",
                               weekday="tuesday", start="08:00", end="09:00")

    s = Scenario(client, db_session, extra=extra)
    other_block = s.block_of("Subject OTH")
    preview = s.preview()
    assert [item["subject"] for item in preview["published_blocks"]] == ["Publication Subject"]
    assert preview["warnings"] == [{
        "code": "unmatched_published_block", "designation_id": None,
        "message": "Subject OTH (OTH): Publication Teacher da esta clase el martes de 08:00 a 09:00, pero no está "
                   "entre las designaciones que cambian; sigue a cargo de Publication Teacher.",
    }]
    assert preview["can_apply"] is True
    assert s.apply().status_code == 201
    assert [(a.teacher_ci, a.effective_to) for a in s.assignments_of(other_block)] == [("PUB-T1", None)]
    assert [a.teacher_ci for a in s.assignments_of(s.block_of("Publication Subject"))] == ["PUB-T1", "PUB-T2"]


def test_teacher_scope_reassigns_the_blocks_of_every_changed_designation(client, db_session):
    def extra(s):
        _available(client, "PUB-T1", "tuesday")
        _available(client, "PUB-T2", "tuesday")
        _extra_block(client, db_session, s.draft, s.program, "OTH", teacher_ci="PUB-T1",
                     weekday="tuesday", start="08:00", end="09:00")
        s.second = _designation(
            db_session, subject="Subject OTH", group_code="OTH", weekly_hours=1,
            schedule_json=[{"dia": "martes", "hora_inicio": "08:00", "hora_fin": "09:00", "horas_academicas": 1}],
        )

    s = Scenario(client, db_session, extra=extra)
    body = {"scope": "teacher", "outgoing_teacher_ci": "PUB-T1"}
    preview = client.post(f"{URL}/preview", json=s.body(designation_id=None, **body)).json()
    assert sorted(item["designation_id"] for item in preview["published_blocks"]) == sorted(
        [s.designation.id, s.second.id])
    assert preview["warnings"] == []
    assert preview["incoming_load"] == {"hours_before": 0, "hours_after": 2, "threshold": 40}
    applied = client.post(f"{URL}/apply", json=s.body(designation_id=None, **body))
    assert applied.status_code == 201, applied.text
    assert len(applied.json()["reassigned_assignment_ids"]) == 2
    assert client.get(URL, params={"academic_period": PERIOD}).json()[0]["block_count"] == 2


def test_designation_paid_from_a_publication_without_blocks_of_the_outgoing_teacher_warns(client, db_session):
    s = Scenario(client, db_session)
    db_session.add(Teacher(ci="PUB-T3", full_name="Third Teacher"))
    db_session.flush()
    foreign = _designation(db_session, "PUB-T3", schedule_json=[
        {"dia": "martes", "hora_inicio": "08:00", "hora_fin": "09:00", "horas_academicas": 1}])
    preview = s.preview(designation_id=foreign.id)
    assert preview["can_apply"] is True
    assert preview["published_blocks"] == []
    assert preview["warnings"] == [{
        "code": "published_schedule_source", "designation_id": foreign.id,
        "message": "Publication Subject (A) se paga según el horario publicado y Third Teacher no tiene clases "
                   "publicadas de esta materia desde la fecha del cambio, así que el cambio no modifica la planilla.",
    }]


def test_future_publication_blocks_and_names_it(client, db_session):
    s = Scenario(client, db_session)
    clone = client.post(f"{BASE}/schedule-publications/{s.publication['id']}/clone", json={"name": "Later"})
    assert clone.status_code == 201, clone.text
    later_preview = _preview(client, clone.json()["id"], effective="2027-04-01")
    assert later_preview["can_publish"] is True, later_preview
    later = _publish(client, clone.json()["id"], later_preview)
    assert later.status_code == 201, later.text

    blocker = s.assert_refused("future_publication")
    assert blocker["designation_id"] is None
    assert blocker["message"] == (
        "El horario publicado de Publication Program tiene una publicación vigente desde el 1 de abril de 2027, "
        "posterior a la fecha del cambio. Elegí una fecha desde esa publicación o publicá la corrección antes."
    )

    # From the date the later publication is in force, that one is the effective publication and is cut.
    first_block = s.assignment.block
    applied = s.apply(effective_from="2027-04-12")
    assert applied.status_code == 201, applied.text
    created = db_session.get(AcademicSchedulePublishedAssignment, applied.json()["reassigned_assignment_ids"][0])
    assert created.block.publication_id == later.json()["id"]
    assert created.block.publication_id != first_block.publication_id
    assert [(a.teacher_ci, a.effective_to) for a in s.assignments_of(first_block)] == [("PUB-T1", None)]


def test_assignment_starting_on_the_change_date_is_refused(client, db_session):
    s = Scenario(client, db_session)
    s.assignment.effective_from = date(2027, 3, 15)
    db_session.flush()
    blocker = s.assert_refused("before_assignment_start")
    assert blocker["designation_id"] == s.designation.id
    assert blocker["message"] == (
        "Publication Subject (A): Publication Teacher empieza en el horario publicado el 15 de marzo de 2027; "
        "el cambio debe ser posterior a esa fecha."
    )


def test_incoming_teacher_clash_blocks_and_names_the_clashing_class(client, db_session):
    def extra(s):
        _extra_block(client, db_session, s.draft, s.program, "CLS", teacher_ci="PUB-T2",
                     weekday="monday", start="08:30", end="09:30")

    s = Scenario(client, db_session, extra=extra)
    blocker = s.assert_refused("incoming_clash")
    assert blocker["designation_id"] == s.designation.id
    assert blocker["message"] == (
        "Publication Subject (A): Replacement Teacher ya da Subject CLS · CLS el lunes de 08:30 a 09:30, "
        "en un horario que se cruza con esta clase (08:00 a 09:00)."
    )


def test_adjacent_classes_of_the_incoming_teacher_do_not_clash(client, db_session):
    def extra(s):
        _extra_block(client, db_session, s.draft, s.program, "ADJ", teacher_ci="PUB-T2",
                     weekday="monday", start="09:00", end="10:00")

    s = Scenario(client, db_session, extra=extra)
    preview = s.preview()
    assert preview["can_apply"] is True and preview["blockers"] == []
    assert preview["incoming_load"] == {"hours_before": 1, "hours_after": 2, "threshold": 40}


def test_incoming_teacher_without_availability_is_a_warning(client, db_session):
    s = Scenario(client, db_session, t2_available=False)
    preview = s.preview()
    assert preview["can_apply"] is True
    assert preview["warnings"] == [{
        "code": "incoming_unavailable", "designation_id": s.designation.id,
        "message": "Publication Subject (A): Replacement Teacher no tiene cargada disponibilidad para el lunes "
                   "de 08:00 a 09:00.",
    }]
    assert s.apply().status_code == 201


def test_incoming_load_above_the_threshold_is_a_warning_with_hours(client, db_session):
    s = Scenario(client, db_session)
    _designation(db_session, "PUB-T2", subject="Heavy", group_code="Z", weekly_hours=40, monthly_hours=160,
                 schedule_json=[])
    preview = s.preview()
    assert preview["can_apply"] is True
    assert preview["incoming_load"] == {"hours_before": 40, "hours_after": 41, "threshold": 40}
    assert preview["warnings"] == [{
        "code": "incoming_overload", "designation_id": s.designation.id,
        "message": "Publication Subject (A): Replacement Teacher pasaría de 40 h a 41 h por semana "
                   "(el máximo recomendado es 40 h).",
    }]


def test_exactly_the_threshold_is_not_a_warning(client, db_session):
    s = Scenario(client, db_session)
    _designation(db_session, "PUB-T2", subject="Heavy", group_code="Z", weekly_hours=39, monthly_hours=160,
                 schedule_json=[])
    preview = s.preview()
    assert preview["incoming_load"] == {"hours_before": 39, "hours_after": 40, "threshold": 40}
    assert preview["warnings"] == []


def test_legacy_change_without_publication_keeps_its_contract(client, db_session):
    _rates(db_session)
    db_session.add(Teacher(ci="PUB-T1", full_name="Publication Teacher"))
    db_session.add(Teacher(ci="PUB-T2", full_name="Replacement Teacher"))
    item = _designation(db_session, weekly_hours=2, schedule_json=[
        {"dia": "lunes", "hora_inicio": "08:00", "hora_fin": "09:30", "horas_academicas": 2}])
    body = {"academic_period": PERIOD, "effective_from": "2027-03-15", "incoming_teacher_ci": "PUB-T2",
            "reason": "renuncia", "scope": "designation", "designation_id": item.id}
    preview = client.post(f"{URL}/preview", json=body).json()
    assert preview["published_blocks"] == [] and preview["warnings"] == []
    assert preview["incoming_load"] == {"hours_before": 0, "hours_after": 2, "threshold": 40}
    applied = client.post(f"{URL}/apply", json=body)
    assert applied.status_code == 201, applied.text
    assert applied.json()["reassigned_assignment_ids"] == []
    assert db_session.query(TeacherChange).one().ended_assignments == []


def test_published_change_can_be_cloned_back_to_a_draft_with_both_intervals(client, db_session):
    s = Scenario(client, db_session)
    assert s.apply().status_code == 201
    clone = client.post(f"{BASE}/schedule-publications/{s.publication['id']}/clone", json={"name": "After change"})
    assert clone.status_code == 201, clone.text
    blocks = client.get(f"{BASE}/schedule-drafts/{clone.json()['id']}/blocks").json()
    assert len(blocks) == 1
    listed = client.get(f"{BASE}/schedule-drafts/{clone.json()['id']}/blocks/{blocks[0]['id']}/assignments")
    assert listed.status_code == 200, listed.text
    assert sorted((a["teacher_ci"], a["effective_from"], a["effective_to"]) for a in listed.json()) == [
        ("PUB-T1", "2027-01-01", "2027-03-14"), ("PUB-T2", "2027-03-15", None),
    ]
    detail = client.get(f"{BASE}/schedule-publications/{s.publication['id']}")
    assert detail.status_code == 200, detail.text
    assignments = detail.json()["blocks"][0]["assignments"]
    assert [(a["teacher_ci"], a["effective_from"], a["effective_to"]) for a in assignments] == [
        ("PUB-T1", "2027-01-01", "2027-03-14"), ("PUB-T2", "2027-03-15", None),
    ]


def test_previews_are_repeatable_and_leave_the_session_untouched(client, db_session):
    s = Scenario(client, db_session)
    before = s.state()
    first = s.preview()
    assert s.preview() == first
    assert s.state() == before
    # The identity map still sees the outgoing row as open ended after the discarded simulation.
    assert s.assignment.effective_to is None
    assert [a.teacher_ci for a in s.block_of("Publication Subject").assignments] == ["PUB-T1"]
