"""SAADS letters per re-enrollment window and the imported SAADS registration reports

Revision ID: d6f8a0b2c4e7
Revises: e5a7c9d1f3b6

Official SAADS letter of each subject of each SIPAD group, and the registration reports of the old SAADS that Registro
audits against the tickets (saads-audit S1, S3). The tables start empty.

A letter row whose ``subject_code`` is the empty string is the default letter of the whole group: an empty string
instead of NULL keeps the (window, group, subject) unique key effective on PostgreSQL, where NULLs never collide.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "d6f8a0b2c4e7"
down_revision: Union[str, None] = "e5a7c9d1f3b6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _tables(metadata: sa.MetaData) -> list[sa.Table]:
    for name in ("students", "users", "academic_groups", "reenrollment_windows"):
        sa.Table(name, metadata, sa.Column("id", sa.Integer(), primary_key=True))
    letters = sa.Table(
        "reenrollment_saads_letters", metadata,
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("window_id", sa.Integer(), sa.ForeignKey("reenrollment_windows.id", ondelete="CASCADE"),
                  nullable=False, index=True),
        sa.Column("group_id", sa.Integer(), sa.ForeignKey("academic_groups.id", ondelete="CASCADE"), nullable=False,
                  index=True),
        sa.Column("subject_code", sa.String(30), nullable=False),
        sa.Column("letter", sa.String(3), nullable=False),
        sa.Column("updated_by", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("window_id", "group_id", "subject_code", name="uq_reenrollment_saads_letter"),
        sa.CheckConstraint("letter = upper(letter) AND length(letter) BETWEEN 1 AND 3",
                           name="ck_reenrollment_saads_letter"),
    )
    imports = sa.Table(
        "saads_report_imports", metadata,
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("window_id", sa.Integer(), sa.ForeignKey("reenrollment_windows.id", ondelete="CASCADE"),
                  nullable=False, index=True),
        sa.Column("period_code", sa.String(30), nullable=False),
        sa.Column("file_name", sa.String(255), nullable=True),
        sa.Column("offerings", sa.Integer(), nullable=False),
        sa.Column("students", sa.Integer(), nullable=False),
        sa.Column("unknown_documents", sa.JSON(), nullable=False),
        sa.Column("imported_by", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("imported_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.Column("is_current", sa.Boolean(), nullable=False),
    )
    registrations = sa.Table(
        "saads_report_registrations", metadata,
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("import_id", sa.Integer(), sa.ForeignKey("saads_report_imports.id", ondelete="CASCADE"),
                  nullable=False, index=True),
        sa.Column("offering_code", sa.String(20), nullable=False),
        sa.Column("subject_code", sa.String(30), nullable=False),
        sa.Column("subject_name", sa.String(200), nullable=True),
        sa.Column("letter", sa.String(3), nullable=False),
        sa.Column("document_number_normalized", sa.String(80), nullable=False, index=True),
        sa.Column("document_original", sa.String(80), nullable=False),
        sa.Column("student_name", sa.String(200), nullable=True),
        sa.Column("student_id", sa.Integer(), sa.ForeignKey("students.id", ondelete="SET NULL"), nullable=True),
    )
    return [letters, imports, registrations]


def upgrade() -> None:
    metadata = sa.MetaData()
    bind = op.get_bind()
    for table in _tables(metadata):
        table.create(bind)
    # At most one current import per window, even with two uploads at once.
    op.create_index("uq_saads_report_import_current", "saads_report_imports", ["window_id"], unique=True,
                    postgresql_where=sa.text("is_current"), sqlite_where=sa.text("is_current"))


def downgrade() -> None:
    bind = op.get_bind()
    used = bind.scalar(sa.text(
        "SELECT (SELECT count(*) FROM reenrollment_saads_letters) + (SELECT count(*) FROM saads_report_imports)"))
    if used:
        raise RuntimeError(f"Cannot downgrade {revision}: {used} rows hold SAADS letters or imported reports")
    for name in ("saads_report_registrations", "saads_report_imports", "reenrollment_saads_letters"):
        op.drop_table(name)
