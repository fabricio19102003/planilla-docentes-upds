from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date, time, timedelta
from types import SimpleNamespace
from typing import Literal

from sqlalchemy.orm import Session

from app.services.designation_window import overlaps_cutoff
from app.services.effective_schedule_service import (
    EffectiveScheduleSlot,
    load_effective_schedule_period,
    resolve_effective_schedule_slots,
)
from app.utils.academic_semester import semester_number


@dataclass(frozen=True)
class PayableScheduleSlot:
    date: date
    scheduled_start: time
    scheduled_end: time
    academic_hours: int


@dataclass
class PayrollScheduleSource:
    """Immutable, typed schedule evidence used by attendance and payroll."""

    source_kind: Literal["legacy", "published"]
    source_id: int
    teacher_ci: str
    subject: str
    group_code: str
    semester: str
    activity_kind: Literal["theory", "practice"]
    effective_from: date
    effective_to: date
    designation_id: int | None = None
    publication_id: int | None = None
    published_block_id: int | None = None
    published_assignment_id: int | None = None
    monthly_hours: int | None = None
    weekly_hours: int | None = None
    schedule: list[dict[str, object]] = field(default_factory=list)
    payable_slots: list[PayableScheduleSlot] = field(default_factory=list)

    @property
    def source_key(self) -> str:
        return f"{self.source_kind}:{self.source_id}"

    @property
    def rate_class(self) -> Literal["regular", "practice"]:
        return "practice" if self.activity_kind == "practice" else "regular"

    def designation_adapter(self) -> SimpleNamespace:
        """Expose the narrow legacy shape consumed by the established row calculator."""
        return SimpleNamespace(
            id=self.source_id,
            teacher_ci=self.teacher_ci,
            subject=self.subject,
            group_code=self.group_code,
            semester=self.semester,
            designation_type="practice" if self.activity_kind == "practice" else "regular",
            schedule_json=self.schedule,
            monthly_hours=self.monthly_hours,
            weekly_hours=self.weekly_hours,
            contract_start_date=self.effective_from,
            contract_end_date=self.effective_to,
        )


def _fold(value: object) -> str:
    text = unicodedata.normalize("NFKD", str(value or "").strip().casefold())
    return "".join(char for char in text if not unicodedata.combining(char))


_PRACTICE_SUFFIX = re.compile(r"[\s\-–—]*\bpractica\b[\s\-–—]*$")
_GROUP = re.compile(r"([mtn])\s*-?\s*0*(\d+)")


def normalized_subject_key(subject: object, *, activity: str) -> str:
    """Subject without accents, case, hyphens and (for practice) the «PRACTICA» suffix."""
    text = re.sub(r"[\s\-–—]+", " ", _fold(subject)).strip()
    if activity == "practice":
        text = _PRACTICE_SUFFIX.sub("", text).strip()
    return text


def normalized_group_key(group: object) -> str:
    """``T-02``, ``t2`` and ``T-2`` are the same group; other codes only fold case."""
    text = _fold(group).strip()
    match = _GROUP.fullmatch(text)
    return f"{match.group(1)}{int(match.group(2))}" if match else text


def normalized_semester_key(semester: object) -> str:
    number = semester_number(semester)
    return str(number) if number is not None else _fold(semester).strip()


def practice_scope_key(subject: object, group: object, semester: object) -> tuple[str, str, str, str]:
    """Scope of a practice designation or block: the same group, whatever the spelling."""
    return (
        "practice",
        normalized_subject_key(subject, activity="practice"),
        normalized_group_key(group),
        normalized_semester_key(semester),
    )


def _scope(subject: object, group: object, semester: object, activity: str) -> tuple[str, ...]:
    """Published-coverage scope; theory keeps its historical exact spelling."""
    if activity == "practice":
        return practice_scope_key(subject, group, semester)
    return (
        "theory",
        str(subject).casefold().strip(),
        str(group).casefold().strip(),
        str(semester).casefold().strip(),
    )


def _before_its_published_start(
    slot: EffectiveScheduleSlot, current: date, first_published: dict, legacy_by_id: dict,
) -> bool:
    """A dateless practice designation does not pay before its group's first published block."""
    designation = legacy_by_id.get(slot.designation_id)
    if designation is None or designation.contract_start_date is not None:
        return False
    start = first_published.get(practice_scope_key(slot.subject, slot.group_code, slot.semester))
    return start is not None and current < start


def _slot_schedule(slot: EffectiveScheduleSlot) -> dict[str, object]:
    return {
        "dia": slot.weekday,
        "hora_inicio": slot.start_time.strftime("%H:%M"),
        "hora_fin": slot.end_time.strftime("%H:%M"),
        "horas_academicas": slot.academic_hours,
    }


