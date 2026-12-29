"""Payment concepts of each payment period and the portal plantillas mapped to them (enrollment-order S2, S3)."""
from __future__ import annotations

from decimal import Decimal
from typing import Optional

from sqlalchemy import (
    Boolean, CheckConstraint, ForeignKey, ForeignKeyConstraint, Integer, Numeric, String, UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.models.academic_management import TimestampedCatalog

SEMESTER_CODES = ("sin_beca", "beca_desafio", "beca_fundador", "dif_20", "dif_50")
REPROBADA_CODES = ("reprobada_1", "reprobada_2", "reprobada_3")
PLAN_CODES = SEMESTER_CODES + REPROBADA_CODES
CHARGE_CODES = ("carnet_universitario", "rotacion")
OTHER_CONCEPT = "otro"  # plantillas that are not part of the enrollment (an insurance): it has no price
CONCEPT_CODES = PLAN_CODES + CHARGE_CODES + (OTHER_CONCEPT,)
# ``plan``: priced by the student's plan; ``todos``: a charge everyone pays; ``asignados``: only those Finance subscribed.
APPLIES_TO = ("plan", "todos", "asignados")
MAX_CUOTAS = 12


def in_list(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN (" + ", ".join(f"'{value}'" for value in values) + ")"


class PaymentConcept(TimestampedCatalog, Base):
    __tablename__ = "payment_concepts"
    __table_args__ = (
        UniqueConstraint("payment_year", "payment_period", "code", name="uq_payment_concept_period_code"),
        CheckConstraint("payment_year BETWEEN 2000 AND 2100 AND payment_period BETWEEN 1 AND 9",
                        name="ck_payment_concept_period"),
        CheckConstraint(in_list("code", CONCEPT_CODES), name="ck_payment_concept_code"),
        CheckConstraint(f"amount > 0 OR code = '{OTHER_CONCEPT}'", name="ck_payment_concept_amount"),
        CheckConstraint(f"cuotas BETWEEN 1 AND {MAX_CUOTAS}", name="ck_payment_concept_cuotas"),
        CheckConstraint(in_list("applies_to", APPLIES_TO), name="ck_payment_concept_applies_to"),
        CheckConstraint(f"({in_list('code', PLAN_CODES)}) = (applies_to = 'plan')",
                        name="ck_payment_concept_plan_applies"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    payment_year: Mapped[int] = mapped_column(Integer, nullable=False)
    payment_period: Mapped[int] = mapped_column(Integer, nullable=False)
    code: Mapped[str] = mapped_column(String(30), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    cuotas: Mapped[int] = mapped_column(Integer, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    applies_to: Mapped[str] = mapped_column(String(10), nullable=False)


class PaymentPlantillaMapping(TimestampedCatalog, Base):
    """The concept Registro gave a plantilla of the portal in one period, keyed by its normalized name."""

    __tablename__ = "payment_plantilla_mappings"
    __table_args__ = (
        UniqueConstraint("payment_year", "payment_period", "plantilla_key", name="uq_payment_plantilla_mapping"),
        ForeignKeyConstraint(
            ["payment_year", "payment_period", "concept_code"],
            ["payment_concepts.payment_year", "payment_concepts.payment_period", "payment_concepts.code"],
            name="fk_payment_plantilla_mapping_concept", ondelete="RESTRICT",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    payment_year: Mapped[int] = mapped_column(Integer, nullable=False)
    payment_period: Mapped[int] = mapped_column(Integer, nullable=False)
    plantilla_key: Mapped[str] = mapped_column(String(80), nullable=False)
    plantilla: Mapped[str] = mapped_column(String(80), nullable=False)
    concept_code: Mapped[str] = mapped_column(String(30), nullable=False)
    updated_by: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
