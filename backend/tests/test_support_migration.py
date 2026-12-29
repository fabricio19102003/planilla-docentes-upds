"""Migration of the support tickets: additive, seeded, reversible while empty, without model drift."""
from __future__ import annotations

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext

from app.database import Base
from app.services import support_catalog
from tests.test_academic_records_migration import _config

REVISION = "b4d8f2a6c1e9"
PREVIOUS = "a9c3e7f1b4d8"
AT = "'2026-12-01 10:00:00'"


def _ticket(ticket_id, *, source="public", status="nuevo", student="NULL", code="'h'", waiting="NULL"):
    public = "'1', '1', 'n'" if source == "public" else "NULL, NULL, NULL"
    return ("INSERT INTO support_tickets (id, category_id, source, student_id, public_document, document_key, "
            "public_name, code_hash, subject, status, waiting_since, created_at, updated_at) VALUES "
            f"({ticket_id}, (SELECT id FROM support_categories WHERE key = 'access'), '{source}', {student}, {public}, "
            f"{code}, 's', '{status}', {waiting}, {AT}, {AT})")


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
    return [change for change in found if "support" in str(change)]


def _seeded(engine):
    with engine.connect() as connection:
        rows = connection.execute(sa.text(
            "SELECT key, name, name_pt FROM support_categories ORDER BY sort_order")).all()
    return [tuple(row) for row in rows]


def round_trip(engine, config):
    command.upgrade(config, PREVIOUS)
    command.upgrade(config, REVISION)
    assert _seeded(engine) == list(support_catalog.SEED)
    assert _drift(engine) == []
    assert not _refused(engine, _ticket(1))
    assert _refused(engine, _ticket(1, status="otro"))
    assert _refused(engine, _ticket(1, status="esperando"))  # waiting without since when
    assert _refused(engine, _ticket(1, code="NULL"))
    assert _refused(engine, _ticket(1, source="portal", code="NULL"))  # a portal ticket of nobody
    assert _refused(engine, "INSERT INTO support_categories (key, name, sort_order, is_active) "
                            "VALUES ('access', 'x', 9, true)")
    command.downgrade(config, PREVIOUS)
    assert not [t for t in sa.inspect(engine).get_table_names() if t.startswith("support_")]
    command.upgrade(config, REVISION)
    assert _drift(engine) == [] and len(_seeded(engine)) == 4


def test_upgrade_downgrade_upgrade(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    round_trip(engine, config)
    engine.dispose()


def test_it_does_not_go_down_over_tickets(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, REVISION)
    with engine.begin() as connection:
        connection.execute(sa.text(_ticket(1)))
    with pytest.raises(RuntimeError, match="tickets"):
        command.downgrade(config, PREVIOUS)
    engine.dispose()
