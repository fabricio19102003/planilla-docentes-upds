"""Staff leaderboard: who completed or observed the most re-enrollment requests (beui-components S4)."""
from __future__ import annotations

from datetime import date, datetime, timedelta

import pytest

from app.models.student_portal import ReenrollmentRequest, ReenrollmentRequestEvent, ReenrollmentWindow
from app.models.user import User
from app.services import reenrollment, reenrollment_leaderboard
from app.services.auth_service import auth_service
from tests.test_reenrollment_api import ADMIN, TODAY, _group, _ready, _student_token, _window
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as

ENDPOINT = f"{ADMIN}/leaderboard"
NOW = datetime(2026, 12, 10, 15, 0, 0)


@pytest.fixture(autouse=True)
def frozen_time(monkeypatch):
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: TODAY)
    monkeypatch.setattr(reenrollment_leaderboard, "utcnow", lambda: NOW)


@pytest.fixture
def world(client, db_session):
    students = [
        _load(db_session, f"LDB-{n}", [
            ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
            ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
        ])
        for n in range(8)
    ]
    group = _group(db_session, 3, "M-01")
    _ready(db_session, group)
    window = _window(client)
    return {"group": group, "window_id": window["id"], "students": students, "used": 0}


def _staff(db_session, ci, name, role="admin") -> User:
    user = User(ci=ci, full_name=name, role=role, is_active=True, password_hash=auth_service.hash_password("x" * 12))
    db_session.add(user)
    db_session.flush()
    return user


def _request(db_session, world, window_id=None) -> int:
    """A request of the next unused student, in the first window unless another one is given."""
    student = world["students"][world["used"]]
    world["used"] += 1
    row = ReenrollmentRequest(student_id=student.id, window_id=window_id or world["window_id"], target_semester=3,
                              main_group_id=world["group"].id, status="pendiente", snapshot={}, submitted_at=NOW)
    db_session.add(row)
    db_session.flush()
    return row.id


def _event(db_session, request_id, kind, user=None, name=None, at=NOW):
    db_session.add(ReenrollmentRequestEvent(
        request_id=request_id, kind=kind, actor_user_id=user.id if user else None,
        actor_name=name or (user.full_name if user else "Sin nombre"), created_at=at))
    db_session.flush()


def _rows(client, period="month", window_id=None):
    params = {"period": period, **({"window_id": window_id} if window_id is not None else {})}
    response = client.get(ENDPOINT, params=params)
    assert response.status_code == 200, response.text
    return response.json()


def _summary(payload):
    return [(r["rank"], r["full_name"], r["completed"], r["observed"], r["total"]) for r in payload["rows"]]


# ── Counting rule ────────────────────────────────────────────────────────────

def test_nobody_listed_when_nobody_completed_or_observed(client, db_session, world):
    ana = _staff(db_session, "LDB-ANA", "Ana")
    _event(db_session, _request(db_session, world), "submitted")
    _event(db_session, _request(db_session, world), "assigned", ana)

    assert _rows(client) == {"period": "month", "window_id": None, "rows": []}


def test_completed_and_observed_each_count_once_and_other_kinds_never(client, db_session, world):
    ana = _staff(db_session, "LDB-ANA", "Ana")
    first, second = _request(db_session, world), _request(db_session, world)
    for kind in ("scheduled", "note", "assigned", "unassigned", "submitted", "resubmitted", "cancelled", "reopened"):
        _event(db_session, first, kind, ana)
    _event(db_session, first, "completed", ana)
    _event(db_session, second, "observed", ana)

    payload = _rows(client)

    assert _summary(payload) == [(1, "Ana", 1, 1, 2)]
    assert payload["rows"][0]["user_id"] == ana.id


def test_a_request_reopened_and_completed_again_by_the_same_person_counts_once(client, db_session, world):
    ana = _staff(db_session, "LDB-ANA", "Ana")
    request_id = _request(db_session, world)
    for kind in ("completed", "reopened", "completed", "reopened", "completed"):
        _event(db_session, request_id, kind, ana)

    assert _summary(_rows(client)) == [(1, "Ana", 1, 0, 1)]


def test_observed_and_completed_by_the_same_person_on_one_request_count_one_each(client, db_session, world):
    ana = _staff(db_session, "LDB-ANA", "Ana")
    request_id = _request(db_session, world)
    _event(db_session, request_id, "observed", ana)
    _event(db_session, request_id, "reopened", ana)
    _event(db_session, request_id, "completed", ana)
    _event(db_session, request_id, "observed", ana)

    assert _summary(_rows(client)) == [(1, "Ana", 1, 1, 2)]


def test_two_people_on_the_same_request_each_get_their_own_count(client, db_session, world):
    ana, beto = _staff(db_session, "LDB-ANA", "Ana"), _staff(db_session, "LDB-BETO", "Beto")
    request_id = _request(db_session, world)
    _event(db_session, request_id, "observed", ana)
    _event(db_session, request_id, "completed", beto)

    assert _summary(_rows(client)) == [(1, "Beto", 1, 0, 1), (1, "Ana", 0, 1, 1)]


