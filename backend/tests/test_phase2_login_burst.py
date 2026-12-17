"""Phase 2 hardening S4 (d): a burst of staff logins is answered, none with a 503.

The request used to keep its pool slot (``get_db``) while bcrypt ran twice, so a burst of logins queued on the few
slots and the ones that waited longer than ``DB_POOL_TIMEOUT`` were answered 503. The login now gives the slot back
before bcrypt and takes it again only for the writes.

The burst goes through the real app and the real ``get_db`` on its own small pool; ``PHASE2_POSTGRES_URL`` runs the
same burst on Postgres with the production pool settings (10 + 5 connections, 10 s).
"""
from __future__ import annotations

import asyncio
import os
import time

import httpx
import pytest
import sqlalchemy as sa
from sqlalchemy.orm import sessionmaker

import app.models  # noqa: F401  (every table registered in the metadata)
from app import database
from app.config import Settings
from app.main import app
from app.models.activity_log import ActivityLog
from app.models.user import User
from app.services.auth_service import AuthService, auth_service

LOGIN = "/api/auth/login"
BURST = int(os.getenv("PHASE2_BURST", "80"))
PASSWORD = "Burst-Password-2026"
WRONG_PASSWORD = "not-the-password-1A"
POSTGRES_URL_VARIABLE = "PHASE2_POSTGRES_URL"


@pytest.fixture
def pool(tmp_path, monkeypatch):
    """The app's own pool: two slots and one second to get one, or the production sizes on Postgres."""
    url = os.getenv(POSTGRES_URL_VARIABLE)
    if url:
        config = Settings(_env_file=None, DATABASE_URL=url, ASYNC_DATABASE_URL=url)
        sizes = (config.DB_POOL_SIZE, config.DB_MAX_OVERFLOW, config.DB_POOL_TIMEOUT)
    else:
        url = f"sqlite:///{tmp_path / 'burst.db'}"
        sizes = (2, 0, 1)
        config = Settings(_env_file=None, DATABASE_URL=url, ASYNC_DATABASE_URL=url,
                          DB_POOL_SIZE=sizes[0], DB_MAX_OVERFLOW=sizes[1], DB_POOL_TIMEOUT=sizes[2])
    engine = sa.create_engine(url, **database.engine_options(url, config))
    database.Base.metadata.create_all(bind=engine)
    monkeypatch.setattr(database, "SessionLocal", sessionmaker(bind=engine, autoflush=False))
    for name, value in zip(("DB_POOL_SIZE", "DB_MAX_OVERFLOW", "DB_POOL_TIMEOUT"), sizes):
        monkeypatch.setattr(database.settings, name, value)
    monkeypatch.setattr(database, "_session_slots", None)
    app.dependency_overrides.clear()
    on_postgres = engine.dialect.name == "postgresql"
    if on_postgres:  # the production cost of bcrypt, which the suite lowers to 4
        AuthService.pwd_context.update(bcrypt__rounds=12)
        monkeypatch.setattr(AuthService, "_dummy_hashes", {})
    try:
        yield engine
    finally:
        if on_postgres:
            AuthService.pwd_context.update(bcrypt__rounds=4)
            database.Base.metadata.drop_all(bind=engine)
        engine.dispose()


def _seed_users(engine, count: int) -> list[str]:
    cis = [f"BURST{index:03d}" for index in range(count)]
    with sessionmaker(bind=engine)() as db:
        hashed = auth_service.hash_password(PASSWORD)
        db.add_all(User(ci=ci, full_name=f"Burst {ci}", password_hash=hashed, role="docente", is_active=True)
                   for ci in cis)
        db.commit()
    return cis


def _wrap_verify(monkeypatch, wrapper) -> None:
    """Replace ``AuthService.verify_password`` with ``wrapper(real, self, plain, hashed)`` for the test.

    ``tests/test_student_accounts.py`` leaves a bound ``verify_password`` in the instance of ``auth_service`` once it
    has run (``monkeypatch.setattr`` on an instance restores the bound method it read), which would shadow a patch
    of the class: the instance attribute is removed for the test, and monkeypatch puts it back afterwards.
    """
    if "verify_password" in vars(auth_service):
        monkeypatch.delattr(auth_service, "verify_password")
    real = AuthService.verify_password
    monkeypatch.setattr(AuthService, "verify_password", lambda self, plain, hashed: wrapper(real, self, plain, hashed))


def _slow_bcrypt(monkeypatch, seconds: float) -> None:
    """Every verification takes ``seconds`` more, as bcrypt at the production cost does (it releases the GIL).

    Not on Postgres, where the fixture makes bcrypt really cost what it costs in production.
    """
    if os.getenv(POSTGRES_URL_VARIABLE):
        return

    def slow(real, self, plain, hashed):
        time.sleep(seconds)
        return real(self, plain, hashed)

    _wrap_verify(monkeypatch, slow)


async def _burst(attempts: list[tuple[str, str]]) -> list[httpx.Response]:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test", timeout=60) as client:
        return await asyncio.gather(*(client.post(LOGIN, json={"ci": ci, "password": password})
                                      for ci, password in attempts))


