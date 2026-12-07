"""Migration of re-enrollment requests to tickets: assignee and history (reenrollment-tickets S3, S4)."""
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory

from tests.test_academic_records_migration import _config

REVISION = "a3c5e7f9b1d2"
PREVIOUS = "e7a9c1d3f5b8"


def _seed(connection):
    connection.execute(sa.text(
        "INSERT INTO users (id, ci, full_name, password_hash, role, is_active, must_change_password, created_at) "
        "VALUES (7, 'ST-1', 'Registro Uno', 'x', 'admin', 1, 0, '2026-12-01')"))
    connection.execute(sa.text(
        "INSERT INTO reenrollment_windows (id, term_code, starts_on, ends_on) VALUES (1, 'I/2027', '2026-12-01', '2026-12-20')"))
    for number in (1, 2, 3):
        connection.execute(sa.text(
            "INSERT INTO students (id, document_number, document_type, first_names, last_names, is_foreign, created_at, "
            "updated_at) VALUES (:id, :doc, 'CI', 'Ana', :last, 0, '2026-12-01', '2026-12-01')"),
            {"id": number, "doc": f"D-{number}", "last": f"Perez{number}"})
    connection.execute(sa.text("INSERT INTO academic_programs (id, code, name, active, created_at, updated_at) "
                               "VALUES (1, 'MED-T', 'Medicina', 1, '2026-12-01', '2026-12-01')"))
    connection.execute(sa.text(
        "INSERT INTO academic_groups (id, program_id, academic_period, semester, shift, code, active, created_at, updated_at) "
        "VALUES (1, :p, 'I/2027', 3, 'M', 'M-01', 1, '2026-12-01', '2026-12-01')"), {"p": 1})
    base = ("INSERT INTO reenrollment_requests (id, student_id, window_id, target_semester, main_group_id, status, "
            "observation_reason, observation_message, snapshot, submitted_at, handled_by, handled_at, created_at, updated_at) "
            "VALUES (:id, :student, 1, 3, 1, :status, :reason, :message, '{}', :submitted, :by, :handled, "
            "'2026-12-01', '2026-12-01')")
    rows = [
        {"id": 1, "student": 1, "status": "pendiente", "reason": None, "message": None, "submitted": "2026-12-02 10:00:00",
         "by": None, "handled": None},
        {"id": 2, "student": 2, "status": "realizada", "reason": None, "message": None, "submitted": "2026-12-03 10:00:00",
         "by": 7, "handled": "2026-12-04 09:00:00"},
        {"id": 3, "student": 3, "status": "observada", "reason": "otro", "message": "Falta un documento",
         "submitted": "2026-12-05 10:00:00", "by": None, "handled": "2026-12-06 09:00:00"},
    ]
    for values in rows:
        connection.execute(sa.text(base), values)


def _at_previous(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    engine.dispose()
    with engine.begin() as connection:
        _seed(connection)
    engine.dispose()
    return engine, config


def test_the_tickets_revision_is_an_ancestor_of_every_head():
    backend = Path(__file__).parents[1]
    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))
    scripts = ScriptDirectory.from_config(config)
    for head in scripts.get_heads():
        assert REVISION in {revision.revision for revision in scripts.walk_revisions(base="base", head=head)}


def test_upgrade_adds_the_assignee_and_backfills_the_history(tmp_path, monkeypatch):
    engine, config = _at_previous(tmp_path, monkeypatch)

    command.upgrade(config, REVISION)

    with engine.connect() as connection:
        columns = {c["name"]: c for c in sa.inspect(connection).get_columns("reenrollment_requests")}
        assert columns["assigned_to_id"]["nullable"]
        assert connection.execute(sa.text("SELECT COUNT(*) FROM reenrollment_requests WHERE assigned_to_id IS NOT NULL")).scalar() == 0
        events = connection.execute(sa.text(
            "SELECT request_id, kind, actor_user_id, actor_name, message, created_at FROM reenrollment_request_events "
            "ORDER BY request_id, created_at")).all()
    assert [(e[0], e[1], e[2], e[3], e[4], str(e[5])[:19]) for e in events] == [
        (1, "submitted", None, "Ana Perez1", None, "2026-12-02 10:00:00"),
        (2, "submitted", None, "Ana Perez2", None, "2026-12-03 10:00:00"),
        (2, "completed", 7, "Registro Uno", None, "2026-12-04 09:00:00"),
        (3, "submitted", None, "Ana Perez3", None, "2026-12-05 10:00:00"),
        (3, "observed", None, "Registro", "Falta un documento", "2026-12-06 09:00:00"),
    ]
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
