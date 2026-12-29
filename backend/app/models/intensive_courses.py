"""Summer/winter intensive courses opened by registration staff and taken by students from the portal."""
from __future__ import annotations

from datetime import date, datetime, time
from decimal import Decimal
from typing import Optional

from sqlalchemy import (
    JSON, CheckConstraint, Date, DateTime, ForeignKey, Index, Integer, Numeric, String, Text, Time, UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship, validates

from app.database import Base
from app.models.academic_management import AcademicSubject, Classroom, TimestampedCatalog
from app.models.academic_records import Student
from app.models.teacher import Teacher
from app.models.user import User
from app.services.payment_portal_report import plantilla_key

COURSE_STATUSES = ("open", "closed", "cancelled")
# Requested and waiting for the payment (por_pagar), then enrolled: the ticket Registro handles.
ENROLLMENT_STATUSES = ("por_pagar", "pendiente", "observada", "realizada", "anulada")
ENROLLED_STATUSES = ("pendiente", "observada", "realizada")
# Staff observe with the first three; the last one is how a cancelled course annuls its tickets.
OBSERVATION_REASONS = ("documentos", "pago_pendiente", "otro", "curso_cancelado")
EVENT_KINDS = ("submitted", "enrolled", "cancelled", "completed", "observed", "reopened", "assigned", "unassigned",
               "note")
DEFAULT_PRICE = Decimal("1650")
DEFAULT_PAYMENT_DAYS = 3
MAX_PAYMENT_DAYS = 60


def _in_list(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN (" + ", ".join(f"'{value}'" for value in values) + ")"


class IntensiveCourseSettings(TimestampedCatalog, Base):
    """Single row (id 1): amounts of intensive courses, independent of the payroll hourly rates, and the dates a
    new course starts with."""

    __tablename__ = "intensive_course_settings"
    __table_args__ = (
        CheckConstraint("id = 1", name="ck_intensive_settings_single_row"),
        CheckConstraint("theory_hourly_rate IS NULL OR theory_hourly_rate > 0", name="ck_intensive_settings_theory"),
        CheckConstraint("practice_hourly_rate IS NULL OR practice_hourly_rate > 0",
                        name="ck_intensive_settings_practice"),
        CheckConstraint("price > 0", name="ck_intensive_settings_price"),
        CheckConstraint(f"payment_days BETWEEN 0 AND {MAX_PAYMENT_DAYS}", name="ck_intensive_settings_payment_days"),
        CheckConstraint(
            "(enrollment_starts_on IS NULL AND enrollment_ends_on IS NULL) OR "
            "(enrollment_starts_on IS NOT NULL AND enrollment_ends_on IS NOT NULL "
            "AND enrollment_ends_on >= enrollment_starts_on)",
            name="ck_intensive_settings_dates",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # Null means "not configured": no course can be opened until both rates are set.
    theory_hourly_rate: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    practice_hourly_rate: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    # Price per student and subject, copied to each course when it is created.
    price: Mapped[Decimal] = mapped_column(
        Numeric(10, 2), nullable=False, default=DEFAULT_PRICE, server_default=str(DEFAULT_PRICE))
    enrollment_starts_on: Mapped[Optional[date]] = mapped_column(Date)
    enrollment_ends_on: Mapped[Optional[date]] = mapped_column(Date)
    # Days after the enrollment ends during which payments are still valid.
    payment_days: Mapped[int] = mapped_column(
        Integer, nullable=False, default=DEFAULT_PAYMENT_DAYS, server_default=str(DEFAULT_PAYMENT_DAYS))
    updated_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))


class IntensiveCourse(TimestampedCatalog, Base):
    __tablename__ = "intensive_courses"
    __table_args__ = (
        UniqueConstraint("term_code", "subject_id", name="uq_intensive_course_term_subject"),
        # One plantilla per course, whatever the term: the report cannot tell two apart.
        Index("uq_intensive_course_plantilla", "payment_plantilla_key", unique=True),
        CheckConstraint(_in_list("status", COURSE_STATUSES), name="ck_intensive_course_status"),
        CheckConstraint(
            "classes_start_on IS NULL OR classes_end_on IS NULL OR classes_end_on >= classes_start_on",
            name="ck_intensive_course_class_dates",
        ),
        CheckConstraint("enrollment_ends_on >= enrollment_starts_on", name="ck_intensive_course_dates"),
        CheckConstraint("theory_hours >= 0 AND practice_hours >= 0", name="ck_intensive_course_hours"),
        CheckConstraint("theory_hours > 0 OR practice_hours > 0", name="ck_intensive_course_has_hours"),
        CheckConstraint("status = 'open' OR final_enrolled IS NOT NULL", name="ck_intensive_course_closed_count"),
        CheckConstraint("price > 0", name="ck_intensive_course_price"),
        CheckConstraint("payment_ends_on >= enrollment_ends_on", name="ck_intensive_course_payment_date"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    term_code: Mapped[str] = mapped_column(String(30), nullable=False, index=True)
    subject_id: Mapped[int] = mapped_column(
        ForeignKey("academic_subjects.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    teacher_ci: Mapped[str] = mapped_column(
        String(20), ForeignKey("teachers.ci", ondelete="RESTRICT"), nullable=False, index=True
    )
    enrollment_starts_on: Mapped[date] = mapped_column(Date, nullable=False)
    enrollment_ends_on: Mapped[date] = mapped_column(Date, nullable=False)
    # Last day (Bolivia) a payment still counts.
    payment_ends_on: Mapped[date] = mapped_column(Date, nullable=False)
    price: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    # When the paid enrollments first covered the teacher's pay (or Registro confirmed the course); never undone.
    covered_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    theory_hours: Mapped[int] = mapped_column(Integer, nullable=False)
    practice_hours: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(10), nullable=False, default="open", index=True)
    # First and last day of classes (both or none); the weekly schedule lives in ``blocks``.
    classes_start_on: Mapped[Optional[date]] = mapped_column(Date)
    classes_end_on: Mapped[Optional[date]] = mapped_column(Date)
    # Exact plantilla of the payment portal that pays the course; none means no payment control.
    payment_plantilla: Mapped[Optional[str]] = mapped_column(String(80))
    payment_plantilla_key: Mapped[Optional[str]] = mapped_column(Text)  # as the report matches it
    cancel_reason: Mapped[Optional[str]] = mapped_column(String(200))
    # Paid enrollments when the enrollment was closed (or the course did not open).
    final_enrolled: Mapped[Optional[int]] = mapped_column(Integer)
    closed_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    closed_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    subject: Mapped[AcademicSubject] = relationship()
    teacher: Mapped[Teacher] = relationship()
    enrollments: Mapped[list["IntensiveEnrollment"]] = relationship(
        back_populates="course", cascade="all, delete-orphan", order_by="IntensiveEnrollment.id"
    )
    blocks: Mapped[list["IntensiveCourseBlock"]] = relationship(
        back_populates="course", cascade="all, delete-orphan",
        order_by="IntensiveCourseBlock.weekday, IntensiveCourseBlock.start_time, IntensiveCourseBlock.id",
    )

    @validates("payment_plantilla")
    def _keep_key(self, _attribute: str, value: Optional[str]) -> Optional[str]:
        self.payment_plantilla_key = plantilla_key(value or "") or None
        return value


class IntensiveCourseBlock(Base):
    """One weekly class slot of a course (Monday to Saturday), optionally in a classroom of the catalog."""

    __tablename__ = "intensive_course_blocks"
    __table_args__ = (
        CheckConstraint("weekday >= 1 AND weekday <= 6", name="ck_intensive_block_weekday"),
        CheckConstraint("start_time < end_time", name="ck_intensive_block_times"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    course_id: Mapped[int] = mapped_column(
        ForeignKey("intensive_courses.id", ondelete="CASCADE"), nullable=False, index=True
    )
    weekday: Mapped[int] = mapped_column(Integer, nullable=False)  # 1 = Monday ... 6 = Saturday
    start_time: Mapped[time] = mapped_column(Time, nullable=False)
    end_time: Mapped[time] = mapped_column(Time, nullable=False)
    classroom_id: Mapped[Optional[int]] = mapped_column(ForeignKey("classrooms.id", ondelete="SET NULL"))

    course: Mapped[IntensiveCourse] = relationship(back_populates="blocks")
    classroom: Mapped[Optional[Classroom]] = relationship()


class IntensiveEnrollment(Base):
    """A student's enrollment, managed by Registro as a ticket like a re-enrollment request.

    One row per student and course: enrolling again after cancelling reactivates the same row.
    """

    __tablename__ = "intensive_enrollments"
    __table_args__ = (
        UniqueConstraint("course_id", "student_id", name="uq_intensive_enrollment_student"),
        CheckConstraint(_in_list("status", ENROLLMENT_STATUSES), name="ck_intensive_enrollment_status"),
        CheckConstraint(
            "observation_reason IS NULL OR " + _in_list("observation_reason", OBSERVATION_REASONS),
            name="ck_intensive_enrollment_reason",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    course_id: Mapped[int] = mapped_column(
        ForeignKey("intensive_courses.id", ondelete="CASCADE"), nullable=False, index=True
    )
    student_id: Mapped[int] = mapped_column(
        ForeignKey("students.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    enrolled_at: Mapped[datetime] = mapped_column(
        DateTime, default=func.now(), server_default=func.now(), nullable=False
    )
    # Only the enrolled statuses (paid) count to open the course; every status but anulada counts for the limit.
    status: Mapped[str] = mapped_column(
        String(12), nullable=False, index=True, default="por_pagar", server_default="por_pagar"
    )
    observation_reason: Mapped[Optional[str]] = mapped_column(String(30))
    observation_message: Mapped[Optional[str]] = mapped_column(Text)
    handled_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    handled_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    # Staff member responsible for the ticket; none until someone takes it.
    assigned_to_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )

    course: Mapped[IntensiveCourse] = relationship(back_populates="enrollments")
    student: Mapped[Student] = relationship()
    assignee: Mapped[Optional[User]] = relationship(foreign_keys=[assigned_to_id])
    events: Mapped[list["IntensiveEnrollmentEvent"]] = relationship(
        back_populates="enrollment", cascade="all, delete-orphan", order_by="IntensiveEnrollmentEvent.id"
    )


class IntensiveEnrollmentEvent(Base):
    """One entry of a ticket's history: a student or staff action, or an internal note (never shown to the student)."""

    __tablename__ = "intensive_enrollment_events"
    __table_args__ = (CheckConstraint(_in_list("kind", EVENT_KINDS), name="ck_intensive_enrollment_event_kind"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    enrollment_id: Mapped[int] = mapped_column(
        ForeignKey("intensive_enrollments.id", ondelete="CASCADE"), nullable=False, index=True
    )
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    actor_user_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    # Name at the time of the action, so the history survives renames and deleted users.
    actor_name: Mapped[str] = mapped_column(String(200), nullable=False)
    message: Mapped[Optional[str]] = mapped_column(Text)
    details: Mapped[Optional[dict]] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)

    enrollment: Mapped[IntensiveEnrollment] = relationship(back_populates="events")
