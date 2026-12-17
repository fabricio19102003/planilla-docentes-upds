"""Amounts: RC-IVA retention, payment overrides and the generation totals."""
from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import TYPE_CHECKING, Callable, Optional

from app.models.teacher import Teacher
from app.services.monetary_snapshot import build_calculation_snapshot
from app.services.payment_overrides import (
    calculate_override_total,
    get_teacher_override_allocations,
    resolve_row_override,
)
from app.services.planilla.dto import PlanillaRow

if TYPE_CHECKING:
    from app.schemas.planilla import ExcludedDaySchema

RETENTION_RATE = 0.13  # RC-IVA


def retention_amounts(teacher: Teacher, calculated_payment: float) -> tuple[bool, float, float, float]:
    """Return ``(has_retention, rate, retention_amount, final_payment)`` for a gross payment."""
    has_retention = (teacher.invoice_retention or "").strip().upper() == "RETENCION"
    retention_rate = RETENTION_RATE if has_retention else 0.0
    retention_amount = round(calculated_payment * retention_rate, 2)
    final_payment = round(calculated_payment - retention_amount, 2)
    return has_retention, retention_rate, retention_amount, final_payment


def row_override(
    row: PlanillaRow,
    payment_overrides: dict[str, float],
    all_rows: list[PlanillaRow],
) -> Optional[float]:
    """Resolve the display override for a specific row."""
    teacher_rows = [candidate for candidate in all_rows if candidate.teacher_ci == row.teacher_ci]
    return resolve_row_override(row, teacher_rows, payment_overrides)


def distribute_teacher_override(
    row: PlanillaRow,
    teacher_rows: list[PlanillaRow],
    teacher_override: float,
) -> float:
    """Distribute a teacher-level override proportionally by row hours."""
    total_hours = sum(candidate.total_hours for candidate in teacher_rows)
    if total_hours <= 0:
        return teacher_override / len(teacher_rows)
    return teacher_override * (row.total_hours / total_hours)


def teacher_override_allocations(
    teacher_rows: list[PlanillaRow],
    payment_overrides: dict[str, float],
) -> dict[int, float] | None:
    return get_teacher_override_allocations(teacher_rows, payment_overrides)


def total_payment(rows: list[PlanillaRow], payment_overrides: dict[str, float]) -> float:
    """Apply override precedence consistently across the full planilla."""
    return calculate_override_total(rows, payment_overrides)


def calculation_totals(
    rows: list[PlanillaRow],
    payment_overrides: dict[str, float],
    row_override_for: Callable[[PlanillaRow, dict[str, float], list[PlanillaRow]], Optional[float]],
    *,
    month: int,
    year: int,
    start_date: Optional[date],
    end_date: Optional[date],
    discount_mode: str,
    excluded_days: "list[ExcludedDaySchema]",
) -> tuple[int, dict, Decimal, int]:
    """Totals persisted with a generated planilla.

    Returns ``(total payable hours, calculation snapshot, total payment, unique teachers)``;
    the snapshot is the immutable source of every later money consumer.
    """
    total_hours = sum(r.payable_hours for r in rows)
    row_amounts = []
    for row in rows:
        override = row_override_for(row, payment_overrides, rows)
        row_amounts.append(override if override is not None else row.final_payment)
    snapshot = build_calculation_snapshot(
        rows=rows,
        row_amounts=row_amounts,
        month=month,
        year=year,
        start_date=start_date,
        end_date=end_date,
        discount_mode=discount_mode,
        payment_overrides=payment_overrides,
        excluded_days=excluded_days,
    )
    total_payment = Decimal(snapshot["total"])
    unique_teachers = len({r.teacher_ci for r in rows})
    return total_hours, snapshot, total_payment, unique_teachers
