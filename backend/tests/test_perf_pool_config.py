"""Connection pool and Postgres session limits come from the settings (phase0-hardening S4)."""
from __future__ import annotations

import asyncio
import os
import time

import anyio
import httpx
import pytest
import sqlalchemy as sa
from fastapi import Depends, FastAPI, HTTPException
from sqlalchemy.orm import sessionmaker

from app import database
from app.config import Settings
from app.services import student_i18n

POSTGRES = "postgresql+psycopg2://sipad:secret@db:5432/sipad"
SQLITE = "sqlite:///test.db"
POSTGRES_URL_VARIABLE = "PHASE0_POSTGRES_URL"


def build_settings(**overrides) -> Settings:
    return Settings(_env_file=None, DATABASE_URL=POSTGRES, ASYNC_DATABASE_URL=POSTGRES, **overrides)


def test_the_defaults_fit_the_connection_budget_of_a_hundred_connections():
    config = build_settings()
    per_process = config.DB_POOL_SIZE + config.DB_MAX_OVERFLOW

    assert (config.DB_POOL_SIZE, config.DB_MAX_OVERFLOW, config.DB_POOL_TIMEOUT) == (10, 5, 10)
    assert (config.DB_POOL_RECYCLE, config.DB_POOL_PRE_PING) == (1800, True)
    # Two uvicorn workers, the notifications worker and the optional WhatsApp worker, with a reserve left.
    assert 4 * per_process <= 100 - 40


def test_postgres_gets_the_pool_and_both_session_timeouts():
    options = database.engine_options(POSTGRES, build_settings())

    assert options == {
        "echo": False, "pool_pre_ping": True, "pool_size": 10, "max_overflow": 5, "pool_timeout": 10,
        "pool_recycle": 1800, "executemany_mode": "values_plus_batch",
        "connect_args": {"options": "-c statement_timeout=30000 -c idle_in_transaction_session_timeout=60000"},
    }


def test_postgres_updates_many_rows_in_few_round_trips():
    """A batch that rewrites thousands of waiting requests holds the lock every save waits for."""
    assert database.engine_options(POSTGRES, build_settings())["executemany_mode"] == "values_plus_batch"
    assert "executemany_mode" not in database.engine_options(SQLITE, build_settings())


def test_every_value_can_be_changed_from_the_environment(monkeypatch):
    for name, value in {
        "DB_POOL_SIZE": "4", "DB_MAX_OVERFLOW": "2", "DB_POOL_TIMEOUT": "7", "DB_POOL_RECYCLE": "600",
        "DB_POOL_PRE_PING": "false", "DB_STATEMENT_TIMEOUT_MS": "5000", "DB_IDLE_IN_TRANSACTION_TIMEOUT_MS": "9000",
    }.items():
        monkeypatch.setenv(name, value)

    options = database.engine_options(POSTGRES, build_settings())

    assert (options["pool_size"], options["max_overflow"], options["pool_timeout"], options["pool_recycle"]) == (4, 2, 7, 600)
    assert options["pool_pre_ping"] is False
    assert options["connect_args"] == {"options": "-c statement_timeout=5000 -c idle_in_transaction_session_timeout=9000"}


def test_a_zero_timeout_leaves_that_limit_to_the_server():
    only_idle = database.engine_options(POSTGRES, build_settings(DB_STATEMENT_TIMEOUT_MS=0))
    none = database.engine_options(
        POSTGRES, build_settings(DB_STATEMENT_TIMEOUT_MS=0, DB_IDLE_IN_TRANSACTION_TIMEOUT_MS=0))

    assert only_idle["connect_args"] == {"options": "-c idle_in_transaction_session_timeout=60000"}
    assert "connect_args" not in none


def test_sqlite_takes_the_pool_but_no_server_options():
    options = database.engine_options(SQLITE, build_settings())

    assert "connect_args" not in options
    assert (options["pool_size"], options["pool_timeout"], options["pool_recycle"]) == (10, 10, 1800)


def test_the_engine_is_created_with_those_options(tmp_path):
    options = database.engine_options(f"sqlite:///{tmp_path / 'pool.db'}", build_settings(DB_POOL_SIZE=3, DB_POOL_TIMEOUT=2))
    engine = sa.create_engine(f"sqlite:///{tmp_path / 'pool.db'}", **options)
    try:
        assert (engine.pool.size(), engine.pool._max_overflow, engine.pool._timeout, engine.pool._recycle) == (3, 5, 2, 1800)
    finally:
        engine.dispose()


def test_the_application_engine_uses_the_configured_pool():
    pool = database.engine.pool

    assert (pool.size(), pool._max_overflow, pool._timeout, pool._recycle) == (10, 5, 10, 1800)


def test_postgres_applies_the_timeouts_to_every_connection():
    url = os.getenv(POSTGRES_URL_VARIABLE)
    if not url:
        pytest.skip(f"{POSTGRES_URL_VARIABLE} is not configured")
    engine = sa.create_engine(url, **database.engine_options(url, build_settings()))
    short = sa.create_engine(url, **database.engine_options(url, build_settings(DB_STATEMENT_TIMEOUT_MS=300)))
    try:
        with engine.connect() as connection:
            shown = {name: connection.execute(sa.text(f"SHOW {name}")).scalar_one()
                     for name in ("statement_timeout", "idle_in_transaction_session_timeout")}
        assert shown == {"statement_timeout": "30s", "idle_in_transaction_session_timeout": "1min"}
        with short.connect() as connection, pytest.raises(sa.exc.OperationalError, match="statement timeout"):
            connection.execute(sa.text("SELECT pg_sleep(2)"))
    finally:
        engine.dispose()
        short.dispose()


