"""reenrollment requests as tickets: assignee and history

Revision ID: a3c5e7f9b1d2
Revises: e7a9c1d3f5b8

Each request gets an optional responsible staff member and a history table (student and staff actions plus internal
notes). Existing requests get their history backfilled: a «submitted» event at ``submitted_at`` and, when staff already
handled them, a «completed» or «observed» event at ``handled_at`` (reenrollment-tickets S3, S4).
"""
from datetime import datetime
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "a3c5e7f9b1d2"
down_revision: Union[str, None] = "e7a9c1d3f5b8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

EVENT_KINDS = ("submitted", "resubmitted", "cancelled", "completed", "observed", "reopened", "assigned",
               "unassigned", "note")
UNKNOWN_ACTOR = "Registro"


def _moment(value):
    """Raw text queries return strings on SQLite and datetimes elsewhere."""
    return datetime.fromisoformat(value) if isinstance(value, str) else value


def upgrade() -> None:
    with op.batch_alter_table("reenrollment_requests") as batch:
        batch.add_column(sa.Column("assigned_to_id", sa.Integer(), nullable=True))
        batch.create_foreign_key("fk_reenrollment_requests_assigned_to", "users", ["assigned_to_id"], ["id"],
                                 ondelete="SET NULL")
        batch.create_index("ix_reenrollment_requests_assigned_to_id", ["assigned_to_id"])

    events = op.create_table(
        "reenrollment_request_events",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("request_id", sa.Integer(), sa.ForeignKey("reenrollment_requests.id", ondelete="CASCADE"),
                  nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("actor_user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("actor_name", sa.String(length=200), nullable=False),
        sa.Column("message", sa.Text(), nullable=True),
        sa.Column("details", sa.JSON(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint("kind IN (" + ", ".join(f"'{k}'" for k in EVENT_KINDS) + ")", name="ck_reenrollment_event_kind"),
    )
    op.create_index("ix_reenrollment_request_events_request_id", "reenrollment_request_events", ["request_id"])

    connection = op.get_bind()
    requests = connection.execute(sa.text(
        "SELECT r.id, r.status, r.submitted_at, r.handled_by, r.handled_at, r.observation_reason, "
        "r.observation_message, s.first_names, s.last_names, u.full_name AS handler "
        "FROM reenrollment_requests r JOIN students s ON s.id = r.student_id "
        "LEFT JOIN users u ON u.id = r.handled_by ORDER BY r.id")).all()
    rows = []
    for r in requests:
        student = f"{r.first_names} {r.last_names}".strip()
        rows.append({"request_id": r.id, "kind": "submitted", "actor_user_id": None, "actor_name": student,
                     "message": None, "details": None, "created_at": _moment(r.submitted_at)})
        if r.handled_at is not None and r.status in ("realizada", "observada"):
            observed = r.status == "observada"
            rows.append({
                "request_id": r.id, "kind": "observed" if observed else "completed", "actor_user_id": r.handled_by,
                "actor_name": r.handler or UNKNOWN_ACTOR, "message": r.observation_message if observed else None,
                "details": {"reason": r.observation_reason} if observed else None, "created_at": _moment(r.handled_at),
            })
    if rows:
        op.bulk_insert(events, rows)


def downgrade() -> None:
    raise RuntimeError(
        "Restore an explicitly approved backup instead; the request history, notes and assignees would be lost."
    )
