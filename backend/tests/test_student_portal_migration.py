import pytest
import sqlalchemy as sa
from alembic import command

from tests.test_academic_records_migration import _config

REVISION = "e2f4a6c8d0b1"
TABLES = ("student_accounts", "reenrollment_windows", "reenrollment_requests", "reenrollment_request_items")


def test_upgrade_creates_the_student_portal_tables(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, "d1e3f5a7b9c2")
    with engine.connect() as connection:
        assert not set(TABLES) & set(sa.inspect(connection).get_table_names())
    engine.dispose()  # a pooled SQLite connection keeps the pre-upgrade schema

    command.upgrade(config, REVISION)

    with engine.connect() as connection:
        inspector = sa.inspect(connection)
        assert set(TABLES) <= set(inspector.get_table_names())

        def foreign_keys(table):
            return {(fk["constrained_columns"][0], fk["referred_table"], fk["options"].get("ondelete"))
                    for fk in inspector.get_foreign_keys(table)}

        assert foreign_keys("student_accounts") == {
            ("student_id", "students", "RESTRICT"), ("temporary_issued_by", "users", "SET NULL"),
        }
        assert foreign_keys("reenrollment_requests") == {
            ("student_id", "students", "RESTRICT"), ("window_id", "reenrollment_windows", "RESTRICT"),
            ("main_group_id", "academic_groups", "RESTRICT"), ("handled_by", "users", "SET NULL"),
        }
        assert foreign_keys("reenrollment_request_items") == {
            ("request_id", "reenrollment_requests", "CASCADE"), ("group_id", "academic_groups", "RESTRICT"),
        }
        assert [u["column_names"] for u in inspector.get_unique_constraints("reenrollment_requests")] == [
            ["student_id", "window_id"],
        ]


def test_upgrade_allows_cancelled_requests_and_downgrade_requires_restore(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, "d1f3a5c7e9b2")
    insert = sa.text(
        "INSERT INTO reenrollment_requests (student_id, window_id, target_semester, main_group_id, status, "
        "snapshot, submitted_at, created_at, updated_at) "
        "VALUES (1, 1, 3, 1, :status, '{}', '2027-01-01', '2027-01-01', '2027-01-01')"
    )
    with engine.begin() as connection:
        connection.execute(sa.text("PRAGMA foreign_keys=OFF"))
        with pytest.raises(sa.exc.IntegrityError):
            connection.execute(insert, {"status": "anulada"})
    engine.dispose()

    command.upgrade(config, "a3c5e7f9b1d4")
    with engine.begin() as connection:
        connection.execute(sa.text("PRAGMA foreign_keys=OFF"))
        connection.execute(insert, {"status": "anulada"})
    engine.dispose()

    with pytest.raises(RuntimeError, match="Restore an explicitly approved backup"):
        command.downgrade(config, "d1f3a5c7e9b2")
    with engine.connect() as connection:
        assert connection.execute(sa.text("SELECT status FROM reenrollment_requests")).scalar_one() == "anulada"
        assert connection.scalar(sa.text("SELECT version_num FROM alembic_version")) == "a3c5e7f9b1d4"
    engine.dispose()
