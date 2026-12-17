"""Row calculation shared by the theory and practice planillas (Payment Model C).

``AttendanceTally`` accumulates what each generator reads from its own
attendance source; the functions below turn a tally into a ``PlanillaRow``:
daily-grid gap fill, day exclusions, payable hours, payment and observations.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import date
from typing import TYPE_CHECKING, Optional

from app.models.designation import Designation
from app.models.teacher import Teacher
from app.services.planilla.amounts import retention_amounts
from app.services.planilla.dto import EffectiveDesignationRange, PlanillaRow
from app.services.planilla.hours import (
    _calculate_designation_base_hours,
    _expand_schedule_to_slots,
    _is_excluded,
    _reconcile_daily_hours,
)
from app.services.planilla.periods import _effective_designation_range

if TYPE_CHECKING:
    from app.schemas.planilla import ExcludedDaySchema


@dataclass
class AttendanceTally:
    """What the attendance source says about one designation."""

    daily_hours: dict[date, int] = field(default_factory=dict)
    daily_status: dict[date, str] = field(default_factory=dict)
    attended_hours: int = 0   # for informational display only
    absent_hours: int = 0     # hours to deduct (Model C)
    absent_hours_by_day: dict[date, int] = field(default_factory=dict)  # per-day, for exclusion undo
    late_count: int = 0
    absent_count: int = 0
    absent_count_by_day: dict[date, int] = field(default_factory=dict)  # per-day, for exclusion undo


def resolve_row_range(
    desig: Designation,
    effective_range: EffectiveDesignationRange | None,
    month: int,
    year: int,
    start_date: Optional[date],
    end_date: Optional[date],
) -> EffectiveDesignationRange | None:
    """Default the designation window when the caller did not supply one."""
    if effective_range is None and (month and year or start_date is not None or end_date is not None):
        range_month = month or (start_date.month if start_date is not None else 0)
        range_year = year or (start_date.year if start_date is not None else 0)
        effective_range = _effective_designation_range(
            desig, range_month, range_year, start_date, end_date,
        )
    return effective_range


def fill_daily_gaps_from_schedule(
    desig: Designation,
    effective_range: EffectiveDesignationRange | None,
    daily_hours: dict[date, int],
) -> None:
    """Fill ``daily_hours`` for scheduled days that have no attendance record.

    Covers discount_mode="full" (attendance is skipped), teachers without
    attendance and attendance that only covers part of a cross-month window,
    so the Excel shows the expected hours.

    Uses the same slot expansion as the base-hour calculation, so the grid and
    the payable hours cannot drift apart.

      - Only fills dates NOT already in daily_hours (never overwrites attendance)
      - Does NOT set daily_status (no false "ATTENDED" claim without a record);
        the cell gets the generic "class day" color via the hours > 0 fallback
      - Does NOT bump attended_hours (these are scheduled, not verified)
    """
    if not desig.schedule_json:
        return
    eff_start = effective_range.start if effective_range else None
    eff_end = effective_range.end if effective_range else None
    if not (eff_start and eff_end):
        return

    scheduled_daily: dict[date, int] = {}
    for slot in _expand_schedule_to_slots(
        desig.schedule_json,
        eff_start,
        eff_end,
        designation_id=desig.id,
    ):
        scheduled_daily[slot.slot_date] = (
            scheduled_daily.get(slot.slot_date, 0) + slot.academic_hours
        )
    for d, hrs in scheduled_daily.items():
        if d not in daily_hours:
            daily_hours[d] = hrs


def apply_day_exclusions(
    tally: AttendanceTally,
    desig: Designation,
    excluded_days: "list[ExcludedDaySchema]",
) -> None:
    """Zero and flag excluded days after schedule expansion.

    Excluded hours are NOT added to absent_hours: they are admin decisions, not
    attendance failures. If a day was already marked ABSENT its hours are
    removed from absent_hours to prevent double-deduction (base_monthly_hours
    already excludes the day).
    """
    if not excluded_days:
        return
    for d in list(tally.daily_hours.keys()):
        if _is_excluded(d, desig.semester, desig.subject, desig.group_code, excluded_days):
            if tally.daily_status.get(d) == "ABSENT" and d in tally.absent_hours_by_day:
                # Undo the absent deduction for this excluded day
                tally.absent_hours = max(0, tally.absent_hours - tally.absent_hours_by_day[d])
                tally.absent_count = max(0, tally.absent_count - tally.absent_count_by_day.get(d, 0))
            tally.daily_hours[d] = 0
            tally.daily_status[d] = "EXCLUDED"


def observation_parts(
    *,
    discount_mode: str,
    has_attendance: bool,
    late_count: int,
    absent_count: int,
    absent_hours: int,
    has_retention: bool,
) -> list[str]:
    """Build the observation summary of a row.

    "full" mode and "no attendance data" are orthogonal facts about the row, so
    both observations may appear. Attendance-based counts only make sense when
    there IS attendance data AND discounts apply.
    """
    obs_parts: list[str] = []
    if discount_mode == "full":
        obs_parts.append("Modo sin descuentos — pago completo")
    if has_attendance and discount_mode != "full":
        if late_count > 0:
            obs_parts.append(f"{late_count} tardanza{'s' if late_count > 1 else ''}")
        if absent_count > 0:
            obs_parts.append(f"{absent_count} ausencia{'s' if absent_count > 1 else ''}")
        if absent_hours > 0:
            obs_parts.append(f"{absent_hours}h descontadas")
    if has_retention:
        obs_parts.append("Retención RC-IVA 13%")
    return obs_parts


def finalize_row(
    teacher: Teacher,
    desig: Designation,
    tally: AttendanceTally,
    *,
    has_attendance: bool,
    discount_mode: str,
    hourly_rate: float,
    effective_range: EffectiveDesignationRange | None,
    excluded_days: "list[ExcludedDaySchema]",
    log: logging.Logger,
    cap_warning: str,
) -> PlanillaRow:
    """Turn a tally (after gap fill and exclusions) into the payable row.

    ``cap_warning`` is the log message used when deductions exceed the base
    hours; it takes ``(designation id, teacher CI, absent hours, base hours)``.
    """
    if effective_range is not None:
        base_monthly_hours = _calculate_designation_base_hours(
            desig, effective_range, excluded_days,
        )
    else:
        base_monthly_hours = int(desig.monthly_hours or 0)

    absent_hours = tally.absent_hours
    absent_count = tally.absent_count
    # discount_mode="full" → override: pay full assigned hours, zero deductions
    if discount_mode == "full":
        absent_hours = 0
        absent_count = 0

    if absent_hours > base_monthly_hours and base_monthly_hours > 0:
        log.warning(cap_warning, desig.id, teacher.ci, absent_hours, base_monthly_hours)
        absent_hours = base_monthly_hours

    payable_hours = max(0, base_monthly_hours - absent_hours)
    if desig.schedule_json and effective_range is not None:
        _reconcile_daily_hours(tally.daily_hours, tally.daily_status, payable_hours)
    calculated_payment = payable_hours * hourly_rate
    has_retention, retention_rate, retention_amount, final_payment = retention_amounts(
        teacher, calculated_payment,
    )
    obs_parts = observation_parts(
        discount_mode=discount_mode,
        has_attendance=has_attendance,
        late_count=tally.late_count,
        absent_count=absent_count,
        absent_hours=absent_hours,
        has_retention=has_retention,
    )

    return PlanillaRow(
        teacher_ci=teacher.ci,
        designation_id=desig.id,
        teacher_name=teacher.full_name,
        email=teacher.email,
        phone=teacher.phone,
        subject=desig.subject,
        semester=desig.semester,
        group_code=desig.group_code,
        teacher_type=teacher.external_permanent,
        gender=teacher.gender,
        sap_code=teacher.sap_code,
        invoice_retention=teacher.invoice_retention,
        account_number=teacher.account_number,
        academic_level=teacher.academic_level,
        profession=teacher.profession,
        specialty=teacher.specialty,
        bank=teacher.bank,
        nit=teacher.nit,
        daily_hours=tally.daily_hours,
        daily_status=tally.daily_status,
        # Model C fields
        base_monthly_hours=base_monthly_hours,
        absent_hours=absent_hours,
        payable_hours=payable_hours,
        # Legacy totals mapped to Model C semantics for Excel columns
        total_hours=payable_hours,                              # used for payment sum
        total_theory_hours=base_monthly_hours,                  # assigned load
        total_practice_internal_hours=absent_hours,             # deducted
        total_practice_external_hours=tally.attended_hours,     # attended (info)
        rate_per_hour=hourly_rate,
        calculated_payment=calculated_payment,
        has_retention=has_retention,
        retention_rate=retention_rate,
        retention_amount=retention_amount,
        final_payment=final_payment,
        observations=obs_parts if obs_parts else [],
        late_count=tally.late_count,
        absent_count=absent_count,
        has_biometric=has_attendance,
    )
