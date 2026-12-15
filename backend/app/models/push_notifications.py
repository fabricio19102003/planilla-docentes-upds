"""Web Push: subscriptions per portal, the student notification history, the delivery outbox and the markers of the
scheduled notices. The teacher history stays in ``notifications`` (staff ``User`` rows)."""
from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base

AUDIENCES = ("teacher", "student")
OUTBOX_STATUSES = ("pending", "sent", "failed", "expired")


class StudentNotification(Base):
    """In-app history of one student account (the student twin of ``Notification``)."""

    __tablename__ = "student_notifications"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    student_account_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("student_accounts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    # Stored in neutral Spanish; the student routes translate it on request (student_i18n).
    message: Mapped[str] = mapped_column(Text, nullable=False)
    notification_type: Mapped[str] = mapped_column(String(50), nullable=False)
    url: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    is_read: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=func.now(), nullable=False)


class PushSubscription(Base):
    """One browser endpoint of a teacher user or a student account; a browser holds one per audience."""

    __tablename__ = "push_subscriptions"
    __table_args__ = (
        UniqueConstraint("audience", "endpoint", name="uq_push_subscription_audience_endpoint"),
        CheckConstraint("audience IN ('teacher', 'student')", name="ck_push_subscription_audience"),
        CheckConstraint(
            "(audience = 'teacher' AND user_id IS NOT NULL AND student_account_id IS NULL) OR "
            "(audience = 'student' AND student_account_id IS NOT NULL AND user_id IS NULL)",
            name="ck_push_subscription_owner",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    audience: Mapped[str] = mapped_column(String(10), nullable=False)
    user_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True
    )
    student_account_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("student_accounts.id", ondelete="CASCADE"), nullable=True, index=True
    )
    endpoint: Mapped[str] = mapped_column(String(1024), nullable=False)
    p256dh: Mapped[str] = mapped_column(String(255), nullable=False)
    auth: Mapped[str] = mapped_column(String(255), nullable=False)
    # Language of the portal when it subscribed ("es" or "pt-BR"): the pushes of a student follow it.
    language: Mapped[str] = mapped_column(String(8), nullable=False, default="es", server_default="es")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=func.now(), nullable=False)


class PushOutbox(Base):
    """One push to send: a stored notification and one subscription. Unique per pair, so it never goes out twice."""

    __tablename__ = "push_outbox"
    __table_args__ = (
        UniqueConstraint("notification_id", "subscription_id", name="uq_push_outbox_teacher_pair"),
        UniqueConstraint("student_notification_id", "subscription_id", name="uq_push_outbox_student_pair"),
        CheckConstraint(
            "(notification_id IS NOT NULL AND student_notification_id IS NULL) OR "
            "(notification_id IS NULL AND student_notification_id IS NOT NULL)",
            name="ck_push_outbox_one_notification",
        ),
        CheckConstraint("status IN ('pending', 'sent', 'failed', 'expired')", name="ck_push_outbox_status"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    subscription_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("push_subscriptions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    notification_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("notifications.id", ondelete="CASCADE"), nullable=True
    )
    student_notification_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("student_notifications.id", ondelete="CASCADE"), nullable=True
    )
    status: Mapped[str] = mapped_column(String(10), nullable=False, default="pending", index=True)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    next_attempt_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=func.now())
    last_error: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=func.now(), nullable=False)
    sent_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)


class NotificationMarker(Base):
    """A scheduled notice already sent for a window or course (``kind`` + ``subject_id``): the scheduler runs once."""

    __tablename__ = "notification_markers"
    __table_args__ = (UniqueConstraint("kind", "subject_id", name="uq_notification_marker_kind_subject"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    kind: Mapped[str] = mapped_column(String(40), nullable=False)
    subject_id: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=func.now(), nullable=False)

