"""Phase 0 auth hardening (S6): per-teacher temporary passwords and a staff login that reveals nothing."""
from __future__ import annotations

import copy
import logging

import pytest

from app.config import settings
from app.models.activity_log import ActivityLog
from app.models.user import User
from app.services.auth_service import AuthService
from tests.test_designation_import_workflow import apply, preview, synthetic_envelope

LOGIN = "/api/auth/login"
ADMIN_CI = "TEST_ADMIN_9999"
ADMIN_PASSWORD = "testpass123"
WRONG_PASSWORD = "not-the-password-1A"
LOGIN_FAILED = "CI o contraseña incorrectos"
DISABLED = "Tu cuenta ha sido deshabilitada"
SHARED_DEFAULT = "Shared-Default-Password-2026"


def _envelope(*teacher_cis: str) -> dict:
    """The synthetic audit envelope with one designation row per teacher CI."""
    envelope = synthetic_envelope()
    template = envelope["rows"][0]
    envelope["rows"] = []
    for index, ci in enumerate(teacher_cis, start=1):
        row = copy.deepcopy(template)
        row["identity"]["teacher_ci"] = ci
        row["identity"]["official_name_normalized"] = f"DOCENTE SINTETICO {ci}"
        row["designation"]["teacher_ci"] = ci
        row["source"] = {"row": index}
        envelope["rows"].append(row)
    return envelope


def _import(client, payload: dict):
    digest = preview(client, payload).json()["digest"]
    return apply(client, payload, digest)


def _login(client, ci: str, password: str):
    return client.post(LOGIN, json={"ci": ci, "password": password})


@pytest.fixture
def admin(client, db_session) -> User:
    """The admin the ``client`` fixture authenticates as."""
    return db_session.query(User).filter(User.ci == ADMIN_CI).one()


# ── S6: temporary passwords for new teacher accounts ─────────────────────────


def test_import_returns_each_new_teacher_a_different_temporary_password_that_logs_in(client, db_session):
    response = _import(client, _envelope("9000001", "9000002"))

    assert response.status_code == 201, response.text
    credentials = {item["ci"]: item for item in response.json()["teacher_credentials"]}
    assert set(credentials) == {"9000001", "9000002"}
    assert credentials["9000001"]["full_name"] == "DOCENTE SINTETICO 9000001"
    passwords = [item["temporary_password"] for item in credentials.values()]
    assert len(set(passwords)) == 2
    assert all(len(password) >= 11 for password in passwords)
    for ci, item in credentials.items():
        login = _login(client, ci, item["temporary_password"])
        assert login.status_code == 200, login.text
        assert login.json()["must_change_password"] is True
    assert db_session.query(User).filter_by(role="docente", must_change_password=True).count() == 2


def test_shared_default_password_no_longer_opens_new_teacher_accounts(client, monkeypatch):
    monkeypatch.setattr(settings, "DOCENTE_DEFAULT_PASSWORD", SHARED_DEFAULT)

    response = _import(client, _envelope("9000001"))

    assert response.status_code == 201, response.text
    rejected = _login(client, "9000001", SHARED_DEFAULT)
    assert rejected.status_code == 401
    assert rejected.json() == {"detail": LOGIN_FAILED}


def test_preview_and_repeated_import_never_expose_credentials(client):
    payload = _envelope("9000001")
    first_preview = preview(client, payload)
    assert first_preview.status_code == 200
    assert "teacher_credentials" not in first_preview.json()
    first = apply(client, payload, first_preview.json()["digest"])
    password = first.json()["teacher_credentials"][0]["temporary_password"]

    repeated = _import(client, payload)

    assert repeated.status_code == 201
    assert repeated.json()["teacher_credentials"] == []
    assert _login(client, "9000001", password).status_code == 200


def test_temporary_passwords_are_neither_logged_nor_stored_in_activity(client, db_session, caplog):
    with caplog.at_level(logging.DEBUG):
        response = _import(client, _envelope("9000001"))
    password = response.json()["teacher_credentials"][0]["temporary_password"]

    assert password not in caplog.text
    for entry in db_session.query(ActivityLog).all():
        assert password not in f"{entry.description} {entry.details}"
    assert password not in db_session.query(User).filter_by(ci="9000001").one().password_hash


def _cost(password_hash: str) -> str:
    return password_hash.split("$")[2]


