"""web push notifications: subscriptions, student notifications, outbox, scheduled-notice markers

Revision ID: e2a4c6d8f013
Revises: d6f8a0c2e4b7

``push_subscriptions`` holds the browser endpoints of teacher users and student accounts (unique per audience and
endpoint, because one browser holds a teacher and a student subscription with the same endpoint). ``student_notifications``
is the in-app history the students did not have. ``push_outbox`` has one row per stored notification and subscription
(unique, so a push never goes out twice) for the worker; ``notification_markers`` records the scheduled notices
(window opened, reminders) already sent. ``notifications`` gains a nullable ``url``; its existing rows are untouched.

Everything is additive. The downgrade drops the four tables and the ``url`` column; no pre-existing row changes.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "e2a4c6d8f013"
down_revision: Union[str, None] = "d6f8a0c2e4b7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

SUBSCRIPTIONS = "push_subscriptions"
STUDENT_NOTIFICATIONS = "student_notifications"
OUTBOX = "push_outbox"
MARKERS = "notification_markers"


def _batch(table: str):
    # SQLite cannot drop a column in place; "always" rebuilds the table there and PostgreSQL ALTERs directly.
    recreate = "always" if op.get_bind().dialect.name == "sqlite" else "auto"
    return op.batch_alter_table(table, recreate=recreate)


def upgrade() -> None:
    with _batch("notifications") as batch:
        batch.add_column(sa.Column("url", sa.String(length=500), nullable=True))

    op.create_table(
        STUDENT_NOTIFICATIONS,
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("student_account_id", sa.Integer(), sa.ForeignKey("student_accounts.id", ondelete="CASCADE"),
                  nullable=False),
        sa.Column("title", sa.String(length=300), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("notification_type", sa.String(length=50), nullable=False),
        sa.Column("url", sa.String(length=500), nullable=True),
        sa.Column("is_read", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_student_notifications_student_account_id", STUDENT_NOTIFICATIONS, ["student_account_id"])

    op.create_table(
        SUBSCRIPTIONS,
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("audience", sa.String(length=10), nullable=False),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=True),
        sa.Column("student_account_id", sa.Integer(), sa.ForeignKey("student_accounts.id", ondelete="CASCADE"),
                  nullable=True),
        sa.Column("endpoint", sa.String(length=1024), nullable=False),
        sa.Column("p256dh", sa.String(length=255), nullable=False),
        sa.Column("auth", sa.String(length=255), nullable=False),
        sa.Column("language", sa.String(length=8), nullable=False, server_default="es"),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("audience", "endpoint", name="uq_push_subscription_audience_endpoint"),
        sa.CheckConstraint("audience IN ('teacher', 'student')", name="ck_push_subscription_audience"),
        sa.CheckConstraint(
            "(audience = 'teacher' AND user_id IS NOT NULL AND student_account_id IS NULL) OR "
            "(audience = 'student' AND student_account_id IS NOT NULL AND user_id IS NULL)",
            name="ck_push_subscription_owner"),
    )
    op.create_index("ix_push_subscriptions_user_id", SUBSCRIPTIONS, ["user_id"])
    op.create_index("ix_push_subscriptions_student_account_id", SUBSCRIPTIONS, ["student_account_id"])

    op.create_table(
        OUTBOX,
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("subscription_id", sa.Integer(), sa.ForeignKey("push_subscriptions.id", ondelete="CASCADE"),
                  nullable=False),
        sa.Column("notification_id", sa.Integer(), sa.ForeignKey("notifications.id", ondelete="CASCADE"),
                  nullable=True),
        sa.Column("student_notification_id", sa.Integer(),
                  sa.ForeignKey("student_notifications.id", ondelete="CASCADE"), nullable=True),
        sa.Column("status", sa.String(length=10), nullable=False, server_default="pending"),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("next_attempt_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.Column("last_error", sa.String(length=300), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.Column("sent_at", sa.DateTime(), nullable=True),
        sa.UniqueConstraint("notification_id", "subscription_id", name="uq_push_outbox_teacher_pair"),
        sa.UniqueConstraint("student_notification_id", "subscription_id", name="uq_push_outbox_student_pair"),
        sa.CheckConstraint(
            "(notification_id IS NOT NULL AND student_notification_id IS NULL) OR "
            "(notification_id IS NULL AND student_notification_id IS NOT NULL)",
            name="ck_push_outbox_one_notification"),
        sa.CheckConstraint("status IN ('pending', 'sent', 'failed', 'expired')", name="ck_push_outbox_status"),
    )
    op.create_index("ix_push_outbox_subscription_id", OUTBOX, ["subscription_id"])
    op.create_index("ix_push_outbox_status", OUTBOX, ["status"])

    op.create_table(
        MARKERS,
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("kind", sa.String(length=40), nullable=False),
        sa.Column("subject_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("kind", "subject_id", name="uq_notification_marker_kind_subject"),
    )


def downgrade() -> None:
    op.drop_table(MARKERS)
    op.drop_table(OUTBOX)  # its indexes go with it
    op.drop_table(SUBSCRIPTIONS)
    op.drop_table(STUDENT_NOTIFICATIONS)
    with _batch("notifications") as batch:
        batch.drop_column("url")
