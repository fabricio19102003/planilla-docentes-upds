from tests.test_academic_schedule_assignments import (
    BASE, _assign, _block, _seed_catalog, _teacher, _tuesday_availability,
)
from tests.test_schedule_planner_bulk import _intervals, _replace, _setup_two_blocks, _url


def test_batch_copy_where_the_teacher_cannot_teach_is_ok_without_teacher_and_says_so(client, db_session):
    offering, group_a, _gb, _ra, room_b, draft, _first, _second = _setup_two_blocks(client, db_session)
    payload = {
        "offering_id": offering["id"], "group_id": group_a["id"], "classroom_id": room_b["id"],
        "activity_type": "theory", "weekday": "saturday", "start_time": "08:00", "end_time": "09:00",
    }
    before = _intervals(client, draft)
    for dry_run in (True, False):
        response = client.post(_url(draft, "blocks/batch"), json={
            "creates": [{"payload": payload, "teacher_ci": "BULK-1", "effective_from": "2026-03-01"}],
            "dry_run": dry_run,
        })
        assert response.status_code == 200, response.text
        item = response.json()["items"][0]
        assert item["ok"] is True and item["assignment_id"] is None
        assert item["message"].startswith("Se creó Derecho I · A (sábado 08:00–09:00), pero sin docente:")
    assert _intervals(client, draft) == before


def test_moving_a_block_checks_a_future_teacher_and_skips_one_that_already_ended(client, db_session):
    _program, offering, group_a, _gb, room_a, _rb, draft = _seed_catalog(client)
    block = _block(client, draft, offering, group_a, room_a)
    _teacher(db_session, client, "PROBE-A", "Docente Lunes")
    _teacher(db_session, client, "PROBE-B", "Docente Martes")
    _tuesday_availability(client, "PROBE-B")
    assert _assign(client, draft["id"], block["id"], "PROBE-A", start="2026-01-01", end="2026-05-31").status_code == 201
    assert _assign(client, draft["id"], block["id"], "PROBE-B", start="2026-06-01").status_code == 201
    url = f"{BASE}/schedule-drafts/{draft['id']}/blocks/{block['id']}"
    tuesday = {
        "offering_id": offering["id"], "group_id": group_a["id"], "classroom_id": room_a["id"],
        "activity_type": "theory", "weekday": "tuesday", "start_time": "08:00", "end_time": "09:00",
    }

    refused = client.put(url, json=tuesday, params={"reference_date": "2026-02-01"})
    moved = client.put(url, json=tuesday, params={"reference_date": "2026-07-01"})

    assert refused.status_code == 409 and "Docente Lunes" in refused.json()["detail"]
    assert moved.status_code == 200, moved.text


def test_bulk_revert_is_refused_after_a_newer_teacher_change_on_the_block(client, db_session):
    _o, _ga, _gb, _ra, _rb, draft, first, _second = _setup_two_blocks(client, db_session)
    applied = _replace(client, draft, [first["id"]])
    assert applied.status_code == 200, applied.text
    created = [item["created_assignment_id"] for item in applied.json()["items"]]
    later = client.post(
        _url(draft, f"blocks/{first['id']}/assignments/replace"),
        json={"teacher_ci": "BULK-1", "effective_from": "2026-09-01", "effective_to": None},
    )
    assert later.status_code == 201, later.text
    before = _intervals(client, draft)

    refused = client.post(_url(draft, "assignments/bulk-revert"), json={"created_assignment_ids": created})

    assert refused.status_code == 409
    assert "se modificó después" in refused.json()["detail"]
    assert _intervals(client, draft) == before
