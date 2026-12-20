"""Teacher lifecycle: the reversible «baja» and the guard of the permanent deletion.

A teacher «de baja» keeps every designation, contract, attendance record, payment and login; the flag only hides
the teacher from the default list and refuses NEW designations and contracts. Permanent deletion is reserved for
teachers that never took part in any of those.
"""
from __future__ import annotations

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.academic_management import (
    AcademicScheduleAssignment,
    AcademicSchedulePublishedAssignment,
)
from app.models.attendance import AttendanceRecord
from app.models.billing_notification import BillingNotificationJob
from app.models.classroom_reservation import ClassroomReservation
from app.models.contract import ContractDocument
from app.models.designation import Designation
from app.models.intensive_courses import IntensiveCourse
from app.models.practice_attendance import PracticeAttendanceLog
from app.models.teacher import Teacher

INACTIVE_TEACHER_NEW_DESIGNATION = "El docente está dado de baja; reactívalo para crearle designaciones nuevas."
INACTIVE_TEACHER_NEW_CONTRACT = "El docente está dado de baja; reactívalo para emitirle contratos nuevos."

# (label shown to the administrator, model, column holding the teacher CI). The order is the order of the reasons.
_HISTORY = (
    ("designación(es)", Designation, Designation.teacher_ci),
    ("contrato(s)", ContractDocument, ContractDocument.teacher_ci),
    ("registro(s) de asistencia", AttendanceRecord, AttendanceRecord.teacher_ci),
    ("registro(s) de asistencia de prácticas", PracticeAttendanceLog, PracticeAttendanceLog.teacher_ci),
    ("envío(s) de pago", BillingNotificationJob, BillingNotificationJob.teacher_ci),
    ("asignación(es) de horario", AcademicScheduleAssignment, AcademicScheduleAssignment.teacher_ci),
    ("asignación(es) de horario publicado", AcademicSchedulePublishedAssignment,
     AcademicSchedulePublishedAssignment.teacher_ci),
    ("curso(s) intensivo(s)", IntensiveCourse, IntensiveCourse.teacher_ci),
    ("reserva(s) de aula", ClassroomReservation, ClassroomReservation.teacher_ci),
)


def deletion_blockers(db: Session, teacher_ci: str) -> list[str]:
    """Why the teacher cannot be deleted for good, as «N designación(es)» style phrases; empty when it can."""
    reasons: list[str] = []
    for label, model, column in _HISTORY:
        count = db.query(func.count(model.id)).filter(column == teacher_ci).scalar() or 0
        if count:
            reasons.append(f"{count} {label}")
    return reasons


def is_inactive(db: Session, teacher_ci: str) -> bool:
    teacher = db.get(Teacher, teacher_ci)
    return teacher is not None and not teacher.is_active
