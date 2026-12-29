"""PostgreSQL: two first accesses at once, the counter under concurrency and the migration.

Needs ``REENROLLMENT_TEST_POSTGRES_URL`` pointing at a throwaway database with «test» in its name.
"""
from __future__ import annotations

import os
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.config import Config
from fastapi import HTTPException
from sqlalchemy.orm import sessionmaker

from app.config import settings
from app.models.academic_records import Student
from app.models.activity_log import ActivityLog
from app.models.student_portal import FirstAccessCounter, StudentAccount
from app.services import student_accounts
from tests import test_student_first_access_migration as migration
from tests.test_reenrollment_postgres import URL_VARIABLE, _engine

RIGHT, WRONG = "05032001", "01012001"


@pytest.fixture
def database(monkeypatch):
    engine = _engine(monkeypatch)
    with sessionmaker(bind=engine).begin() as db:
        db.add(Student(document_number="7485000", document_type="CI", first_names="Ana", last_names="Prueba",
                       birth_date=date(2001, 3, 5), is_foreign=False))
    yield engine
    engine.dispose()


def _at_once(engine, attempts):
    """Every attempt looks up and checks first; then all of them finish together. Returns the outcomes."""
    Session = sessionmaker(bind=engine, autoflush=False)
    ready = threading.Barrier(len(attempts))

    def enter(typed):
        with Session() as db:
            target = student_accounts.find_login_account(db, "7485000")
            verified = student_accounts.verify_login(typed, target)
            ready.wait(30)
            try:
                entry = student_accounts.finish_login(db, target, verified)
            except HTTPException as exc:
                return exc.status_code
            db.commit()
            return (entry.first_access, entry.result["must_change_password"])

    with ThreadPoolExecutor(max_workers=len(attempts)) as pool:
        return list(pool.map(enter, attempts, timeout=60))


def test_two_first_accesses_at_once_create_one_account(database):
    for _ in range(5):
        outcomes = _at_once(database, [RIGHT, RIGHT])

        assert sorted(outcomes) == [(False, True), (True, True)]
        with sessionmaker(bind=database).begin() as db:
            assert db.query(StudentAccount).count() == 1
            db.query(StudentAccount).delete()


def test_wrong_attempts_at_once_are_all_counted(database):
    assert _at_once(database, [WRONG] * 8) == [401] * 8

    with sessionmaker(bind=database)() as db:
        counter = db.query(FirstAccessCounter).filter(FirstAccessCounter.student_id.isnot(None)).one()
        assert counter.blocked_until is not None and counter.failures == 0
        assert db.query(ActivityLog).filter_by(action="block_student_first_access").count() == 1
        assert db.query(StudentAccount).count() == 0
    assert _at_once(database, [RIGHT]) == [401]


def test_a_loose_login_a_closed_access_and_a_correction_on_postgres(database):
    Session = sessionmaker(bind=database, autoflush=False)
    with Session() as db:
        assert student_accounts.find_login_account(db, " 748-50.00 ").student_id is not None
        assert student_accounts.find_login_account(db, "9999999").student_id is None
        assert student_accounts.find_login_account(db, "..--").student_id is None
    assert _at_once(database, [WRONG] * 5) == [401] * 5

    with Session.begin() as db:
        student = db.query(Student).one()
        assert student_accounts.first_access_closed_until(db, student, None) is not None
        before = student_accounts.correct_birth_date(db, student, date(2001, 4, 5), date(2026, 12, 29))
        assert before == date(2001, 3, 5)

    assert _at_once(database, ["05042001"]) == [(True, True)]


def test_the_upgrade_keeps_the_accounts_and_the_downgrade_works_on_postgres(monkeypatch):
    url = os.getenv(URL_VARIABLE)
    if not url:
        pytest.skip(f"{URL_VARIABLE} is not configured")
    assert "test" in (sa.engine.make_url(url).database or "")
    engine = sa.create_engine(url)
    with engine.begin() as connection:
        connection.execute(sa.text("DROP SCHEMA public CASCADE"))
        connection.execute(sa.text("CREATE SCHEMA public"))
    backend = Path(__file__).parents[1]
    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))
    config.set_main_option("sqlalchemy.url", url)
    monkeypatch.setattr(settings, "DATABASE_URL", url)
    migration.round_trip(engine, config)
    engine.dispose()
