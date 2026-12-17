"""Hour calculation: schedule expansion, day exclusions and payable base hours."""
from __future__ import annotations

import logging
from collections import Counter
from datetime import date, time, timedelta
from typing import TYPE_CHECKING

from app.models.designation import Designation
# Reuse canonical weekday mapping and day-name normalization from
# attendance_engine to guarantee consistency between attendance processing
# and payment calculation.  No local copies — single source of truth.
from app.services.attendance_engine import WEEKDAY_MAP, _normalize_day
from app.services.exclusion_matching import exclusion_matches_designation
from app.services.planilla.dto import EffectiveDesignationRange, PayrollDataError, ScheduledSlot
from app.services.planilla.periods import _resolve_payroll_period

if TYPE_CHECKING:
    from app.schemas.planilla import ExcludedDaySchema

# Keeps the logger name the monolithic module used so log filters keep matching.
logger = logging.getLogger("app.services.planilla_generator")


def _is_excluded(
    target_date: date,
    semester: str,
    subject: str,
    group_code: str,
    exclusions: "list[ExcludedDaySchema]",
) -> bool:
    """Return True if ``target_date`` is excluded for the given designation context.

    Union semantics: the first exclusion whose date AND scope criteria match
    immediately returns True. Later entries are not evaluated (no
    double-counting possible).

    Scope rules:
      - ``global``   — matches any designation on that date.
      - ``semester`` — matches when ``exclusion.semester_id == semester``.
      - ``subject``  — matches subject_id + group_id + semester_id. Historical
                       entries without semester_id match by subject+group.

    Args:
        target_date: The calendar date to check.
        semester:    The designation's semester identifier.
        subject:     The designation's subject name.
        group_code:  The designation's group code.
        exclusions:  List of ExcludedDaySchema entries (may be empty).

    Returns:
        True if the date is excluded for this designation context, else False.
    """
    for exc in exclusions:
        if exc.date != target_date:
            continue
        if exclusion_matches_designation(
            exc,
            semester=semester,
            subject=subject,
            group_code=group_code,
        ):
            return True
    return False


def _parse_schedule_time(raw: object) -> time | None:
    if isinstance(raw, time):
        return raw
    if not isinstance(raw, str):
        return None
    try:
        hour, minute = raw.strip().split(":", 1)
        return time(int(hour), int(minute))
    except (TypeError, ValueError):
        return None


def _expand_schedule_to_slots(
    schedule_json: list[dict],
    start_date: date,
    end_date: date,
    *,
    designation_id: int | None = None,
) -> list[ScheduledSlot]:
    """Strictly expand a designation schedule into canonical dated slots."""
    _resolve_payroll_period(start_date.month, start_date.year, start_date, end_date)
    slots_by_weekday: dict[str, list[tuple[time, time, int]]] = {}
    invalid: list[str] = []
    for index, slot in enumerate(schedule_json or []):
        weekday = _normalize_day(slot.get("dia", ""))
        slot_start = _parse_schedule_time(slot.get("hora_inicio"))
        slot_end = _parse_schedule_time(slot.get("hora_fin"))
        try:
            hours = int(slot.get("horas_academicas", 0) or 0)
        except (TypeError, ValueError):
            hours = 0
        if weekday not in WEEKDAY_MAP.values() or slot_start is None or slot_end is None or hours <= 0:
            invalid.append(f"slot {index + 1}: {slot!r}")
            continue
        if slot_start >= slot_end:
            invalid.append(f"slot {index + 1}: hora_inicio debe ser anterior a hora_fin")
            continue
        slots_by_weekday.setdefault(weekday, []).append((slot_start, slot_end, hours))

    if invalid:
        label = f" de la designación {designation_id}" if designation_id is not None else ""
        raise PayrollDataError(
            f"El horario{label} contiene datos inválidos; corregilos antes de generar la planilla",
            code="invalid_schedule",
            sample=invalid[:10],
        )

    result: list[ScheduledSlot] = []
    current = start_date
    while current <= end_date:
        weekday = WEEKDAY_MAP[current.weekday()]
        for slot_start, slot_end, hours in slots_by_weekday.get(weekday, []):
            result.append(ScheduledSlot(current, slot_start, slot_end, hours))
        current += timedelta(days=1)

    keys = [(slot.slot_date, slot.scheduled_start) for slot in result]
    duplicates = [key for key, count in Counter(keys).items() if count > 1]
    if duplicates:
        label = f"La designación {designation_id}" if designation_id is not None else "El horario"
        raise PayrollDataError(
            f"{label} contiene slots duplicados con la misma fecha y hora de inicio",
            code="duplicate_schedule_slot",
            sample=[
                f"{day.isoformat()} {slot_start.strftime('%H:%M')}"
                for day, slot_start in duplicates[:10]
            ],
        )
    return result


