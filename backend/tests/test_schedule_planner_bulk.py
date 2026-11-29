from __future__ import annotations

from app.models.activity_log import ActivityLog
from app.models.teacher import Teacher
from tests.test_academic_schedule_assignments import (
    BASE,
    _assign,
    _block,
    _seed_catalog,
    _teacher,
)

BULK_REPLACE = "assignments/bulk-replace"
BULK_REVERT = "assignments/bulk-revert"


def _url(draft, tail):
    return f"{BASE}/schedule-drafts/{draft['id']}/{tail}"


def _assignments(client, draft):
    response = client.get(_url(draft, "assignments"))
    assert response.status_code == 200, response.text
    return response.json()


def _intervals(client, draft):
    return sorted(
        (item["block_id"], item["teacher_ci"], item["effective_from"], item["effective_to"], item["id"])
        for item in _assignments(client, draft)
    )


def _blocks(client, draft):
    response = client.get(_url(draft, "blocks"))
    assert response.status_code == 200, response.text
    return sorted(
        (b["id"], b["weekday"], b["start_time"], b["end_time"], b["classroom_id"], b["group_id"])
        for b in response.json()
    )


def _replace(client, draft, block_ids, *, teacher="BULK-2", start="2026-03-01", dry_run=False):
    return client.post(_url(draft, BULK_REPLACE), json={
        "effective_from": start, "to_teacher_ci": teacher, "block_ids": block_ids, "dry_run": dry_run,
    })


def _actions(db_session, action):
    return db_session.query(ActivityLog).filter(ActivityLog.action == action).count()


def _setup_two_blocks(client, db_session):
    """Two adjacent monday blocks of group A taught by BULK-1; BULK-2 is a free replacement."""
    _program, offering, group_a, group_b, room_a, room_b, draft = _seed_catalog(client)
    first = _block(client, draft, offering, group_a, room_a, start="08:00", end="09:00")
    second = _block(client, draft, offering, group_a, room_a, start="09:00", end="10:00")
    _teacher(db_session, client, "BULK-1", "Docente Inicial")
    _teacher(db_session, client, "BULK-2", "Docente Reemplazo")
    assert _assign(client, draft["id"], first["id"], "BULK-1", start="2026-01-01").status_code == 201
    assert _assign(client, draft["id"], second["id"], "BULK-1", start="2026-01-01").status_code == 201
    return offering, group_a, group_b, room_a, room_b, draft, first, second


# ── S7 ────────────────────────────────────────────────────────────────────────

def test_draft_assignments_list_returns_every_assignment_with_block_and_teacher_name(client, db_session):
    offering, group_a, _group_b, room_a, _room_b, draft, first, second = _setup_two_blocks(client, db_session)
    client.post(
        _url(draft, f"blocks/{first['id']}/assignments/replace"),
        json={"teacher_ci": "BULK-2", "effective_from": "2026-02-01", "effective_to": None},
    )
    other_draft_block = None
    program = draft["program_id"]
    other = client.post(f"{BASE}/schedule-drafts", json={
        "program_id": program, "academic_period": "II/2026", "name": "Otro",
    }).json()
    other_draft_block = _block(client, other, offering, group_a, room_a)
    assert _assign(client, other["id"], other_draft_block["id"], "BULK-1").status_code == 201

    response = client.get(_url(draft, "assignments"))
    assert response.status_code == 200, response.text
    rows = response.json()
    assert sorted(
        (r["block_id"], r["teacher_ci"], r["teacher_name"], r["effective_from"], r["effective_to"])
        for r in rows
    ) == sorted([
        (first["id"], "BULK-1", "Docente Inicial", "2026-01-01", "2026-01-31"),
        (first["id"], "BULK-2", "Docente Reemplazo", "2026-02-01", None),
        (second["id"], "BULK-1", "Docente Inicial", "2026-01-01", None),
    ])
    assert all(isinstance(r["id"], int) for r in rows)
    assert client.get(f"{BASE}/schedule-drafts/999999/assignments").status_code == 404


# ── S2 ────────────────────────────────────────────────────────────────────────

