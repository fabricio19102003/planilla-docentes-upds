"""add teachers.is_active for the reversible «dar de baja»

Revision ID: d4f6a8c0e2b4
Revises: c8e0a2b4d6f8

Adds the NOT NULL boolean ``is_active`` (default and server default true) to ``teachers``. Every existing teacher
stays active, so nothing changes until an administrator gives a teacher de baja. The flag only hides the teacher
from the default list and from NEW designations and contracts; no payroll, billing, attendance or login query reads
it. A column that already exists with a compatible definition is adopted, as the other additive migrations do. The
downgrade drops the column.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "d4f6a8c0e2b4"
down_revision: Union[str, None] = "c8e0a2b4d6f8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    columns = {column["name"]: column for column in sa.inspect(op.get_bind()).get_columns("teachers")}
    existing = columns.get("is_active")
    if existing is not None:
        if not isinstance(existing["type"], sa.Boolean) or existing["nullable"] is not False:
            raise RuntimeError("Incompatible pre-existing teachers.is_active column")
        return
    with op.batch_alter_table("teachers") as batch:
        batch.add_column(sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()))


def downgrade() -> None:
    with op.batch_alter_table("teachers") as batch:
        batch.drop_column("is_active")
