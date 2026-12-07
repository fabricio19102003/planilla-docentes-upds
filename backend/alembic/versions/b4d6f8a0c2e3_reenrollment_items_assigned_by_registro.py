"""reenrollment items assigned by Registro

Revision ID: b4d6f8a0c2e3
Revises: a3c5e7f9b1d2

Registro, not the student, picks the group of every recursado and pending subject, so a request item exists before it
has a group: ``reenrollment_request_items.group_id`` becomes nullable (existing items keep theirs). The request history
accepts the new «scheduled» event kind recorded when Registro assigns or removes a group
(reenrollment-student-gates S4).
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "b4d6f8a0c2e3"
down_revision: Union[str, None] = "a3c5e7f9b1d2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

OLD_KINDS = ("submitted", "resubmitted", "cancelled", "completed", "observed", "reopened", "assigned",
             "unassigned", "note")
NEW_KINDS = (*OLD_KINDS, "scheduled")


def _kinds(values) -> str:
    return "kind IN (" + ", ".join(f"'{k}'" for k in values) + ")"


def upgrade() -> None:
    with op.batch_alter_table("reenrollment_request_items") as batch:
        batch.alter_column("group_id", existing_type=sa.Integer(), nullable=True)
    with op.batch_alter_table("reenrollment_request_events") as batch:
        batch.drop_constraint("ck_reenrollment_event_kind", type_="check")
        batch.create_check_constraint("ck_reenrollment_event_kind", _kinds(NEW_KINDS))


def downgrade() -> None:
    raise RuntimeError(
        "Restore an explicitly approved backup instead; items without a group and «scheduled» events "
        "cannot be represented by the previous schema."
    )