def test_bulk_replace_dry_run_reports_items_and_load_without_changing_anything(client, db_session):
    _o, _ga, _gb, _ra, _rb, draft, first, second = _setup_two_blocks(client, db_session)
    before = _intervals(client, draft)

    response = _replace(client, draft, [second["id"], first["id"]], dry_run=True)

    assert response.status_code == 200, response.text
    body = response.json()
    assert [item["block_id"] for item in body["items"]] == sorted([first["id"], second["id"]])
    prior_ids = {row[0]: row[4] for row in before}
    for item in body["items"]:
        assert item["ok"] is True
        assert item["problems"] == []
        assert item["replaced_assignment_id"] == prior_ids[item["block_id"]]
        assert item["created_assignment_id"] is None
    assert body["load"] == {
        "teacher_ci": "BULK-2", "hours_before": 0, "hours_after": 2, "threshold": 40,
    }
    assert _intervals(client, draft) == before
    assert _actions(db_session, "bulk_replace_academic_schedule_assignment") == 0


def test_bulk_replace_apply_closes_previous_rows_and_creates_new_ones_in_one_commit(client, db_session):
    _o, _ga, _gb, _ra, _rb, draft, first, second = _setup_two_blocks(client, db_session)
    before = _intervals(client, draft)

    response = _replace(client, draft, [first["id"], second["id"]])

    assert response.status_code == 200, response.text
    body = response.json()
    after = _intervals(client, draft)
    assert [(r[0], r[1], r[2], r[3]) for r in after] == [
        (first["id"], "BULK-1", "2026-01-01", "2026-02-28"),
        (first["id"], "BULK-2", "2026-03-01", None),
        (second["id"], "BULK-1", "2026-01-01", "2026-02-28"),
        (second["id"], "BULK-2", "2026-03-01", None),
    ]
    created = {r[0]: r[4] for r in after if r[1] == "BULK-2"}
    replaced = {r[0]: r[4] for r in before}
    for item in body["items"]:
        assert item["ok"] is True
        assert item["created_assignment_id"] == created[item["block_id"]]
        assert item["replaced_assignment_id"] == replaced[item["block_id"]]
    assert body["load"]["hours_before"] == 0
    assert body["load"]["hours_after"] == 2
    assert _actions(db_session, "bulk_replace_academic_schedule_assignment") == 1


def test_bulk_replace_keeps_the_end_date_of_the_replaced_assignment(client, db_session):
    _o, _ga, _gb, _ra, _rb, draft, first, _second = _setup_two_blocks(client, db_session)
    row = next(r for r in _intervals(client, draft) if r[0] == first["id"])
    corrected = client.put(
        _url(draft, f"blocks/{first['id']}/assignments/{row[4]}"),
        json={"effective_from": "2026-01-01", "effective_to": "2026-06-30"},
    )
    assert corrected.status_code == 200, corrected.text

    assert _replace(client, draft, [first["id"]]).status_code == 200

    assert [(r[1], r[2], r[3]) for r in _intervals(client, draft) if r[0] == first["id"]] == [
        ("BULK-1", "2026-01-01", "2026-02-28"),
        ("BULK-2", "2026-03-01", "2026-06-30"),
    ]


def test_bulk_replace_names_every_problem_and_a_rejected_apply_changes_nothing(client, db_session):
    offering, _ga, group_b, _ra, room_b, draft, first, second = _setup_two_blocks(client, db_session)
    # A clashing class for the incoming teacher: Derecho I · B, monday 08:30–09:30.
    clash = _block(client, draft, offering, group_b, room_b, start="08:30", end="09:30")
    assert _assign(client, draft["id"], clash["id"], "BULK-2", start="2026-01-01").status_code == 201
    before = _intervals(client, draft)
    blocks_before = _blocks(client, draft)

    preview = _replace(client, draft, [first["id"], second["id"]], dry_run=True)
    assert preview.status_code == 200, preview.text
    items = {item["block_id"]: item for item in preview.json()["items"]}
    assert items[first["id"]]["ok"] is False
    assert items[first["id"]]["problems"] == [{
        "code": "teacher_clash",
        "message": (
            "Derecho I · A (lunes 08:00–09:00): Docente Reemplazo ya da "
            "Derecho I · B (lunes 08:30–09:30) y se superpone con este bloque."
        ),
    }]
    assert items[second["id"]]["ok"] is False
    assert items[second["id"]]["problems"][0]["code"] == "teacher_clash"

    applied = _replace(client, draft, [first["id"], second["id"]])
    assert applied.status_code == 409, applied.text
    detail = applied.json()["detail"]
    assert [item["ok"] for item in detail["items"]] == [False, False]
    assert all(item["created_assignment_id"] is None for item in detail["items"])
    assert detail["load"]["teacher_ci"] == "BULK-2"
    assert _intervals(client, draft) == before
    assert _blocks(client, draft) == blocks_before
    assert _actions(db_session, "bulk_replace_academic_schedule_assignment") == 0