def payroll_schedule_sources(
    db: Session,
    *,
    academic_period: str,
    period_start: date,
    period_end: date,
    activity_kind: Literal["theory", "practice"],
    explicit_cutoff: bool = False,
) -> list[PayrollScheduleSource]:
    """Resolve published schedules per date with deterministic legacy fallback.

    With ``explicit_cutoff`` the period is a payroll cut-off window and a legacy
    contract that does not overlap it yields no zero-pay fallback row.
    """
    groups: dict[str, PayrollScheduleSource] = {}
    active_dates: dict[str, list[date]] = {}
    # The institution's schedule is loaded once; each day is resolved in memory.
    loaded = load_effective_schedule_period(db, academic_period)
    legacy_by_id = {item.id: item for item in loaded.designation_rows}
    days: list[tuple[date, list[EffectiveScheduleSlot]]] = []
    current = period_start
    while current <= period_end:
        days.append((current, resolve_effective_schedule_slots(loaded, current, include_practice=True)))
        current += timedelta(days=1)
    # A practice designation without its own start date starts with its group's published schedule: the
    # workbook's practice sheet carries no dates, and the practices began when their blocks were published.
    first_published: dict[tuple[str, ...], date] = {}
    for current, day_slots in days:
        for slot in day_slots:
            if slot.source_type == "published" and slot.activity_type == "practice":
                first_published.setdefault(practice_scope_key(slot.subject, slot.group_code, slot.semester), current)
    for current, day_slots in days:
        # On the days a published practice block covers, it is the authority of its group even when the
        # designation spells the subject or group differently («… PRACTICA», T-02); before or after it,
        # the designation still pays.
        published_practice = {
            practice_scope_key(slot.subject, slot.group_code, slot.semester)
            for slot in day_slots
            if slot.source_type == "published" and slot.activity_type == "practice"
        }
        for slot in day_slots:
            if slot.activity_type != activity_kind:
                continue
            if (
                activity_kind == "practice"
                and slot.source_type == "legacy"
                and (
                    practice_scope_key(slot.subject, slot.group_code, slot.semester) in published_practice
                    or _before_its_published_start(slot, current, first_published, legacy_by_id)
                )
            ):
                continue
            key = f"{slot.source_type}:{slot.source_id}"
            source = groups.get(key)
            if source is None:
                legacy = legacy_by_id.get(slot.designation_id) if slot.designation_id is not None else None
                source = PayrollScheduleSource(
                    source_kind=slot.source_type,
                    source_id=slot.source_id,
                    teacher_ci=slot.teacher_ci,
                    subject=slot.subject,
                    group_code=slot.group_code,
                    semester=slot.semester,
                    activity_kind=activity_kind,
                    effective_from=current,
                    effective_to=current,
                    designation_id=slot.designation_id,
                    publication_id=slot.publication_id,
                    published_block_id=slot.published_block_id,
                    published_assignment_id=slot.published_assignment_id,
                    monthly_hours=int(legacy.monthly_hours or 0) if legacy else None,
                    weekly_hours=int(legacy.weekly_hours or 0) if legacy and legacy.weekly_hours is not None else None,
                )
                groups[key] = source
                active_dates[key] = []
            active_dates[key].append(current)
            schedule_item = _slot_schedule(slot)
            if schedule_item not in source.schedule:
                source.schedule.append(schedule_item)
            if slot.weekday == {
                0: "lunes", 1: "martes", 2: "miercoles", 3: "jueves",
                4: "viernes", 5: "sabado", 6: "domingo",
            }[current.weekday()]:
                payable = PayableScheduleSlot(
                    date=current,
                    scheduled_start=slot.start_time,
                    scheduled_end=slot.end_time,
                    academic_hours=slot.academic_hours,
                )
                if payable not in source.payable_slots:
                    source.payable_slots.append(payable)

    for key, source in groups.items():
        source.effective_from = min(active_dates[key])
        source.effective_to = max(active_dates[key])
        source.schedule.sort(key=lambda item: (str(item["dia"]), str(item["hora_inicio"])))
        source.payable_slots.sort(key=lambda item: (item.date, item.scheduled_start))
        # Published and partially selected legacy sources are paid by actual slots.
        if source.source_kind == "published" or source.effective_from > period_start or source.effective_to < period_end:
            source.monthly_hours = sum(item.academic_hours for item in source.payable_slots)

    published_scopes = {
        _scope(item.subject, item.group_code, item.semester, item.activity_kind)
        for item in groups.values()
        if item.source_kind == "published"
    }
    for designation in legacy_by_id.values():
        legacy_activity = "practice" if designation.designation_type == "practice" else "theory"
        key = f"legacy:{designation.id}"
        scope = _scope(designation.subject, designation.group_code, designation.semester, legacy_activity)
        if legacy_activity != activity_kind or key in groups or scope in published_scopes:
            continue
        if explicit_cutoff and not overlaps_cutoff(
            designation.contract_start_date, designation.contract_end_date, period_start, period_end,
        ):
            continue
        # Preserve the historical zero-pay row for an unmatched legacy contract
        # that does not intersect the requested period.
        groups[key] = PayrollScheduleSource(
            source_kind="legacy",
            source_id=designation.id,
            teacher_ci=designation.teacher_ci,
            subject=designation.subject,
            group_code=designation.group_code,
            semester=str(designation.semester),
            activity_kind=activity_kind,
            effective_from=period_start,
            effective_to=period_end,
            designation_id=designation.id,
            monthly_hours=0,
            weekly_hours=int(designation.weekly_hours or 0) if designation.weekly_hours is not None else None,
            schedule=[],
        )
    return sorted(
        groups.values(),
        key=lambda item: (item.teacher_ci, item.activity_kind, item.subject, item.group_code, item.source_key),
    )
