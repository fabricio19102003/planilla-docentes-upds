"""Practice planilla coverage: every payable slot needs exactly one valid manual log."""
from __future__ import annotations

from datetime import date, time
from typing import TYPE_CHECKING

from sqlalchemy import inspect, text
from sqlalchemy.orm import Session

from app.models.practice_attendance import PracticeAttendanceLog
from app.services.payroll_schedule_source_service import PayrollScheduleSource
from app.services.planilla.hours import _is_excluded
from app.services.planilla.practice_dto import PracticePlanillaCoverageError

if TYPE_CHECKING:
    from app.schemas.planilla import ExcludedDaySchema

VALID_STATUSES = {"attended", "present", "absent", "late", "justified", "pending"}


def require_provenance_schema(db: Session) -> None:
    """Refuse to validate coverage on a schema without the provenance migration."""
    # Inspect through the session connection. Inspecting the Engine can
    # check out and roll back the same SQLite in-memory connection,
    # discarding attendance rows that the current transaction just flushed.
    columns = {
        item["name"]
        for item in inspect(db.connection()).get_columns("practice_attendance_logs")
    }
    if "published_schedule_assignment_id" in columns:
        return
    duplicate = db.execute(text(
        "SELECT teacher_ci, designation_id, date, scheduled_start, count(*) "
        "FROM practice_attendance_logs GROUP BY teacher_ci, designation_id, date, scheduled_start "
        "HAVING count(*) > 1 LIMIT 1"
    )).first()
    if duplicate is not None:
        raise PracticePlanillaCoverageError(
            "La cobertura de prácticas contiene registros duplicados en un esquema pendiente de migración",
            duplicate_count=int(duplicate[4]) - 1,
        )
    raise PracticePlanillaCoverageError(
        "La asistencia de prácticas requiere la migración de procedencia; no se pueden validar duplicados de forma segura",
        invalid_count=1,
    )


def _load_logs(db: Session, period_start: date, period_end: date) -> list[PracticeAttendanceLog]:
    return (
        db.query(PracticeAttendanceLog)
        .filter(
            PracticeAttendanceLog.date >= period_start,
            PracticeAttendanceLog.date <= period_end,
        )
        .order_by(
            PracticeAttendanceLog.date,
            PracticeAttendanceLog.scheduled_start,
        )
        .all()
    )


def _source_issues(
    source: PayrollScheduleSource,
    source_logs: list[PracticeAttendanceLog],
    exclusions: "list[ExcludedDaySchema]",
) -> tuple[list[str], tuple[int, int, int, int]]:
    """Compare one source's payable slots against its logs.

    Returns the issue messages and ``(missing, duplicate, unexpected, invalid)`` counts.
    """
    issues: list[str] = []
    missing_count = duplicate_count = unexpected_count = invalid_count = 0
    expected = {
        (source.teacher_ci, source.source_key, slot.date, slot.scheduled_start): slot
        for slot in source.payable_slots
        if not _is_excluded(
            slot.date,
            source.semester,
            source.subject,
            source.group_code,
            exclusions,
        )
    }
    relevant = [
        record
        for record in source_logs
        if source.effective_from <= record.date <= source.effective_to
        and not _is_excluded(
            record.date,
            source.semester,
            source.subject,
            source.group_code,
            exclusions,
        )
    ]
    actual: dict[tuple[str, str, date, time], list[PracticeAttendanceLog]] = {}
    for record in relevant:
        key = (record.teacher_ci, record.source_key, record.date, record.scheduled_start)
        actual.setdefault(key, []).append(record)

    for key, slot in expected.items():
        matches = actual.get(key, [])
        label = (
            f"fuente {source.source_key}, CI {source.teacher_ci}, "
            f"{slot.date.isoformat()} {slot.scheduled_start.strftime('%H:%M')}"
        )
        if not matches:
            missing_count += 1
            issues.append(f"Falta PracticeAttendanceLog: {label}")
            continue
        if len(matches) > 1:
            duplicate_count += len(matches) - 1
            issues.append(f"PracticeAttendanceLog duplicado: {label}")
            continue
        record = matches[0]
        status_value = (record.status or "").lower()
        if (
            status_value not in VALID_STATUSES
            or record.scheduled_end != slot.scheduled_end
            or record.academic_hours != slot.academic_hours
        ):
            invalid_count += 1
            issues.append(
                f"PracticeAttendanceLog incoherente: {label}, estado={record.status!r}, "
                f"fin={record.scheduled_end}, horas={record.academic_hours}; "
                f"esperado fin={slot.scheduled_end}, horas={slot.academic_hours}"
            )

    unexpected = set(actual) - set(expected)
    unexpected_count += len(unexpected)
    issues.extend(
        "PracticeAttendanceLog sin slot programado: "
            f"fuente {key[1]}, CI {key[0]}, "
        f"{key[2].isoformat()} {key[3].strftime('%H:%M')}"
        for key in sorted(unexpected, key=lambda value: (value[1], value[2], value[3]))
    )
    return issues, (missing_count, duplicate_count, unexpected_count, invalid_count)


def validate_attendance_coverage(
    db: Session,
    sources: list[PayrollScheduleSource],
    period_start: date,
    period_end: date,
    excluded_days: "list[ExcludedDaySchema] | None" = None,
) -> dict[str, list[PracticeAttendanceLog]]:
    """Require exactly one valid practice log for every payable slot."""
    if not sources:
        return {}
    require_provenance_schema(db)
    records = _load_logs(db, period_start, period_end)
    records_by_source: dict[str, list[PracticeAttendanceLog]] = {}
    for record in records:
        records_by_source.setdefault(record.source_key, []).append(record)

    issues: list[str] = []
    totals = [0, 0, 0, 0]
    exclusions = excluded_days or []
    for source in sources:
        source_issues, counts = _source_issues(
            source, records_by_source.get(source.source_key, []), exclusions,
        )
        issues.extend(source_issues)
        totals = [total + count for total, count in zip(totals, counts)]

    if issues:
        missing_count, duplicate_count, unexpected_count, invalid_count = totals
        raise PracticePlanillaCoverageError(
            "La cobertura de prácticas está incompleta o contiene datos incoherentes "
            f"(faltantes={missing_count}, duplicados={duplicate_count}, "
            f"sobrantes={unexpected_count}, inválidos={invalid_count}). "
            "Genera o corrige la asistencia de prácticas antes de generar la planilla",
            missing_count=missing_count,
            duplicate_count=duplicate_count,
            unexpected_count=unexpected_count,
            invalid_count=invalid_count,
            sample=issues[:10],
        )
    return records_by_source