def test_temporary_password_hash_uses_the_low_cost_and_the_chosen_one_the_normal_cost(client, db_session):
    response = _import(client, _envelope("9000001"))
    temporary = response.json()["teacher_credentials"][0]["temporary_password"]

    stored = db_session.query(User).filter_by(ci="9000001").one().password_hash
    assert _cost(stored) == "08"
    assert AuthService.pwd_context.verify(temporary, stored)
    token = _login(client, "9000001", temporary).json()["access_token"]

    chosen = "Chosen-Password-1"
    changed = client.put(
        "/api/auth/change-password",
        json={"current_password": temporary, "new_password": chosen},
        headers={"Authorization": f"Bearer {token}"},
    )

    assert changed.status_code == 200, changed.text
    stored = db_session.query(User).filter_by(ci="9000001").one().password_hash
    assert _cost(stored) == _cost(AuthService().hash_password("any")) != "08"
    assert _login(client, "9000001", chosen).status_code == 200
    assert _login(client, "9000001", temporary).status_code == 401


def test_hash_password_keeps_the_normal_cost_for_every_other_caller():
    assert _cost(AuthService().hash_password("any")) == _cost(AuthService.pwd_context.hash("any"))
    assert _cost(AuthService().hash_password("any", rounds=8)) == "08"


# ── S6: staff login does not tell accounts apart ─────────────────────────────


def _disable(db_session, ci: str) -> None:
    db_session.query(User).filter(User.ci == ci).one().is_active = False
    db_session.flush()


@pytest.fixture
def verify_calls(monkeypatch) -> list[str]:
    """Every bcrypt verification the login performs (the cost an observer measures as time)."""
    calls: list[str] = []
    real = AuthService.pwd_context.verify

    def spy(secret, hash=None, *args, **kwargs):
        calls.append(hash)
        return real(secret, hash, *args, **kwargs)

    monkeypatch.setattr(AuthService.pwd_context, "verify", spy)
    return calls


@pytest.mark.parametrize("ci,password", [("0000000", WRONG_PASSWORD), (ADMIN_CI, WRONG_PASSWORD)])
def test_unknown_ci_and_wrong_password_get_the_same_401(client, admin, verify_calls, ci, password):
    response = _login(client, ci, password)

    assert response.status_code == 401
    assert response.json() == {"detail": LOGIN_FAILED}
    assert response.headers["www-authenticate"] == "Bearer"
    assert len(verify_calls) == 2  # once at each cost, whatever the outcome


def test_disabled_account_with_a_wrong_password_looks_like_an_unknown_ci(client, db_session, admin, verify_calls):
    _disable(db_session, ADMIN_CI)

    response = _login(client, ADMIN_CI, WRONG_PASSWORD)

    assert response.status_code == 401
    assert response.json() == {"detail": LOGIN_FAILED}
    assert len(verify_calls) == 2


def test_unknown_ci_verifies_against_hashes_of_the_same_costs_as_a_real_account(client, admin, verify_calls):
    _login(client, ADMIN_CI, WRONG_PASSWORD)
    real_calls = list(verify_calls)
    verify_calls.clear()
    _login(client, "0000000", WRONG_PASSWORD)

    assert real_calls[0] not in verify_calls  # the unknown CI never touches a real account's hash
    assert sorted(_cost(h) for h in verify_calls) == sorted(_cost(h) for h in real_calls)
    assert len({_cost(h) for h in verify_calls}) == 2


def test_disabled_account_is_only_told_apart_after_the_password_is_verified(client, db_session, admin, verify_calls):
    _disable(db_session, ADMIN_CI)

    response = _login(client, ADMIN_CI, ADMIN_PASSWORD)

    assert response.status_code == 403
    assert response.json()["detail"].startswith(DISABLED)
    assert len(verify_calls) == 2
    entry = db_session.query(ActivityLog).filter_by(action="login_disabled").one()
    assert (entry.status, entry.user_ci) == ("denied", ADMIN_CI)
    assert ADMIN_CI not in entry.description


def test_failed_logins_store_no_typed_ci_in_the_activity_log(client, db_session, admin):
    typed = "9876543-TYPED"
    assert _login(client, typed, WRONG_PASSWORD).status_code == 401
    assert _login(client, ADMIN_CI, WRONG_PASSWORD).status_code == 401

    entries = db_session.query(ActivityLog).filter_by(action="login_failed").all()
    assert len(entries) == 2
    for entry in entries:
        assert (entry.category, entry.status) == ("auth", "error")
        assert entry.user_id is None and entry.user_ci is None
        text = f"{entry.description} {entry.details}"
        assert typed not in text and ADMIN_CI not in text


# ── PRESERVE: a correct login still works exactly as before ──────────────────


def test_correct_staff_login_still_returns_a_token_and_logs_the_session(client, db_session, admin):
    response = _login(client, ADMIN_CI, ADMIN_PASSWORD)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["token_type"] == "bearer" and body["must_change_password"] is False
    assert body["user"]["ci"] == ADMIN_CI
    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {body['access_token']}"})
    assert me.status_code == 200 and me.json()["ci"] == ADMIN_CI
    entry = db_session.query(ActivityLog).filter_by(action="login").one()
    assert entry.description == "Inicio de sesión exitoso" and entry.user_ci == ADMIN_CI