def test_eighty_logins_at_once_get_no_503(pool, monkeypatch):
    _slow_bcrypt(monkeypatch, 0.1)
    right, wrong = BURST * 3 // 4, BURST // 8
    cis = _seed_users(pool, right)
    attempts = [(ci, PASSWORD) for ci in cis]
    attempts += [(ci, WRONG_PASSWORD) for ci in cis[:wrong]]
    attempts += [(f"UNKNOWN{index}", PASSWORD) for index in range(BURST - len(attempts))]
    assert len(attempts) == BURST

    responses = asyncio.run(_burst(attempts))

    statuses = [response.status_code for response in responses]
    assert statuses.count(503) == 0, statuses
    assert statuses == [200] * right + [401] * (BURST - right)
    assert all(response.json()["access_token"] for response in responses[:right])
    assert all(response.json() == {"detail": "CI o contraseña incorrectos"} for response in responses[right:])
    with sessionmaker(bind=pool)() as db:  # every outcome is still audited and the successes stamp last_login
        assert db.query(ActivityLog).filter_by(action="login").count() == right
        assert db.query(ActivityLog).filter_by(action="login_failed").count() == BURST - right
        assert db.query(User).filter(User.last_login.isnot(None)).count() == right


def test_the_slot_is_free_while_bcrypt_runs(pool, monkeypatch):
    """With a single slot, two logins are inside bcrypt at the same time: the slot is not held while hashing."""
    monkeypatch.setattr(database.settings, "DB_POOL_SIZE", 1)
    monkeypatch.setattr(database.settings, "DB_MAX_OVERFLOW", 0)
    monkeypatch.setattr(database, "_session_slots", None)
    running = {"now": 0, "peak": 0}

    def watching(real, self, plain, hashed):
        running["now"] += 1
        running["peak"] = max(running["peak"], running["now"])
        time.sleep(0.2)
        running["now"] -= 1
        return real(self, plain, hashed)

    _wrap_verify(monkeypatch, watching)
    cis = _seed_users(pool, 2)

    responses = asyncio.run(_burst([(ci, PASSWORD) for ci in cis]))

    assert [response.status_code for response in responses] == [200, 200]
    assert running["peak"] == 2


# ── PRESERVE: the outcomes still take the same time ──────────────────────────


def _fastest_seconds(client, ci: str, password: str, runs: int = 7, key: str = "ci") -> float:
    """The fastest of several runs: a busy machine only adds time, so the minimum is the least noisy sample."""
    samples = []
    for _ in range(runs):
        started = time.perf_counter()
        client.post(LOGIN if key == "ci" else "/api/student-portal/auth/login", json={key: ci, "password": password})
        samples.append(time.perf_counter() - started)
    return min(samples)


@pytest.fixture
def normal_cost(monkeypatch):
    """bcrypt at cost 10 (the suite runs at 4, too fast to measure) with fresh dummy hashes."""
    AuthService.pwd_context.update(bcrypt__rounds=10)
    monkeypatch.setattr(AuthService, "_dummy_hashes", {})
    try:
        yield
    finally:
        AuthService.pwd_context.update(bcrypt__rounds=4)


def test_every_outcome_of_a_login_takes_about_the_same_time(client, db_session, normal_cost):
    chosen = User(ci="T-CHOSEN", full_name="Chosen", role="docente", is_active=True,
                  password_hash=auth_service.hash_password(PASSWORD))
    temporary = User(ci="T-TEMP", full_name="Temporary", role="docente", is_active=True, must_change_password=True,
                     password_hash=auth_service.hash_password(PASSWORD, rounds=8))
    disabled = User(ci="T-OFF", full_name="Disabled", role="docente", is_active=False,
                    password_hash=auth_service.hash_password(PASSWORD))
    db_session.add_all([chosen, temporary, disabled])
    db_session.flush()
    client.headers.pop("Authorization")

    outcomes = {
        "unknown": ("T-NOBODY", PASSWORD, 401),
        "wrong password": ("T-CHOSEN", WRONG_PASSWORD, 401),
        "wrong password, temporary": ("T-TEMP", WRONG_PASSWORD, 401),
        "right": ("T-CHOSEN", PASSWORD, 200),
        "right, must change": ("T-TEMP", PASSWORD, 200),
        "disabled, right password": ("T-OFF", PASSWORD, 403),
        "disabled, wrong password": ("T-OFF", WRONG_PASSWORD, 401),
    }
    for ci, password, expected in outcomes.values():
        assert client.post(LOGIN, json={"ci": ci, "password": password}).status_code == expected
    assert client.post(LOGIN, json={"ci": "T-TEMP", "password": PASSWORD}).json()["must_change_password"] is True

    fastest = {name: _fastest_seconds(client, ci, password) for name, (ci, password, _) in outcomes.items()}

    # Skipping one of the two verifications (what a short-circuit would do) halves the time; the rest is machine noise.
    assert max(fastest.values()) <= min(fastest.values()) * 1.8, fastest
