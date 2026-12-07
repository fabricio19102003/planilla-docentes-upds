"""Cuotas reported by the university payment portal and the receipts of the report imports (reenrollment S3)."""
from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any, Optional

from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Integer, Numeric, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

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
    fecha_pago: Mapped[Optional[datetime]] = mapped_column(DateTime)  # UTC, kept once the cuota was paid
    first_seen_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class PaymentPortalImport(Base):
    """Receipt of one applied report import."""

    __tablename__ = "payment_portal_imports"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    file_name: Mapped[Optional[str]] = mapped_column(String(255))
    actor_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    counts: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    imported_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=func.now())
