"""Phase 1 (S1): one temporary password per teacher who never logged in, delivered once as a CSV."""
from __future__ import annotations

import csv
import io
import logging
from datetime import datetime

import pytest

from app.models.activity_log import ActivityLog
from app.models.user import User
from app.services import teacher_access_service as svc
from app.services.auth_service import AuthService, auth_service

PREVIEW = "/api/users/teacher-access/shared-password/preview"
RESET = "/api/users/teacher-access/shared-password/reset"
LOGIN = "/api/auth/login"
SHARED_DEFAULT = "Shared-Default-Password-2026"
CSV_HEADER = ["CI", "Nombre", "Clave temporal"]


def _user(db_session, ci: str, *, role: str = "docente", last_login=None, must_change=True, active=True) -> User:
    user = User(
        ci=ci,
        full_name=f"Docente {ci}",
        password_hash=auth_service.hash_password(SHARED_DEFAULT),
        role=role,
        teacher_ci=ci if role == "docente" else None,
        is_active=active,
        must_change_password=must_change,
        last_login=last_login,
    )
    db_session.add(user)
    db_session.flush()
    return user


@pytest.fixture
def staff(db_session) -> dict[str, User]:
    """Two teachers in the target state and one user for each way of being out of it."""
    return {
        "a": _user(db_session, "9100001"),
        "b": _user(db_session, "9100002"),
        "logged_in": _user(db_session, "9100003", last_login=datetime(2026, 1, 5, 8, 0)),
        "chosen": _user(db_session, "9100004", must_change=False),
        "inactive": _user(db_session, "9100005", active=False),
        "admin": _user(db_session, "9100006", role="admin"),
    }


def _hashes(db_session) -> dict[str, str]:
    return {user.ci: user.password_hash for user in db_session.query(User).all()}


def _rows(response) -> list[dict[str, str]]:
    text = response.content.decode("utf-8")
    assert text.startswith("\ufeff")
    return list(csv.DictReader(io.StringIO(text.lstrip("\ufeff"))))


def _login(client, ci: str, password: str):
    return client.post(LOGIN, json={"ci": ci, "password": password}, headers={"Authorization": ""})


def _cost(password_hash: str) -> str:
    return password_hash.split("$")[2]


def test_preview_counts_only_active_teachers_who_never_logged_in_and_must_change(client, db_session, staff):
    before = _hashes(db_session)

    response = client.get(PREVIEW)

    assert response.status_code == 200
    assert response.json() == {"count": 2}
    assert response.headers["cache-control"] == "no-store"
    assert _hashes(db_session) == before
    assert db_session.query(ActivityLog).filter_by(action="reset_shared_passwords").count() == 0


def test_preview_is_zero_without_candidates(client, db_session):
    assert client.get(PREVIEW).json() == {"count": 0}


def test_reset_returns_one_csv_row_per_affected_teacher_and_nothing_else(client, db_session, staff):
    response = client.post(RESET)

    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("text/csv")
    assert response.headers["cache-control"] == "no-store"
    assert "attachment" in response.headers["content-disposition"]
    assert response.headers["x-reset-count"] == "2"
    assert response.content.decode("utf-8").splitlines()[0].lstrip("\ufeff") == ",".join(CSV_HEADER)
    rows = _rows(response)
    assert {row["CI"]: row["Nombre"] for row in rows} == {"9100001": "Docente 9100001", "9100002": "Docente 9100002"}
    assert len({row["Clave temporal"] for row in rows}) == 2
    assert all(len(row["Clave temporal"]) >= 11 for row in rows)


def test_reset_leaves_every_other_user_untouched(client, db_session, staff):
    before = _hashes(db_session)

    client.post(RESET)

    after = _hashes(db_session)
    for key in ("logged_in", "chosen", "inactive", "admin"):
        assert after[staff[key].ci] == before[staff[key].ci]
    for key in ("a", "b"):
        assert after[staff[key].ci] != before[staff[key].ci]
    assert db_session.query(User).filter_by(ci="9100004").one().must_change_password is False


def test_each_new_password_logs_in_forces_a_change_and_the_shared_one_stops_working(client, db_session, staff):
    rows = _rows(client.post(RESET))

    for row in rows:
        login = _login(client, row["CI"], row["Clave temporal"])
        assert login.status_code == 200, login.text
        assert login.json()["must_change_password"] is True
    other = {"9100001": "9100002", "9100002": "9100001"}
    for ci, other_ci in other.items():
        password = {row["CI"]: row["Clave temporal"] for row in rows}[other_ci]
        assert _login(client, ci, password).status_code == 401


def test_shared_default_password_no_longer_opens_the_reset_accounts(client, db_session, staff):
    assert _login(client, "9100001", SHARED_DEFAULT).status_code == 200
    db_session.query(User).filter_by(ci="9100001").one().last_login = None
    db_session.flush()

    client.post(RESET)

    for ci in ("9100001", "9100002"):
        assert _login(client, ci, SHARED_DEFAULT).status_code == 401
    assert _login(client, "9100003", SHARED_DEFAULT).status_code == 200


def test_new_hashes_use_the_temporary_cost_and_never_store_the_password(client, db_session, staff):
    rows = _rows(client.post(RESET))

    for row in rows:
        stored = db_session.query(User).filter_by(ci=row["CI"]).one().password_hash
        assert _cost(stored) == "08"
        assert row["Clave temporal"] not in stored
        assert AuthService.pwd_context.verify(row["Clave temporal"], stored)
    assert _cost(db_session.query(User).filter_by(ci="9100003").one().password_hash) != "08"


