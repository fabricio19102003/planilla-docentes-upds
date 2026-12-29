"""Financial situations Registro has to solve before an enrollment can go on (enrollment-order S5)."""
from __future__ import annotations

from datetime import date, datetime
from typing import Optional

from sqlalchemy import JSON, CheckConstraint, Date, DateTime, ForeignKey, Index, Integer, String, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base
from app.models.academic_records import Student
from app.models.intensive_courses import IntensiveCourse, IntensiveEnrollment
from app.models.payment_concepts import in_list
from app.models.reenrollment_changes import ReenrollmentChange
from app.models.student_portal import ReenrollmentRequest
from app.models.user import User

TICKET_KINDS = ("plan_distinto", "cobro_faltante", "pago_fuera_de_plazo", "curso_no_abierto", "pago_sin_inscripcion",
                "plazo_vencido", "ajuste_por_cambio", "documento_vencido")
TICKET_STATUSES = ("abierto", "resuelto")
# ``eleccion``: the choice or enrollment changed (chosen again, cancelled, annulled, reopened). ``documento``: a new
# document let the request go ahead.
RESOLUTION_SOURCES = ("reporte", "registro", "eleccion", "documento")
# Tickets about money: closing one by hand says what happens to the payment.
MONEY_KINDS = ("pago_fuera_de_plazo", "curso_no_abierto", "pago_sin_inscripcion")
PAYMENT_OUTCOMES = ("usable", "not_usable")
# A term that ran out on a request that is not clean: Registro releases the seat or gives more time (S48).
EXPIRED_TERM = "plazo_vencido"
TERM_DECISIONS = ("release", "extend")
# The kinds whose closing may say what happens to money: a release of an expired term does when there is money.
OUTCOME_KINDS = (*MONEY_KINDS, EXPIRED_TERM)
_BY_REGISTRO = "resolved_via IS NOT NULL AND resolved_via = 'registro'"
_ASKS_PAYMENT = f"{_BY_REGISTRO} AND {in_list('kind', MONEY_KINDS)}"
_MAY_SAY_PAYMENT = f"({_ASKS_PAYMENT}) OR (decision IS NOT NULL AND decision = 'release')"
# A completed withdrawal changed what the period costs: Finance says which amount applies (enrollment-changes C10).
CHANGE_ADJUSTMENT = "ajuste_por_cambio"
# A paid request waits because the approval of the student's document expired (enrollment-changes C18).
DOCUMENT_LAPSED = "documento_vencido"
AMOUNT_CHOICES = ("nuevo", "anterior")
NEW_AMOUNT = AMOUNT_CHOICES[0]
REASON_MIN, REASON_MAX = 5, 500
MAX_EXTENSION_DAYS = 60  # how far from today Registro may move the last day to pay (S51)
OPEN_ONLY = text("status = 'abierto'")
SOURCE_COLUMNS = ("reenrollment_request_id", "intensive_enrollment_id", "intensive_course_id")


