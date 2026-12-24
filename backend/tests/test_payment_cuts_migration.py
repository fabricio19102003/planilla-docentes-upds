"""Migration of the concepts, cuts and financial tickets (enrollment-order S2-S5): additive, with rows, reversible."""
from __future__ import annotations

from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from alembic.script import ScriptDirectory

from app.database import Base
from tests.test_academic_records_migration import _config

REVISION = "b2d4f6a8c0e3"
# Read from the script so the revision can be chained after another one without editing this test.
PREVIOUS = ScriptDirectory(str(Path(__file__).parents[1] / "alembic")).get_revision(REVISION).down_revision
NEW_TABLES = {"payment_concepts", "payment_plantilla_mappings", "payment_portal_cut_periods", "financial_tickets"}
NEW_COLUMNS = {"report_date", "digest", "files_digest", "files", "summary"}


def seed_receipt(connection):
    connection.execute(sa.text(
        "INSERT INTO payment_portal_imports (id, file_name, counts, imported_at) "
        "VALUES (900, 'antes.xlsx', '{\"nuevas\": 1}', '2026-12-01 10:00:00')"))


def seed_cuota(connection):
    connection.execute(sa.text(
        "INSERT INTO payment_portal_installments (codigo_cuota, plantilla, documento_normalizado, documento_original, "
        "monto, estado_reportado, ever_paid, first_seen_at, updated_at) VALUES ('ANTES-1', 'MED', 'I1', 'I-1', 150, "
        "'PAGADO', true, '2026-12-01', '2026-12-01')"))


def assert_upgraded(engine):
    inspector = sa.inspect(engine)
    assert NEW_TABLES <= set(inspector.get_table_names())
    assert NEW_COLUMNS <= {c["name"] for c in inspector.get_columns("payment_portal_imports")}
    with engine.connect() as connection:
        assert connection.execute(sa.text(
            "SELECT file_name, digest, files FROM payment_portal_imports WHERE id = 900")).one() == (
            "antes.xlsx", None, None)
        assert connection.scalar(sa.text("SELECT count(*) FROM payment_portal_installments")) == 1


def assert_downgraded(engine):
    inspector = sa.inspect(engine)
    assert not NEW_TABLES & set(inspector.get_table_names())
    assert not NEW_COLUMNS & {c["name"] for c in inspector.get_columns("payment_portal_imports")}
    with engine.connect() as connection:
        assert connection.scalar(sa.text("SELECT file_name FROM payment_portal_imports WHERE id = 900")) == "antes.xlsx"
        assert connection.scalar(sa.text("SELECT count(*) FROM payment_portal_installments")) == 1


def schema_differences(engine) -> list:
    """What autogenerate would still change in the tables of this revision."""
    with engine.connect() as connection:
        found = compare_metadata(MigrationContext.configure(connection), Base.metadata)
    ours = NEW_TABLES | {"payment_portal_imports"}

    def table_of(change):
        if isinstance(change, list):
            return change[0][2]
        target = change[1]
        if change[0] in ("add_column", "remove_column"):
            return change[2]
        return target.name if isinstance(target, sa.Table) else target.table.name

    return [change for change in found if table_of(change) in ours]


def test_upgrade_keeps_the_rows_and_downgrade_removes_only_what_it_added(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    with engine.begin() as connection:
        seed_receipt(connection)
        seed_cuota(connection)

    command.upgrade(config, REVISION)

    assert_upgraded(engine)
    command.downgrade(config, PREVIOUS)
    assert_downgraded(engine)
    command.upgrade(config, REVISION)
    assert_upgraded(engine)
    engine.dispose()


def test_the_migrated_tables_refuse_a_ticket_without_source_and_a_broken_concept(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, REVISION)

    for statement in (
        "INSERT INTO financial_tickets (student_id, kind, expected, assigned, status, opened_at, updated_at) "
        "VALUES (1, 'plan_distinto', '[]', '[]', 'abierto', '2026-12-01', '2026-12-01')",
        "INSERT INTO payment_concepts (payment_year, payment_period, code, amount, cuotas, active, applies_to) "
        "VALUES (2027, 1, 'sin_beca', 0, 5, 1, 'plan')",
    ):
        with pytest.raises(sa.exc.IntegrityError):
            with engine.begin() as connection:
                connection.execute(sa.text(statement))
    engine.dispose()
