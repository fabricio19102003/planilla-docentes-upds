"""add window electives and curriculum prerequisites

Revision ID: b4d6f8a0c2e5
Revises: a3c5e7f9b1d4

The subject the admin fixes for each elective slot of a re-enrollment window, and the prerequisites
(correlatividades) imported per curriculum plan.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "b4d6f8a0c2e5"
down_revision: Union[str, None] = "a3c5e7f9b1d4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _timestamps() -> list[sa.Column]:
    return [
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
    ]


def _fk(column: str, target: str, ondelete: str, index: bool = True) -> sa.Column:
    return sa.Column(column, sa.Integer(), sa.ForeignKey(target, ondelete=ondelete), nullable=False, index=index)


def upgrade() -> None:
    op.create_table(
        "reenrollment_window_electives",
        sa.Column("id", sa.Integer(), primary_key=True),
        _fk("window_id", "reenrollment_windows.id", "CASCADE"),
        _fk("curriculum_subject_id", "curriculum_subjects.id", "CASCADE"),
        _fk("subject_id", "academic_subjects.id", "RESTRICT", index=False),
        *_timestamps(),
        sa.UniqueConstraint("window_id", "curriculum_subject_id", name="uq_reenrollment_window_elective"),
    )
    op.create_table(
        "curriculum_prerequisites",
        sa.Column("id", sa.Integer(), primary_key=True),
        _fk("plan_id", "curriculum_plans.id", "RESTRICT"),
        _fk("subject_id", "academic_subjects.id", "RESTRICT", index=False),
        _fk("required_subject_id", "academic_subjects.id", "RESTRICT", index=False),
        *_timestamps(),
        sa.UniqueConstraint("plan_id", "subject_id", "required_subject_id", name="uq_curriculum_prerequisite"),
        sa.CheckConstraint("subject_id <> required_subject_id", name="ck_curriculum_prerequisite_self"),
    )


def downgrade() -> None:
    raise RuntimeError(
        "Restore an explicitly approved backup instead; the fixed electives and prerequisites would be lost."
    )
