from contextlib import asynccontextmanager
from typing import Any, AsyncGenerator, Optional
from weakref import WeakKeyDictionary

import anyio
from fastapi import HTTPException
from sqlalchemy import DDL, create_engine, event
from sqlalchemy.exc import OperationalError
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session, sessionmaker, DeclarativeBase

from app.config import Settings, settings


# SQLAlchemy 2.0 declarative base
class Base(DeclarativeBase):
    pass


def engine_options(database_url: str, config: Settings = settings) -> dict[str, Any]:
    """Keyword arguments of ``create_engine``: the pool sizing and, on Postgres, the session timeouts.

    The sizes come from the settings (see the connection budget next to ``DB_POOL_SIZE``). SQLite, used by the tests
    and local development, takes the same pool but no server options.
    """
    options: dict[str, Any] = {
        "echo": False,  # Set True for SQL debug logging
        "pool_pre_ping": config.DB_POOL_PRE_PING,  # Verify connections before use
        "pool_size": config.DB_POOL_SIZE,
        "max_overflow": config.DB_MAX_OVERFLOW,
        "pool_timeout": config.DB_POOL_TIMEOUT,
        "pool_recycle": config.DB_POOL_RECYCLE,
    }
    if make_url(database_url).get_backend_name() == "postgresql":
        # A batch of thousands of updates is otherwise one round trip per row, under the lock every save waits for.
        options["executemany_mode"] = "values_plus_batch"
        session_limits = {
            "statement_timeout": config.DB_STATEMENT_TIMEOUT_MS,
            "idle_in_transaction_session_timeout": config.DB_IDLE_IN_TRANSACTION_TIMEOUT_MS,
        }
        server_options = " ".join(f"-c {name}={value}" for name, value in session_limits.items() if value > 0)
        if server_options:
            options["connect_args"] = {"options": server_options}
    return options


# Sync engine (psycopg2)
engine = create_engine(settings.DATABASE_URL, **engine_options(settings.DATABASE_URL))

# Indexes that use ``gin_trgm_ops`` (the student search) need the extension before ``create_all`` builds them;
# Alembic revision b7d9f1a3c5e8 does the same on a migrated database.
event.listen(Base.metadata, "before_create", DDL("CREATE EXTENSION IF NOT EXISTS pg_trgm").execute_if(dialect="postgresql"))

# Session factory
SessionLocal = sessionmaker(
    autocommit=False,
    autoflush=False,
    bind=engine,
)


BUSY = "El servicio está ocupado; intenta de nuevo en unos segundos."
# PostgreSQL's codes for a wait that was given up: lock_timeout and statement_timeout.
_WAIT_TIMEOUT_CODES = ("55P03", "57014")


def busy_error() -> HTTPException:
    return HTTPException(status_code=503, detail=BUSY, headers={"Retry-After": "2"})


def is_wait_timeout(exc: OperationalError) -> bool:
    """Whether the statement only waited too long, usually for a lock: nothing was saved and trying again works."""
    return getattr(exc.orig, "pgcode", None) in _WAIT_TIMEOUT_CODES
_session_slots: Optional[anyio.Semaphore] = None


def _slots() -> anyio.Semaphore:
    """One slot per pooled connection of this process, created on first use inside the running event loop."""
    global _session_slots
    if _session_slots is None:
        _session_slots = anyio.Semaphore(settings.DB_POOL_SIZE + settings.DB_MAX_OVERFLOW)
    return _session_slots


async def _acquire_slot() -> None:
    try:
        with anyio.fail_after(settings.DB_POOL_TIMEOUT):
            await _slots().acquire()
    except TimeoutError:
        raise busy_error() from None


class _SlotHold:
    """The slot one request holds, which its handler may give back while it works without the database."""

    def __init__(self) -> None:
        self.held = True

    def release(self) -> None:
        if self.held:
            self.held = False
            _slots().release()

    async def reacquire(self) -> None:
        if not self.held:
            await _acquire_slot()
            self.held = True


# The hold of each session ``get_db`` yielded; a session from anywhere else (the tests' own) has none.
_holds: "WeakKeyDictionary[Session, _SlotHold]" = WeakKeyDictionary()


@asynccontextmanager
async def slot_released(db: Session) -> AsyncGenerator[None, None]:
    """Give the request's slot back while the block runs, and take one again when it ends (503 if none frees up).

    For work that needs no connection and takes long, like bcrypt: ``db`` must not hold a connection (commit or
    roll back first), and nothing in the block may use it. A request waiting for a slot here costs no thread.
    """
    hold = _holds.get(db)
    if hold is None:
        yield
        return
    hold.release()
    try:
        yield
    finally:
        await hold.reacquire()


async def get_db() -> AsyncGenerator[Session, None]:
    """FastAPI dependency: yields a DB session, at most one per pooled connection, and closes it after use.

    Endpoints are sync functions that run in a thread pool, one thread per step of the request (dependencies, then
    the handler). A request that already holds a connection waits for a free thread to run its next step; if the
    threads were all blocked waiting for a connection, nobody could finish and release one until ``pool_timeout``
    (the audit's 30 s stalls and 500s). Waiting for a slot here costs no thread, so a thread never blocks on the pool
    and the requests queue on the event loop instead. Closing the session needs no free slot of the thread limiter.
    A handler that does long work without the database (the logins verify bcrypt twice) gives the slot back with
    ``slot_released``, so a burst of them does not queue on the slots and time out.
    """
    await _acquire_slot()
    hold = _SlotHold()
    try:
        db = SessionLocal()
    except BaseException:
        hold.release()
        raise
    _holds[db] = hold
    try:
        yield db
    finally:
        with anyio.CancelScope(shield=True):
            try:
                await anyio.to_thread.run_sync(db.close, limiter=anyio.CapacityLimiter(1))
            finally:
                hold.release()


def create_tables() -> None:
    """Create all tables defined in Base.metadata. Called at app startup."""
    # Import all models to ensure they're registered in Base.metadata
    import app.models  # noqa: F401
    Base.metadata.create_all(bind=engine)
