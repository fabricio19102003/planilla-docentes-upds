from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory

from tests.test_academic_records_migration import _config

REVISION = "c5e7a9b1d3f6"
PREVIOUS = "b4d6f8a0c2e5"
TABLES = ("payment_portal_installments", "payment_portal_imports")


def test_the_payment_revision_is_the_single_head():
    backend = Path(__file__).parents[1]
    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))
    assert ScriptDirectory.from_config(config).get_heads() == [REVISION]


def test_upgrade_creates_the_payment_tables_and_the_window_columns(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    with engine.connect() as connection:
        inspector = sa.inspect(connection)
        assert not set(TABLES) & set(inspector.get_table_names())
        assert "new_plantilla" not in {c["name"] for c in inspector.get_columns("reenrollment_windows")}
    engine.dispose()  # a pooled SQLite connection keeps the pre-upgrade schema
    with engine.begin() as connection:
        connection.execute(sa.text(
            "INSERT INTO reenrollment_windows (id, term_code, starts_on, ends_on) VALUES (1, 'I/2027', '2026-12-01', '2026-12-20')"
        ))
    engine.dispose()

    command.upgrade(config, REVISION)

    with engine.connect() as connection:
        inspector = sa.inspect(connection)
        assert set(TABLES) <= set(inspector.get_table_names())
        installments = {c["name"]: c for c in inspector.get_columns("payment_portal_installments")}
        assert set(installments) == {
            "id", "codigo_cuota", "plantilla", "documento_normalizado", "documento_original", "monto",
            "estado_reportado", "ever_paid", "fecha_pago", "first_seen_at", "updated_at",
        }
        assert installments["fecha_pago"]["nullable"] is True
        assert installments["ever_paid"]["nullable"] is False
        assert [u["column_names"] for u in inspector.get_unique_constraints("payment_portal_installments")] == [
            ["codigo_cuota"],
        ]
        indexed = {tuple(i["column_names"]) for i in inspector.get_indexes("payment_portal_installments")}
        assert ("documento_normalizado",) in indexed
        imports = {c["name"] for c in inspector.get_columns("payment_portal_imports")}
        assert imports == {"id", "file_name", "actor_id", "counts", "imported_at"}
        assert {(fk["constrained_columns"][0], fk["referred_table"], fk["options"].get("ondelete"))
                for fk in inspector.get_foreign_keys("payment_portal_imports")} == {("actor_id", "users", "SET NULL")}
        window = {c["name"]: c for c in inspector.get_columns("reenrollment_windows")}
        assert window["new_plantilla"]["nullable"] is True
        assert window["previous_plantillas"]["nullable"] is False
        # Existing windows come out unconfigured.
        row = connection.execute(sa.text("SELECT new_plantilla, previous_plantillas FROM reenrollment_windows")).one()
        assert row[0] is None and row[1] in ("[]", [])
    engine.dispose()


def test_downgrade_requires_a_restore_and_keeps_the_tables(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, REVISION)
    engine.dispose()

    with pytest.raises(RuntimeError, match="Restore an explicitly approved backup"):
        command.downgrade(config, PREVIOUS)

    with engine.connect() as connection:
        assert set(TABLES) <= set(sa.inspect(connection).get_table_names())
        assert connection.scalar(sa.text("SELECT version_num FROM alembic_version")) == REVISION
    engine.dispose()
