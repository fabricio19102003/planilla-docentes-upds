"""Migration of the student migration document submissions (reenrollment-student-gates S6)."""
import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory

from app.database import Base
from tests.test_academic_records_migration import _config

REVISION = "c5e7f9b1d3a4"
PREVIOUS = "b4d6f8a0c2e3"
TABLE = "student_migration_submissions"


def _module():
    path = next((Path(__file__).parents[1] / "alembic/versions").glob(f"{REVISION}_*.py"))
    spec = importlib.util.spec_from_file_location("student_migration_submissions_migration", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_upgrade_creates_the_submissions_table(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    with engine.connect() as connection:
        assert TABLE not in sa.inspect(connection).get_table_names()
    engine.dispose()

    command.upgrade(config, REVISION)

    with engine.connect() as connection:
        inspector = sa.inspect(connection)
        assert TABLE in inspector.get_table_names()
        foreign_keys = {(fk["constrained_columns"][0], fk["referred_table"], fk["options"].get("ondelete"))
                        for fk in inspector.get_foreign_keys(TABLE)}
        assert foreign_keys == {("student_id", "students", "CASCADE"), ("reviewed_by", "users", "SET NULL")}
        assert any(ix["column_names"] == ["student_id"] for ix in inspector.get_indexes(TABLE))
        assert connection.scalar(sa.text(f"SELECT count(*) FROM {TABLE}")) == 0
    engine.dispose()


def test_migration_table_matches_the_orm_columns():
    (table,) = [t for t in _module()._tables(sa.MetaData()) if t.name == TABLE]
    orm = Base.metadata.tables[TABLE]
    later = {"issued_on", "decision_source", "consent_version", "consented_at",  # added by f7a9c1e3b5d8
             "back_file_path", "back_original_name", "back_content_type", "back_size_bytes"}  # by a1c3e5f7b9d2
    assert set(table.columns.keys()) == set(orm.columns.keys()) - later
    for column in (column for column in orm.columns if column.name not in later):
        assert table.columns[column.name].nullable is column.nullable, column.name
    assert {c.name for c in orm.constraints if isinstance(c, sa.CheckConstraint)} == {
        c.name for c in table.constraints if isinstance(c, sa.CheckConstraint)} | {
        "ck_student_migration_submission_decision_source", "ck_student_migration_submission_back_file"}


def test_downgrade_requires_a_restore(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, REVISION)
    engine.dispose()

    with pytest.raises(RuntimeError, match="Restore an explicitly approved backup"):
        command.downgrade(config, PREVIOUS)

    with engine.connect() as connection:
        assert connection.scalar(sa.text("SELECT version_num FROM alembic_version")) == REVISION
    engine.dispose()


def test_there_is_a_single_head():
    config = Config(str(Path(__file__).parents[1] / "alembic.ini"))
    config.set_main_option("script_location", str(Path(__file__).parents[1] / "alembic"))
    scripts = ScriptDirectory.from_config(config)
    (head,) = scripts.get_heads()  # later revisions move the head; it stays one and this one stays in its history
    assert REVISION in {revision.revision for revision in scripts.walk_revisions(base="base", head=head)}
