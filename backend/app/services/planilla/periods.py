"""Payroll period resolution: requested range, contract window and month blocks."""
from __future__ import annotations

import calendar
from datetime import date, timedelta
from typing import Optional

from app.models.designation import Designation
from app.services.planilla.constants import DAY_COL_START, MONTH_NAMES
from app.services.planilla.dto import EffectiveDesignationRange, MonthBlock, PayrollDataError


def _resolve_payroll_period(
    month: int,
    year: int,
    start_date: date | None = None,
    end_date: date | None = None,
) -> tuple[date, date, bool]:
    """Resolve a full month or a complete custom range of at most 63 days."""
    if (start_date is None) != (end_date is None):
        raise PayrollDataError(
            "start_date y end_date deben enviarse juntos, o ambos deben omitirse",
            code="incomplete_date_range",
        )
    if start_date is not None and end_date is not None:
        if start_date > end_date:
            raise PayrollDataError(
                "start_date no puede ser posterior a end_date",
                code="invalid_date_range",
            )
        days = (end_date - start_date).days + 1
        if days > 63:
            raise PayrollDataError(
                f"El período tiene {days} días; el máximo permitido es 63",
                code="date_range_too_large",
            )
        return start_date, end_date, True

    if not 1 <= month <= 12:
        raise PayrollDataError("El mes debe estar entre 1 y 12", code="invalid_month")
    last_day = calendar.monthrange(year, month)[1]
    return date(year, month, 1), date(year, month, last_day), False


def _effective_designation_range(
    designation: Designation,
    month: int,
    year: int,
    start_date: date | None = None,
    end_date: date | None = None,
) -> EffectiveDesignationRange:
    requested_start, requested_end, is_explicit = _resolve_payroll_period(
        month, year, start_date, end_date,
    )
    contract_start = getattr(designation, "contract_start_date", None)
    contract_end = getattr(designation, "contract_end_date", None)
    if not isinstance(contract_start, date):
        contract_start = None
    if not isinstance(contract_end, date):
        contract_end = None
    if contract_start and contract_end and contract_start > contract_end:
        raise PayrollDataError(
            f"La designación {designation.id} tiene fechas contractuales incoherentes: "
            f"{contract_start} > {contract_end}",
            code="invalid_contract_range",
        )

    effective_start = max(requested_start, contract_start) if contract_start else requested_start
    effective_end = min(requested_end, contract_end) if contract_end else requested_end
    if effective_start > effective_end:
        effective_start = None
        effective_end = None

    return EffectiveDesignationRange(
        requested_start=requested_start,
        requested_end=requested_end,
        start=effective_start,
        end=effective_end,
        is_explicit=is_explicit,
    )


def _build_day_window(
    month: int,
    year: int,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
) -> list[date]:
    """Build the list of dates that the day columns represent.

    When ``start_date`` and ``end_date`` are both provided, returns every date
    in that inclusive range — enabling cross-month windows such as
    ``Mar 21 → Apr 20`` for an April payroll with a custom cutoff.

    Otherwise falls back to days 1..N of the target month (legacy behavior).
    """
    if start_date is not None or end_date is not None:
        resolved_start, resolved_end, _ = _resolve_payroll_period(
            month, year, start_date, end_date,
        )
        num_days = (resolved_end - resolved_start).days + 1
        return [resolved_start + timedelta(days=i) for i in range(num_days)]

    # Fallback: full target month
    _, days_in_month = calendar.monthrange(year, month)
    return [date(year, month, d) for d in range(1, days_in_month + 1)]


def _build_month_blocks(
    month: int,
    year: int,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
) -> list[MonthBlock]:
    """Build the list of month-blocks that describe the day-columns layout.

    Single-month (no ``start_date``/``end_date``, OR both provided but within
    the same calendar month): returns ONE block covering the target month
    with the full month as the active range.

    Cross-month ranges return one block for every intersected month, including
    middle months in ranges such as Apr 30 through Jun 30.

    A 1-column visual spacer between blocks is NOT part of the block itself;
    it is implied by the gap between ``blocks[0].col_start + blocks[0].days_in_month``
    and ``blocks[1].col_start``.

    Raises:
        ValueError: if ``start_date > end_date`` or the total span exceeds 62 days.
    """
    requested_start, requested_end, is_explicit = _resolve_payroll_period(
        month, year, start_date, end_date,
    )

    # Same-month case: ONE block covering the target calendar month fully.
    if (
        not is_explicit
        or (
            requested_start.month == requested_end.month
            and requested_start.year == requested_end.year
        )
    ):
        # When the cutoff fits in one month but differs from the target
        # (unlikely but possible), honor the provided month/year of the range.
        if is_explicit:
            blk_month = requested_start.month
            blk_year = requested_start.year
            active_start = requested_start.day
            active_end = requested_end.day
        else:
            blk_month = month
            blk_year = year
            active_start = 1
            active_end = calendar.monthrange(blk_year, blk_month)[1]

        _, days_in_month = calendar.monthrange(blk_year, blk_month)
        return [
            MonthBlock(
                month=blk_month,
                year=blk_year,
                month_name=MONTH_NAMES.get(blk_month, str(blk_month)),
                days_in_month=days_in_month,
                col_start=DAY_COL_START,
                active_start=active_start,
                active_end=active_end,
            )
        ]

    blocks: list[MonthBlock] = []
    block_year = requested_start.year
    block_month = requested_start.month
    col_start = DAY_COL_START
    while (block_year, block_month) <= (requested_end.year, requested_end.month):
        days_in_month = calendar.monthrange(block_year, block_month)[1]
        is_first = (block_year, block_month) == (requested_start.year, requested_start.month)
        is_last = (block_year, block_month) == (requested_end.year, requested_end.month)
        blocks.append(
            MonthBlock(
                month=block_month,
                year=block_year,
                month_name=MONTH_NAMES.get(block_month, str(block_month)),
                days_in_month=days_in_month,
                col_start=col_start,
                active_start=requested_start.day if is_first else 1,
                active_end=requested_end.day if is_last else days_in_month,
            )
        )
        col_start += days_in_month + 1
        if block_month == 12:
            block_month = 1
            block_year += 1
        else:
            block_month += 1
    return blocks


def _get_month_from_name(month_name: str) -> int:
    """Reverse lookup: month name → month number. Fallback = 1."""
    name_upper = month_name.upper()
    for num, name in MONTH_NAMES.items():
        if name.upper() == name_upper:
            return num
    return 1
