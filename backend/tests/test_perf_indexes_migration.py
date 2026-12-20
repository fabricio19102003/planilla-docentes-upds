"""Index hardening revision: duplicate indexes dropped, missing ones added, reversible (phase0-hardening S7)."""
from __future__ import annotations

import importlib.util
import os
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory

from app.config import settings
from app.database import Base
from tests.test_academic_records_migration import _config

REVISION = "b7d9f1a3c5e8"
# Written out on purpose (not read from the revision): what the revision drops and what it creates.
DROPPED_INDEXES = (
    "ix_academic_programs_code", "ix_academic_schedule_publications_scope_effective", "ix_academic_subjects_code",
    "ix_academic_terms_code", "ix_classrooms_code", "ix_designation_bootstrap_receipts_operation_key",
    "ix_detail_requests_id", "ix_historical_schedule_imports_idempotency_key", "ix_student_accounts_student_id",
    "ix_students_document_number", "ix_teachers_ci", "ix_users_id",
)
CREATED_INDEXES = (
    "ix_reenrollment_requests_window_status_submitted", "ix_contract_lines_designation_id",
    "ix_contract_lines_publication_id", "ix_contract_lines_published_block_id",
    "ix_contract_lines_published_assignment_id", "ix_billing_media_tokens_teacher_ci",
    "ix_billing_notification_jobs_teacher_ci", "ix_chat_messages_sender_user_id", "ix_students_curriculum_plan_id",
    "ix_student_subject_records_last_import_id", "ix_attendance_records_biometric_record_id", "ix_users_teacher_ci",
)
TRIGRAM_INDEXES = ("ix_students_name_trgm", "ix_students_document_number_trgm")  # PostgreSQL only

PREDECESSOR = "e2a4c6d8f013"
POSTGRES_URL_VARIABLE = "PHASE0_POSTGRES_URL"
KEPT_PARTIAL_PAIR = "ix_student_migration_submissions_student_id"  # the other index of that table is a partial one


def touched_index_names() -> frozenset[str]:
    """Every index this revision drops or creates; the historical parity tests leave these out of their comparison."""
    return frozenset(DROPPED_INDEXES + CREATED_INDEXES + TRIGRAM_INDEXES)


def _module():
    path = next((Path(__file__).parents[1] / "alembic/versions").glob(f"{REVISION}_*.py"))
    spec = importlib.util.spec_from_file_location("phase0_index_hardening", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _indexes(connection) -> set[tuple[str, str, tuple[str, ...], bool]]:
    inspector = sa.inspect(connection)
    return {
        (table, index["name"], tuple(index["column_names"]), bool(index["unique"]))
        for table in inspector.get_table_names() for index in inspector.get_indexes(table)
    }


def _names(connection) -> set[str]:
    return {name for _table, name, _columns, _unique in _indexes(connection)}


def test_the_revision_follows_the_previous_head_and_is_the_only_head():
    backend = Path(__file__).parents[1]
    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))
    scripts = ScriptDirectory.from_config(config)

    assert scripts.get_revision(REVISION).down_revision == PREDECESSOR
    heads = scripts.get_heads()
    assert len(heads) == 1  # later revisions build on this one: it is in the history of the single head
    assert REVISION in {item.revision for item in scripts.walk_revisions(base="base", head=heads[0])}


def test_the_revision_drops_and_creates_exactly_the_indexes_listed_here():
    module = _module()

    assert [name for name, _table, _columns in module.DUPLICATE_INDEXES] == list(DROPPED_INDEXES)
    assert [name for name, _table, _columns in module.NEW_INDEXES] == list(CREATED_INDEXES)
    assert [name for name, _table, _expression in module.TRIGRAM_INDEXES] == list(TRIGRAM_INDEXES)


def test_it_drops_twelve_duplicates_and_the_thirteenth_pair_is_not_one():
    module = _module()
    names = {name for name, _table, _columns in module.DUPLICATE_INDEXES}

    assert len(module.DUPLICATE_INDEXES) == 12
    assert KEPT_PARTIAL_PAIR not in names
    # Every duplicate is a plain ix_ index: a unique, primary key or constraint index is never dropped.
    assert all(name.startswith("ix_") for name in names)


def test_upgrade_drops_the_duplicates_and_adds_the_missing_indexes(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREDECESSOR)
    with engine.connect() as connection:
        before = _names(connection)
    module = _module()
    dropped = {name for name, _table, _columns in module.DUPLICATE_INDEXES}
    added = {name for name, _table, _columns in module.NEW_INDEXES}
    assert dropped <= before and not added & before

    command.upgrade(config, REVISION)

    with engine.connect() as connection:
        after = _indexes(connection)
        inspector = sa.inspect(connection)
        unique_students = {u["name"] for u in inspector.get_unique_constraints("students")}
    names = {name for _table, name, _columns, _unique in after}
    assert not dropped & names
    assert added <= names
    assert (names - added) == before - dropped
    assert ("reenrollment_requests", "ix_reenrollment_requests_window_status_submitted",
            ("window_id", "status", "submitted_at", "id"), False) in after
    assert ("contract_lines", "ix_contract_lines_designation_id", ("designation_id",), False) in after
    # What the dropped indexes duplicated is still there and still enforces the rule.
    assert "uq_student_document_number" in unique_students
    assert KEPT_PARTIAL_PAIR in names


