"""Migration of the changes after a completed re-enrollment: additive, with rows, reversible while unused."""
from __future__ import annotations

from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from alembic.script import ScriptDirectory

from app.database import Base
from tests import test_reenrollment_payment_flow_migration as flow_migration
from tests.test_academic_records_migration import _config

REVISION = "e5a7c9d1f3b6"
PREVIOUS = ScriptDirectory(str(Path(__file__).parents[1] / "alembic")).get_revision(REVISION).down_revision
NEW_TABLES = {"reenrollment_changes", "reenrollment_change_events"}
TABLES = NEW_TABLES | {"reenrollment_windows", "financial_tickets"}
AT = "'2026-12-01 10:00:00'"


def _change(change_id=1, request_id=903, status="pendiente", extra_columns="", extra_values=""):
    return ("INSERT INTO reenrollment_changes (id, request_id, kind, status, reason, before, after, created_by_staff, "
            f"created_at{extra_columns}) VALUES ({change_id}, {request_id}, 'retiro_materia', '{status}', 'Motivo', "
            f"'{{}}', '{{}}', false, {AT}{extra_values})")


def assert_upgraded(engine):
    inspector = sa.inspect(engine)
    assert NEW_TABLES <= set(inspector.get_table_names())
    flow_migration.assert_upgraded(engine)
    with engine.connect() as connection:
        assert connection.execute(sa.text(
            "SELECT group_changes_until, withdrawals_until FROM reenrollment_windows")).one() == (None, None)
        assert connection.execute(sa.text(
            "SELECT kind, status, amount_choice, reenrollment_change_id FROM financial_tickets")).one() == (
            "plan_distinto", "abierto", None, None)


def _accepts(engine, *statements) -> bool:
    with engine.connect() as connection:
        transaction = connection.begin()
        try:
            for statement in statements:
                connection.execute(sa.text(statement))
            return True
        except sa.exc.IntegrityError:
            return False
        finally:
            transaction.rollback()


def assert_checks(engine):
    ticket = ("INSERT INTO financial_tickets (student_id, kind, reenrollment_request_id, expected, assigned, status, "
              f"opened_at, updated_at) VALUES (903, 'ajuste_por_cambio', 903, '[]', '[]', 'abierto', {AT}, {AT})")
    resolved = ("UPDATE financial_tickets SET status = 'resuelto', resolved_via = 'registro', resolution_reason = "
                f"'Acordado', resolved_at = {AT}")
    assert _accepts(engine, _change())
    assert _accepts(engine, _change(), _change(2, status="cancelado", extra_columns=", resolved_at",
                                               extra_values=f", {AT}"))
    assert not _accepts(engine, _change(), _change(2))  # one pending change per request
    assert not _accepts(engine, _change(status="rechazado", extra_columns=", resolved_at", extra_values=f", {AT}"))
    assert not _accepts(engine, _change(status="realizado"))
    assert not _accepts(engine, _change(extra_columns=", scope", extra_values=", 'main'"))
    assert _accepts(engine, ticket)
    assert not _accepts(engine, ticket, ticket)  # the partial index of open tickets survived
    assert _accepts(engine, ticket, f"{resolved}, amount_choice = 'nuevo' WHERE kind = 'ajuste_por_cambio'")
    assert not _accepts(engine, ticket, f"{resolved} WHERE kind = 'ajuste_por_cambio'")
    assert not _accepts(engine, f"{resolved}, amount_choice = 'nuevo' WHERE id = 900")
    lapsed = ticket.replace("ajuste_por_cambio", "documento_vencido")
    assert not _accepts(engine, lapsed)  # it says which document lapsed
    assert not _accepts(engine, ticket.replace("expected,", "lapsed_document, expected,").replace("'[]', '[]'", "'{}', '[]', '[]'"))
    lapsed = lapsed.replace("expected,", "lapsed_document, expected,").replace("'[]', '[]'", "'{}', '[]', '[]'")
    assert _accepts(engine, lapsed)
    closed = f"UPDATE financial_tickets SET status = 'resuelto', resolved_at = {AT}, resolved_via = "
    assert _accepts(engine, lapsed, f"{closed}'documento' WHERE kind = 'documento_vencido'")
    assert not _accepts(engine, lapsed, f"{closed}'otro' WHERE kind = 'documento_vencido'")


def schema_differences(engine) -> list:
    with engine.connect() as connection:
        found = compare_metadata(MigrationContext.configure(connection), Base.metadata)

    def table_of(change):
        if isinstance(change, list):
            return change[0][2]
        target = change[1]
        if change[0] in ("add_column", "remove_column"):
            return change[2]
        return target.name if isinstance(target, sa.Table) else target.table.name

    return [change for change in found if table_of(change) in TABLES]


def round_trip(engine, config):
    command.upgrade(config, PREVIOUS)
    with engine.begin() as connection:
        flow_migration.seed(connection)
    command.upgrade(config, REVISION)
    assert_upgraded(engine)
    command.downgrade(config, PREVIOUS)
    assert not NEW_TABLES & set(sa.inspect(engine).get_table_names())
    flow_migration.assert_upgraded(engine)
    command.upgrade(config, REVISION)
    assert_upgraded(engine)
    assert_checks(engine)


def refuses_to_lose_history(engine, config):
    with engine.begin() as connection:
        connection.execute(sa.text(_change()))
    with pytest.raises(RuntimeError, match="Cannot downgrade"):
        command.downgrade(config, PREVIOUS)


def test_the_upgrade_keeps_the_rows_and_the_downgrade_refuses_once_used(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)

    round_trip(engine, config)

    assert schema_differences(engine) == []
    refuses_to_lose_history(engine, config)
    engine.dispose()


def test_the_downgrade_refuses_while_a_lapsed_document_ticket_exists(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    round_trip(engine, config)
    with engine.begin() as connection:
        connection.execute(sa.text(
            "INSERT INTO financial_tickets (student_id, kind, reenrollment_request_id, lapsed_document, expected, assigned, "
            f"status, opened_at, updated_at) VALUES (903, 'documento_vencido', 903, '{{}}', '[]', '[]', 'abierto', {AT}, {AT})"))

    with pytest.raises(RuntimeError, match="Cannot downgrade"):
        command.downgrade(config, PREVIOUS)
    engine.dispose()
