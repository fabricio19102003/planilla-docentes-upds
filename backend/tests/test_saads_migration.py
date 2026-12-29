"""Migration of the SAADS letters and report tables (saads-audit S1, S3)."""
import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory

from app.database import Base
from tests.test_academic_records_migration import _config

REVISION = "d6f8a0b2c4e7"
PREVIOUS = "e5a7c9d1f3b6"
TABLES = ("reenrollment_saads_letters", "saads_report_imports", "saads_report_registrations")


def _module():
    path = next((Path(__file__).parents[1] / "alembic/versions").glob(f"{REVISION}_*.py"))
    spec = importlib.util.spec_from_file_location("saads_letters_and_report_migration", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_upgrade_creates_the_empty_saads_tables(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    with engine.connect() as connection:
        assert not set(TABLES) & set(sa.inspect(connection).get_table_names())
    engine.dispose()

    command.upgrade(config, REVISION)

    with engine.connect() as connection:
        inspector = sa.inspect(connection)
        for table in TABLES:
            assert table in inspector.get_table_names()
            assert connection.scalar(sa.text(f"SELECT count(*) FROM {table}")) == 0
        letters_fks = {(fk["constrained_columns"][0], fk["referred_table"], fk["options"].get("ondelete"))
                       for fk in inspector.get_foreign_keys("reenrollment_saads_letters")}
        assert letters_fks == {("window_id", "reenrollment_windows", "CASCADE"),
                               ("group_id", "academic_groups", "CASCADE"), ("updated_by", "users", "SET NULL")}
        registration_fks = {(fk["constrained_columns"][0], fk["referred_table"], fk["options"].get("ondelete"))
                            for fk in inspector.get_foreign_keys("saads_report_registrations")}
        assert ("import_id", "saads_report_imports", "CASCADE") in registration_fks
        uniques = [u["column_names"] for u in inspector.get_unique_constraints("reenrollment_saads_letters")]
        assert ["window_id", "group_id", "subject_code"] in uniques
        current = [ix for ix in inspector.get_indexes("saads_report_imports") if ix["name"] == "uq_saads_report_import_current"]
        assert current and current[0]["unique"]
    engine.dispose()


@pytest.mark.parametrize("table", TABLES)
def test_migration_tables_match_the_orm(table):
    (migrated,) = [t for t in _module()._tables(sa.MetaData()) if t.name == table]
    orm = Base.metadata.tables[table]
    assert set(migrated.columns.keys()) == set(orm.columns.keys())
    for column in orm.columns:
        assert migrated.columns[column.name].nullable is column.nullable, column.name
    assert {c.name for c in orm.constraints if isinstance(c, (sa.CheckConstraint, sa.UniqueConstraint))} == {
        c.name for c in migrated.constraints if isinstance(c, (sa.CheckConstraint, sa.UniqueConstraint))}


def test_an_unused_upgrade_can_be_downgraded_and_applied_again(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, REVISION)

    command.downgrade(config, PREVIOUS)

    with engine.connect() as connection:
        assert not set(TABLES) & set(sa.inspect(connection).get_table_names())
    command.upgrade(config, REVISION)
    with engine.connect() as connection:
        assert set(TABLES) <= set(sa.inspect(connection).get_table_names())
    engine.dispose()


@pytest.mark.parametrize("statement", [
    "INSERT INTO reenrollment_saads_letters (window_id, group_id, subject_code, letter, updated_at) "
    "VALUES (1, 1, '', 'A', '2026-12-01 10:00:00')",
    "INSERT INTO saads_report_imports (window_id, period_code, offerings, students, unknown_documents, imported_at, "
    "is_current) VALUES (1, 'I/2027', 1, 1, '[]', '2026-12-01 10:00:00', true)",
])
def test_the_downgrade_refuses_to_lose_letters_or_reports(tmp_path, monkeypatch, statement):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, REVISION)
    with engine.begin() as connection:
        connection.execute(sa.text(statement))

    with pytest.raises(RuntimeError, match="Cannot downgrade"):
        command.downgrade(config, PREVIOUS)

    with engine.connect() as connection:
        assert connection.scalar(sa.text("SELECT version_num FROM alembic_version")) == REVISION
    engine.dispose()


def test_there_is_a_single_head():
    config = Config(str(Path(__file__).parents[1] / "alembic.ini"))
    config.set_main_option("script_location", str(Path(__file__).parents[1] / "alembic"))
    script = ScriptDirectory.from_config(config)
    (head,) = script.get_heads()  # later revisions move the head; this one stays in its history
    assert REVISION in {revision.revision for revision in script.walk_revisions("base", head)}
