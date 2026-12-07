"""Required migration documents of foreign students and the ones each student has presented."""
from __future__ import annotations

from datetime import date, datetime
from typing import Optional

from sqlalchemy import (
    BigInteger, Boolean, CheckConstraint, Date, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint, func,
    text as sql_text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base
from app.models.academic_management import TimestampedCatalog


class MigrationDocumentType(TimestampedCatalog, Base):
    """A document every foreign student must present; deactivated instead of deleted once recorded."""

    __tablename__ = "migration_document_types"
    __table_args__ = (
        UniqueConstraint("name", name="uq_migration_document_type_name"),
        CheckConstraint("length(name) >= 1 AND length(name) <= 120", name="ck_migration_document_type_name"),
        CheckConstraint("position >= 0", name="ck_migration_document_type_position"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    requires_expiry: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class StudentMigrationDocument(TimestampedCatalog, Base):
    __tablename__ = "student_migration_documents"
    __table_args__ = (
        UniqueConstraint("student_id", "document_type_id", name="uq_student_migration_document"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    student_id: Mapped[int] = mapped_column(
        ForeignKey("students.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    document_type_id: Mapped[int] = mapped_column(
        ForeignKey("migration_document_types.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    expires_on: Mapped[Optional[date]] = mapped_column(Date)
    notes: Mapped[Optional[str]] = mapped_column(Text)
    recorded_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))


SUBMISSION_ALTERNATIVES = ("visto_fronterizo", "documento_mercosur", "constancia_tramite")
SUBMISSION_STATUSES = ("en_revision", "aprobado", "rechazado")


def _in_list(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN (" + ", ".join(f"'{value}'" for value in values) + ")"


class StudentMigrationSubmission(Base):
    """A file a foreign student uploaded for one of the three migration alternatives; Registro approves or rejects it."""

    __tablename__ = "student_migration_submissions"
    __table_args__ = (
        CheckConstraint(_in_list("alternative", SUBMISSION_ALTERNATIVES), name="ck_student_migration_submission_alternative"),
        CheckConstraint(_in_list("status", SUBMISSION_STATUSES), name="ck_student_migration_submission_status"),
        # At most one document in review per student, even with two uploads at once.
        Index("uq_student_migration_submission_in_review", "student_id", unique=True,
              postgresql_where=sql_text("status = 'en_revision'"), sqlite_where=sql_text("status = 'en_revision'")),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    student_id: Mapped[int] = mapped_column(
        ForeignKey("students.id", ondelete="CASCADE"), nullable=False, index=True
    )
    alternative: Mapped[str] = mapped_column(String(30), nullable=False)
    file_path: Mapped[str] = mapped_column(String(500), nullable=False)
    original_name: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str] = mapped_column(String(100), nullable=False)
    size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="en_revision", server_default="en_revision")
    rejection_reason: Mapped[Optional[str]] = mapped_column(Text)
    expires_on: Mapped[Optional[date]] = mapped_column(Date)
    reviewed_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=func.now(), server_default=func.now(), nullable=False)

    student = relationship("Student", lazy="joined")
