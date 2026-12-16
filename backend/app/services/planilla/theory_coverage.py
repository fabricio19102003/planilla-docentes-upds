"""Theory planilla coverage: every payable slot needs exactly one valid attendance record."""
from __future__ import annotations

from datetime import date, time
from typing import TYPE_CHECKING

from app.models.attendance import AttendanceRecord
from app.services.payroll_schedule_source_service import PayrollScheduleSource
from app.services.planilla.dto import PayrollDataError
from app.services.planilla.hours import _is_excluded

if TYPE_CHECKING:
    from app.schemas.planilla import ExcludedDaySchema


def validate_attendance_coverage(
    sources: list[PayrollScheduleSource],
    records: list[AttendanceRecord],
    excluded_days: "list[ExcludedDaySchema]",
) -> None:
    records_by_source: dict[str, list[AttendanceRecord]] = {}
    for record in records:
        records_by_source.setdefault(record.source_key, []).append(record)

    issues: list[str] = []
    missing_count = duplicate_count = unexpected_count = invalid_count = 0
    valid_statuses = {"ATTENDED", "LATE", "ABSENT", "NO_EXIT"}
    for source in sources:
        expected = {
            (source.teacher_ci, source.source_key, slot.date, slot.scheduled_start): slot
            for slot in source.payable_slots
            if not _is_excluded(
                slot.date,
                source.semester,
                source.subject,
                source.group_code,
                excluded_days,
            )
        }
        relevant = [
            record
            for record in records_by_source.get(source.source_key, [])
            if source.effective_from <= record.date <= source.effective_to
            and not _is_excluded(
                record.date,
                source.semester,
                source.subject,
                source.group_code,
                excluded_days,
            )
        ]
        actual: dict[tuple[str, str, date, time], list[AttendanceRecord]] = {}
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
                issues.append(f"Falta AttendanceRecord: {label}")
                continue
            if len(matches) > 1:
                duplicate_count += len(matches) - 1
                issues.append(f"AttendanceRecord duplicado: {label}")
                continue
            record = matches[0]
            status_value = (record.status or "").upper()
            expected_hours = 0 if status_value == "ABSENT" else slot.academic_hours
            if (
                status_value not in valid_statuses
                or record.scheduled_end != slot.scheduled_end
                or record.academic_hours != expected_hours
            ):
                invalid_count += 1
                issues.append(
                    f"AttendanceRecord incoherente: {label}, estado={record.status!r}, "
                    f"fin={record.scheduled_end}, horas={record.academic_hours}; "
                    f"esperado fin={slot.scheduled_end}, horas={expected_hours}"
                )

        unexpected = set(actual) - set(expected)
        unexpected_count += len(unexpected)
        issues.extend(
            "AttendanceRecord sin slot programado: "
                f"fuente {key[1]}, CI {key[0]}, "
            f"{key[2].isoformat()} {key[3].strftime('%H:%M')}"
            for key in sorted(unexpected, key=lambda value: (value[1], value[2], value[3]))
        )

    if issues:
        raise PayrollDataError(
            "La cobertura regular está incompleta o contiene datos incoherentes "
            f"(faltantes={missing_count}, duplicados={duplicate_count}, "
            f"sobrantes={unexpected_count}, inválidos={invalid_count}). "
            "Reprocesá la asistencia antes de generar la planilla",
            code="regular_attendance_coverage",
            sample=issues[:10],
        )
