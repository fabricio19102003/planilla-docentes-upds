"""Migration of the first access with the birth date: additive, keeps the accounts, reversible."""
from __future__ import annotations

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext

from app.database import Base
from tests.test_academic_records_migration import _config

REVISION = "a9c3e7f1b4d8"
PREVIOUS = "e5a7c9d1f3b6"
AT = "'2026-12-01 10:00:00'"
COUNTERS = "student_first_access_counters"


def _account(account_id, student_id, extra_columns="", extra_values=""):
    return ("INSERT INTO student_accounts (id, student_id, password_hash, must_change_password, is_active, "
            f"token_version, created_at, updated_at{extra_columns}) VALUES ({account_id}, {student_id}, 'x', false, true, "
            f"0, {AT}, {AT}{extra_values})")


def _student(student_id):
    return ("INSERT INTO students (id, document_number, document_type, first_names, last_names, is_foreign, "
            f"created_at, updated_at) VALUES ({student_id}, 'D{student_id}', 'CI', 'A', 'B', false, {AT}, {AT})")


def _refused(engine, statement) -> bool:
    with engine.connect() as connection:
        transaction = connection.begin()
        try:
            connection.execute(sa.text(statement))
            return False
        except sa.exc.IntegrityError:
            return True
        finally:
            transaction.rollback()


def _drift(engine) -> list:
    with engine.connect() as connection:
        found = compare_metadata(MigrationContext.configure(connection), Base.metadata)
    return [change for change in found if COUNTERS in str(change) or "student_accounts" in str(change)]


def round_trip(engine, config):
    command.upgrade(config, PREVIOUS)
    with engine.begin() as connection:
        connection.execute(sa.text(_student(701)))
        connection.execute(sa.text(_student(702)))
        connection.execute(sa.text(_account(801, 701)))
    command.upgrade(config, REVISION)
    with engine.connect() as connection:
        assert connection.execute(sa.text("SELECT birth_date_access FROM student_accounts")).scalar_one() in (False, 0)
    assert _drift(engine) == []
    counter = (f"INSERT INTO {COUNTERS} (id, student_id, failures, updated_at) VALUES ({{}}, {{}}, {{}}, {AT})")
    assert not _refused(engine, counter.format(0, "NULL", 0))
    assert not _refused(engine, counter.format(702, 702, 4))
    for wrong in ((5, "NULL", 0), (0, 702, 0), (701, 702, 0), (702, 702, -1)):
        assert _refused(engine, counter.format(*wrong)), wrong
    assert _refused(engine, "UPDATE student_accounts SET birth_date_access = true")  # a chosen password
    command.downgrade(config, PREVIOUS)
    inspector = sa.inspect(engine)
    assert COUNTERS not in inspector.get_table_names()
    assert "birth_date_access" not in {column["name"] for column in inspector.get_columns("student_accounts")}
    command.upgrade(config, REVISION)
    assert _drift(engine) == []
    with engine.connect() as connection:
        assert connection.execute(sa.text("SELECT id FROM student_accounts")).scalar_one() == 801


def test_upgrade_downgrade_upgrade_keeps_the_accounts(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    round_trip(engine, config)
    engine.dispose()
