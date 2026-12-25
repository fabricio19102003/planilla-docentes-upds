"""The endpoints touched by the N+1 fixes answer exactly what they answered before (phase0-hardening S5).

``tests/fixtures/phase0/*.json`` hold the responses captured from the code before the change, for the fixed data of
``build_world``. ISO datetimes (the clock of the test run) are masked; everything else, ids included, is
compared as is. Set ``PHASE0_CAPTURE=1`` to rewrite the fixtures (only to record a deliberate change of the contract).
"""
from __future__ import annotations

import itertools
import json
import os
import re
from pathlib import Path

import pytest

from tests import test_reenrollment_eligibility
from tests.test_query_budgets import ADMIN, PORTAL, build_world, frozen_today  # noqa: F401 (autouse fixture)
from tests.test_reenrollment_api import _assign, _group, _ready, _student_token
from tests.test_reenrollment_eligibility import I_2025, I_2026, _load
from tests.test_student_accounts import _as

# These tests start from a request Finance has in order: the plantillas are not what they check.
pytestmark = pytest.mark.usefixtures("finance_in_order")

FIXTURES = Path(__file__).parent / "fixtures" / "phase0"
CAPTURE = os.environ.get("PHASE0_CAPTURE") == "1"
CLOCK = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)?$")


def _masked(value):
    if isinstance(value, dict):
        return {key: _masked(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_masked(item) for item in value]
    if isinstance(value, str) and CLOCK.match(value):
        return "<datetime>"
    return value


@pytest.fixture
def world(client, db_session, monkeypatch):
    # The legacy registration ids come from a process-wide counter: restart it so the data is the same in any order.
    monkeypatch.setattr(test_reenrollment_eligibility, "_REGISTRATION_IDS", itertools.count(50_000))
    if db_session.get_bind().dialect.name != "sqlite":
        pytest.skip("the captured ids are those of a fresh SQLite database")
    world = build_world(client, db_session)
    # Registro gives the recursado subject of the request a group: items with a group take the eager-loading path.
    first_semester = _group(db_session, 1, "M-01")
    _ready(db_session, first_semester)
    _assign(client, world["request_id"], "LIN 0130", first_semester)
    # A student with a longer history, no request yet, who sees the open window with its places.
    good = _load(db_session, "BUD-GOOD", [
        ("Anatomía Humana I MRF-0100", "Aprobado", 80, I_2025),
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica y Biología Molecular II FUN-0200", "Aprobado", 70, I_2026),
        ("Caso Básico Clínico Integrador II CBC-0200", "Retirado", 0, I_2026),
    ])
    world["good_token"] = _student_token(client, good)
    world["good_id"] = good.id
    return world


def _check(client, db_session, name: str, path: str, headers=None) -> None:
    db_session.flush()
    db_session.expunge_all()
    response = client.get(path, headers=headers)
    assert response.status_code == 200, response.text
    body = json.dumps(_masked(response.json()), indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    target = FIXTURES / f"{name}.json"
    if CAPTURE:
        FIXTURES.mkdir(parents=True, exist_ok=True)
        target.write_text(body, encoding="utf-8")
    assert body == target.read_text(encoding="utf-8"), f"{path} no longer answers what {target.name} recorded"


def test_the_student_portal_answers_what_it_answered_before(client, db_session, world):
    failing, good = _as(world["token"]), _as(world["good_token"])
    for name, path, headers in (
        ("me_failing", f"{PORTAL}/me", failing),
        ("me_good", f"{PORTAL}/me", good),
        ("history_failing", f"{PORTAL}/history", failing),
        ("history_good", f"{PORTAL}/history", good),
        ("reenrollment_failing", f"{PORTAL}/reenrollment", failing),
        ("reenrollment_good", f"{PORTAL}/reenrollment", good),
        ("intensive_courses_failing", f"{PORTAL}/intensive-courses", failing),
        ("intensive_courses_good", f"{PORTAL}/intensive-courses", good),
    ):
        _check(client, db_session, name, path, headers)


def test_the_staff_screens_answer_what_they_answered_before(client, db_session, world):
    _check(client, db_session, "admin_inbox", f"{ADMIN}/requests")
    _check(client, db_session, "admin_inbox_page_2", f"{ADMIN}/requests?page=2&page_size=10")
    _check(client, db_session, "admin_request_detail", f"{ADMIN}/requests/{world['request_id']}")
    _check(client, db_session, "admin_student_detail",
           f"/api/admin/academic-records/students/{world['good_id']}")
