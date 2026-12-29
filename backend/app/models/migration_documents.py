"""Required migration documents of foreign students and the ones each student has presented."""
from __future__ import annotations

from datetime import date, datetime
from typing import Optional

from sqlalchemy import (
    JSON, BigInteger, Boolean, CheckConstraint, Date, DateTime, ForeignKey, Index, Integer, String, Text,
    UniqueConstraint, func,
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


MIGRATORY_ALTERNATIVES = ("visto_fronterizo", "documento_mercosur", "constancia_tramite")  # foreign students
CEDULA_ALTERNATIVE = "cedula_identidad"  # national students
SUBMISSION_ALTERNATIVES = (*MIGRATORY_ALTERNATIVES, CEDULA_ALTERNATIVE)
# Uploaded with front and back; the database rule, the API and (through it) the screens read this.
TWO_SIDED_ALTERNATIVES = ("visto_fronterizo", "documento_mercosur", CEDULA_ALTERNATIVE)
BACK_FILE_COLUMNS = ("back_file_path", "back_original_name", "back_content_type", "back_size_bytes")
SUBMISSION_STATUSES = ("en_revision", "aprobado", "rechazado")
DECISION_SOURCES = ("registro", "automatica")
TICKET_STATUSES = ("abierto", "resuelto")
TICKET_ORIGINS = ("verificacion", "reapertura")
VERIFICATION_MODES = ("sombra", "activa")
VERIFICATION_OUTCOMES = ("aprobar", "rechazar", "ticket")


def _in_list(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN (" + ", ".join(f"'{value}'" for value in values) + ")"


def _back_file_check() -> str:
    """Only a two-sided alternative has a back file, whole or absent. A cédula always has it; the migratory ones may
    lack it, because documents sent with one side stay valid (the API asks every new upload for both)."""
    present = " AND ".join(f"{column} IS NOT NULL" for column in BACK_FILE_COLUMNS)
    absent = " AND ".join(f"{column} IS NULL" for column in BACK_FILE_COLUMNS)
    return (f"({_in_list('alternative', TWO_SIDED_ALTERNATIVES)} AND {present}) OR "
            f"(alternative <> '{CEDULA_ALTERNATIVE}' AND {absent})")


class StudentMigrationSubmission(Base):
    """The identity document a student uploaded (migratory alternative or cédula); Registro approves or rejects it."""

    __tablename__ = "student_migration_submissions"
    __table_args__ = (
        CheckConstraint(_in_list("alternative", SUBMISSION_ALTERNATIVES), name="ck_student_migration_submission_alternative"),
        CheckConstraint(_back_file_check(), name="ck_student_migration_submission_back_file"),
        CheckConstraint(_in_list("status", SUBMISSION_STATUSES), name="ck_student_migration_submission_status"),
        CheckConstraint(_in_list("decision_source", DECISION_SOURCES),
                        name="ck_student_migration_submission_decision_source"),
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
    back_file_path: Mapped[Optional[str]] = mapped_column(String(500))
    back_original_name: Mapped[Optional[str]] = mapped_column(String(255))
    back_content_type: Mapped[Optional[str]] = mapped_column(String(100))
    back_size_bytes: Mapped[Optional[int]] = mapped_column(BigInteger)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="en_revision", server_default="en_revision")
    rejection_reason: Mapped[Optional[str]] = mapped_column(Text)
    expires_on: Mapped[Optional[date]] = mapped_column(Date)
    issued_on: Mapped[Optional[date]] = mapped_column(Date)
    decision_source: Mapped[Optional[str]] = mapped_column(String(20))
    consent_version: Mapped[Optional[str]] = mapped_column(String(20))
    consented_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    reviewed_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=func.now(), server_default=func.now(), nullable=False)

    student = relationship("Student", lazy="joined")


def _submission_fk() -> ForeignKey:
    return ForeignKey("student_migration_submissions.id", ondelete="CASCADE")


class StudentMigrationTicket(Base):
    """A submission Registro has to look at: a doubtful verification or a reopened decision."""

    __tablename__ = "student_migration_tickets"
    __table_args__ = (
        CheckConstraint(_in_list("status", TICKET_STATUSES), name="ck_student_migration_ticket_status"),
        CheckConstraint(_in_list("origin", TICKET_ORIGINS), name="ck_student_migration_ticket_origin"),
        Index("uq_student_migration_ticket_open", "submission_id", unique=True,
              postgresql_where=sql_text("status = 'abierto'"), sqlite_where=sql_text("status = 'abierto'")),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    submission_id: Mapped[int] = mapped_column(_submission_fk(), nullable=False)
    status: Mapped[str] = mapped_column(String(10), nullable=False, default="abierto", server_default="abierto")
    origin: Mapped[str] = mapped_column(String(20), nullable=False)
    reasons: Mapped[list] = mapped_column(JSON, nullable=False)
    note: Mapped[Optional[str]] = mapped_column(Text)
    opened_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    opened_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    resolved_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    resolved_at: Mapped[Optional[datetime]] = mapped_column(DateTime)


class StudentMigrationVerification(Base):
    """Append-only record of one automatic verification of a submission."""

    __tablename__ = "student_migration_verifications"
    __table_args__ = (
        CheckConstraint(_in_list("mode", VERIFICATION_MODES), name="ck_student_migration_verification_mode"),
        CheckConstraint(_in_list("outcome", VERIFICATION_OUTCOMES), name="ck_student_migration_verification_outcome"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    submission_id: Mapped[int] = mapped_column(_submission_fk(), nullable=False, index=True)
    mode: Mapped[str] = mapped_column(String(10), nullable=False)
    outcome: Mapped[str] = mapped_column(String(10), nullable=False)
    reasons: Mapped[list] = mapped_column(JSON, nullable=False)
    extracted: Mapped[dict] = mapped_column(JSON, nullable=False)
    provider: Mapped[str] = mapped_column(String(50), nullable=False)
    model: Mapped[str] = mapped_column(String(100), nullable=False)
    rules_version: Mapped[str] = mapped_column(String(20), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=func.now(), server_default=func.now(), nullable=False)