def test_the_unique_rules_behind_the_dropped_indexes_still_hold(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, REVISION)
    insert = ("INSERT INTO students (document_number, document_type, first_names, last_names, is_foreign, created_at, "
              "updated_at) VALUES ('D-1', 'CI', 'Ana', 'Perez', 0, '2026-12-01', '2026-12-01')")

    with engine.begin() as connection:
        connection.execute(sa.text(insert))
    with pytest.raises(sa.exc.IntegrityError):
        with engine.begin() as connection:
            connection.execute(sa.text(insert))


def test_trigram_indexes_are_postgresql_only(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, REVISION)

    with engine.connect() as connection:
        assert not {name for name in _names(connection) if name.endswith("_trgm")}


def test_downgrade_restores_the_previous_indexes_and_the_revision_can_be_applied_again(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREDECESSOR)
    with engine.connect() as connection:
        before = _indexes(connection)
    command.upgrade(config, REVISION)
    with engine.connect() as connection:
        upgraded = _indexes(connection)

    command.downgrade(config, PREDECESSOR)

    with engine.connect() as connection:
        assert _indexes(connection) == before
    command.upgrade(config, REVISION)
    with engine.connect() as connection:
        assert _indexes(connection) == upgraded


def _statements_of_create_all(url: str) -> list[str]:
    statements: list[str] = []
    engine = sa.create_mock_engine(url, lambda sql, *args, **kwargs: statements.append(str(sql.compile(dialect=engine.dialect))))
    Base.metadata.create_all(engine, checkfirst=False)
    return statements


def test_create_all_installs_pg_trgm_before_the_tables_on_postgresql_only():
    postgresql = _statements_of_create_all("postgresql+psycopg2://")
    sqlite = _statements_of_create_all("sqlite://")

    extension = [n for n, sql in enumerate(postgresql) if "CREATE EXTENSION IF NOT EXISTS pg_trgm" in sql]
    first_table = next(n for n, sql in enumerate(postgresql) if sql.lstrip().startswith("CREATE TABLE"))
    trigram = next(sql for sql in postgresql if "ix_students_name_trgm" in sql)
    assert extension == [0] and extension[0] < first_table
    assert "USING gin" in trigram and "gin_trgm_ops" in trigram
    assert not [sql for sql in sqlite if "EXTENSION" in sql or "gin_trgm_ops" in sql]
    assert any("ix_students_name_trgm" in sql for sql in sqlite)  # a plain expression index there


# ── PostgreSQL ───────────────────────────────────────────────────────────────

def _postgres(monkeypatch):
    url = os.getenv(POSTGRES_URL_VARIABLE)
    if not url:
        pytest.skip(f"{POSTGRES_URL_VARIABLE} is not configured")
    parsed = sa.engine.make_url(url)
    if parsed.get_backend_name() != "postgresql" or "test" not in (parsed.database or ""):
        pytest.fail(f"{POSTGRES_URL_VARIABLE} must target a dedicated PostgreSQL test database")
    engine = sa.create_engine(url)
    with engine.begin() as connection:
        connection.execute(sa.text("DROP SCHEMA public CASCADE"))
        connection.execute(sa.text("DROP EXTENSION IF EXISTS pg_trgm"))
        connection.execute(sa.text("CREATE SCHEMA public"))
    backend = Path(__file__).parents[1]
    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))
    config.set_main_option("sqlalchemy.url", url)
    monkeypatch.setattr(settings, "DATABASE_URL", url)
    return engine, config


def test_postgresql_builds_the_indexes_concurrently_and_the_search_uses_the_trigram_ones(monkeypatch):
    engine, config = _postgres(monkeypatch)
    command.upgrade(config, PREDECESSOR)
    with engine.begin() as connection:
        connection.execute(sa.text(
            "INSERT INTO students (document_number, document_type, first_names, last_names, is_foreign, created_at, "
            "updated_at) SELECT 'D-' || g, 'CI', 'Maria', 'Quispe ' || md5(g::text), false, now(), now() "
            "FROM generate_series(1, 20000) g"))
        connection.execute(sa.text("ANALYZE students"))

    with engine.connect() as connection:
        before = _names(connection)

    command.upgrade(config, REVISION)

    module = _module()
    with engine.connect() as connection:
        assert connection.execute(sa.text("SELECT count(*) FROM pg_index WHERE NOT indisvalid")).scalar() == 0
        names = _names(connection)
        assert before - names == set(DROPPED_INDEXES)
        assert names - before == set(CREATED_INDEXES) | set(TRIGRAM_INDEXES)
        assert connection.execute(sa.text("SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm'")).scalar() == 1
        connection.execute(sa.text("ANALYZE students"))
        plan = "\n".join(row[0] for row in connection.execute(sa.text(
            "EXPLAIN SELECT count(*) FROM students WHERE lower(document_number) LIKE '%zzzz%' "
            "OR lower(first_names || ' ' || last_names) LIKE '%a3f9%'")))
    assert "ix_students_name_trgm" in plan and "ix_students_document_number_trgm" in plan
    assert "Seq Scan" not in plan

    command.downgrade(config, PREDECESSOR)
    with engine.connect() as connection:
        names = _names(connection)
        assert {name for name, _t, _c in module.DUPLICATE_INDEXES} <= names
        assert not {name for name, _t, _c in module.NEW_INDEXES} & names
        assert "ix_students_name_trgm" not in names
    command.upgrade(config, REVISION)  # an interrupted or repeated run converges
    engine.dispose()
