"""Whoever resolves or moves a ticket becomes its assignee (enrollment-changes C22): re-enrollment requests, changes and
financial tickets. The intensive ones are in ``test_ticket_takeover_intensive``."""
from __future__ import annotations

import pytest

from app.models.activity_log import ActivityLog
from app.models.user import User
from tests.cuts_support import resolve_ticket
from tests.reenrollment_change_support import (  # noqa: F401  (fixtures)
    DIF20, REGULAR, STAFF, TICKETS, created, today, world,
)
from tests.test_reenrollment_api import ADMIN
from tests.test_reenrollment_tickets import OBSERVATION, _me, _staff

REASON = "Pidió anular en ventanilla"
PREVIOUS = [None, "me", "other"]


def _ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def _people(world) -> dict:
    me = _me(world.client, world.db)
    other = world.db.query(User).filter(User.ci == "C22-OTHER").one_or_none() or _staff(
        world.db, "C22-OTHER", "Registro Dos")
    return {"me": me.id, "other": other.id, None: None}


def assert_history(events_before, events_after, previous, ids):
    """One «assigned» entry when the ticket changes hands, none when it was already mine."""
    new = [e for e in events_after[len(events_before):] if e["kind"] in ("assigned", "unassigned")]
    if previous == "me":
        assert new == []
        return
    [event] = new
    assert (event["kind"], event["actor_user_id"]) == ("assigned", ids["me"])
    assert (event["details"]["previous_id"], event["details"]["assignee_id"]) == (ids[previous], ids["me"])


# ── Re-enrollment requests ───────────────────────────────────────────────────

def _pending(world):
    return world.completed(complete=False)


def _completed(world):
    return world.completed()


def _annulled(world):
    request_id = world.completed(complete=False)
    _ok(world.client.post(f"{ADMIN}/requests/{request_id}/annul", json={"reason": REASON}))
    return request_id


REQUEST_ACTIONS = {
    "complete": (_pending, "complete", None),
    "observe": (_pending, "observe", OBSERVATION),
    "reopen": (_completed, "reopen", None),
    "annul": (_pending, "annul", {"reason": REASON}),
    "reopen-annulled": (_annulled, "reopen", None),
}


@pytest.mark.parametrize("previous", PREVIOUS)
@pytest.mark.parametrize("action", REQUEST_ACTIONS)
def test_acting_on_a_request_takes_it(world, action, previous):
    prepare, path, body = REQUEST_ACTIONS[action]
    request_id = prepare(world)
    ids = _people(world)
    url = f"{ADMIN}/requests/{request_id}"
    _ok(world.client.put(f"{url}/assignee", json={"user_id": ids[previous]}))
    before = _ok(world.client.get(f"{url}/events"))

    done = _ok(world.client.post(f"{url}/{path}", json=body))

    assert done["assignee"]["id"] == ids["me"]
    assert_history(before, _ok(world.client.get(f"{url}/events")), previous, ids)


def test_a_refused_action_takes_nothing(world):
    request_id = world.completed()
    ids = _people(world)
    url = f"{ADMIN}/requests/{request_id}"
    _ok(world.client.put(f"{url}/assignee", json={"user_id": ids["other"]}))
    before = _ok(world.client.get(f"{url}/events"))

    refused = world.client.post(f"{url}/annul", json={"reason": REASON})

    assert refused.status_code == 409, refused.text
    assert _ok(world.client.get(url))["assignee"]["id"] == ids["other"]
    assert _ok(world.client.get(f"{url}/events")) == before


# ── Changes ──────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("previous", PREVIOUS)
@pytest.mark.parametrize("action, body", [
    ("complete", {"saads_done": True}), ("reject", {"reason": "Ya no hay tiempo"}),
])
def test_resolving_a_change_takes_it_and_not_its_request(world, action, body, previous):
    world.open_dates()
    request_id = world.completed()
    change = created(world.ask())
    ids = _people(world)
    request_assignee = world.request_detail(request_id)["assignee"]
    url = f"{STAFF}/{change['id']}"
    _ok(world.client.put(f"{url}/assignee", json={"user_id": ids[previous]}))
    before = world.detail(change["id"])["events"]

    done = _ok(world.client.post(f"{url}/{action}", json=body))

    assert done["assignee"]["id"] == ids["me"]
    assert_history(before, done["events"], previous, ids)
    assert world.request_detail(request_id)["assignee"] == request_assignee


# ── Financial tickets ────────────────────────────────────────────────────────

def _money_ticket(world):
    """Annulling a paid request leaves its money in a ticket."""
    request_id = world.completed(complete=False)
    _ok(world.client.post(f"{ADMIN}/requests/{request_id}/annul", json={"reason": REASON}))
    [ticket] = _ok(world.client.get(TICKETS, params={"status": "abierto"}))["items"]
    return request_id, ticket["id"]


def _logged(db, action) -> dict:
    db.expire_all()
    return db.query(ActivityLog).filter(ActivityLog.action == action).one().details


def _act(world, action, ticket_id):
    if action == "resolve":
        return resolve_ticket(world.client, ticket_id, {"reason": "Devolver en caja", "payment": "not_usable"})
    return world.client.post(f"{TICKETS}/{ticket_id}/correct",
                             json={"reason": "Sí puede usarse", "payment": "usable"})


@pytest.mark.parametrize("previous", PREVIOUS)
@pytest.mark.parametrize("action", ["resolve", "correct"])
def test_resolving_or_correcting_a_financial_ticket_takes_it(world, action, previous):
    _request_id, ticket_id = _money_ticket(world)
    if action == "correct":
        _ok(_act(world, "resolve", ticket_id))
    ids = _people(world)
    _ok(world.client.put(f"{TICKETS}/{ticket_id}/assignee", json={"user_id": ids[previous]}))

    done = _ok(_act(world, action, ticket_id))

    assert done["assignee"]["id"] == ids["me"]
    # Financial tickets have no history of their own: the activity log keeps the reassignment.
    details = _logged(world.db, f"{action}_financial_ticket")
    if previous == "me":
        assert "previous_assignee_id" not in details
    else:
        assert (details["previous_assignee_id"], details["assignee_id"]) == (ids[previous], ids["me"])


def test_what_closes_by_itself_keeps_its_assignee(world):
    request_id, ticket_id = _money_ticket(world)
    ids = _people(world)
    _ok(world.client.put(f"{TICKETS}/{ticket_id}/assignee", json={"user_id": ids["other"]}))

    _ok(world.client.post(f"{ADMIN}/requests/{request_id}/reopen"))

    ticket = _ok(world.client.get(f"{TICKETS}/{ticket_id}"))
    assert (ticket["status"], ticket["resolved_via"] != "registro", ticket["assignee"]["id"]) == (
        "resuelto", True, ids["other"])


def test_taking_a_ticket_somebody_else_has_is_still_refused(world):
    _request_id, ticket_id = _money_ticket(world)
    ids = _people(world)
    url = f"{TICKETS}/{ticket_id}/assignee"
    _ok(world.client.put(url, json={"user_id": ids["other"]}))

    refused = world.client.put(url, json={"user_id": ids["me"], "expected_user_id": None})

    assert refused.status_code == 409, refused.text
    # Dropping it on «Por atender» frees it, whoever had it.
    assert _ok(world.client.put(url, json={"user_id": None}))["assignee"] is None