def test_a_deleted_user_is_grouped_by_the_name_kept_on_the_event(client, db_session, world):
    first, second, third = (_request(db_session, world) for _ in range(3))
    _event(db_session, first, "completed", None, "Carla Ex-Personal")
    _event(db_session, second, "observed", None, "Carla Ex-Personal")
    _event(db_session, third, "completed", None, "Otro Ex-Personal")

    payload = _rows(client)

    assert _summary(payload) == [(1, "Carla Ex-Personal", 1, 1, 2), (2, "Otro Ex-Personal", 1, 0, 1)]
    assert [r["user_id"] for r in payload["rows"]] == [None, None]


def test_a_rename_shows_the_current_name_of_the_user(client, db_session, world):
    ana = _staff(db_session, "LDB-ANA", "Ana Nueva")
    _event(db_session, _request(db_session, world), "completed", ana, "Ana Vieja")

    assert _summary(_rows(client)) == [(1, "Ana Nueva", 1, 0, 1)]


# ── Order and ranking ────────────────────────────────────────────────────────

def test_rows_sort_by_total_then_completed_then_name_with_competition_ranking(client, db_session, world):
    ana, beto, carla, dario = (_staff(db_session, f"LDB-{n}", n) for n in ("Ana", "Beto", "Carla", "Dario"))
    # Ana and Beto 2 each (Ana: 2 completed, Beto: 1+1); Carla and Dario 1 completed each.
    for person, kinds in ((ana, ("completed", "completed")), (beto, ("completed", "observed")),
                          (carla, ("completed",)), (dario, ("completed",))):
        for kind in kinds:
            _event(db_session, _request(db_session, world), kind, person)

    assert _summary(_rows(client)) == [
        (1, "Ana", 2, 0, 2), (1, "Beto", 1, 1, 2), (3, "Carla", 1, 0, 1), (3, "Dario", 1, 0, 1),
    ]


# ── Periods ──────────────────────────────────────────────────────────────────

def test_week_counts_the_last_seven_days_and_month_the_last_thirty(client, db_session, world):
    ana = _staff(db_session, "LDB-ANA", "Ana")
    cases = {
        "just_inside_week": NOW - timedelta(days=7),
        "just_outside_week": NOW - timedelta(days=7, seconds=1),
        "just_inside_month": NOW - timedelta(days=30),
        "just_outside_month": NOW - timedelta(days=30, seconds=1),
        "now": NOW,
    }
    for at in cases.values():
        _event(db_session, _request(db_session, world), "completed", ana, at=at)

    assert _summary(_rows(client, "week")) == [(1, "Ana", 2, 0, 2)]
    assert _summary(_rows(client, "month")) == [(1, "Ana", 4, 0, 4)]


def test_a_period_only_counts_distinct_pairs_inside_it(client, db_session, world):
    ana = _staff(db_session, "LDB-ANA", "Ana")
    request_id = _request(db_session, world)
    _event(db_session, request_id, "completed", ana, at=NOW - timedelta(days=20))
    _event(db_session, request_id, "completed", ana, at=NOW - timedelta(days=1))

    assert _summary(_rows(client, "week")) == [(1, "Ana", 1, 0, 1)]
    assert _summary(_rows(client, "month")) == [(1, "Ana", 1, 0, 1)]


def test_window_counts_only_the_events_of_that_windows_requests_whatever_their_age(client, db_session, world):
    ana, beto = _staff(db_session, "LDB-ANA", "Ana"), _staff(db_session, "LDB-BETO", "Beto")
    other = ReenrollmentWindow(term_code="II/2027", starts_on=date(2027, 6, 1), ends_on=date(2027, 6, 30))
    db_session.add(other)
    db_session.flush()
    _event(db_session, _request(db_session, world), "completed", ana, at=NOW - timedelta(days=90))
    _event(db_session, _request(db_session, world), "observed", beto)
    _event(db_session, _request(db_session, world, other.id), "completed", beto)

    payload = _rows(client, "window", world["window_id"])
    elsewhere = _rows(client, "window", other.id)

    assert (payload["period"], payload["window_id"]) == ("window", world["window_id"])
    assert _summary(payload) == [(1, "Ana", 1, 0, 1), (1, "Beto", 0, 1, 1)]
    assert _summary(elsewhere) == [(1, "Beto", 1, 0, 1)]


def test_window_needs_a_window_id_and_it_must_exist(client, world):
    assert client.get(ENDPOINT, params={"period": "window"}).status_code == 422
    unknown = client.get(ENDPOINT, params={"period": "window", "window_id": 99999})
    assert (unknown.status_code, unknown.json()["detail"]) == (404, "Ventana de rematrícula no encontrada")


def test_an_unknown_period_is_a_422(client, world):
    assert client.get(ENDPOINT, params={"period": "year"}).status_code == 422
    assert client.get(ENDPOINT).status_code == 422


# ── Access ───────────────────────────────────────────────────────────────────

def test_the_leaderboard_is_admin_only(client, db_session, world):
    docente = _staff(db_session, "LDB-DOC", "Docente", role="docente")
    student_token = _student_token(client, world["students"][0])
    authorization = client.headers.pop("Authorization")
    try:
        assert client.get(ENDPOINT, params={"period": "week"}).status_code == 401
        assert client.get(ENDPOINT, params={"period": "week"}, headers=_as(student_token)).status_code == 401
        client.headers["Authorization"] = "Bearer " + auth_service.create_access_token(
            {"sub": str(docente.id), "role": "docente"})
        assert client.get(ENDPOINT, params={"period": "week"}).status_code == 403
    finally:
        client.headers["Authorization"] = authorization
