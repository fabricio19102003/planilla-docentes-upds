import pytest
import sqlalchemy as sa
from alembic import command

from tests.test_academic_records_migration import _config

REVISION = "b4d6f8a0c2e5"
PREVIOUS = "a3c5e7f9b1d4"
TABLES = ("reenrollment_window_electives", "curriculum_prerequisites")


def _foreign_keys(inspector, table):
    return {(fk["constrained_columns"][0], fk["referred_table"], fk["options"].get("ondelete"))
            for fk in inspector.get_foreign_keys(table)}


def test_upgrade_creates_the_elective_and_prerequisite_tables(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    with engine.connect() as connection:
        assert not set(TABLES) & set(sa.inspect(connection).get_table_names())
    engine.dispose()  # a pooled SQLite connection keeps the pre-upgrade schema

    command.upgrade(config, REVISION)

    with engine.connect() as connection:
        inspector = sa.inspect(connection)
        assert set(TABLES) <= set(inspector.get_table_names())
        assert _foreign_keys(inspector, "reenrollment_window_electives") == {
            ("window_id", "reenrollment_windows", "CASCADE"), ("curriculum_subject_id", "curriculum_subjects", "CASCADE"),
            ("subject_id", "academic_subjects", "RESTRICT"),
        }
        assert _foreign_keys(inspector, "curriculum_prerequisites") == {
            ("plan_id", "curriculum_plans", "RESTRICT"), ("subject_id", "academic_subjects", "RESTRICT"),
            ("required_subject_id", "academic_subjects", "RESTRICT"),
        }
        assert [u["column_names"] for u in inspector.get_unique_constraints("reenrollment_window_electives")] == [
            ["window_id", "curriculum_subject_id"],
        ]
        assert [u["column_names"] for u in inspector.get_unique_constraints("curriculum_prerequisites")] == [
            ["plan_id", "subject_id", "required_subject_id"],
        ]
        assert [c["name"] for c in inspector.get_check_constraints("curriculum_prerequisites")] == [
            "ck_curriculum_prerequisite_self",
        ]
    engine.dispose()


def test_the_prerequisite_table_refuses_a_subject_that_requires_itself_and_a_repeated_pair(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, REVISION)
    insert = sa.text("INSERT INTO curriculum_prerequisites (plan_id, subject_id, required_subject_id) "
                     "VALUES (1, :subject, :required)")
    with engine.begin() as connection:
        connection.execute(sa.text("PRAGMA foreign_keys=OFF"))
        with pytest.raises(sa.exc.IntegrityError):
            connection.execute(insert, {"subject": 5, "required": 5})
    with engine.begin() as connection:
        connection.execute(sa.text("PRAGMA foreign_keys=OFF"))
        connection.execute(insert, {"subject": 5, "required": 6})
        with pytest.raises(sa.exc.IntegrityError):
            connection.execute(insert, {"subject": 5, "required": 6})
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