def test_bulk_replace_one_bad_block_rejects_the_whole_apply_but_dry_run_marks_only_that_block(client, db_session):
    offering, _ga, group_b, _ra, room_b, draft, first, _second = _setup_two_blocks(client, db_session)
    # Tuesday block: BULK-2 has no tuesday availability.
    tuesday = client.post(_url(draft, "blocks"), json={
        "offering_id": offering["id"], "group_id": group_b["id"], "classroom_id": room_b["id"],
        "activity_type": "theory", "weekday": "tuesday", "start_time": "08:00", "end_time": "09:00",
    }).json()
    assert client.post(f"{BASE}/availability", json={
        "teacher_ci": "BULK-1", "academic_period": "II/2026", "weekday": "tuesday",
        "start_time": "07:00", "end_time": "12:00",
    }).status_code == 201
    assert _assign(client, draft["id"], tuesday["id"], "BULK-1", start="2026-01-01").status_code == 201
    before = _intervals(client, draft)

    preview = _replace(client, draft, [first["id"], tuesday["id"]], dry_run=True)

    items = {item["block_id"]: item for item in preview.json()["items"]}
    assert items[first["id"]]["ok"] is True
    assert items[tuesday["id"]]["ok"] is False
    assert items[tuesday["id"]]["problems"] == [{
        "code": "teacher_unavailable",
        "message": (
            "Derecho I · B (martes 08:00–09:00): Docente Reemplazo no tiene disponibilidad en ese "
            "horario. Dejá este bloque sin marcar o cargá su disponibilidad primero."
        ),
    }]
    # The review shows the load of what would be applied: only the good block counts here.
    assert preview.json()["load"]["hours_after"] == 1
    assert _replace(client, draft, [first["id"], tuesday["id"]]).status_code == 409
    assert _intervals(client, draft) == before


def test_bulk_replace_reports_same_teacher_missing_teacher_same_start_and_unknown_block(client, db_session):
    offering, group_a, _gb, room_a, _room_b, draft, first, second = _setup_two_blocks(client, db_session)
    bare = _block(client, draft, offering, group_a, room_a, start="10:00", end="11:00")

    same_teacher = _replace(client, draft, [first["id"]], teacher="BULK-1", dry_run=True).json()
    assert same_teacher["items"][0]["problems"] == [{
        "code": "same_teacher",
        "message": "Derecho I · A (lunes 08:00–09:00): Docente Inicial ya es el docente de este bloque en esa fecha.",
    }]
    missing = _replace(client, draft, [bare["id"]], dry_run=True).json()
    assert missing["items"][0]["problems"] == [{
        "code": "no_current_teacher",
        "message": (
            "Derecho I · A (lunes 10:00–11:00): este bloque no tiene docente asignado en esa fecha, "
            "así que no hay a quién reemplazar."
        ),
    }]
    same_start = _replace(client, draft, [second["id"]], start="2026-01-01", dry_run=True).json()
    assert same_start["items"][0]["problems"] == [{
        "code": "same_start_date",
        "message": (
            "Derecho I · A (lunes 09:00–10:00): ya hay un docente asignado que empieza ese mismo día. "
            "Elegí una fecha posterior."
        ),
    }]
    unknown = _replace(client, draft, [first["id"], 999999], dry_run=True).json()
    assert [(i["block_id"], i["ok"]) for i in unknown["items"]] == [(first["id"], True), (999999, False)]
    assert unknown["items"][1]["problems"] == [
        {"code": "block_not_found", "message": "No encontramos este bloque en el borrador."}
    ]


