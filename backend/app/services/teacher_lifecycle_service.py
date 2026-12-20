"""Teacher lifecycle: the reversible «baja» and the guard of the permanent deletion.

A teacher «de baja» keeps every designation, contract, attendance record, payment and login; the flag only hides
the teacher from the default list and refuses NEW designations and contracts. Permanent deletion is reserved for
teachers that no stored history refers to: live tables keyed by the teacher CI and the JSON snapshots (payroll,
billing, reports) that name the teacher.
"""
from __future__ import annotations

from collections import defaultdict
from typing import Any, Iterable

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.models.academic_management import (
    AcademicScheduleAssignment,
    AcademicSchedulePublishedAssignment,
    TeacherAvailability,
)
from app.models.academic_records import StudentSubjectRecord
from app.models.attendance import AttendanceRecord
from app.models.biometric import BiometricRecord
from app.models.billing_notification import (
    BillingMediaToken,
    BillingNotificationJob,
    BillingWhatsAppActivationTest,
)
from app.models.billing_publication import BillingPublication, BillingPublicationRevision
from app.models.chat import ChatConversation, ChatMessage
from app.models.classroom_reservation import ClassroomReservation
from app.models.contract import ContractDocument
from app.models.contract_ci_correction import ContractCiCorrection
from app.models.designation import Designation
from app.models.detail_request import DetailRequest
from app.models.intensive_courses import IntensiveCourse
from app.models.notification import Notification
from app.models.planilla import PlanillaOutput
from app.models.practice_attendance import PracticeAttendanceLog
from app.models.practice_planilla import PracticePlanillaOutput
from app.models.report import Report
from app.models.teacher import Teacher
from app.models.teacher_change import TeacherChange
from app.models.teacher_ci_alias import TeacherCiAlias
from app.models.user import User
from app.models.whatsapp_preference import WhatsAppConsentRevision, WhatsAppPreference

INACTIVE_TEACHER_NEW_DESIGNATION = "El docente está dado de baja; reactívalo para crearle designaciones nuevas."
INACTIVE_TEACHER_NEW_CONTRACT = "El docente está dado de baja; reactívalo para emitirle contratos nuevos."

# (label shown to the administrator, model, columns holding a teacher CI). The order is the order of the reasons.
# Every table keyed by a teacher belongs here, except the docente login (removed with the teacher). The rows are
# counted, never loaded.
_HISTORY = (
    ("designación(es)", Designation, (Designation.teacher_ci,)),
    ("contrato(s)", ContractDocument, (ContractDocument.teacher_ci,)),
    ("registro(s) de asistencia", AttendanceRecord, (AttendanceRecord.teacher_ci,)),
    ("registro(s) de asistencia de prácticas", PracticeAttendanceLog, (PracticeAttendanceLog.teacher_ci,)),
    ("registro(s) biométrico(s)", BiometricRecord, (BiometricRecord.teacher_ci,)),
    ("envío(s) de pago", BillingNotificationJob, (BillingNotificationJob.teacher_ci,)),
    ("enlace(s) de comprobante de pago", BillingMediaToken, (BillingMediaToken.teacher_ci,)),
    ("prueba(s) de activación de WhatsApp", BillingWhatsAppActivationTest,
     (BillingWhatsAppActivationTest.teacher_ci_at_creation,)),
    ("asignación(es) de horario", AcademicScheduleAssignment, (AcademicScheduleAssignment.teacher_ci,)),
    ("asignación(es) de horario publicado", AcademicSchedulePublishedAssignment,
     (AcademicSchedulePublishedAssignment.teacher_ci,)),
    ("disponibilidad(es) horaria(s)", TeacherAvailability, (TeacherAvailability.teacher_ci,)),
    ("curso(s) intensivo(s)", IntensiveCourse, (IntensiveCourse.teacher_ci,)),
    ("reserva(s) de aula", ClassroomReservation, (ClassroomReservation.teacher_ci,)),
    ("registro(s) académico(s) de estudiantes", StudentSubjectRecord, (StudentSubjectRecord.teacher_ci,)),
    ("solicitud(es) de detalle", DetailRequest, (DetailRequest.teacher_ci,)),
    ("cambio(s) de docente", TeacherChange, (TeacherChange.outgoing_teacher_ci, TeacherChange.incoming_teacher_ci)),
    ("alias de CI", TeacherCiAlias, (TeacherCiAlias.teacher_ci, TeacherCiAlias.previous_ci)),
    ("corrección(es) de CI de contratos", ContractCiCorrection,
     (ContractCiCorrection.old_ci, ContractCiCorrection.new_ci)),
    ("registro(s) de consentimiento de WhatsApp", WhatsAppConsentRevision, (WhatsAppConsentRevision.teacher_ci,)),
    ("preferencia(s) de WhatsApp", WhatsAppPreference, (WhatsAppPreference.teacher_ci,)),
)

LABEL_CHAT = "mensaje(s) de chat"
LABEL_NOTIFICATIONS = "notificación(es)"
LABEL_PAYROLL = "planilla(s) de pago guardada(s)"
LABEL_PRACTICE_PAYROLL = "planilla(s) de prácticas guardada(s)"
LABEL_OVERRIDES = "ajuste(s) manual(es) de pago"
LABEL_BILLING = "publicación(es) de facturación"
LABEL_REPORTS = "informe(s) generado(s)"