def _calculate_designation_base_hours(
    designation: Designation,
    effective_range: EffectiveDesignationRange,
    excluded_days: "list[ExcludedDaySchema]",
) -> int:
    """Calculate payable base before absences using contract and exclusion rules."""
    if effective_range.start is None or effective_range.end is None:
        return 0

    schedule = designation.schedule_json or []
    monthly_hours = int(designation.monthly_hours or 0)
    if monthly_hours > 0 and not schedule:
        raise PayrollDataError(
            f"La designación {designation.id} tiene {monthly_hours} horas mensuales pero no tiene horario",
            code="missing_schedule",
        )

    exact_calendar = effective_range.is_explicit or effective_range.is_contract_limited
    if exact_calendar:
        slots = _expand_schedule_to_slots(
            schedule,
            effective_range.start,
            effective_range.end,
            designation_id=designation.id,
        )
        return sum(
            slot.academic_hours
            for slot in slots
            if not _is_excluded(
                slot.slot_date,
                designation.semester,
                designation.subject,
                designation.group_code,
                excluded_days,
            )
        )

    excluded_scheduled_hours = 0
    if excluded_days:
        slots = _expand_schedule_to_slots(
            schedule,
            effective_range.start,
            effective_range.end,
            designation_id=designation.id,
        )
        excluded_scheduled_hours = sum(
            slot.academic_hours
            for slot in slots
            if _is_excluded(
                slot.slot_date,
                designation.semester,
                designation.subject,
                designation.group_code,
                excluded_days,
            )
        )
    return max(0, monthly_hours - excluded_scheduled_hours)


def _reconcile_daily_hours(
    daily_hours: dict[date, int],
    daily_status: dict[date, str],
    target_hours: int,
) -> None:
    """Cap visible hours chronologically so Excel day cells equal payable hours."""
    remaining = target_hours
    for slot_date in sorted(daily_hours):
        if daily_status.get(slot_date) == "EXCLUDED":
            daily_hours[slot_date] = 0
            continue
        visible = max(0, int(daily_hours[slot_date] or 0))
        daily_hours[slot_date] = min(visible, remaining)
        remaining -= daily_hours[slot_date]
    if remaining:
        raise PayrollDataError(
            f"El horario visible solo representa {target_hours - remaining}h, "
            f"pero el cálculo pagable exige {target_hours}h",
            code="schedule_hours_mismatch",
        )


def _index_schedule_by_weekday(schedule_json: list[dict]) -> dict[str, int]:
    """Index schedule_json slots by normalized weekday name → total academic hours.

    A teacher may have multiple slots on the same weekday (e.g. morning +
    afternoon); their hours are summed.  Invalid ``horas_academicas`` values
    are logged and treated as 0.

    Returns an empty dict when schedule_json is empty/None or no valid
    slots are found.
    """
    if not schedule_json:
        return {}

    hours_by_weekday: dict[str, int] = {}
    for slot in schedule_json:
        dia = _normalize_day(slot.get("dia", ""))
        try:
            hrs = int(slot.get("horas_academicas", 0) or 0)
        except (ValueError, TypeError):
            logger.warning(
                "_index_schedule_by_weekday: invalid horas_academicas=%r in slot %r — treating as 0",
                slot.get("horas_academicas"), slot,
            )
            hrs = 0
        if dia and hrs > 0:
            hours_by_weekday[dia] = hours_by_weekday.get(dia, 0) + hrs

    return hours_by_weekday


def _expand_schedule_to_daily(
    schedule_json: list[dict],
    start_date: date,
    end_date: date,
) -> dict[date, int]:
    """Expand schedule slots into a per-date hour map for a date range.

    Returns ``{date: academic_hours}`` for every day in ``[start_date,
    end_date]`` whose weekday matches a slot in ``schedule_json``.
    Days without a matching slot are omitted (not zeroed).

    This is the **single source of truth** used by both
    ``_calculate_period_hours`` (scalar sum) and the daily-hours
    fill in ``_build_row`` (per-cell display).

    Raises:
        ValueError: if start_date > end_date or the range exceeds 62 days.
    """
    if start_date > end_date:
        raise ValueError(f"start_date ({start_date}) > end_date ({end_date})")
    if (end_date - start_date).days > 62:
        raise ValueError(f"Period too large: {(end_date - start_date).days + 1} days (max 62)")

    hours_by_weekday = _index_schedule_by_weekday(schedule_json)
    if not hours_by_weekday:
        return {}

    result: dict[date, int] = {}
    num_days = (end_date - start_date).days + 1
    for i in range(num_days):
        current = start_date + timedelta(days=i)
        weekday_name = WEEKDAY_MAP.get(current.weekday(), "")
        hrs = hours_by_weekday.get(weekday_name, 0)
        if hrs > 0:
            result[current] = hrs

    return result


def _calculate_period_hours(
    schedule_json: list[dict],
    start_date: date,
    end_date: date,
    semester: str = "",
    subject: str = "",
    group_code: str = "",
    excluded_days: "list[ExcludedDaySchema] | None" = None,
) -> int:
    """Count the total academic hours for a designation in a date range.

    Delegates to ``_expand_schedule_to_daily`` (single source of truth) and
    returns the scalar sum.  When ``excluded_days`` is provided, hours for
    excluded dates are subtracted from the total before returning.

    Args:
        schedule_json: The designation's schedule JSON.
        start_date:    Start of the attendance window.
        end_date:      End of the attendance window.
        semester:      Designation semester — required for exclusion scope matching.
        subject:       Designation subject — required for exclusion scope matching.
        group_code:    Designation group code — required for exclusion scope matching.
        excluded_days: Optional list of day exclusions.  Empty/None = no exclusions.

    Raises:
        ValueError: if start_date > end_date or the range exceeds 62 days.
    """
    daily = _expand_schedule_to_daily(schedule_json, start_date, end_date)
    if not excluded_days:
        return sum(daily.values())
    return sum(
        hrs for d, hrs in daily.items()
        if not _is_excluded(d, semester, subject, group_code, excluded_days)
    )