def test_bulk_replace_does_not_count_the_replaced_block_twice_in_the_load(client, db_session):
    offering, group_a, _gb, room_a, _rb, draft, first, second = _setup_two_blocks(client, db_session)
    extra = _block(client, draft, offering, group_a, room_a, start="10:00", end="11:30")
    assert _assign(client, draft["id"], extra["id"], "BULK-2", start="2026-01-01").status_code == 201

    response = _replace(client, draft, [first["id"], second["id"]], dry_run=True)

    assert response.json()["load"] == {
        "teacher_ci": "BULK-2", "hours_before": 1.5, "hours_after": 3.5, "threshold": 40,
    }


def test_bulk_replace_request_guards(client, db_session):
    _o, _ga, _gb, _ra, _rb, draft, first, _second = _setup_two_blocks(client, db_session)
    before = _intervals(client, draft)

    assert _replace(client, draft, []).status_code == 422
    unknown_teacher = _replace(client, draft, [first["id"]], teacher="NOPE")
    assert unknown_teacher.status_code == 404
    assert unknown_teacher.json()["detail"] == "No se encontró el docente seleccionado."
    assert client.post(f"{BASE}/schedule-drafts/999999/{BULK_REPLACE}", json={
        "effective_from": "2026-03-01", "to_teacher_ci": "BULK-2", "block_ids": [1], "dry_run": False,
    }).status_code == 404
    assert client.post(_url(draft, "archive")).status_code == 200
    archived = _replace(client, draft, [first["id"]])
    assert archived.status_code == 409
    assert archived.json()["detail"] == "Un borrador archivado no se puede modificar."
    assert _intervals(client, draft) == before


# ── S6 ────────────────────────────────────────────────────────────────────────

def test_bulk_revert_restores_previous_end_and_deletes_created_assignments(client, db_session):
    _o, _ga, _gb, _ra, _rb, draft, first, second = _setup_two_blocks(client, db_session)
    before = _intervals(client, draft)
    applied = _replace(client, draft, [first["id"], second["id"]]).json()
    created_ids = [item["created_assignment_id"] for item in applied["items"]]

    response = client.post(_url(draft, BULK_REVERT), json={"created_assignment_ids": created_ids})

    assert response.status_code == 200, response.text
    assert sorted(response.json()["deleted_assignment_ids"]) == sorted(created_ids)
    assert sorted(response.json()["restored_assignment_ids"]) == sorted(r[4] for r in before)
    assert _intervals(client, draft) == before
    assert _actions(db_session, "bulk_revert_academic_schedule_assignment") == 1


def test_bulk_revert_refuses_when_the_block_changed_afterwards_and_changes_nothing(client, db_session):
    _o, _ga, _gb, _ra, _rb, draft, first, second = _setup_two_blocks(client, db_session)
    _teacher(db_session, client, "BULK-3", "Docente Tercero")
    applied = _replace(client, draft, [first["id"], second["id"]]).json()
    created_ids = [item["created_assignment_id"] for item in applied["items"]]
    later = client.post(
        _url(draft, f"blocks/{first['id']}/assignments/replace"),
        json={"teacher_ci": "BULK-3", "effective_from": "2026-04-01", "effective_to": None},
    )
    assert later.status_code == 201, later.text
    snapshot = _intervals(client, draft)

    response = client.post(_url(draft, BULK_REVERT), json={"created_assignment_ids": created_ids})

    assert response.status_code == 409, response.text
    assert response.json()["detail"] == (
        "No se puede deshacer el cambio en Derecho I · A (lunes 08:00–09:00): el docente de ese "
        "bloque se modificó después. Revisá el historial del bloque y corregilo a mano."
    )
    assert _intervals(client, draft) == snapshot


def test_bulk_revert_refuses_a_corrected_assignment_and_unknown_ids(client, db_session):
    _o, _ga, _gb, _ra, _rb, draft, first, _second = _setup_two_blocks(client, db_session)
    applied = _replace(client, draft, [first["id"]]).json()
    created_id = applied["items"][0]["created_assignment_id"]
    corrected = client.put(
        _url(draft, f"blocks/{first['id']}/assignments/{created_id}"),
        json={"effective_from": "2026-03-05", "effective_to": None},
    )
    assert corrected.status_code == 200, corrected.text
    snapshot = _intervals(client, draft)

    refused = client.post(_url(draft, BULK_REVERT), json={"created_assignment_ids": [created_id]})
    assert refused.status_code == 409, refused.text
    assert "se modificó después" in refused.json()["detail"]
    missing = client.post(_url(draft, BULK_REVERT), json={"created_assignment_ids": [created_id, 999999]})
    assert missing.status_code == 404
    assert missing.json()["detail"] == "No se encontró la asignación docente solicitada."
    assert client.post(_url(draft, BULK_REVERT), json={"created_assignment_ids": []}).status_code == 422
    assert _intervals(client, draft) == snapshot


