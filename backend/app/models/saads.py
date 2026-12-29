"""SAADS letters per window and group, and the registration reports imported from the old SAADS (saads-audit S1, S3)."""
from __future__ import annotations

from datetime import datetime
from typing import Any, Optional

from sqlalchemy import JSON, Boolean, CheckConstraint, DateTime, ForeignKey, Index, Integer, String, UniqueConstraint, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base

# A letter row with this subject code is the default letter of the whole group. An empty string instead of NULL
# keeps the (window, group, subject) unique key effective on PostgreSQL, where NULLs never collide.
GROUP_DEFAULT = ""


class ReenrollmentSaadsLetter(Base):
    """The SAADS letter of one subject of one SIPAD group in a re-enrollment window (or of all the group's subjects)."""

    __tablename__ = "reenrollment_saads_letters"
    __table_args__ = (
        UniqueConstraint("window_id", "group_id", "subject_code", name="uq_reenrollment_saads_letter"),
        CheckConstraint("letter = upper(letter) AND length(letter) BETWEEN 1 AND 3", name="ck_reenrollment_saads_letter"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    window_id: Mapped[int] = mapped_column(
        ForeignKey("reenrollment_windows.id", ondelete="CASCADE"), nullable=False, index=True
    )
    group_id: Mapped[int] = mapped_column(ForeignKey("academic_groups.id", ondelete="CASCADE"), nullable=False, index=True)
    subject_code: Mapped[str] = mapped_column(String(30), nullable=False, default=GROUP_DEFAULT)
    letter: Mapped[str] = mapped_column(String(3), nullable=False)
    updated_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)


class SaadsReportImport(Base):
    """Receipt of one imported SAADS registration report; only the last one of a window is the current one."""

    __tablename__ = "saads_report_imports"
    __table_args__ = (
        Index("uq_saads_report_import_current", "window_id", unique=True,
              postgresql_where=text("is_current"), sqlite_where=text("is_current")),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    window_id: Mapped[int] = mapped_column(
        ForeignKey("reenrollment_windows.id", ondelete="CASCADE"), nullable=False, index=True
    )
    period_code: Mapped[str] = mapped_column(String(30), nullable=False)
    file_name: Mapped[Optional[str]] = mapped_column(String(255))
    offerings: Mapped[int] = mapped_column(Integer, nullable=False)
    students: Mapped[int] = mapped_column(Integer, nullable=False)
    unknown_documents: Mapped[list[Any]] = mapped_column(JSON, nullable=False, default=list)
    imported_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    imported_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=func.now())
    is_current: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class SaadsReportRegistration(Base):
    """One student registered in one SAADS offering (subject + letter) of an imported report."""

    __tablename__ = "saads_report_registrations"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    import_id: Mapped[int] = mapped_column(
        ForeignKey("saads_report_imports.id", ondelete="CASCADE"), nullable=False, index=True
    )
    offering_code: Mapped[str] = mapped_column(String(20), nullable=False)
    subject_code: Mapped[str] = mapped_column(String(30), nullable=False)  # SIPAD-normalized («MRF 0100»)
    subject_name: Mapped[Optional[str]] = mapped_column(String(200))
    letter: Mapped[str] = mapped_column(String(3), nullable=False)
    document_number_normalized: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    document_original: Mapped[str] = mapped_column(String(80), nullable=False)
    student_name: Mapped[Optional[str]] = mapped_column(String(200))
    student_id: Mapped[Optional[int]] = mapped_column(ForeignKey("students.id", ondelete="SET NULL"), nullable=True)
