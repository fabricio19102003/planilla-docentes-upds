"""Student portal accounts, separate from staff users so student and staff sessions never mix."""
from __future__ import annotations

from datetime import date, datetime
from typing import Optional

from sqlalchemy import (
    JSON, Boolean, CheckConstraint, Date, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint, false,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base
from app.models.academic_management import AcademicGroup, AcademicSubject, TimestampedCatalog
from app.models.academic_records import CurriculumSubject, Student
from app.models.user import User


class StudentAccount(TimestampedCatalog, Base):
    __tablename__ = "student_accounts"
    __table_args__ = (
        UniqueConstraint("student_id", name="uq_student_account_student"),
        # The birth date opens only an account whose password is still to be chosen.
        CheckConstraint("NOT birth_date_access OR must_change_password", name="ck_student_account_birth_access"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    student_id: Mapped[int] = mapped_column(ForeignKey("students.id", ondelete="RESTRICT"), nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    must_change_password: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    birth_date_access: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false(), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # Part of every student token: issuing a new temporary password bumps it and ends open sessions.
    token_version: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    temporary_issued_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    temporary_issued_by: Mapped[Optional[int]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    last_login: Mapped[Optional[datetime]] = mapped_column(DateTime)

    student: Mapped[Student] = relationship()


class FirstAccessCounter(Base):
    """Wrong attempts of the first access of one student. Row 0 takes those that concern nobody's, so that every
    refused login writes the same and unknown documents add no rows."""

    __tablename__ = "student_first_access_counters"
    __table_args__ = (
        CheckConstraint("(id = 0 AND student_id IS NULL) OR (student_id IS NOT NULL AND id = student_id)",
                        name="ck_first_access_counter_key"),
        CheckConstraint("failures >= 0", name="ck_first_access_counter_failures"),
        UniqueConstraint("student_id", name="uq_first_access_counter_student"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    student_id: Mapped[Optional[int]] = mapped_column(ForeignKey("students.id", ondelete="CASCADE"))
    failures: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    blocked_until: Mapped[Optional[datetime]] = mapped_column(DateTime)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


# The student chose and Registro does not see the request yet: it waits for the payment to be validated.
WAITING_STATUS = "por_pagar"
REQUEST_STATUSES = (WAITING_STATUS, "pendiente", "realizada", "observada", "anulada")
SUBJECT_CHANGE_REASON = "cambio_materias"
OBSERVATION_REASONS = ("documentos_migracion", "pago_pendiente", "otro", SUBJECT_CHANGE_REASON)
# Why the seat term of a waiting request is stopped.
TERM_PAUSES = ("ticket", "documento")
ITEM_KINDS = ("recursado", "pendiente")
EVENT_KINDS = (
    "submitted", "resubmitted", "cancelled", "completed", "observed", "reopened", "assigned", "unassigned", "note",
    "scheduled", "chosen", "expired", "payment_validated", "plan_ticket_opened", "plan_ticket_resolved", "annulled",
    "term_extended",
)


class ReenrollmentWindow(TimestampedCatalog, Base):
    """Dates during which students can request re-enrollment for one target term."""

    __tablename__ = "reenrollment_windows"
    __table_args__ = (
        UniqueConstraint("term_code", name="uq_reenrollment_window_term"),
        CheckConstraint("ends_on >= starts_on", name="ck_reenrollment_window_dates"),
        CheckConstraint("seat_days BETWEEN 1 AND 30", name="ck_reenrollment_window_seat_days"),
        CheckConstraint("payment_days BETWEEN 0 AND 60", name="ck_reenrollment_window_payment_days"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    term_code: Mapped[str] = mapped_column(String(30), nullable=False)
    starts_on: Mapped[date] = mapped_column(Date, nullable=False)
    ends_on: Mapped[date] = mapped_column(Date, nullable=False)
    created_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    # Payment-portal period ("Año", "Periodo") whose plantillas the completion gate looks at; filled from the term.
    payment_year: Mapped[Optional[int]] = mapped_column(Integer)
    payment_period: Mapped[Optional[int]] = mapped_column(Integer)
    # Days a choice reserves its seat, and days to pay after the window closes.
    seat_days: Mapped[int] = mapped_column(Integer, default=3, server_default="3", nullable=False)
    payment_days: Mapped[int] = mapped_column(Integer, default=5, server_default="5", nullable=False)
    # Last day (Bolivia) a student may ask for each kind of change of a completed request; none: they cannot.
    group_changes_until: Mapped[Optional[date]] = mapped_column(Date)
    withdrawals_until: Mapped[Optional[date]] = mapped_column(Date)


class ReenrollmentWindowElective(TimestampedCatalog, Base):
    """The subject the admin fixed for one elective slot of the curriculum in a window."""

    __tablename__ = "reenrollment_window_electives"
    __table_args__ = (UniqueConstraint("window_id", "curriculum_subject_id", name="uq_reenrollment_window_elective"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    window_id: Mapped[int] = mapped_column(
        ForeignKey("reenrollment_windows.id", ondelete="CASCADE"), nullable=False, index=True
    )
    curriculum_subject_id: Mapped[int] = mapped_column(
        ForeignKey("curriculum_subjects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    subject_id: Mapped[int] = mapped_column(ForeignKey("academic_subjects.id", ondelete="RESTRICT"), nullable=False)

    slot: Mapped[CurriculumSubject] = relationship()
    subject: Mapped[AcademicSubject] = relationship()


class ReenrollmentRequest(TimestampedCatalog, Base):
    __tablename__ = "reenrollment_requests"
    __table_args__ = (
        UniqueConstraint("student_id", "window_id", name="uq_reenrollment_request_student_window"),
        CheckConstraint(
            "status IN ('por_pagar', 'pendiente', 'realizada', 'observada', 'anulada')",
            name="ck_reenrollment_request_status",
        ),
        CheckConstraint(
            "observation_reason IS NULL OR observation_reason IN "
            "('documentos_migracion', 'pago_pendiente', 'otro', 'cambio_materias')",
            name="ck_reenrollment_request_reason",
        ),
        CheckConstraint(
            "term_paused IS NULL OR (term_paused IN ('ticket', 'documento', 'mapeo') AND term_ends_on IS NULL)",
            name="ck_reenrollment_request_pause",
        ),
        # A waiting request always has a running term or a reason why it is stopped.
        CheckConstraint(
            "status <> 'por_pagar' OR term_ends_on IS NOT NULL OR term_paused IS NOT NULL",
            name="ck_reenrollment_request_term",
        ),
        # The staff inbox: one window, filtered by status, oldest submission first.
        Index("ix_reenrollment_requests_window_status_submitted", "window_id", "status", "submitted_at", "id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    student_id: Mapped[int] = mapped_column(ForeignKey("students.id", ondelete="RESTRICT"), nullable=False, index=True)
    window_id: Mapped[int] = mapped_column(
        ForeignKey("reenrollment_windows.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    target_semester: Mapped[int] = mapped_column(Integer, nullable=False)
    main_group_id: Mapped[int] = mapped_column(
        ForeignKey("academic_groups.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    status: Mapped[str] = mapped_column(String(12), nullable=False, index=True, default="pendiente")
    observation_reason: Mapped[Optional[str]] = mapped_column(String(30))
    observation_message: Mapped[Optional[str]] = mapped_column(Text)
    # Scholarship, amounts and subject lists as shown to the student when they last submitted.
    snapshot: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    submitted_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    handled_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    handled_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    # Seat term of a waiting request (``reenrollment_seat``). ``term_ends_on`` is the full term: a term started by a
    # choice is also capped at the window's payment deadline, one restarted after a pause is not.
    term_started_on: Mapped[Optional[date]] = mapped_column(Date)
    term_ends_on: Mapped[Optional[date]] = mapped_column(Date)
    term_restarted: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false(), nullable=False)
    term_paused: Mapped[Optional[str]] = mapped_column(String(10))
    # The end a change of choice interrupted, so that going back to it does not extend the term.
    term_held_until: Mapped[Optional[date]] = mapped_column(Date)
    # A change of the mapping left something that differs and no cut has looked at it yet (enrollment-order S42).
    mapping_review: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false(), nullable=False)
    # Plantillas the student paid in that were later moved to «Otro cobro» or to a course: the seat is never released
    # by itself (S50).
    reclassified_money: Mapped[Optional[list]] = mapped_column(JSON(none_as_null=True))
    # Set when a cut released the seat for lack of payment; a new choice clears it.
    released_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    # Set while the request is annulled by Registro (not by the student nor the system); reopening clears it.
    annulled_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    # Staff member responsible for the ticket; none until someone takes it.
    assigned_to_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )

    student: Mapped[Student] = relationship()
    assignee: Mapped[Optional[User]] = relationship(foreign_keys=[assigned_to_id])
    window: Mapped[ReenrollmentWindow] = relationship()
    main_group: Mapped["AcademicGroup"] = relationship()
    items: Mapped[list["ReenrollmentRequestItem"]] = relationship(
        back_populates="request", cascade="all, delete-orphan", order_by="ReenrollmentRequestItem.id"
    )
    events: Mapped[list["ReenrollmentRequestEvent"]] = relationship(
        back_populates="request", cascade="all, delete-orphan", order_by="ReenrollmentRequestEvent.id"
    )
    # Read side only (``models.reenrollment_changes``), so the student's page loads them with the request.
    changes: Mapped[list["ReenrollmentChange"]] = relationship("ReenrollmentChange", viewonly=True)


class ReenrollmentRequestItem(Base):
    """A recursado or pending subject of a request; Registro assigns its group (none until then)."""

    __tablename__ = "reenrollment_request_items"
    __table_args__ = (
        UniqueConstraint("request_id", "subject_code", name="uq_reenrollment_item_subject"),
        CheckConstraint("kind IN ('recursado', 'pendiente')", name="ck_reenrollment_item_kind"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    request_id: Mapped[int] = mapped_column(
        ForeignKey("reenrollment_requests.id", ondelete="CASCADE"), nullable=False, index=True
    )
    kind: Mapped[str] = mapped_column(String(12), nullable=False)
    subject_code: Mapped[str] = mapped_column(String(30), nullable=False)
    subject_name: Mapped[str] = mapped_column(String(200), nullable=False)
    semester: Mapped[int] = mapped_column(Integer, nullable=False)
    # Null until Registro assigns a group; only an assigned group holds a place.
    group_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("academic_groups.id", ondelete="RESTRICT"), nullable=True, index=True
    )

    request: Mapped[ReenrollmentRequest] = relationship(back_populates="items")
    group: Mapped[Optional["AcademicGroup"]] = relationship()


class ReenrollmentRequestEvent(Base):
    """One entry of a request's history: a student or staff action, or an internal note (never shown to the student)."""

    __tablename__ = "reenrollment_request_events"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('submitted', 'resubmitted', 'cancelled', 'completed', 'observed', 'reopened', "
            "'assigned', 'unassigned', 'note', 'scheduled', 'chosen', 'expired', 'payment_validated', "
            "'plan_ticket_opened', 'plan_ticket_resolved', 'annulled', 'term_extended')",
            name="ck_reenrollment_event_kind",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    request_id: Mapped[int] = mapped_column(
        ForeignKey("reenrollment_requests.id", ondelete="CASCADE"), nullable=False, index=True
    )
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    actor_user_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    # Name at the time of the action, so the history survives renames and deleted users.
    actor_name: Mapped[str] = mapped_column(String(200), nullable=False)
    message: Mapped[Optional[str]] = mapped_column(Text)
    details: Mapped[Optional[dict]] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)

    request: Mapped[ReenrollmentRequest] = relationship(back_populates="events")