# ── S5 ────────────────────────────────────────────────────────────────────────

def _payload(offering, group, room, *, weekday="monday", start="08:00", end="09:00", activity="theory"):
    return {
        "offering_id": offering["id"], "group_id": group["id"], "classroom_id": room["id"],
        "activity_type": activity, "weekday": weekday, "start_time": start, "end_time": end,
    }


def _batch(client, draft, *, creates=(), updates=(), deletes=(), delete_assignment_ids=(), dry_run=False, **extra):
    return client.post(_url(draft, "blocks/batch"), json={
        "creates": list(creates), "updates": list(updates), "deletes": list(deletes),
        "delete_assignment_ids": list(delete_assignment_ids), "dry_run": dry_run, **extra,
    })


def test_batch_updates_change_classroom_in_one_request_and_dry_run_changes_nothing(client, db_session):
    offering, group_a, _gb, room_a, room_b, draft, first, second = _setup_two_blocks(client, db_session)
    updates = [
        {"id": first["id"], "payload": _payload(offering, group_a, room_b, start="08:00", end="09:00")},
        {"id": second["id"], "payload": _payload(offering, group_a, room_b, start="09:00", end="10:00")},
    ]
    before = _blocks(client, draft)

    preview = _batch(client, draft, updates=updates, dry_run=True)
    assert preview.status_code == 200, preview.text
    assert preview.json() == {
        "items": [
            {"kind": "update", "index": 0, "block_id": first["id"], "assignment_id": None, "ok": True, "message": None},
            {"kind": "update", "index": 1, "block_id": second["id"], "assignment_id": None, "ok": True, "message": None},
        ],
        "blocks": [],
    }
    assert _blocks(client, draft) == before
    assert _actions(db_session, "batch_academic_schedule_block") == 0

    applied = _batch(client, draft, updates=updates)
    assert applied.status_code == 200, applied.text
    assert [(b["id"], b["classroom_id"]) for b in applied.json()["blocks"]] == [
        (first["id"], room_b["id"]), (second["id"], room_b["id"]),
    ]
    assert [row[4] for row in _blocks(client, draft)] == [room_b["id"], room_b["id"]]
    # Teachers stay: the edit is allowed because the classroom does not change their availability.
    assert [(r[0], r[1]) for r in _intervals(client, draft)] == [
        (first["id"], "BULK-1"), (second["id"], "BULK-1"),
    ]
    assert _actions(db_session, "batch_academic_schedule_block") == 1


def test_batch_is_all_or_nothing_and_the_409_body_names_the_failing_item(client, db_session):
    offering, group_a, _gb, room_a, room_b, draft, first, second = _setup_two_blocks(client, db_session)
    before = _blocks(client, draft)
    updates = [
        {"id": first["id"], "payload": _payload(offering, group_a, room_b, start="08:00", end="09:00")},
        {"id": second["id"], "payload": _payload(offering, group_a, room_a, start="08:30", end="09:30")},
    ]

    response = _batch(client, draft, updates=updates)

    assert response.status_code == 409, response.text
    detail = response.json()["detail"]
    assert detail["blocks"] == []
    assert [(i["kind"], i["index"], i["block_id"], i["ok"]) for i in detail["items"]] == [
        ("update", 0, first["id"], True), ("update", 1, second["id"], False),
    ]
    assert detail["items"][1]["message"].startswith("Derecho I · A (lunes 09:00–10:00): Se superpone con")
    assert _blocks(client, draft) == before
    assert _actions(db_session, "batch_academic_schedule_block") == 0


def test_batch_updates_may_swap_into_each_others_slots_regardless_of_order(client, db_session):
    offering, group_a, _gb, room_a, _rb, draft, first, second = _setup_two_blocks(client, db_session)
    updates = [
        {"id": first["id"], "payload": _payload(offering, group_a, room_a, start="09:00", end="10:00")},
        {"id": second["id"], "payload": _payload(offering, group_a, room_a, start="10:00", end="11:00")},
    ]

    response = _batch(client, draft, updates=updates)

    assert response.status_code == 200, response.text
    assert [(r[0], r[2], r[3]) for r in _blocks(client, draft)] == [
        (first["id"], "09:00:00", "10:00:00"), (second["id"], "10:00:00", "11:00:00"),
    ]
    # The teacher stays and must still be free: both new slots are inside the availability.
    assert len(_intervals(client, draft)) == 2