def guarded_columns() -> set[tuple[str, str]]:
    """(table, column) of every teacher CI column the guard looks at; the chat is guarded through its messages."""
    columns = {(column.table.name, column.name) for _, _, cols in _HISTORY for column in cols}
    columns.add((ChatConversation.__tablename__, ChatConversation.teacher_ci.name))
    return columns


def _teacher_refs(node: Any) -> set[str]:
    """Every value stored under a ``teacher_ci`` key anywhere in a JSON snapshot."""
    found: set[str] = set()
    stack = [node]
    while stack:
        item = stack.pop()
        if isinstance(item, dict):
            for key, value in item.items():
                if key == "teacher_ci" and isinstance(value, str):
                    found.add(value)
                elif isinstance(value, (dict, list)):
                    stack.append(value)
        elif isinstance(item, list):
            stack.extend(value for value in item if isinstance(value, (dict, list)))
    return found


def _override_refs(overrides: Any) -> list[str]:
    """CI of every payment adjustment: keys are ``ci``, ``ci:id`` or ``ci:legacy|published:id``."""
    return [str(key).split(":", 1)[0] for key in overrides] if isinstance(overrides, dict) else []


class StoredHistory:
    """What the stored JSON snapshots say about each teacher, read once so a bulk delete scans them once.

    Payroll and practice-payroll outputs, billing publications and their revisions, and generated reports keep the
    teacher only inside JSON, so no foreign key or indexed column can answer «is this teacher referenced?».
    """

    def __init__(self, db: Session):
        self._counts: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
        for label, model in ((LABEL_PAYROLL, PlanillaOutput), (LABEL_PRACTICE_PAYROLL, PracticePlanillaOutput)):
            for snapshot, overrides in db.execute(select(model.calculation_snapshot, model.payment_overrides_json)):
                for ci in _teacher_refs(snapshot):
                    self._counts[ci][label] += 1
                for ci in _override_refs(overrides):
                    self._counts[ci][LABEL_OVERRIDES] += 1
        publications: dict[str, set[int]] = defaultdict(set)
        for publication_id, snapshot in db.execute(select(BillingPublication.id, BillingPublication.billing_snapshot)):
            for ci in _teacher_refs(snapshot):
                publications[ci].add(publication_id)
        revisions = select(
            BillingPublicationRevision.publication_id,
            BillingPublicationRevision.calculation_snapshot,
            BillingPublicationRevision.billing_snapshot,
        )
        for publication_id, calculation, billing in db.execute(revisions):
            for ci in _teacher_refs(calculation) | _teacher_refs(billing):
                publications[ci].add(publication_id)
        for ci, ids in publications.items():
            self._counts[ci][LABEL_BILLING] += len(ids)
        for (filters,) in db.execute(select(Report.filters)):
            for ci in _teacher_refs(filters):
                self._counts[ci][LABEL_REPORTS] += 1

    def reasons(self, teacher_ci: str) -> list[str]:
        counts = self._counts.get(teacher_ci, {})
        return [f"{counts[label]} {label}" for label in (
            LABEL_PAYROLL, LABEL_PRACTICE_PAYROLL, LABEL_OVERRIDES, LABEL_BILLING, LABEL_REPORTS,
        ) if counts.get(label)]


def _count(db: Session, model: Any, columns: Iterable[Any], teacher_ci: str) -> int:
    return db.query(func.count()).select_from(model).filter(or_(*(column == teacher_ci for column in columns))).scalar() or 0


def deletion_blockers(db: Session, teacher_ci: str, stored: StoredHistory | None = None) -> list[str]:
    """Why the teacher cannot be deleted for good, as «N designación(es)» style phrases; empty when it can.

    Pass one ``StoredHistory`` when checking several teachers so the JSON snapshots are read once.
    """
    reasons: list[str] = []
    for label, model, columns in _HISTORY:
        count = _count(db, model, columns, teacher_ci)
        if count:
            reasons.append(f"{count} {label}")
    messages = (
        db.query(func.count(ChatMessage.id))
        .join(ChatConversation, ChatConversation.id == ChatMessage.conversation_id)
        .filter(ChatConversation.teacher_ci == teacher_ci)
        .scalar()
    ) or 0
    if messages:
        reasons.append(f"{messages} {LABEL_CHAT}")
    notifications = (
        db.query(func.count(Notification.id))
        .join(User, User.id == Notification.user_id)
        .filter(User.role == "docente", or_(User.teacher_ci == teacher_ci, User.ci == teacher_ci))
        .scalar()
    ) or 0
    if notifications:
        reasons.append(f"{notifications} {LABEL_NOTIFICATIONS}")
    reasons.extend((stored or StoredHistory(db)).reasons(teacher_ci))
    return reasons


def is_inactive(db: Session, teacher_ci: str) -> bool:
    teacher = db.get(Teacher, teacher_ci)
    return teacher is not None and not teacher.is_active
