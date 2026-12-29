"""Support tickets of students, and of people who cannot enter (student-support)."""
from __future__ import annotations

from datetime import datetime
from typing import Optional

from sqlalchemy import (
    JSON, Boolean, CheckConstraint, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint, text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base
from app.models.academic_records import Student
from app.models.user import User

TICKET_STATUSES = ("nuevo", "en_atencion", "esperando", "resuelto")
SOURCES = ("portal", "public")
SENDERS = ("student", "staff", "system")


class SupportCategory(Base):
    __tablename__ = "support_categories"
    __table_args__ = (UniqueConstraint("key", name="uq_support_category_key"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    key: Mapped[Optional[str]] = mapped_column(String(20))  # only the four first ones; code relies on it
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    name_pt: Mapped[Optional[str]] = mapped_column(String(80))
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class SupportAnswer(Base):
    """A common answer shown before writing."""

    __tablename__ = "support_answers"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    category_id: Mapped[int] = mapped_column(
        ForeignKey("support_categories.id", ondelete="RESTRICT"), nullable=False, index=True)
    question: Mapped[str] = mapped_column(String(300), nullable=False)
    answer: Mapped[str] = mapped_column(Text, nullable=False)
    question_pt: Mapped[Optional[str]] = mapped_column(String(300))
    answer_pt: Mapped[Optional[str]] = mapped_column(Text)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


_WAITING = "status = 'esperando'"
_OPEN = "status <> 'resuelto'"
_UNREAD = "last_reply_message_id > coalesce(student_read_message_id, 0)"


def _partial(name: str, column: str, where: str) -> Index:
    return Index(name, column, postgresql_where=text(where), sqlite_where=text(where))


class SupportTicket(Base):
    """A portal ticket belongs to a student; a public one to whoever holds its code, and to no student."""

    __tablename__ = "support_tickets"
    __table_args__ = (
        CheckConstraint("status IN ('nuevo', 'en_atencion', 'esperando', 'resuelto')", name="ck_support_ticket_status"),
        CheckConstraint(
            "(source = 'portal' AND student_id IS NOT NULL AND code_hash IS NULL AND document_key IS NULL "
            "AND public_document IS NULL AND public_name IS NULL AND public_contact IS NULL) OR "
            "(source = 'public' AND student_id IS NULL AND code_hash IS NOT NULL AND document_key IS NOT NULL "
            "AND public_document IS NOT NULL AND public_name IS NOT NULL)", name="ck_support_ticket_source"),
        CheckConstraint("(status = 'esperando') = (waiting_since IS NOT NULL)", name="ck_support_ticket_waiting"),
        CheckConstraint("(status = 'resuelto') = (resolved_at IS NOT NULL)", name="ck_support_ticket_resolved"),
        UniqueConstraint("code_hash", name="uq_support_ticket_code"),
        Index("ix_support_ticket_board", "status", "updated_at"),
        Index("ix_support_ticket_student", "student_id", "updated_at"),
        _partial("ix_support_ticket_unread", "student_id", _UNREAD),
        _partial("ix_support_ticket_waiting", "waiting_since", _WAITING),
        _partial("ix_support_ticket_document", "document_key", _OPEN),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    category_id: Mapped[int] = mapped_column(
        ForeignKey("support_categories.id", ondelete="RESTRICT"), nullable=False, index=True)
    source: Mapped[str] = mapped_column(String(10), nullable=False)
    student_id: Mapped[Optional[int]] = mapped_column(ForeignKey("students.id", ondelete="RESTRICT"))
    public_document: Mapped[Optional[str]] = mapped_column(String(30))  # as typed
    document_key: Mapped[Optional[str]] = mapped_column(String(30))  # normalized, for the limit
    public_name: Mapped[Optional[str]] = mapped_column(String(120))
    public_contact: Mapped[Optional[str]] = mapped_column(String(120))
    code_hash: Mapped[Optional[str]] = mapped_column(String(64))
    subject: Mapped[str] = mapped_column(String(120), nullable=False)
    status: Mapped[str] = mapped_column(String(12), nullable=False, default="nuevo")
    assigned_to_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    last_reply_message_id: Mapped[Optional[int]] = mapped_column(Integer)  # last one the student did not write
    student_read_message_id: Mapped[Optional[int]] = mapped_column(Integer)
    waiting_since: Mapped[Optional[datetime]] = mapped_column(DateTime)
    resolved_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    identity_confirmed_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    identity_confirmed_name: Mapped[Optional[str]] = mapped_column(String(250))
    identity_confirmed_student_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("students.id", ondelete="SET NULL"))
    identity_confirmed_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)

    category: Mapped[SupportCategory] = relationship()
    student: Mapped[Optional[Student]] = relationship(foreign_keys=[student_id])
    assignee: Mapped[Optional[User]] = relationship(foreign_keys=[assigned_to_id])


class SupportMessage(Base):
    __tablename__ = "support_messages"
    __table_args__ = (CheckConstraint("sender IN ('student', 'staff', 'system')", name="ck_support_message_sender"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    ticket_id: Mapped[int] = mapped_column(
        ForeignKey("support_tickets.id", ondelete="CASCADE"), nullable=False, index=True)
    sender: Mapped[str] = mapped_column(String(10), nullable=False)
    sender_user_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    author_name: Mapped[Optional[str]] = mapped_column(String(250))  # shown to staff only
    body: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)

    attachments: Mapped[list["SupportAttachment"]] = relationship(order_by="SupportAttachment.id")


class SupportAttachment(Base):
    __tablename__ = "support_attachments"
    __table_args__ = (UniqueConstraint("stored_filename", name="uq_support_attachment_file"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    message_id: Mapped[int] = mapped_column(
        ForeignKey("support_messages.id", ondelete="CASCADE"), nullable=False, index=True)
    stored_filename: Mapped[str] = mapped_column(String(100), nullable=False)
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str] = mapped_column(String(100), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)


class SupportEvent(Base):
    """The history of a ticket; internal notes are the entries of kind ``note``."""

    __tablename__ = "support_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    ticket_id: Mapped[int] = mapped_column(
        ForeignKey("support_tickets.id", ondelete="CASCADE"), nullable=False, index=True)
    kind: Mapped[str] = mapped_column(String(30), nullable=False)
    actor_user_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    actor_name: Mapped[str] = mapped_column(String(250), nullable=False)
    message: Mapped[Optional[str]] = mapped_column(Text)
    details: Mapped[Optional[dict]] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
