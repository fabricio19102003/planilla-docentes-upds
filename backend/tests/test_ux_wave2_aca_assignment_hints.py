"""UX wave 2 / ACA H5: «Asignar docente» says why nobody is listed and can also list teachers without availability."""
from __future__ import annotations

from app.models.teacher import Teacher
from tests.test_academic_schedule_assignments import BASE, _assign, _block, _seed_catalog, _teacher


def _url(draft, block):
    return f"{BASE}/schedule-drafts/{draft['id']}/blocks/{block['id']}/compatible-teachers"


def _world(client, db_session):
    """One 08:00-09:30 block; Ana covers it, Bea covers it but is busy, Cris has availability elsewhere,
    Dora has none, Eva is dado de baja without availability."""
    _program, offering, group_a, group_b, room_a, room_b, draft = _seed_catalog(client)
    block = _block(client, draft, offering, group_a, room_a, start="08:00", end="09:30")
    clash = _block(client, draft, offering, group_b, room_b, start="08:30", end="09:30")
    _teacher(db_session, client, "H5-ANA", "Ana Compatible")
    _teacher(db_session, client, "H5-BEA", "Bea Ocupada")
    _teacher(db_session, client, "H5-CRIS", "Cris Fuera", start="14:00", end="18:00")
    db_session.add_all([Teacher(ci="H5-DORA", full_name="Dora Sin Datos"),
                        Teacher(ci="H5-EVA", full_name="Eva De Baja", is_active=False)])
    db_session.flush()
    assert _assign(client, draft["id"], clash["id"], "H5-BEA").status_code == 201
    return draft, block


def test_the_default_response_is_exactly_what_clients_got_before(client, db_session):
    draft, block = _world(client, db_session)

    response = client.get(_url(draft, block), params={"effective_from": "2026-01-01"})

    assert response.status_code == 200, response.text
    assert response.json() == {
        "items": [{"ci": "H5-ANA", "full_name": "Ana Compatible"}],
        "total": 1, "page": 1, "per_page": 20,
    }


def test_explain_adds_the_reason_counts_without_changing_the_list(client, db_session):
    draft, block = _world(client, db_session)

    response = client.get(_url(draft, block), params={"effective_from": "2026-01-01", "explain": "true"})

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["items"] == [{"ci": "H5-ANA", "full_name": "Ana Compatible"}]
    assert body["total"] == 1
    # Dora has no availability loaded, Cris only elsewhere, Bea covers the block but crosses another one.
    # Eva (dado de baja) is not counted.
    assert body["diagnostics"] == {"without_availability": 1, "outside_availability": 1, "with_conflicts": 1}


def test_explain_tells_an_empty_list_apart_from_missing_availability(client, db_session):
    _program, offering, group_a, _group_b, room_a, _room_b, draft = _seed_catalog(client)
    block = _block(client, draft, offering, group_a, room_a)
    db_session.add_all([Teacher(ci="H5-X1", full_name="Uno"), Teacher(ci="H5-X2", full_name="Dos")])
    db_session.flush()

    body = client.get(_url(draft, block), params={"effective_from": "2026-01-01", "explain": "true"}).json()

    assert body["items"] == [] and body["total"] == 0
    assert body["diagnostics"] == {"without_availability": 2, "outside_availability": 0, "with_conflicts": 0}


def test_include_unavailable_lists_the_others_after_the_compatible_ones_and_labels_each(client, db_session):
    draft, block = _world(client, db_session)

    response = client.get(_url(draft, block), params={
        "effective_from": "2026-01-01", "include_unavailable": "true", "explain": "true"})

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["items"] == [
        {"ci": "H5-ANA", "full_name": "Ana Compatible", "availability": "covers"},
        {"ci": "H5-CRIS", "full_name": "Cris Fuera", "availability": "outside"},
        {"ci": "H5-DORA", "full_name": "Dora Sin Datos", "availability": "none"},
    ]
    assert body["total"] == 3
    # The crossing teacher is never offered: they stay in the «con cruces» count.
    assert body["diagnostics"] == {"without_availability": 1, "outside_availability": 1, "with_conflicts": 1}


def test_include_unavailable_keeps_search_and_pagination(client, db_session):
    draft, block = _world(client, db_session)

    searched = client.get(_url(draft, block), params={
        "effective_from": "2026-01-01", "include_unavailable": "true", "search": "dora"}).json()
    paged = client.get(_url(draft, block), params={
        "effective_from": "2026-01-01", "include_unavailable": "true", "page": 2, "per_page": 2}).json()

    assert [item["ci"] for item in searched["items"]] == ["H5-DORA"]
    assert [item["ci"] for item in paged["items"]] == ["H5-DORA"]
    assert (paged["total"], paged["page"], paged["per_page"]) == (3, 2, 2)


def test_assigning_a_teacher_without_availability_is_still_refused(client, db_session):
    draft, block = _world(client, db_session)

    response = _assign(client, draft["id"], block["id"], "H5-DORA")

    assert response.status_code == 409
    assert response.json()["detail"] == "El docente no tiene una disponibilidad activa que cubra completamente este bloque."
