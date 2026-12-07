"""student migration document submissions

Revision ID: c5e7f9b1d3a4
Revises: b4d6f8a0c2e3

Files a foreign student uploads for one of the three migration alternatives; Registro approves (optionally with an
expiry date) or rejects them (reenrollment-student-gates S6). The table starts empty.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "c5e7f9b1d3a4"
down_revision: Union[str, None] = "b4d6f8a0c2e3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

ALTERNATIVES = ("visto_fronterizo", "documento_mercosur", "constancia_tramite")
STATUSES = ("en_revision", "aprobado", "rechazado")


def _in_list(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN (" + ", ".join(f"'{value}'" for value in values) + ")"


def _tables(metadata: sa.MetaData) -> list[sa.Table]:
    for name in ("students", "users"):
        sa.Table(name, metadata, sa.Column("id", sa.Integer(), primary_key=True))
    return [sa.Table(
        "student_migration_submissions", metadata,
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("student_id", sa.Integer(), sa.ForeignKey("students.id", ondelete="CASCADE"), nullable=False,
                  index=True),
        sa.Column("alternative", sa.String(30), nullable=False),
        sa.Column("file_path", sa.String(500), nullable=False),
        sa.Column("original_name", sa.String(255), nullable=False),
        sa.Column("content_type", sa.String(100), nullable=False),
        sa.Column("size_bytes", sa.BigInteger(), nullable=False),
        sa.Column("status", sa.String(20), nullable=False, server_default="en_revision"),
        sa.Column("rejection_reason", sa.Text(), nullable=True),
        sa.Column("expires_on", sa.Date(), nullable=True),
        sa.Column("reviewed_by", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(_in_list("alternative", ALTERNATIVES), name="ck_student_migration_submission_alternative"),
        sa.CheckConstraint(_in_list("status", STATUSES), name="ck_student_migration_submission_status"),
    )]


def upgrade() -> None:
    metadata = sa.MetaData()
    (table,) = _tables(metadata)
    table.create(op.get_bind())
    # At most one document in review per student, even with two uploads at once.
    op.create_index("uq_student_migration_submission_in_review", "student_migration_submissions", ["student_id"],
                    unique=True, postgresql_where=sa.text("status = 'en_revision'"),
                    sqlite_where=sa.text("status = 'en_revision'"))


def downgrade() -> None:
    raise RuntimeError(
        "Restore an explicitly approved backup instead; the uploaded migration documents and their review "
        "would be lost."
    )