# ── get_db: one session per pooled connection, waiting on the event loop ─────

class _FakeSession:
    """Counts how many sessions are open at once."""
    open = 0
    peak = 0

    def __init__(self):
        type(self).open += 1
        type(self).peak = max(type(self).peak, type(self).open)
        self.closed = False

    def close(self):
        self.closed = True
        type(self).open -= 1


@pytest.fixture
def small_pool(monkeypatch):
    """Two connections, 0.2 s to get a slot, a fresh slot counter and fake sessions."""
    monkeypatch.setattr(database.settings, "DB_POOL_SIZE", 1)
    monkeypatch.setattr(database.settings, "DB_MAX_OVERFLOW", 1)
    monkeypatch.setattr(database.settings, "DB_POOL_TIMEOUT", 0.2)
    monkeypatch.setattr(database, "_session_slots", None)
    monkeypatch.setattr(database, "SessionLocal", _FakeSession)
    _FakeSession.open = _FakeSession.peak = 0
    return _FakeSession


def test_get_db_yields_a_session_and_closes_it_when_the_request_ends(small_pool):
    async def scenario():
        generator = database.get_db()
        session = await anext(generator)
        assert (small_pool.open, session.closed) == (1, False)
        with pytest.raises(StopAsyncIteration):
            await anext(generator)
        return session

    session = asyncio.run(scenario())

    assert (session.closed, small_pool.open) == (True, 0)


def test_requests_beyond_the_pool_capacity_wait_without_opening_more_sessions(small_pool):
    async def request(finished: list[int], number: int):
        generator = database.get_db()
        await anext(generator)
        await asyncio.sleep(0.05)
        with pytest.raises(StopAsyncIteration):
            await anext(generator)
        finished.append(number)

    async def scenario():
        finished: list[int] = []
        # The 0.2 s wait for a slot is longer than two rounds of 0.05 s.
        await asyncio.gather(*(request(finished, n) for n in range(4)))
        return finished

    finished = asyncio.run(scenario())

    assert sorted(finished) == [0, 1, 2, 3]
    assert small_pool.peak == 2


def test_a_request_that_gets_no_slot_in_pool_timeout_seconds_answers_503_and_leaks_nothing(small_pool):
    async def scenario():
        holders = [database.get_db(), database.get_db()]
        for holder in holders:
            await anext(holder)
        with pytest.raises(HTTPException) as busy:
            await anext(database.get_db())
        await holders[0].aclose()
        late = database.get_db()
        await anext(late)  # the slot freed by the first holder is usable, the failed attempt took none
        await late.aclose()
        await holders[1].aclose()
        return busy.value

    error = asyncio.run(scenario())

    assert (error.status_code, error.detail, error.headers) == (503, database.BUSY, {"Retry-After": "2"})
    assert small_pool.open == 0


def test_the_slot_and_the_session_are_returned_when_the_handler_fails(small_pool):
    async def scenario():
        for _ in range(3):  # more rounds than slots: a leak would end in a 503
            generator = database.get_db()
            await anext(generator)
            with pytest.raises(RuntimeError):
                await generator.athrow(RuntimeError("handler failed"))

    asyncio.run(scenario())

    assert small_pool.open == 0


def test_the_busy_answer_of_the_student_portal_is_told_in_portuguese_too():
    assert student_i18n.translate(database.BUSY, student_i18n.PORTUGUESE) == (
        "O serviço está ocupado; tente novamente em alguns segundos.")


def test_sync_handlers_never_deadlock_on_a_pool_smaller_than_the_threads(tmp_path, monkeypatch):
    """Dependency and handler each take a thread while the request keeps its connection: with the threads all
    waiting for connections nobody could finish (the audit's 30 s stalls). Here 12 requests share 2 connections
    and 2 threads, and the pool would give up after one second."""
    url = f"sqlite:///{tmp_path / 'deadlock.db'}"
    config = build_settings(DB_POOL_SIZE=2, DB_MAX_OVERFLOW=0, DB_POOL_TIMEOUT=1)
    engine = sa.create_engine(url, **database.engine_options(url, config))
    monkeypatch.setattr(database, "SessionLocal", sessionmaker(bind=engine, autoflush=False))
    monkeypatch.setattr(database.settings, "DB_POOL_SIZE", 2)
    monkeypatch.setattr(database.settings, "DB_MAX_OVERFLOW", 0)
    monkeypatch.setattr(database.settings, "DB_POOL_TIMEOUT", 5)
    monkeypatch.setattr(database, "_session_slots", None)
    app = FastAPI()

    def current_user(db=Depends(database.get_db)):
        db.execute(sa.text("SELECT 1"))  # the request holds its connection from here on
        return 1

    @app.get("/work")
    def work(_user=Depends(current_user), db=Depends(database.get_db)):
        db.execute(sa.text("SELECT 1"))
        time.sleep(0.02)
        return {"ok": True}

    async def scenario():
        anyio.to_thread.current_default_thread_limiter().total_tokens = 2
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            return await asyncio.gather(*(client.get("/work") for _ in range(12)))

    try:
        responses = asyncio.run(scenario())
    finally:
        engine.dispose()

    assert [response.status_code for response in responses] == [200] * 12
