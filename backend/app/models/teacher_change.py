from __future__ import annotations

from datetime import date, datetime
from typing import Any, Optional

from sqlalchemy import CheckConstraint, Date, DateTime, ForeignKey, Integer, JSON, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base

CHANGE_REASONS = ("renuncia", "licencia", "reasignacion", "otro")


class TeacherChange(Base):
    """One applied "Cambiar docente" operation, with what is needed to undo it.

    ``ended_designations`` is ``[{"id", "contract_end_date"}]`` (the end date before the change, ISO or null);
    ``ended_assignments`` is ``[{"id", "effective_to"}]`` for published assignments that were cut. The created
    rows are plain id lists. Ids are not foreign keys: an undo deletes the created rows. The teacher CIs are
    plain values too (not foreign keys to ``teachers``): the history is a record, so it does not block a teacher CI
    change, which only repoints the live schedule tables. A permanent deletion is refused while a change names the
    teacher (teacher_lifecycle_service); a dado de baja keeps every record.
    """

    __tablename__ = "teacher_changes"
    __table_args__ = (
        CheckConstraint("scope IN ('designation', 'teacher')", name="ck_teacher_change_scope"),
        CheckConstraint(
            "reason IN ('renuncia', 'licencia', 'reasignacion', 'otro')", name="ck_teacher_change_reason"
        ),
        CheckConstraint("status IN ('applied', 'reverted')", name="ck_teacher_change_status"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    academic_period: Mapped[str] = mapped_column(String(30), nullable=False, index=True)
    effective_from: Mapped[date] = mapped_column(Date, nullable=False)
    outgoing_teacher_ci: Mapped[str] = mapped_column(String(20), nullable=False, index=True)
    incoming_teacher_ci: Mapped[str] = mapped_column(String(20), nullable=False, index=True)
    scope: Mapped[str] = mapped_column(String(12), nullable=False)
    reason: Mapped[str] = mapped_column(String(20), nullable=False)
    note: Mapped[Optional[str]] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(10), nullable=False, default="applied")
    created_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), nullable=False)
    reverted_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    reverted_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    ended_designations: Mapped[list[Any]] = mapped_column(JSON, nullable=False, default=list)
    created_designation_ids: Mapped[list[Any]] = mapped_column(JSON, nullable=False, default=list)
    ended_assignments: Mapped[list[Any]] = mapped_column(JSON, nullable=False, default=list)
    created_assignment_ids: Mapped[list[Any]] = mapped_column(JSON, nullable=False, default=list)
