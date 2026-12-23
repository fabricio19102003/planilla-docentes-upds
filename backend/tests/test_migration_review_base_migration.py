"""Migration of the base of the automatic review of migratory documents (ai-migratory-review S11)."""
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.script import ScriptDirectory

from app.database import Base
from tests.test_academic_records_migration import _config

REVISION = "f7a9c1e3b5d8"
PREVIOUS = "e6b8d0f2a4c6"
TABLE = "student_migration_submissions"
NEW_TABLES = {"student_migration_tickets", "student_migration_verifications"}
NEW_COLUMNS = {"issued_on", "decision_source", "consent_version", "consented_at"}


def _insert(connection, identifier, student_id, status):
    connection.execute(sa.text(
        f"INSERT INTO {TABLE} (id, student_id, alternative, file_path, original_name, content_type, size_bytes, status) "
        "VALUES (:id, :student, 'visto_fronterizo', 'x/x.png', 'x.png', 'image/png', 1, :status)"),
        {"id": identifier, "student": student_id, "status": status})


def _columns(engine, table):
    return {column["name"] for column in sa.inspect(engine).get_columns(table)}


def _index_sql(engine, name):
    with engine.connect() as connection:
        return connection.scalar(sa.text("SELECT sql FROM sqlite_master WHERE name = :name"), {"name": name})


def _assert_partial_unique_indexes(engine):
    for name in ("uq_student_migration_submission_in_review", "uq_student_migration_ticket_open"):
        sql = _index_sql(engine, name)
        assert sql.startswith("CREATE UNIQUE INDEX") and " WHERE " in sql, name


def test_upgrade_backfills_and_downgrade_removes_only_what_it_added(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    with engine.begin() as connection:
        for identifier, status in enumerate(("aprobado", "rechazado", "en_revision"), start=1):
            _insert(connection, identifier, 1, status)

    command.upgrade(config, REVISION)

    assert NEW_COLUMNS <= _columns(engine, TABLE)
    assert NEW_TABLES <= set(sa.inspect(engine).get_table_names())
    with engine.connect() as connection:
        assert connection.execute(sa.text(f"SELECT decision_source FROM {TABLE} ORDER BY id")).scalars().all() == [
            "registro", "registro", None]
    with pytest.raises(sa.exc.IntegrityError):
        with engine.begin() as connection:
            connection.execute(sa.text(f"UPDATE {TABLE} SET decision_source = 'otro' WHERE id = 1"))
    _assert_partial_unique_indexes(engine)

    command.downgrade(config, PREVIOUS)

    assert not NEW_COLUMNS & _columns(engine, TABLE)
    assert not NEW_TABLES & set(sa.inspect(engine).get_table_names())
    with engine.connect() as connection:
        assert connection.scalar(sa.text(f"SELECT count(*) FROM {TABLE}")) == 3

    command.upgrade(config, REVISION)
    _assert_partial_unique_indexes(engine)
    engine.dispose()


def test_upgrade_adopts_the_schema_created_from_the_models(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    with engine.begin() as connection:
        connection.execute(sa.text(f"DROP TABLE {TABLE}"))
    Base.metadata.create_all(engine)

    command.upgrade(config, REVISION)

    assert NEW_COLUMNS <= _columns(engine, TABLE)
    _assert_partial_unique_indexes(engine)
    engine.dispose()


def test_upgrade_refuses_an_incompatible_pre_existing_column(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    with engine.begin() as connection:
        connection.execute(sa.text(f"ALTER TABLE {TABLE} ADD COLUMN issued_on INTEGER NOT NULL DEFAULT 0"))

    with pytest.raises(RuntimeError, match=f"Incompatible pre-existing {TABLE}.issued_on"):
        command.upgrade(config, REVISION)
    engine.dispose()


def test_the_revision_follows_the_previous_head(tmp_path, monkeypatch):
    _engine, config = _config(tmp_path, monkeypatch)
    config.set_main_option("script_location", str(Path(__file__).parents[1] / "alembic"))
    scripts = ScriptDirectory.from_config(config)
    (head,) = scripts.get_heads()  # later revisions move the head; this one stays in its history
    assert scripts.get_revision(REVISION).down_revision == PREVIOUS
    assert REVISION in {item.revision for item in scripts.walk_revisions(base="base", head=head)}
