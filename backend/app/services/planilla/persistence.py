"""Persistence: the saved workbook file and the ``*PlanillaOutput`` record."""
from __future__ import annotations

import logging
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from typing import TYPE_CHECKING, Optional

from openpyxl import Workbook
from sqlalchemy.orm import Session

if TYPE_CHECKING:
    from app.schemas.planilla import ExcludedDaySchema


def save_workbook(wb: Workbook, output_dir: Path, filename: str) -> Path:
    """Write the workbook under ``output_dir``, creating it lazily."""
    file_path = output_dir / filename
    output_dir.mkdir(parents=True, exist_ok=True)
    wb.save(str(file_path))
    return file_path


def persist_planilla_output(
    output_model,
    log: logging.Logger,
    db: Session,
    month: int,
    year: int,
    file_path: str,
    total_teachers: int,
    total_hours: int,
    total_payment: float,
    payment_overrides: Optional[dict[str, float]] = None,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    discount_mode: str = "attendance",
    excluded_days: "list[ExcludedDaySchema] | None" = None,
    calculation_snapshot: dict | None = None,
):
    """
    Create or update the ``output_model`` record (``PlanillaOutput`` or
    ``PracticePlanillaOutput``). Uses upsert logic: if one already exists for
    month/year, update it.
    Stores payment_overrides and excluded_days as JSON so publish/salary-report
    can reconstruct adjusted amounts and exclusions history.

    Returns ``None`` (after logging) when persistence fails.
    """
    try:
        existing = (
            db.query(output_model)
            .filter(
                output_model.month == month,
                output_model.year == year,
            )
            .first()
        )

        overrides_data = {key: format(value, ".2f") for key, value in payment_overrides.items()} or None
        exclusions_data = (
            [exc.model_dump(mode="json") for exc in excluded_days]
            if excluded_days
            else None
        )

        if existing:
            existing.file_path = file_path
            existing.total_teachers = total_teachers
            existing.total_hours = total_hours
            existing.total_payment = Decimal(str(total_payment))
            existing.payment_overrides_json = overrides_data
            existing.excluded_days_json = exclusions_data
            existing.calculation_snapshot = calculation_snapshot
            existing.start_date = start_date
            existing.end_date = end_date
            existing.discount_mode = discount_mode
            existing.generated_at = datetime.now()
            existing.status = "generated"
            db.flush()
            log.info("Updated %s id=%d", output_model.__name__, existing.id)
            return existing
        else:
            output = output_model(
                month=month,
                year=year,
                file_path=file_path,
                total_teachers=total_teachers,
                total_hours=total_hours,
                total_payment=Decimal(str(total_payment)),
                payment_overrides_json=overrides_data,
                excluded_days_json=exclusions_data,
                calculation_snapshot=calculation_snapshot,
                start_date=start_date,
                end_date=end_date,
                discount_mode=discount_mode,
                status="generated",
            )
            db.add(output)
            db.flush()
            log.info("Created %s id=%d", output_model.__name__, output.id)
            return output

    except Exception as exc:
        log.exception("Failed to persist %s: %s", output_model.__name__, exc)
        return None
