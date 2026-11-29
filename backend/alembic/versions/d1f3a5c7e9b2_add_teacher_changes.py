"""add teacher changes

Revision ID: d1f3a5c7e9b2
Revises: c8d0e2f4a6b9

History of "Cambiar docente" operations (reason, note, who and when) with the ids and previous dates needed to
undo each one. Additive: no existing table changes and no row is backfilled (past changes only live in the
activity log).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "d1f3a5c7e9b2"
down_revision: Union[str, None] = "c8d0e2f4a6b9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "teacher_changes",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("academic_period", sa.String(30), nullable=False),
        sa.Column("effective_from", sa.Date(), nullable=False),
        sa.Column("outgoing_teacher_ci", sa.String(20), sa.ForeignKey("teachers.ci", ondelete="RESTRICT"),
                  nullable=False),
        sa.Column("incoming_teacher_ci", sa.String(20), sa.ForeignKey("teachers.ci", ondelete="RESTRICT"),
                  nullable=False),
        sa.Column("scope", sa.String(12), nullable=False),
        sa.Column("reason", sa.String(20), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("status", sa.String(10), nullable=False),
        sa.Column("created_by", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.Column("reverted_by", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("reverted_at", sa.DateTime(), nullable=True),
        sa.Column("ended_designations", sa.JSON(), nullable=False),
        sa.Column("created_designation_ids", sa.JSON(), nullable=False),
        sa.Column("ended_assignments", sa.JSON(), nullable=False),
        sa.Column("created_assignment_ids", sa.JSON(), nullable=False),
        sa.CheckConstraint("scope IN ('designation', 'teacher')", name="ck_teacher_change_scope"),
        sa.CheckConstraint("reason IN ('renuncia', 'licencia', 'reasignacion', 'otro')",
                           name="ck_teacher_change_reason"),
        sa.CheckConstraint("status IN ('applied', 'reverted')", name="ck_teacher_change_status"),
    )
    op.create_index("ix_teacher_changes_academic_period", "teacher_changes", ["academic_period"])
    op.create_index("ix_teacher_changes_outgoing_teacher_ci", "teacher_changes", ["outgoing_teacher_ci"])
    op.create_index("ix_teacher_changes_incoming_teacher_ci", "teacher_changes", ["incoming_teacher_ci"])


def downgrade() -> None:
    raise RuntimeError("Restore an explicitly approved backup instead.")
