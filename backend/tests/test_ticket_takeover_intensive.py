"""Whoever resolves or moves an intensive request becomes its assignee (enrollment-changes C22)."""
from __future__ import annotations

from datetime import date, timedelta

import pytest

from app.models.user import User
from tests.test_intensive_courses_api import (  # noqa: F401 - fixtures
    ADMIN, catalog, configured, frozen_today, set_today, world,
)
from tests.test_intensive_tickets import _close, _course, _join, _staff, _ticket
from tests.test_reenrollment_api import _student_token
from tests.test_reenrollment_tickets import _me
from tests.test_ticket_takeover import PREVIOUS, _ok, assert_history

pytestmark = pytest.mark.usefixtures("finance_in_order")

OBSERVATION = {"reason": "otro", "message": "Mensaje válido"}


def _paid(client, db_session, world):
    course = _course(client)
    _join(client, _student_token(client, world["failing"], paid=False), course)
    return course, _ticket(client, course, "IC-FAIL")["id"]


def _closed(client, db_session, world):
    course, ticket_id = _paid(client, db_session, world)
    _close(client, course)
    return course, ticket_id


def _completed(client, db_session, world):
    course, ticket_id = _closed(client, db_session, world)
    _ok(client.post(f"{ADMIN}/enrollments/{ticket_id}/complete"))
    return course, ticket_id


def _annulled(client, db_session, world):
    course, ticket_id = _paid(client, db_session, world)
    _ok(client.post(f"{ADMIN}/enrollments/{ticket_id}/annul", json={"reason": "Pidió anular"}))
    return course, ticket_id


def _ids(client, db_session) -> dict:
    me = _me(client, db_session)
    other = db_session.query(User).filter(User.ci == "C22-OTHER").one_or_none() or _staff(
        db_session, ci="C22-OTHER", name="Registro Tres")
    return {"me": me.id, "other": other.id, None: None}


def _not_open(client, course):
    set_today(date.fromisoformat(course["payment_ends_on"]) + timedelta(days=1))
    return client.post(f"{ADMIN}/{course['id']}/close", json={"decision": "not_open"})


ACTIONS = {
    "complete": (_closed, lambda client, course, t: client.post(f"{ADMIN}/enrollments/{t}/complete")),
    "observe": (_paid, lambda client, course, t: client.post(f"{ADMIN}/enrollments/{t}/observe", json=OBSERVATION)),
    "reopen": (_completed, lambda client, course, t: client.post(f"{ADMIN}/enrollments/{t}/reopen")),
    "annul": (_paid, lambda client, course, t: client.post(
        f"{ADMIN}/enrollments/{t}/annul", json={"reason": "Pidió anular"})),
    "reopen-annulled": (_annulled, lambda client, course, t: client.post(f"{ADMIN}/enrollments/{t}/reopen")),
    "close-without-opening": (_paid, lambda client, course, t: _not_open(client, course)),
}


@pytest.mark.parametrize("previous", PREVIOUS)
@pytest.mark.parametrize("action", ACTIONS)
def test_acting_on_an_intensive_request_takes_it(client, db_session, world, action, previous):
    prepare, act = ACTIONS[action]
    course, ticket_id = prepare(client, db_session, world)
    ids = _ids(client, db_session)
    url = f"{ADMIN}/enrollments/{ticket_id}"
    _ok(client.put(f"{url}/assignee", json={"user_id": ids[previous]}))
    before = _ok(client.get(url))["events"]

    _ok(act(client, course, ticket_id))

    ticket = _ok(client.get(url))
    assert ticket["assignee"]["id"] == ids["me"]
    assert_history(before, ticket["events"], previous, ids)


def test_confirming_a_course_assigns_nobody(client, db_session, world):
    course, ticket_id = _closed(client, db_session, world)

    assert _ok(client.get(f"{ADMIN}/enrollments/{ticket_id}"))["assignee"] is None
