"""phase 0 index hardening: drop duplicate indexes, add the missing foreign key, inbox and search indexes

Revision ID: b7d9f1a3c5e8
Revises: e2a4c6d8f013

Drops 12 plain indexes that repeat, column for column, the unique or primary key index of the same table (they only
cost writes and space). The audit counted a 13th pair, ``student_migration_submissions``: there the other index is the
partial ``uq_student_migration_submission_in_review`` (``WHERE status = 'en_revision'``), so the plain
``ix_student_migration_submissions_student_id`` is the only index serving every other row and stays.

Adds what the audit measured as missing: the foreign keys that are looked up or cascaded (``contract_lines``,
``billing_*``, ``chat_messages``, ``students``, ``student_subject_records``, ``attendance_records``,
``users.teacher_ci``), the staff inbox index of ``reenrollment_requests`` (window, status, submitted_at, id) and the
trigram indexes that the student search (``lower(name) LIKE '%x%'``) needs to stop scanning the table.

PostgreSQL: the indexes are built and dropped ``CONCURRENTLY`` inside ``autocommit_block()``, so no statement takes a
lock that stops reads or writes (``student_subject_records`` has 100k+ rows). An interrupted build leaves an INVALID
index; a rerun drops it and builds it again. ``CREATE EXTENSION IF NOT EXISTS pg_trgm`` needs a role allowed to
create it: it is a trusted extension from PostgreSQL 13, and the production app role is a superuser today. If the
role cannot, run ``CREATE EXTENSION pg_trgm`` once as a superuser before the upgrade. SQLite (tests, local
development) gets the plain indexes; the trigram ones are PostgreSQL only.

The downgrade recreates the 12 dropped indexes and drops the new ones. It leaves ``pg_trgm`` installed: other
objects may use it and removing an extension is not a schema change this revision owns.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "b7d9f1a3c5e8"
down_revision: Union[str, None] = "e2a4c6d8f013"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# (index, table, columns): each repeats the unique or primary key index that stays.
DUPLICATE_INDEXES = (
    ("ix_academic_programs_code", "academic_programs", ("code",)),
    ("ix_academic_schedule_publications_scope_effective", "academic_schedule_publications",
     ("program_id", "academic_period", "effective_from", "sequence")),
    ("ix_academic_subjects_code", "academic_subjects", ("code",)),
    ("ix_academic_terms_code", "academic_terms", ("code",)),
    ("ix_classrooms_code", "classrooms", ("code",)),
    ("ix_designation_bootstrap_receipts_operation_key", "designation_bootstrap_receipts", ("operation_key",)),
    ("ix_detail_requests_id", "detail_requests", ("id",)),
    ("ix_historical_schedule_imports_idempotency_key", "historical_schedule_imports", ("idempotency_key",)),
    ("ix_student_accounts_student_id", "student_accounts", ("student_id",)),
    ("ix_students_document_number", "students", ("document_number",)),
    ("ix_teachers_ci", "teachers", ("ci",)),
    ("ix_users_id", "users", ("id",)),
)

# (index, table, columns): btree indexes, on SQLite too.
NEW_INDEXES = (
    ("ix_reenrollment_requests_window_status_submitted", "reenrollment_requests",
     ("window_id", "status", "submitted_at", "id")),
    ("ix_contract_lines_designation_id", "contract_lines", ("designation_id",)),
    ("ix_contract_lines_publication_id", "contract_lines", ("publication_id",)),
    ("ix_contract_lines_published_block_id", "contract_lines", ("published_block_id",)),
    ("ix_contract_lines_published_assignment_id", "contract_lines", ("published_assignment_id",)),
    ("ix_billing_media_tokens_teacher_ci", "billing_media_tokens", ("teacher_ci",)),
    ("ix_billing_notification_jobs_teacher_ci", "billing_notification_jobs", ("teacher_ci",)),
    ("ix_chat_messages_sender_user_id", "chat_messages", ("sender_user_id",)),
    ("ix_students_curriculum_plan_id", "students", ("curriculum_plan_id",)),
    ("ix_student_subject_records_last_import_id", "student_subject_records", ("last_import_id",)),
    ("ix_attendance_records_biometric_record_id", "attendance_records", ("biometric_record_id",)),
    ("ix_users_teacher_ci", "users", ("teacher_ci",)),
)

# (index, table, expression): PostgreSQL only. The expressions are the ones of the student search
# (``academic_records_queries.list_students``): the index serves ``lower(...) LIKE '%term%'`` as written there.
TRIGRAM_INDEXES = (
    ("ix_students_name_trgm", "students", "lower(first_names || ' ' || last_names)"),
    ("ix_students_document_number_trgm", "students", "lower(document_number)"),
)


def _is_postgresql() -> bool:
    return op.get_bind().dialect.name == "postgresql"


def _create_sql(name: str, table: str, columns: Sequence[str]) -> str:
    return f"CREATE INDEX IF NOT EXISTS {name} ON {table} ({', '.join(columns)})"


def _drop_invalid(name: str) -> None:
    """A concurrent build that was interrupted leaves an INVALID index that ``IF NOT EXISTS`` would keep."""
    invalid = op.get_bind().execute(sa.text(
        "SELECT 1 FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid WHERE c.relname = :name AND NOT i.indisvalid"
    ), {"name": name}).first()
    if invalid:
        op.execute(f"DROP INDEX CONCURRENTLY IF EXISTS {name}")


def _create_concurrently(name: str, table: str, definition: str) -> None:
    _drop_invalid(name)
    op.execute(f"CREATE INDEX CONCURRENTLY IF NOT EXISTS {name} ON {table} {definition}")


def upgrade() -> None:
    if not _is_postgresql():
        for name, table, columns in NEW_INDEXES:
            op.execute(_create_sql(name, table, columns))
        for name, _table, _columns in DUPLICATE_INDEXES:
            op.execute(f"DROP INDEX IF EXISTS {name}")
        return

    with op.get_context().autocommit_block():
        op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")
        for name, table, columns in NEW_INDEXES:
            _create_concurrently(name, table, f"({', '.join(columns)})")
        for name, table, expression in TRIGRAM_INDEXES:
            _create_concurrently(name, table, f"USING gin (({expression}) gin_trgm_ops)")
        for name, _table, _columns in DUPLICATE_INDEXES:
            op.execute(f"DROP INDEX CONCURRENTLY IF EXISTS {name}")


def downgrade() -> None:
    if not _is_postgresql():
        for name, table, columns in DUPLICATE_INDEXES:
            op.execute(_create_sql(name, table, columns))
        for name, _table, _columns in NEW_INDEXES:
            op.execute(f"DROP INDEX IF EXISTS {name}")
        return

    with op.get_context().autocommit_block():
        for name, table, columns in DUPLICATE_INDEXES:
            _create_concurrently(name, table, f"({', '.join(columns)})")
        for name, _table, _expression in TRIGRAM_INDEXES:
            op.execute(f"DROP INDEX CONCURRENTLY IF EXISTS {name}")
        for name, _table, _columns in NEW_INDEXES:
            op.execute(f"DROP INDEX CONCURRENTLY IF EXISTS {name}")
