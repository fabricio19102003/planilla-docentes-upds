"""Cuotas reported by the university payment portal and the batches of report imports (reenrollment S3,
enrollment-order S4)."""
from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any, Optional

from sqlalchemy import (
    JSON, Boolean, DateTime, ForeignKey, Index, Integer, Numeric, String, UniqueConstraint, func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base

INSTALLMENT_STATES = ("PAGADO", "PENDIENTE", "ANULADO", "VENCIDO")


class PaymentPortalInstallment(Base):
    """One cuota of the report, keyed by its code. Paying is one-way: ``ever_paid`` never goes back to false."""

    __tablename__ = "payment_portal_installments"
    __table_args__ = (UniqueConstraint("codigo_cuota", name="uq_payment_portal_installment_code"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    codigo_cuota: Mapped[str] = mapped_column(String(80), nullable=False)
    plantilla: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    # The period and number the portal reports ("Año", "Periodo", "Cuota N"); null on cuotas imported before them.
    anio: Mapped[Optional[int]] = mapped_column(Integer)
    periodo: Mapped[Optional[int]] = mapped_column(Integer)
    numero_cuota: Mapped[Optional[int]] = mapped_column(Integer)
    documento_normalizado: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    documento_original: Mapped[str] = mapped_column(String(80), nullable=False)
    monto: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    # The last state the portal reported; it can differ from "paid" after a payment (alert on import).
    estado_reportado: Mapped[str] = mapped_column(String(10), nullable=False)
    ever_paid: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    fecha_pago: Mapped[Optional[datetime]] = mapped_column(DateTime)  # UTC, of the latest payment once paid
    first_seen_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class PaymentPortalImport(Base):
    """One applied cut: the files imported together. ``imported_at`` (server time) is the time of the cut."""

    __tablename__ = "payment_portal_imports"
    # The digest covers the files and the state they were previewed against: the same confirm is applied once.
    __table_args__ = (Index("uq_payment_portal_import_digest", "digest", unique=True),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    file_name: Mapped[Optional[str]] = mapped_column(String(255))
    actor_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    counts: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    imported_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=func.now())
    # What the client said the report's date is; information only.
    report_date: Mapped[Optional[datetime]] = mapped_column(DateTime)
    digest: Mapped[Optional[str]] = mapped_column(String(64))
    files_digest: Mapped[Optional[str]] = mapped_column(String(64))
    files: Mapped[Optional[list]] = mapped_column(JSON)  # [{"name", "sha256", "rows"}]
    summary: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON)  # the confirm's answer, without document numbers

    periods: Mapped[list["PaymentPortalCutPeriod"]] = relationship(
        cascade="all, delete-orphan", order_by="PaymentPortalCutPeriod.payment_year, PaymentPortalCutPeriod.payment_period"
    )


class PaymentPortalCutPeriod(Base):
    """Whether a cut brought every required plantilla of one payment period."""

    __tablename__ = "payment_portal_cut_periods"
    __table_args__ = (
        UniqueConstraint("import_id", "payment_year", "payment_period", name="uq_payment_portal_cut_period"),
        # The latest complete cut of a period.
        Index("ix_payment_portal_cut_periods_complete", "payment_year", "payment_period", "is_complete", "import_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    import_id: Mapped[int] = mapped_column(
        ForeignKey("payment_portal_imports.id", ondelete="CASCADE"), nullable=False
    )
    payment_year: Mapped[int] = mapped_column(Integer, nullable=False)
    payment_period: Mapped[int] = mapped_column(Integer, nullable=False)
    is_complete: Mapped[bool] = mapped_column(Boolean, nullable=False)
