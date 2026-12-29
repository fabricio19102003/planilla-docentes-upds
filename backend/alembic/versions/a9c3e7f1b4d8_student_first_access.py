"""First access of the students with their birth date.

Revision ID: a9c3e7f1b4d8
Revises: e5a7c9d1f3b6
Create Date: 2026-12-29
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "a9c3e7f1b4d8"
down_revision: Union[str, None] = "e5a7c9d1f3b6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("student_accounts") as batch:
        batch.add_column(sa.Column("birth_date_access", sa.Boolean(), server_default=sa.false(), nullable=False))
        batch.create_check_constraint(
            "ck_student_account_birth_access", "NOT birth_date_access OR must_change_password")
    op.create_table(
        "student_first_access_counters",
        sa.Column("id", sa.Integer(), autoincrement=False, nullable=False),
        sa.Column("student_id", sa.Integer(), nullable=True),
        sa.Column("failures", sa.Integer(), nullable=False),
        sa.Column("blocked_until", sa.DateTime(), nullable=True),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint("(id = 0 AND student_id IS NULL) OR (student_id IS NOT NULL AND id = student_id)",
                           name="ck_first_access_counter_key"),
        sa.CheckConstraint("failures >= 0", name="ck_first_access_counter_failures"),
        sa.ForeignKeyConstraint(["student_id"], ["students.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("student_id", name="uq_first_access_counter_student"),
    )


def downgrade() -> None:
    # An account opened with the birth date keeps a password nobody knows: Registro gives it a temporary key.
    op.drop_table("student_first_access_counters")
    with op.batch_alter_table("student_accounts") as batch:
        batch.drop_constraint("ck_student_account_birth_access", type_="check")
        batch.drop_column("birth_date_access")
