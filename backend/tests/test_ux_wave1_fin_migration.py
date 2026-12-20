"""UX wave 1 (S1): the additive migration of teachers.is_active."""
from __future__ import annotations

from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory

from app.config import settings

PREVIOUS = "c8e0a2b4d6f8"
REVISION = "d4f6a8c0e2b4"


def _config(tmp_path, monkeypatch) -> tuple[sa.Engine, Config]:
    backend = Path(__file__).parents[1]
    url = f"sqlite:///{tmp_path / 'migration.sqlite3'}"
    engine = sa.create_engine(url)
    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))
    config.set_main_option("sqlalchemy.url", url)
    monkeypatch.setattr(settings, "DATABASE_URL", url)
    return engine, config


def _insert_teacher(connection, ci: str) -> None:
    connection.execute(sa.text(
        "INSERT INTO teachers (ci, full_name, created_at) VALUES (:ci, :name, '2026-12-01')"), {"ci": ci, "name": f"Docente {ci}"})


def _is_active(connection) -> dict[str, object]:
    return dict(connection.execute(sa.text("SELECT ci, is_active FROM teachers ORDER BY ci")).all())


def test_the_revision_sits_on_the_previous_head_and_is_in_the_history_of_the_single_head():
    backend = Path(__file__).parents[1]
    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))
    scripts = ScriptDirectory.from_config(config)

    assert scripts.get_revision(REVISION).down_revision == PREVIOUS
    (head,) = scripts.get_heads()
    assert REVISION in {item.revision for item in scripts.walk_revisions(base="base", head=head)}


def test_every_existing_teacher_stays_active_and_new_ones_default_to_active(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    with engine.begin() as connection:
        _insert_teacher(connection, "OLD-1")
        _insert_teacher(connection, "OLD-2")
    engine.dispose()

    command.upgrade(config, REVISION)

    with engine.begin() as connection:
        column = {c["name"]: c for c in sa.inspect(connection).get_columns("teachers")}["is_active"]
        assert column["nullable"] is False
        _insert_teacher(connection, "NEW-1")
        assert {ci: bool(value) for ci, value in _is_active(connection).items()} == {"NEW-1": True, "OLD-1": True, "OLD-2": True}
    engine.dispose()


def test_the_downgrade_drops_the_column_and_keeps_the_teachers(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, REVISION)
    with engine.begin() as connection:
        _insert_teacher(connection, "KEEP-1")
    engine.dispose()

    command.downgrade(config, PREVIOUS)

    with engine.connect() as connection:
        assert "is_active" not in {c["name"] for c in sa.inspect(connection).get_columns("teachers")}
        assert connection.scalar(sa.text("SELECT full_name FROM teachers WHERE ci = 'KEEP-1'")) == "Docente KEEP-1"
    engine.dispose()


def test_a_compatible_precreated_column_is_adopted_without_losing_data(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    with engine.begin() as connection:
        connection.execute(sa.text("ALTER TABLE teachers ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT 1"))
        _insert_teacher(connection, "PRE-1")
        connection.execute(sa.text("UPDATE teachers SET is_active = 0 WHERE ci = 'PRE-1'"))
    engine.dispose()

    command.upgrade(config, REVISION)

    with engine.connect() as connection:
        assert {ci: bool(value) for ci, value in _is_active(connection).items()} == {"PRE-1": False}
        assert connection.scalar(sa.text("SELECT version_num FROM alembic_version")) == REVISION
    engine.dispose()


def test_an_incompatible_precreated_column_stops_the_migration(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    with engine.begin() as connection:
        connection.execute(sa.text("ALTER TABLE teachers ADD COLUMN is_active VARCHAR(10)"))
    engine.dispose()

    with pytest.raises(RuntimeError, match="Incompatible pre-existing teachers.is_active column"):
        command.upgrade(config, REVISION)
    engine.dispose()