class FinancialTicket(Base):
    __tablename__ = "financial_tickets"
    __table_args__ = (
        CheckConstraint(in_list("kind", TICKET_KINDS), name="ck_financial_ticket_kind"),
        CheckConstraint(in_list("status", TICKET_STATUSES), name="ck_financial_ticket_status"),
        # Exactly one source: a re-enrollment request, an intensive enrollment, or a course never requested.
        CheckConstraint(
            " + ".join(f"(CASE WHEN {column} IS NULL THEN 0 ELSE 1 END)" for column in SOURCE_COLUMNS) + " = 1",
            name="ck_financial_ticket_source",
        ),
        CheckConstraint(
            "(status = 'abierto' AND resolved_via IS NULL AND resolved_at IS NULL) OR "
            f"(status = 'resuelto' AND resolved_via IS NOT NULL AND resolved_at IS NOT NULL AND "
            f"{in_list('resolved_via', RESOLUTION_SOURCES)})",
            name="ck_financial_ticket_resolution",
        ),
        CheckConstraint(
            "resolved_via IS NULL OR resolved_via <> 'registro' OR resolution_reason IS NOT NULL",
            name="ck_financial_ticket_reason",
        ),
        CheckConstraint(
            f"(payment_outcome IS NULL AND NOT ({_ASKS_PAYMENT})) OR (payment_outcome IS NOT NULL AND "
            f"{in_list('payment_outcome', PAYMENT_OUTCOMES)} AND ({_MAY_SAY_PAYMENT}))",
            name="ck_financial_ticket_payment",
        ),
        CheckConstraint(
            f"CASE WHEN kind = '{EXPIRED_TERM}' AND {_BY_REGISTRO} THEN decision IS NOT NULL AND "
            f"{in_list('decision', TERM_DECISIONS)} ELSE decision IS NULL END",
            name="ck_financial_ticket_decision",
        ),
        CheckConstraint(
            "(extended_until IS NOT NULL) = (decision IS NOT NULL AND decision = 'extend')",
            name="ck_financial_ticket_extension",
        ),
        CheckConstraint(
            f"CASE WHEN kind = '{CHANGE_ADJUSTMENT}' AND {_BY_REGISTRO} THEN amount_choice IS NOT NULL AND "
            f"{in_list('amount_choice', AMOUNT_CHOICES)} ELSE amount_choice IS NULL END",
            name="ck_financial_ticket_amount",
        ),
        CheckConstraint(
            f"(lapsed_document IS NOT NULL) = (kind = '{DOCUMENT_LAPSED}')", name="ck_financial_ticket_lapsed",
        ),
        # The cuts read every ticket of a source, open or not.
        Index("ix_financial_tickets_reenrollment_request_id", "reenrollment_request_id"),
        Index("ix_financial_tickets_intensive_enrollment_id", "intensive_enrollment_id"),
        # One open ticket per source and kind.
        Index("uq_financial_ticket_open_request", "reenrollment_request_id", "kind", unique=True,
              sqlite_where=OPEN_ONLY, postgresql_where=OPEN_ONLY),
        Index("uq_financial_ticket_open_enrollment", "intensive_enrollment_id", "kind", unique=True,
              sqlite_where=OPEN_ONLY, postgresql_where=OPEN_ONLY),
        Index("uq_financial_ticket_open_course", "intensive_course_id", "student_id", "kind", unique=True,
              sqlite_where=OPEN_ONLY, postgresql_where=OPEN_ONLY),
        # The staff list: filtered by status, oldest first.
        Index("ix_financial_tickets_status_opened", "status", "opened_at", "id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    student_id: Mapped[int] = mapped_column(ForeignKey("students.id", ondelete="RESTRICT"), nullable=False, index=True)
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    reenrollment_request_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("reenrollment_requests.id", ondelete="CASCADE")
    )
    intensive_enrollment_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("intensive_enrollments.id", ondelete="CASCADE")
    )
    # Money for a course the student never requested: there is no enrollment to point at.
    intensive_course_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("intensive_courses.id", ondelete="CASCADE"), index=True
    )
    # Payment period the concepts below belong to; none for a ticket that compares none.
    payment_year: Mapped[Optional[int]] = mapped_column(Integer)
    payment_period: Mapped[Optional[int]] = mapped_column(Integer)
    expected: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    assigned: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    status: Mapped[str] = mapped_column(String(10), nullable=False, default="abierto")
    resolved_via: Mapped[Optional[str]] = mapped_column(String(10))
    resolved_by_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    resolution_reason: Mapped[Optional[str]] = mapped_column(String(REASON_MAX))
    payment_outcome: Mapped[Optional[str]] = mapped_column(String(10))
    # The payments («code|date») that existed when Registro decided: the decision covers those and no later one.
    covered_payments: Mapped[Optional[list]] = mapped_column(JSON)
    # Of a plan ticket Registro closed: the difference it accepted (``payment_plan_check.difference``).
    accepted: Mapped[Optional[dict]] = mapped_column(JSON(none_as_null=True))
    # The outcomes Registro corrected, oldest first.
    outcome_history: Mapped[Optional[list]] = mapped_column(JSON)
    # Of an expired term Registro decided: «release» or «extend», and until when the payment may now be made.
    decision: Mapped[Optional[str]] = mapped_column(String(10))
    extended_until: Mapped[Optional[date]] = mapped_column(Date)
    # Of an amount adjustment: the change that caused it and, once closed, the amount that applies.
    reenrollment_change_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("reenrollment_changes.id", ondelete="CASCADE"), index=True
    )
    amount_choice: Mapped[Optional[str]] = mapped_column(String(10))
    # Of a lapsed document: which one (``student_documents.Lapsed.record``), so it is ticketed once.
    lapsed_document: Mapped[Optional[dict]] = mapped_column(JSON(none_as_null=True))
    resolved_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    assigned_to_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    opened_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)

    student: Mapped[Student] = relationship()
    request: Mapped[Optional[ReenrollmentRequest]] = relationship()
    enrollment: Mapped[Optional[IntensiveEnrollment]] = relationship()
    course: Mapped[Optional[IntensiveCourse]] = relationship()
    change: Mapped[Optional[ReenrollmentChange]] = relationship()
    assignee: Mapped[Optional[User]] = relationship(foreign_keys=[assigned_to_id])
    resolved_by: Mapped[Optional[User]] = relationship(foreign_keys=[resolved_by_id])