def test_passwords_are_neither_logged_nor_stored_in_activity_and_the_audit_row_carries_the_count(
    client, db_session, staff, caplog
):
    with caplog.at_level(logging.DEBUG):
        rows = _rows(client.post(RESET))

    for row in rows:
        assert row["Clave temporal"] not in caplog.text
        for entry in db_session.query(ActivityLog).all():
            assert row["Clave temporal"] not in f"{entry.description} {entry.details}"
    entry = db_session.query(ActivityLog).filter_by(action="reset_shared_passwords").one()
    assert (entry.category, entry.status, entry.user_ci) == ("users", "success", "TEST_ADMIN_9999")
    assert entry.details == {"count": 2}
    assert "2" in entry.description
    assert "9100001" not in f"{entry.description} {entry.details}"


def test_running_again_only_affects_teachers_still_in_that_state(client, db_session, staff):
    first = {row["CI"]: row["Clave temporal"] for row in _rows(client.post(RESET))}
    assert _login(client, "9100001", first["9100001"]).status_code == 200  # a logs in: out of the state

    assert client.get(PREVIEW).json() == {"count": 1}
    second = _rows(client.post(RESET))

    assert [row["CI"] for row in second] == ["9100002"]
    assert second[0]["Clave temporal"] != first["9100002"]
    assert _login(client, "9100002", first["9100002"]).status_code == 401
    assert _login(client, "9100002", second[0]["Clave temporal"]).status_code == 200
    assert _login(client, "9100001", first["9100001"]).status_code == 200


def test_reset_without_candidates_returns_a_header_only_csv_and_audits_zero(client, db_session):
    response = client.post(RESET)

    assert response.status_code == 200
    assert response.headers["x-reset-count"] == "0"
    assert _rows(response) == []
    assert db_session.query(ActivityLog).filter_by(action="reset_shared_passwords").one().details == {"count": 0}


def test_a_failure_halfway_changes_no_password_and_returns_no_csv(client, db_session, staff, monkeypatch):
    db_session.commit()  # the request's rollback must only undo the reset, not the fixture rows
    before = _hashes(db_session)
    calls = []

    def flaky():
        calls.append(1)
        if len(calls) == 2:
            raise RuntimeError("boom")
        return "abcd-efgh-jkm"

    monkeypatch.setattr("app.services.teacher_access_service.generate_temporary_password", flaky)

    response = client.post(RESET)

    assert response.status_code == 500
    assert response.json() == {"detail": "No se pudieron generar las contraseñas temporales"}
    assert "text/csv" not in response.headers["content-type"]
    assert _hashes(db_session) == before
    assert db_session.query(ActivityLog).filter_by(action="reset_shared_passwords").count() == 0


def test_formula_cells_are_neutralised_in_the_csv(client, db_session, staff):
    staff["a"].full_name = "=HYPERLINK(1)"
    db_session.flush()

    rows = {row["CI"]: row for row in _rows(client.post(RESET))}

    assert rows["9100001"]["Nombre"] == "'=HYPERLINK(1)"


@pytest.mark.parametrize("method,url", [("get", PREVIEW), ("post", RESET)])
def test_only_admins_can_use_it(client, db_session, staff, method, url):
    before = _hashes(db_session)

    anonymous = getattr(client, method)(url, headers={"Authorization": ""})
    assert anonymous.status_code == 401

    token = auth_service.create_access_token(data={"sub": str(staff["a"].id), "role": "docente"})
    docente = getattr(client, method)(url, headers={"Authorization": f"Bearer {token}"})
    assert docente.status_code == 403
    assert "text/csv" not in docente.headers.get("content-type", "")
    assert _hashes(db_session) == before
    assert db_session.query(ActivityLog).filter_by(action="reset_shared_passwords").count() == 0


def test_existing_single_user_reset_still_works(client, db_session, staff):
    response = client.post(
        f"/api/users/{staff['logged_in'].id}/reset-password", json={"new_password": "Chosen-Password-1"}
    )

    assert response.status_code == 200
    assert _login(client, "9100003", "Chosen-Password-1").status_code == 200


def test_reset_skips_boundaries_and_reissues_only_pending(db_session):
    target = _user(db_session, "P1V-T")
    others = [
        _user(db_session, "P1V-I", active=False),
        _user(db_session, "P1V-N", must_change=False),
        _user(db_session, "P1V-A", role="admin"),
        _user(db_session, "P1V-L", last_login=datetime(2026, 12, 1)),
    ]
    before = {u.ci: u.password_hash for u in others}

    issued = {c["ci"] for c in svc.reset_awaiting_first_login(db_session)}

    assert "P1V-T" in issued and not issued & set(before)
    assert all(u.password_hash == before[u.ci] for u in others)
    assert not auth_service.verify_password(SHARED_DEFAULT, target.password_hash)
    target.last_login = datetime(2026, 12, 2)
    db_session.flush()
    assert "P1V-T" not in {c["ci"] for c in svc.reset_awaiting_first_login(db_session)}
    assert svc.credentials_csv([]) == "\ufeffCI,Nombre,Clave temporal\r\n"
