"""Migration: request items get their group from Registro, so ``group_id`` is nullable (reenrollment-student-gates S4)."""
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory

from tests.test_academic_records_migration import _config

REVISION = "b4d6f8a0c2e3"
PREVIOUS = "a3c5e7f9b1d2"


def _seed(connection):
    connection.execute(sa.text(
        "INSERT INTO reenrollment_windows (id, term_code, starts_on, ends_on) VALUES (1, 'I/2027', '2026-12-01', '2026-12-20')"))
    connection.execute(sa.text(
        "INSERT INTO students (id, document_number, document_type, first_names, last_names, is_foreign, created_at, "
        "updated_at) VALUES (1, 'D-1', 'CI', 'Ana', 'Perez', 0, '2026-12-01', '2026-12-01')"))
    connection.execute(sa.text("INSERT INTO academic_programs (id, code, name, active, created_at, updated_at) "
                               "VALUES (1, 'MED-T', 'Medicina', 1, '2026-12-01', '2026-12-01')"))
    connection.execute(sa.text(
        "INSERT INTO academic_groups (id, program_id, academic_period, semester, shift, code, active, created_at, updated_at) "
        "VALUES (1, 1, 'I/2027', 3, 'M', 'M-01', 1, '2026-12-01', '2026-12-01')"))
    connection.execute(sa.text(
        "INSERT INTO reenrollment_requests (id, student_id, window_id, target_semester, main_group_id, status, snapshot, "
        "submitted_at, created_at, updated_at) VALUES (1, 1, 1, 3, 1, 'pendiente', '{}', '2026-12-02 10:00:00', "
        "'2026-12-01', '2026-12-01')"))
    connection.execute(sa.text(
        "INSERT INTO reenrollment_request_items (id, request_id, kind, subject_code, subject_name, semester, group_id) "
        "VALUES (1, 1, 'recursado', 'LIN 0130', 'Inglés', 1, 1)"))


def _at_previous(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    engine.dispose()
    with engine.begin() as connection:
        _seed(connection)
    engine.dispose()
    return engine, config


def _config_of_repo():
    backend = Path(__file__).parents[1]
    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))
    return ScriptDirectory.from_config(config)


def test_the_items_revision_is_an_ancestor_of_every_head():
    scripts = _config_of_repo()
    for head in scripts.get_heads():
        assert REVISION in {revision.revision for revision in scripts.walk_revisions(base="base", head=head)}


def test_upgrade_makes_the_group_nullable_and_keeps_the_existing_groups(tmp_path, monkeypatch):
    engine, config = _at_previous(tmp_path, monkeypatch)
    with engine.connect() as connection:
        assert not {c["name"]: c for c in sa.inspect(connection).get_columns("reenrollment_request_items")}["group_id"]["nullable"]
    engine.dispose()

    command.upgrade(config, REVISION)

    with engine.begin() as connection:
        columns = {c["name"]: c for c in sa.inspect(connection).get_columns("reenrollment_request_items")}
        assert columns["group_id"]["nullable"]
        assert connection.execute(sa.text("SELECT group_id FROM reenrollment_request_items WHERE id = 1")).scalar() == 1
        connection.execute(sa.text(
            "INSERT INTO reenrollment_request_items (id, request_id, kind, subject_code, subject_name, semester, group_id) "
            "VALUES (2, 1, 'pendiente', 'CBC 0200', 'Caso', 2, NULL)"))
        foreign_keys = sa.inspect(connection).get_foreign_keys("reenrollment_request_items")
        assert {(tuple(fk["constrained_columns"]), fk["referred_table"]) for fk in foreign_keys} >= {
            (("group_id",), "academic_groups"), (("request_id",), "reenrollment_requests")}
    engine.dispose()


def test_upgrade_accepts_the_scheduled_event_kind_and_still_refuses_unknown_ones(tmp_path, monkeypatch):
    engine, config = _at_previous(tmp_path, monkeypatch)
    command.upgrade(config, REVISION)
    insert = ("INSERT INTO reenrollment_request_events (request_id, kind, actor_name, created_at) "
              "VALUES (1, :kind, 'Registro', '2026-12-03')")

    with engine.begin() as connection:
        connection.execute(sa.text(insert), {"kind": "scheduled"})
    with pytest.raises(sa.exc.IntegrityError):
        with engine.begin() as connection:
            connection.execute(sa.text(insert), {"kind": "nonsense"})
    engine.dispose()


def test_downgrade_requires_a_restore(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, REVISION)
    engine.dispose()

    with pytest.raises(RuntimeError, match="Restore an explicitly approved backup"):
        command.downgrade(config, PREVIOUS)

    with engine.connect() as connection:
        assert connection.scalar(sa.text("SELECT version_num FROM alembic_version")) == REVISION
    engine.dispose()
