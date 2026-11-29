from __future__ import annotations

from datetime import date

import pytest

from app.models.activity_log import ActivityLog
from app.models.designation import Designation
from app.models.teacher_change import TeacherChange
from tests.test_designation_teacher_change import (  # noqa: F401
    PERIOD, URL, _body, _designation, _snapshot, seeded,
)

HISTORY_KEYS = {
    "id", "created_at", "created_by_name", "academic_period", "effective_from", "outgoing_teacher_ci",
    "outgoing_teacher_name", "incoming_teacher_ci", "incoming_teacher_name", "scope", "reason", "note",
    "designation_count", "block_count", "status", "reverted_at", "can_undo", "undo_blocked_reason", "regenerate",
}


def _history(client, period=PERIOD):
    response = client.get(URL, params={"academic_period": period})
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.parametrize("path", ["preview", "apply"])
@pytest.mark.parametrize(
    "extra",
    [
        {"reason": None},
        {"reason": "vacaciones"},
        {"reason": "otro"},
        {"reason": "otro", "note": None},
        {"reason": "otro", "note": "   "},
        {"reason": "renuncia", "note": "x" * 501},
    ],
)
def test_invalid_reason_or_note_is_rejected_and_nothing_is_stored(client, seeded, path, extra):
    old = _designation(seeded)
    body = _body(old.id, **extra)
    logs = seeded.query(ActivityLog).count()
    response = client.post(f"{URL}/{path}", json=body)
    assert response.status_code == 422, response.text
    assert _snapshot(seeded) == [("CHG-T1", "Anatomia", None, None)]
    assert seeded.query(TeacherChange).count() == 0
    assert seeded.query(ActivityLog).count() == logs


@pytest.mark.parametrize("path", ["preview", "apply"])
def test_missing_reason_is_rejected(client, seeded, path):
    old = _designation(seeded)
    body = _body(old.id)
    del body["reason"]
    response = client.post(f"{URL}/{path}", json=body)
    assert response.status_code == 422, response.text
    assert any(item["loc"][-1] == "reason" for item in response.json()["detail"])
    assert _snapshot(seeded) == [("CHG-T1", "Anatomia", None, None)]
    assert seeded.query(TeacherChange).count() == 0


def test_note_is_required_only_for_otro_and_is_kept_trimmed(client, seeded):
    first = _designation(seeded, subject="Anatomia")
    second = _designation(seeded, subject="Histologia", weekday="martes")
    for reason, note in (("renuncia", None), ("licencia", "")):
        assert client.post(f"{URL}/preview", json=_body(first.id, reason=reason, note=note)).status_code == 200
    applied = client.post(f"{URL}/apply", json=_body(first.id, reason="renuncia", note=None))
    assert applied.status_code == 201, applied.text
    other = client.post(
        f"{URL}/apply",
        json=_body(second.id, incoming_teacher_ci="CHG-T3", reason="otro", note="  Cambio de turno  "),
    )
    assert other.status_code == 201, other.text
    history = _history(client)
    assert [(item["reason"], item["note"]) for item in history] == [("otro", "Cambio de turno"), ("renuncia", None)]


def test_preview_never_writes_history(client, seeded):
    old = _designation(seeded)
    assert client.post(f"{URL}/preview", json=_body(old.id, reason="renuncia")).status_code == 200
    assert seeded.query(TeacherChange).count() == 0
    assert _history(client) == []


def test_apply_records_the_change_and_lists_it(client, seeded):
    old = _designation(seeded)
    applied = client.post(f"{URL}/apply", json=_body(old.id, reason="licencia", note="Licencia por salud"))
    assert applied.status_code == 201, applied.text
    result = applied.json()
    assert result["ended_designation_ids"] == [old.id]

    history = _history(client)
    assert len(history) == 1
    item = history[0]
    assert set(item) == HISTORY_KEYS
    assert item["regenerate"] == []
    assert item["id"] == result["change_id"]
    assert item["created_by_name"] == "Test Admin"
    assert item["created_at"]
    assert (item["academic_period"], item["effective_from"]) == (PERIOD, "2026-05-18")
    assert (item["outgoing_teacher_ci"], item["outgoing_teacher_name"]) == ("CHG-T1", "DOCENTE CHG-T1")
    assert (item["incoming_teacher_ci"], item["incoming_teacher_name"]) == ("CHG-T2", "DOCENTE CHG-T2")
    assert (item["scope"], item["reason"], item["note"]) == ("designation", "licencia", "Licencia por salud")
    assert (item["designation_count"], item["block_count"]) == (1, 0)
    assert (item["status"], item["reverted_at"]) == ("applied", None)
    assert item["can_undo"] is True and item["undo_blocked_reason"] is None

    row = seeded.get(TeacherChange, result["change_id"])
    assert row.ended_designations == [{"id": old.id, "contract_end_date": None}]
    assert row.created_designation_ids == result["created_designation_ids"]
    assert (row.ended_assignments, row.created_assignment_ids) == ([], [])

    log = seeded.query(ActivityLog).filter(ActivityLog.action == "teacher_change_designation").one()
    assert log.details["change_id"] == result["change_id"]
    assert (log.details["reason"], log.details["note"]) == ("licencia", "Licencia por salud")


def test_previous_end_date_is_kept_for_the_undo(client, seeded):
    old = _designation(seeded, end=date(2026, 6, 30))
    applied = client.post(f"{URL}/apply", json=_body(old.id, reason="reasignacion"))
    assert applied.status_code == 201, applied.text
    row = seeded.get(TeacherChange, applied.json()["change_id"])
    assert row.ended_designations == [{"id": old.id, "contract_end_date": "2026-06-30"}]


def test_teacher_scope_counts_designations_and_history_is_newest_first_per_period(client, seeded):
    _designation(seeded, subject="Anatomia")
    _designation(seeded, subject="Histologia", weekday="martes")
    solo = _designation(seeded, "CHG-T3", subject="Fisiologia", weekday="jueves")
    teacher = client.post(f"{URL}/apply", json=_body(
        scope="teacher", outgoing_teacher_ci="CHG-T1", reason="renuncia"))
    assert teacher.status_code == 201, teacher.text
    single = client.post(f"{URL}/apply", json=_body(
        solo.id, incoming_teacher_ci="CHG-T1", effective_from="2026-06-01", reason="reasignacion"))
    assert single.status_code == 201, single.text

    history = _history(client)
    assert [item["id"] for item in history] == [single.json()["change_id"], teacher.json()["change_id"]]
    assert [(item["scope"], item["designation_count"], item["outgoing_teacher_ci"]) for item in history] == [
        ("designation", 1, "CHG-T3"), ("teacher", 2, "CHG-T1"),
    ]
    assert _history(client, "II/2026") == []


def test_history_defaults_to_the_active_period(client, seeded):
    old = _designation(seeded)
    assert client.post(f"{URL}/apply", json=_body(old.id, reason="renuncia")).status_code == 201
    response = client.get(URL)
    assert response.status_code == 200, response.text
    assert len(response.json()) == 1


def test_blocked_apply_stores_no_history(client, seeded):
    old = _designation(seeded)
    response = client.post(f"{URL}/apply", json=_body(old.id, incoming_teacher_ci="CHG-T1", reason="renuncia"))
    assert response.status_code == 409
    assert seeded.query(TeacherChange).count() == 0
    assert _history(client) == []
    assert seeded.query(Designation).count() == 1