def test_batch_creates_with_available_teacher_create_the_assignment_in_the_same_transaction(client, db_session):
    offering, group_a, _gb, room_a, _rb, draft, _first, _second = _setup_two_blocks(client, db_session)
    creates = [{
        "payload": _payload(offering, group_a, room_a, start="10:00", end="11:00"),
        "teacher_ci": "BULK-2", "effective_from": "2026-02-01",
    }]

    preview = _batch(client, draft, creates=creates, dry_run=True)
    assert preview.status_code == 200, preview.text
    assert preview.json() == {
        "items": [{
            "kind": "create", "index": 0, "block_id": None, "assignment_id": None, "ok": True, "message": None,
        }],
        "blocks": [],
    }
    assert len(_blocks(client, draft)) == 2

    applied = _batch(client, draft, creates=creates)
    assert applied.status_code == 200, applied.text
    created = applied.json()["items"][0]
    assert created["ok"] is True and created["message"] is None and created["kind"] == "create"
    kept = [r for r in _intervals(client, draft) if r[0] == created["block_id"]]
    assert created["assignment_id"] == kept[0][4]
    assert [b["id"] for b in applied.json()["blocks"]] == [created["block_id"]]
    assert [(r[0], r[1], r[2], r[3]) for r in _intervals(client, draft) if r[0] == created["block_id"]] == [
        (created["block_id"], "BULK-2", "2026-02-01", None),
    ]


def test_batch_create_without_available_teacher_makes_the_block_and_says_so(client, db_session):
    offering, group_a, group_b, room_a, room_b, draft, _first, _second = _setup_two_blocks(client, db_session)
    clash = _block(client, draft, offering, group_b, room_b, start="10:30", end="11:30")
    assert _assign(client, draft["id"], clash["id"], "BULK-2", start="2026-01-01").status_code == 201
    db_session.add(Teacher(ci="BULK-4", full_name="Docente Sin Horario"))
    db_session.flush()
    creates = [
        {  # Free of availability on monday 10:00–11:00? BULK-2 is available but busy with the clash block.
            "payload": _payload(offering, group_a, room_a, start="10:00", end="11:00"),
            "teacher_ci": "BULK-2", "effective_from": "2026-02-01",
        },
        {
            "payload": _payload(offering, group_a, room_a, start="12:00", end="13:00"),
            "teacher_ci": "BULK-4", "effective_from": "2026-02-01",
        },
    ]
    before_assignments = len(_intervals(client, draft))

    response = _batch(client, draft, creates=creates)

    assert response.status_code == 200, response.text
    items = response.json()["items"]
    assert [(i["kind"], i["index"], i["ok"]) for i in items] == [("create", 0, True), ("create", 1, True)]
    assert [i["assignment_id"] for i in items] == [None, None]
    assert items[0]["message"] == (
        "Se creó Derecho I · A (lunes 10:00–11:00), pero sin docente: Docente Reemplazo ya da "
        "Derecho I · B (lunes 10:30–11:30) en ese horario."
    )
    assert items[1]["message"] == (
        "Se creó Derecho I · A (lunes 12:00–13:00), pero sin docente: Docente Sin Horario no "
        "tiene disponibilidad en ese horario."
    )
    assert len(_blocks(client, draft)) == 5
    assert len(_intervals(client, draft)) == before_assignments


