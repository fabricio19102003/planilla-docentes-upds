"""A change asked for a completed re-enrollment: another group, or withdrawing subjects (enrollment-changes C1-C3).

The request keeps its status; only completing the change touches it.
"""
from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlalchemy import JSON, Boolean, CheckConstraint, DateTime, ForeignKey, Index, Integer, String, Text, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base
from app.models.payment_concepts import in_list
from app.models.student_portal import ReenrollmentRequest
from app.models.user import User

GROUP_CHANGE, WITHDRAWAL = CHANGE_KINDS = ("cambio_grupo", "retiro_materia")
PENDING, DONE, REJECTED, CANCELLED = CHANGE_STATUSES = ("pendiente", "realizado", "rechazado", "cancelado")
TARGET_SCOPES = ("main", "item")
EVENT_KINDS = ("created", "completed", "rejected", "cancelled", "assigned", "unassigned", "note", "amount_decided")
REASON_MIN, REASON_MAX = 5, 500
PENDING_ONLY = text(f"status = '{PENDING}'")


class ReenrollmentChange(Base):
    __tablename__ = "reenrollment_changes"
    __table_args__ = (
        CheckConstraint(in_list("kind", CHANGE_KINDS), name="ck_reenrollment_change_kind"),
        CheckConstraint(in_list("status", CHANGE_STATUSES), name="ck_reenrollment_change_status"),
        CheckConstraint(f"(status = '{PENDING}') = (resolved_at IS NULL)", name="ck_reenrollment_change_resolution"),
        CheckConstraint(f"status <> '{REJECTED}' OR resolution_reason IS NOT NULL",
                        name="ck_reenrollment_change_rejection"),
        CheckConstraint(
            f"(kind = '{GROUP_CHANGE}' AND scope IS NOT NULL AND {in_list('scope', TARGET_SCOPES)} "
            f"AND to_group_id IS NOT NULL) OR (kind = '{WITHDRAWAL}' AND scope IS NULL AND to_group_id IS NULL)",
            name="ck_reenrollment_change_target"),
        Index("uq_reenrollment_change_pending", "request_id", unique=True,
              sqlite_where=PENDING_ONLY, postgresql_where=PENDING_ONLY),
        # The staff board: one status, oldest first.
        Index("ix_reenrollment_changes_status_created", "status", "created_at", "id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    request_id: Mapped[int] = mapped_column(
        ForeignKey("reenrollment_requests.id", ondelete="CASCADE"), nullable=False, index=True)
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    status: Mapped[str] = mapped_column(String(10), nullable=False, default=PENDING)
    reason: Mapped[str] = mapped_column(String(REASON_MAX), nullable=False)
    # Target of a group change; ``to_group_id`` is the place reserved while it is pending.
    scope: Mapped[Optional[str]] = mapped_column(String(4))
    item_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("reenrollment_request_items.id", ondelete="SET NULL"), index=True)
    from_group_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("academic_groups.id", ondelete="RESTRICT"), index=True)
    to_group_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("academic_groups.id", ondelete="RESTRICT"), index=True)
    subject_codes: Mapped[Optional[list]] = mapped_column(JSON(none_as_null=True))  # of a withdrawal
    before: Mapped[dict] = mapped_column(JSON, nullable=False)
    after: Mapped[dict] = mapped_column(JSON, nullable=False)
    # Of a withdrawal: what the period costs before and after and what is paid, and the plans behind both amounts.
    amounts: Mapped[Optional[dict]] = mapped_column(JSON(none_as_null=True))
    plan_change: Mapped[Optional[dict]] = mapped_column(JSON(none_as_null=True))
    created_by_staff: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_by_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    resolution_reason: Mapped[Optional[str]] = mapped_column(String(REASON_MAX))
    resolved_by_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    resolved_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    assigned_to_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)

    request: Mapped[ReenrollmentRequest] = relationship()
    assignee: Mapped[Optional[User]] = relationship(foreign_keys=[assigned_to_id])


class ReenrollmentChangeEvent(Base):
    """One entry of a change's history: who did what and when, or an internal note (never shown to the student)."""

    __tablename__ = "reenrollment_change_events"
    __table_args__ = (CheckConstraint(in_list("kind", EVENT_KINDS), name="ck_reenrollment_change_event_kind"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    change_id: Mapped[int] = mapped_column(
        ForeignKey("reenrollment_changes.id", ondelete="CASCADE"), nullable=False, index=True)
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    actor_user_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    actor_name: Mapped[str] = mapped_column(String(200), nullable=False)
    message: Mapped[Optional[str]] = mapped_column(Text)
    details: Mapped[Optional[dict]] = mapped_column(JSON(none_as_null=True))
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
