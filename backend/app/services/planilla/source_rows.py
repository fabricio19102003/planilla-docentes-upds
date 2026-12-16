"""Shared plumbing between schedule sources and payroll rows."""
from __future__ import annotations

from datetime import date

from sqlalchemy.orm import Session

from app.models.teacher import Teacher
from app.services.payroll_schedule_source_service import PayrollScheduleSource
from app.services.planilla.dto import EffectiveDesignationRange, PlanillaRow


def load_teachers(db: Session, sources: list[PayrollScheduleSource]) -> dict[str, Teacher]:
    """Bulk-load the teachers referenced by the sources, keyed by CI."""
    all_teacher_cis = {source.teacher_ci for source in sources}
    return {
        t.ci: t
        for t in db.query(Teacher).filter(Teacher.ci.in_(all_teacher_cis)).all()
    }


def source_effective_range(
    source: PayrollScheduleSource,
    period_start: date,
    period_end: date,
    start_date: date | None,
) -> EffectiveDesignationRange:
    """The window a source is payable in, inside the requested period."""
    return EffectiveDesignationRange(
        requested_start=period_start,
        requested_end=period_end,
        start=source.effective_from,
        end=source.effective_to,
        is_explicit=start_date is not None or source.source_kind == "published",
    )


def stamp_source(row: PlanillaRow, source: PayrollScheduleSource) -> None:
    """Record on the row which immutable schedule source it was built from."""
    row.designation_id = source.source_id
    row.source_kind = source.source_kind
    row.source_id = source.source_id
    row.source_key = source.source_key
    row.published_schedule_assignment_id = source.published_assignment_id
    row.publication_id = source.publication_id
    row.published_block_id = source.published_block_id
    row.activity_kind = source.activity_kind
    row.effective_from = source.effective_from
    row.effective_to = source.effective_to