def test_batch_creates_and_updates_see_each_other_and_report_invalid_input_per_item(client, db_session):
    offering, group_a, _gb, room_a, _rb, draft, first, _second = _setup_two_blocks(client, db_session)
    creates = [
        {"payload": _payload(offering, group_a, room_a, start="11:00", end="12:00")},
        {"payload": _payload(offering, group_a, room_a, start="11:30", end="12:30")},
    ]
    before = _blocks(client, draft)

    response = _batch(client, draft, creates=creates, dry_run=True)

    assert response.status_code == 200, response.text
    items = response.json()["items"]
    assert items[0]["ok"] is True
    assert items[1]["ok"] is False
    assert items[1]["message"].startswith("Derecho I · A (lunes 11:30–12:30): Se superpone con")
    assert _blocks(client, draft) == before
    unknown = _batch(client, draft, updates=[
        {"id": 999999, "payload": _payload(offering, group_a, room_a)}
    ], deletes=[999998], dry_run=True).json()
    assert [(i["kind"], i["ok"], i["message"]) for i in unknown["items"]] == [
        ("update", False, "No encontramos este bloque en el borrador."),
        ("delete", False, "No encontramos este bloque en el borrador."),
    ]
    twice = _batch(client, draft, deletes=[first["id"], first["id"]], dry_run=True).json()
    assert twice["items"][1]["message"] == "Este bloque aparece más de una vez en el pedido."


def test_batch_deletes_free_blocks_and_keeps_refusing_blocks_with_assignment_history(client, db_session):
    offering, group_a, _gb, room_a, _rb, draft, first, _second = _setup_two_blocks(client, db_session)
    free = _block(client, draft, offering, group_a, room_a, start="10:00", end="11:00")
    before = _blocks(client, draft)

    refused = _batch(client, draft, deletes=[free["id"], first["id"]])
    assert refused.status_code == 409, refused.text
    items = refused.json()["detail"]["items"]
    assert [(i["kind"], i["index"], i["block_id"], i["ok"]) for i in items] == [
        ("delete", 0, free["id"], True), ("delete", 1, first["id"], False),
    ]
    assert items[1]["message"] == (
        "Derecho I · A (lunes 08:00–09:00): tiene docentes asignados. Quitá primero sus asignaciones "
        "para poder eliminarlo."
    )
    assert _blocks(client, draft) == before

    deleted = _batch(client, draft, deletes=[free["id"]])
    assert deleted.status_code == 200, deleted.text
    assert deleted.json()["items"] == [
        {"kind": "delete", "index": 0, "block_id": free["id"], "assignment_id": None, "ok": True, "message": None}
    ]
    assert free["id"] not in [row[0] for row in _blocks(client, draft)]


def test_batch_update_that_moves_a_block_with_teacher_to_a_slot_without_availability_is_refused(client, db_session):
    offering, group_a, _gb, room_a, _rb, draft, first, _second = _setup_two_blocks(client, db_session)
    before = _blocks(client, draft)

    response = _batch(client, draft, updates=[
        {"id": first["id"], "payload": _payload(offering, group_a, room_a, weekday="tuesday")},
    ])

    assert response.status_code == 409, response.text
    assert response.json()["detail"]["items"][0]["message"] == (
        "No se puede mover Derecho I · A al martes 08:00–09:00 conservando a Docente Inicial: no tiene "
        "disponibilidad en ese horario. Elegí otro horario o cambiá primero el docente del bloque."
    )
    assert _blocks(client, draft) == before


def test_batch_request_guards(client, db_session):
    _o, _ga, _gb, _ra, _rb, draft, first, _second = _setup_two_blocks(client, db_session)
    assert _batch(client, draft).status_code == 422
    assert client.post(f"{BASE}/schedule-drafts/999999/blocks/batch", json={
        "creates": [], "updates": [], "deletes": [1], "dry_run": False,
    }).status_code == 404
    assert client.post(_url(draft, "archive")).status_code == 200
    archived = _batch(client, draft, deletes=[first["id"]])
    assert archived.status_code == 409
    assert archived.json()["detail"] == "Un borrador archivado no se puede modificar."


