"""allow anulada reenrollment requests

Revision ID: a3c5e7f9b1d4
Revises: c8d0e2f4a6b9

A student can cancel a pending or observed re-enrollment request: the status check now accepts 'anulada'.
"""
from typing import Sequence, Union

from alembic import op


revision: str = "a3c5e7f9b1d4"
down_revision: Union[str, None] = "c8d0e2f4a6b9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "reenrollment_requests"
CONSTRAINT = "ck_reenrollment_request_status"
AFTER = "status IN ('pendiente', 'realizada', 'observada', 'anulada')"


def _replace_check(condition: str) -> None:
    # SQLite cannot alter a constraint in place; "always" rebuilds the table there and "auto" ALTERs on PostgreSQL.
    recreate = "always" if op.get_bind().dialect.name == "sqlite" else "auto"
    with op.batch_alter_table(TABLE, recreate=recreate) as batch:
        batch.drop_constraint(CONSTRAINT, type_="check")
        batch.create_check_constraint(CONSTRAINT, condition)


def upgrade() -> None:
    _replace_check(AFTER)


def downgrade() -> None:
    # Cancelled requests have no place in the old vocabulary and rewriting them would lose what the student did.
    raise RuntimeError("Restore an explicitly approved backup instead; cancelled re-enrollment requests would be lost.")