def test_batch_undo_of_a_copy_with_teacher_is_one_request_that_removes_assignments_then_blocks(client, db_session):
    offering, group_a, _gb, room_a, _rb, draft, _first, _second = _setup_two_blocks(client, db_session)
    copied = _batch(client, draft, creates=[{
        "payload": _payload(offering, group_a, room_a, start="10:00", end="11:00"),
        "teacher_ci": "BULK-2", "effective_from": "2026-02-01",
    }]).json()
    block_id = copied["items"][0]["block_id"]
    assignment_id = next(r[4] for r in _intervals(client, draft) if r[0] == block_id)
    before = _intervals(client, draft)
    blocks_before = _blocks(client, draft)

    preview = _batch(client, draft, delete_assignment_ids=[assignment_id], deletes=[block_id], dry_run=True)
    assert preview.status_code == 200, preview.text
    assert preview.json()["items"] == [
        {
            "kind": "delete_assignment", "index": 0, "block_id": block_id,
            "assignment_id": assignment_id, "ok": True, "message": None,
        },
        {"kind": "delete", "index": 0, "block_id": block_id, "assignment_id": None, "ok": True, "message": None},
    ]
    assert _intervals(client, draft) == before
    assert _blocks(client, draft) == blocks_before

    undone = _batch(client, draft, delete_assignment_ids=[assignment_id], deletes=[block_id])
    assert undone.status_code == 200, undone.text
    assert block_id not in [row[0] for row in _blocks(client, draft)]
    assert assignment_id not in [row[4] for row in _intervals(client, draft)]
    assert len(_blocks(client, draft)) == len(blocks_before) - 1


def test_batch_refuses_block_delete_with_other_assignments_and_keeps_every_assignment(client, db_session):
    _o, _ga, _gb, _ra, _rb, draft, first, second = _setup_two_blocks(client, db_session)
    replaced = _replace(client, draft, [first["id"]])
    assert replaced.status_code == 200, replaced.text
    on_first = [r for r in _intervals(client, draft) if r[0] == first["id"]]
    assert len(on_first) == 2
    on_second = next(r for r in _intervals(client, draft) if r[0] == second["id"])
    before = _intervals(client, draft)
    blocks_before = _blocks(client, draft)

    refused = _batch(client, draft, delete_assignment_ids=[on_first[0][4], on_second[4]], deletes=[first["id"]])

    assert refused.status_code == 409, refused.text
    items = refused.json()["detail"]["items"]
    assert [(i["kind"], i["index"], i["block_id"], i["ok"]) for i in items] == [
        ("delete_assignment", 0, first["id"], True),
        ("delete_assignment", 1, second["id"], True),
        ("delete", 0, first["id"], False),
    ]
    assert items[2]["message"].startswith("Derecho I · A (lunes 08:00–09:00): tiene docentes asignados.")
    assert _intervals(client, draft) == before
    assert _blocks(client, draft) == blocks_before


def test_batch_delete_assignment_ids_report_unknown_and_repeated_assignments(client, db_session):
    _o, _ga, _gb, _ra, _rb, draft, first, _second = _setup_two_blocks(client, db_session)
    row = next(r for r in _intervals(client, draft) if r[0] == first["id"])
    before = _intervals(client, draft)

    response = _batch(client, draft, delete_assignment_ids=[row[4], row[4], 999999], dry_run=True)

    assert response.status_code == 200, response.text
    assert [(i["kind"], i["index"], i["ok"], i["message"]) for i in response.json()["items"]] == [
        ("delete_assignment", 0, True, None),
        ("delete_assignment", 1, False, "Esta asignación aparece más de una vez en el pedido."),
        ("delete_assignment", 2, False, "No encontramos esta asignación en el borrador."),
    ]
    assert _intervals(client, draft) == before


def test_batch_move_and_resize_keep_the_stored_paid_hours(client, db_session):
    offering, group_a, _gb, room_a, _rb, draft, _first, _second = _setup_two_blocks(client, db_session)
    created = _batch(client, draft, creates=[{
        "payload": {**_payload(offering, group_a, room_a, start="10:00", end="12:00"), "academic_hours": 3},
    }]).json()
    block_id = created["items"][0]["block_id"]
    assert created["blocks"][0]["paid_hours"] == 3

    sent = _batch(client, draft, updates=[{
        "id": block_id,
        "payload": {**_payload(offering, group_a, room_a, start="10:00", end="11:00"), "academic_hours": 3},
    }])
    omitted = _batch(client, draft, updates=[{
        "id": block_id, "payload": _payload(offering, group_a, room_a, start="10:00", end="10:30"),
    }])

    assert sent.status_code == 200, sent.text
    assert (sent.json()["blocks"][0]["end_time"], sent.json()["blocks"][0]["paid_hours"]) == ("11:00:00", 3)
    assert omitted.status_code == 200, omitted.text
    assert (omitted.json()["blocks"][0]["end_time"], omitted.json()["blocks"][0]["paid_hours"]) == ("10:30:00", 3)
