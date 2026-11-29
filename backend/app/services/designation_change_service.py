"""Teacher change for legacy designations ("Cambiar docente").

A change from date D ends the outgoing designation on D-1 and creates an identical
designation for the incoming teacher from D. Designation contract dates already cut
attendance and payroll per day, and published schedules are cut the same way: in the
effective publication, the outgoing teacher's assignment of each block that belongs to a
changed designation ends on D-1 and a new assignment for the incoming teacher starts on D.
Every change is recorded in ``teacher_changes`` so it can be undone.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.models.academic_management import (
    AcademicSchedulePublishedAssignment,
    AcademicSchedulePublishedBlock,
    TeacherAvailability,
)
from app.models.attendance import AttendanceRecord
from app.models.billing_publication import BillingPublication
from app.models.contract import ContractLine
from app.models.designation import Designation
from app.models.planilla import PlanillaOutput
from app.models.practice_attendance import PracticeAttendanceLog
from app.models.practice_planilla import PracticePlanillaOutput
from app.models.teacher import Teacher
from app.models.teacher_change import TeacherChange
from app.models.user import User
from app.schemas.designation_change import (
    DesignationChangeBlocker,
    DesignationChangeImpact,
    DesignationChangeIncomingLoad,
    DesignationChangeItem,
    DesignationChangePreview,
    DesignationChangePublishedBlock,
    DesignationChangeRegeneration,
    DesignationChangeRequest,
    DesignationChangeResult,
    DesignationChangeTeacherImpact,
    DesignationChangeWarning,
    TeacherChangeHistoryItem,
)
from app.services import app_settings_service, teacher_change_history_service
from app.services.effective_schedule_service import (
    EffectiveScheduleSlot,
    LoadedSchedulePeriod,
    canonical_weekday,
    legacy_activity,
    load_effective_schedule_period,
    resolve_effective_schedule_slots,
    schedule_scope_key,
)
from app.services.payroll_simulation_service import hours_by_teacher, month_bounds, teacher_impacts
from app.services.teacher_workload_service import effective_workloads

REGULAR_PRESENT = ("ATTENDED", "LATE", "NO_EXIT")
PRACTICE_PRESENT = ("attended", "late")
PLANILLA_LABEL = {"regular": "teoría", "practice": "práctica"}
ALREADY_REVERTED = "El cambio ya fue deshecho."
STRUCTURAL_BLOCKERS = {
    "same_teacher", "before_contract_start", "after_contract_end", "incoming_has_designation",
    "before_assignment_start",
}
WEEKLY_HOURS_THRESHOLD = 40


class DesignationChangeNotFound(Exception):
    pass


class DesignationChangeBlocked(Exception):
    def __init__(self, preview: DesignationChangePreview):
        super().__init__("blocked")
        self.preview = preview


class DesignationUndoBlocked(Exception):
    def __init__(self, blockers: list[DesignationChangeBlocker]):
        super().__init__("undo blocked")
        self.blockers = blockers


@dataclass
class _PublishedBlock:
    """An outgoing published assignment in force on D that belongs to a changed designation."""

    assignment: AcademicSchedulePublishedAssignment
    block: AcademicSchedulePublishedBlock
    designation: Designation


@dataclass
class _Plan:
    period: str
    effective_from: date
    incoming: Teacher
    designations: list[Designation]
    # Effective schedule on D, read once: the same rule payroll uses to pick the published rows.
    loaded: LoadedSchedulePeriod
    slots: list[EffectiveScheduleSlot]
    published: list[_PublishedBlock]
    unmatched: list[EffectiveScheduleSlot]
    names: dict[str, str]

    @property
    def outgoing_ci(self) -> str:
        return self.designations[0].teacher_ci


def _kind(designation: Designation) -> str:
    return "practice" if designation.designation_type == "practice" else "regular"


def _resolve(db: Session, request: DesignationChangeRequest) -> _Plan:
    period = request.academic_period or app_settings_service.get_active_academic_period(db)
    incoming = db.get(Teacher, request.incoming_teacher_ci)
    if incoming is None:
        raise DesignationChangeNotFound("Docente entrante no encontrado")
    query = db.query(Designation).filter(Designation.academic_period == period)
    if request.scope == "designation":
        designation = query.filter(Designation.id == request.designation_id).one_or_none()
        if designation is None:
            raise DesignationChangeNotFound("Designación no encontrada en el período")
        designations = [designation]
    else:
        designations = (
            query.filter(
                Designation.teacher_ci == request.outgoing_teacher_ci,
                or_(Designation.contract_end_date.is_(None), Designation.contract_end_date >= request.effective_from),
            )
            .order_by(Designation.id)
            .all()
        )
        if not designations:
            raise DesignationChangeNotFound("El docente saliente no tiene designaciones activas en esa fecha")
    return _scan_published(db, period, request.effective_from, incoming, designations)


def _scope(subject: object, group: object, semester: object, activity: str) -> tuple[str, ...]:
    return schedule_scope_key(subject, group, semester, activity)


def _scan_published(
    db: Session, period: str, day: date, incoming: Teacher, designations: list[Designation]
) -> _Plan:
    loaded = load_effective_schedule_period(db, period)
    slots = resolve_effective_schedule_slots(loaded, day, include_practice=True)
    outgoing_ci = designations[0].teacher_ci
    by_scope: dict[tuple[str, ...], Designation] = {}
    for item in designations:
        by_scope.setdefault(_scope(item.subject, item.group_code, item.semester, legacy_activity(item)), item)
    published: list[_PublishedBlock] = []
    unmatched: list[EffectiveScheduleSlot] = []
    for slot in slots:
        if slot.source_type != "published" or slot.teacher_ci != outgoing_ci:
            continue
        item = by_scope.get(_scope(slot.subject, slot.group_code, slot.semester, slot.activity_type))
        assignment = db.get(AcademicSchedulePublishedAssignment, slot.published_assignment_id)
        if item is None or assignment is None:
            unmatched.append(slot)
        else:
            published.append(_PublishedBlock(assignment, assignment.block, item))
    names = {incoming.ci: incoming.full_name}
    outgoing = db.get(Teacher, outgoing_ci)
    if outgoing is not None:
        names[outgoing_ci] = outgoing.full_name
    return _Plan(period, day, incoming, designations, loaded, slots, published, unmatched, names)


def _designation_blockers(db: Session, plan: _Plan) -> list[DesignationChangeBlocker]:
    blockers: list[DesignationChangeBlocker] = []
    day = plan.effective_from
    for item in plan.designations:
        label = f"{item.subject} ({item.group_code})"
        if item.teacher_ci == plan.incoming.ci:
            blockers.append(DesignationChangeBlocker(
                code="same_teacher", designation_id=item.id,
                message=f"{label}: el docente entrante ya es el titular de esta designación.",
            ))
            continue
        if item.contract_start_date and day <= item.contract_start_date:
            blockers.append(DesignationChangeBlocker(
                code="before_contract_start", designation_id=item.id,
                message=(f"{label}: la designación empieza el {_date_es(item.contract_start_date)}; "
                         "el cambio debe ser posterior a esa fecha."),
            ))
        if item.contract_end_date and day > item.contract_end_date:
            blockers.append(DesignationChangeBlocker(
                code="after_contract_end", designation_id=item.id,
                message=f"{label}: la designación terminó el {_date_es(item.contract_end_date)}.",
            ))
        duplicate = (
            db.query(Designation.id)
            .filter(
                Designation.teacher_ci == plan.incoming.ci,
                Designation.subject == item.subject,
                Designation.semester == item.semester,
                Designation.group_code == item.group_code,
                Designation.academic_period == item.academic_period,
            )
            .first()
        )
        if duplicate is not None:
            blockers.append(DesignationChangeBlocker(
                code="incoming_has_designation", designation_id=item.id,
                message=f"{label}: el docente entrante ya tiene una designación de esta materia y grupo.",
            ))
        if _kind(item) == "practice":
            rows = (
                db.query(PracticeAttendanceLog.date)
                .filter(
                    PracticeAttendanceLog.designation_id == item.id,
                    PracticeAttendanceLog.date >= day,
                    PracticeAttendanceLog.status.in_(PRACTICE_PRESENT),
                )
                .all()
            )
        else:
            rows = (
                db.query(AttendanceRecord.date)
                .filter(
                    AttendanceRecord.designation_id == item.id,
                    AttendanceRecord.date >= day,
                    AttendanceRecord.status.in_(REGULAR_PRESENT),
                )
                .all()
            )
        dates = sorted({row[0] for row in rows})
        if dates:
            blockers.append(DesignationChangeBlocker(
                code="outgoing_attendance_after_change", designation_id=item.id, dates=dates,
                message=(f"{label}: el docente saliente tiene asistencia registrada desde la fecha del cambio "
                         f"({', '.join(_date_es(d) for d in dates)}). Revisá la fecha del cambio."),
            ))
    return blockers


MONTHS = ("enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre",
          "noviembre", "diciembre")
WEEKDAYS = {"miercoles": "miércoles", "sabado": "sábado"}


def _label(item: Designation) -> str:
    return f"{item.subject} ({item.group_code})"


def _clock(value) -> str:
    return value.strftime("%H:%M")


def _date_es(day: date) -> str:
    return f"{day.day} de {MONTHS[day.month - 1]} de {day.year}"


def _day_es(weekday: str) -> str:
    return WEEKDAYS.get(weekday, weekday)


def _name(plan: "_Plan", ci: str) -> str:
    return plan.names.get(ci, ci)


def _published_blockers(db: Session, plan: _Plan) -> list[DesignationChangeBlocker]:
    blockers: list[DesignationChangeBlocker] = []
    day = plan.effective_from
    for entry in plan.published:
        assignment, item = entry.assignment, entry.designation
        if assignment.effective_from >= day:
            blockers.append(DesignationChangeBlocker(
                code="before_assignment_start", designation_id=item.id,
                message=(f"{_label(item)}: {_name(plan, plan.outgoing_ci)} empieza en el horario publicado el "
                         f"{_date_es(assignment.effective_from)}; el cambio debe ser posterior a esa fecha."),
            ))
        regular = db.query(AttendanceRecord.date).filter(
            AttendanceRecord.published_schedule_assignment_id == assignment.id,
            AttendanceRecord.date >= day,
            AttendanceRecord.status.in_(REGULAR_PRESENT),
        )
        practice = db.query(PracticeAttendanceLog.date).filter(
            PracticeAttendanceLog.published_schedule_assignment_id == assignment.id,
            PracticeAttendanceLog.date >= day,
            PracticeAttendanceLog.status.in_(PRACTICE_PRESENT),
        )
        dates = sorted({row[0] for row in [*regular.all(), *practice.all()]})
        if dates:
            blockers.append(DesignationChangeBlocker(
                code="outgoing_attendance_after_change", designation_id=item.id, dates=dates,
                message=(f"{_label(item)}: {_name(plan, plan.outgoing_ci)} tiene asistencia registrada en el horario "
                         f"publicado desde la fecha del cambio ({', '.join(_date_es(d) for d in dates)}). "
                         "Revisá la fecha del cambio."),
            ))
    blockers.extend(_future_publication_blockers(plan))
    return blockers


def _future_publication_blockers(plan: _Plan) -> list[DesignationChangeBlocker]:
    """A later publication of a program the change touches would bring the outgoing teacher back."""
    scopes = {
        _scope(item.subject, item.group_code, item.semester, legacy_activity(item)) for item in plan.designations
    }
    programs = {entry.block.publication.program_id for entry in plan.published}
    for prepared in plan.loaded.publications:
        if any(block.scope_key in scopes for block in prepared.blocks):
            programs.add(prepared.publication.program_id)
    blockers = []
    for program_id in sorted(programs):
        later = [
            prepared.publication for prepared in plan.loaded.publications
            if prepared.publication.program_id == program_id and prepared.publication.effective_from > plan.effective_from
        ]
        if not later:
            continue
        first = min(later, key=lambda publication: (publication.effective_from, publication.sequence, publication.id))
        blockers.append(DesignationChangeBlocker(
            code="future_publication",
            message=(f"El horario publicado de {first.program.name} tiene una publicación vigente desde el "
                     f"{_date_es(first.effective_from)}, posterior a la fecha del cambio. Elegí una fecha desde "
                     "esa publicación o publicá la corrección antes."),
        ))
    return blockers


def _incoming_checks(
    db: Session, plan: _Plan
) -> tuple[list[DesignationChangeBlocker], list[DesignationChangeWarning]]:
    """Clash (blocker) and availability (warning) of the incoming teacher against the blocks they receive."""
    blockers: list[DesignationChangeBlocker] = []
    warnings: list[DesignationChangeWarning] = []
    own = [slot for slot in plan.slots if slot.teacher_ci == plan.incoming.ci]
    for entry in plan.published:
        block, item = entry.block, entry.designation
        weekday = canonical_weekday(block.weekday)
        day_name = _day_es(weekday)
        incoming = _name(plan, plan.incoming.ci)
        for slot in own:
            if slot.weekday == weekday and slot.start_time < block.end_time and block.start_time < slot.end_time:
                blockers.append(DesignationChangeBlocker(
                    code="incoming_clash", designation_id=item.id,
                    message=(f"{_label(item)}: {incoming} ya da {slot.subject} · {slot.group_code} el {day_name} "
                             f"de {_clock(slot.start_time)} a {_clock(slot.end_time)}, en un horario que se cruza "
                             f"con esta clase ({_clock(block.start_time)} a {_clock(block.end_time)})."),
                ))
        covered = db.query(TeacherAvailability.id).filter(
            TeacherAvailability.teacher_ci == plan.incoming.ci,
            TeacherAvailability.academic_period == plan.period,
            TeacherAvailability.weekday == block.weekday,
            TeacherAvailability.start_time <= block.start_time,
            TeacherAvailability.end_time >= block.end_time,
            TeacherAvailability.active.is_(True),
        ).first()
        if covered is None:
            warnings.append(DesignationChangeWarning(
                code="incoming_unavailable", designation_id=item.id,
                message=(f"{_label(item)}: {incoming} no tiene cargada disponibilidad para el {day_name} "
                         f"de {_clock(block.start_time)} a {_clock(block.end_time)}."),
            ))
    return blockers, warnings


def _published_warnings(plan: _Plan) -> list[DesignationChangeWarning]:
    warnings = []
    for slot in plan.unmatched:
        warnings.append(DesignationChangeWarning(
            code="unmatched_published_block",
            message=(f"{slot.subject} ({slot.group_code}): {_name(plan, plan.outgoing_ci)} da esta clase el "
                     f"{_day_es(slot.weekday)} de {_clock(slot.start_time)} a {_clock(slot.end_time)}, pero no está "
                     f"entre las designaciones que cambian; sigue a cargo de {_name(plan, plan.outgoing_ci)}."),
        ))
    reassigned = {entry.designation.id for entry in plan.published}
    represented = {
        _scope(slot.subject, slot.group_code, slot.semester, slot.activity_type)
        for slot in plan.slots if slot.source_type == "published"
    }
    for item in plan.designations:
        scope = _scope(item.subject, item.group_code, item.semester, legacy_activity(item))
        if item.id not in reassigned and scope in represented:
            warnings.append(DesignationChangeWarning(
                code="published_schedule_source", designation_id=item.id,
                message=(f"{_label(item)} se paga según el horario publicado y {_name(plan, plan.outgoing_ci)} no "
                         "tiene clases publicadas de esta materia desde la fecha del cambio, así que el cambio no "
                         "modifica la planilla."),
            ))
    return warnings


def _payroll_scan(
    db: Session, day: date, kinds: list[str], last_day: date | None
) -> list[tuple[str, str, int, int, str]]:
    """Payrolls and billing that cover ``day`` onwards: ``(event, kind, month, year, status)`` in report order.

    ``event`` is ``approved`` (approved payroll), ``regenerate`` (generated payroll that must be rebuilt) or
    ``billing`` (published billing).
    """
    events: list[tuple[str, str, int, int, str]] = []
    models = {"regular": PlanillaOutput, "practice": PracticePlanillaOutput}
    for kind in kinds:
        for output in db.query(models[kind]).order_by(models[kind].year, models[kind].month).all():
            month_start, month_end = month_bounds(output.year, output.month)
            start = output.start_date or month_start
            end = output.end_date or month_end
            if end < day or (last_day is not None and start > last_day):
                continue
            events.append(("approved" if output.status == "approved" else "regenerate",
                           kind, output.month, output.year, output.status))
        publications = (
            db.query(BillingPublication)
            .filter(BillingPublication.planilla_type == kind, BillingPublication.status == "published")
            .order_by(BillingPublication.year, BillingPublication.month)
            .all()
        )
        for publication in publications:
            month_start, month_end = month_bounds(publication.year, publication.month)
            if month_end < day or (last_day is not None and month_start > last_day):
                continue
            events.append(("billing", kind, publication.month, publication.year, publication.status))
    return events


def _payroll_checks(
    db: Session, plan: _Plan
) -> tuple[list[DesignationChangeBlocker], list[DesignationChangeRegeneration]]:
    blockers: list[DesignationChangeBlocker] = []
    regenerate: list[DesignationChangeRegeneration] = []
    kinds = sorted({_kind(item) for item in plan.designations})
    ends = [item.contract_end_date for item in plan.designations]
    last_day = None if any(end is None for end in ends) else max(ends)
    for event, kind, month, year, status in _payroll_scan(db, plan.effective_from, kinds, last_day):
        if event == "approved":
            blockers.append(DesignationChangeBlocker(
                code="payroll_approved",
                message=(f"La planilla de {PLANILLA_LABEL[kind]} {month}/{year} ya está aprobada "
                         "y cubre la fecha del cambio. Rechazala o elegí una fecha posterior."),
            ))
        elif event == "regenerate":
            regenerate.append(DesignationChangeRegeneration(planilla=kind, month=month, year=year, status=status))
        else:
            blockers.append(DesignationChangeBlocker(
                code="billing_published",
                message=(f"La facturación de {PLANILLA_LABEL[kind]} {month}/{year} "
                         "ya está publicada y cubre la fecha del cambio."),
            ))
    return blockers, regenerate


@dataclass
class _Mutation:
    ended_designations: list[dict]
    created_designation_ids: list[int]
    ended_assignments: list[dict]
    created_assignment_ids: list[int]


def _mutate(db: Session, plan: _Plan) -> _Mutation:
    ended: list[dict] = []
    created: list[Designation] = []
    for item in plan.designations:
        original_end = item.contract_end_date
        item.contract_end_date = plan.effective_from - timedelta(days=1)
        ended.append({"id": item.id, "contract_end_date": original_end.isoformat() if original_end else None})
        created.append(Designation(
            teacher_ci=plan.incoming.ci,
            subject=item.subject,
            semester=item.semester,
            group_code=item.group_code,
            academic_period=item.academic_period,
            schedule_json=item.schedule_json,
            semester_hours=item.semester_hours,
            monthly_hours=item.monthly_hours,
            weekly_hours=item.weekly_hours,
            weekly_hours_calculated=item.weekly_hours_calculated,
            schedule_raw=item.schedule_raw,
            designation_type=item.designation_type,
            contract_start_date=plan.effective_from,
            contract_end_date=original_end,
            classroom_id=item.classroom_id,
        ))
    db.add_all(created)
    db.flush()
    ended_assignments, created_assignments = _cut_published(db, plan)
    return _Mutation(ended, [item.id for item in created], ended_assignments, created_assignments)


def _cut_published(db: Session, plan: _Plan) -> tuple[list[dict], list[int]]:
    """End each outgoing assignment on D-1 and start the incoming teacher on D with the original end."""
    ended: list[dict] = []
    created: list[AcademicSchedulePublishedAssignment] = []
    for entry in plan.published:
        assignment, block = entry.assignment, entry.block
        ended.append({
            "id": assignment.id,
            "effective_to": assignment.effective_to.isoformat() if assignment.effective_to else None,
        })
        # source_assignment_id is the draft assignment a row was published from (positive, unique per block).
        # A row created here has no draft origin: use a negative value below every existing one so the
        # (block, source) unique key never collides, also after several changes on the same block.
        source_id = min([0, *(item.source_assignment_id for item in block.assignments)]) - 1
        incoming = AcademicSchedulePublishedAssignment(
            publication_block_id=block.id,
            source_assignment_id=source_id,
            teacher_ci=plan.incoming.ci,
            teacher_name=plan.incoming.full_name,
            effective_from=plan.effective_from,
            effective_to=assignment.effective_to,
        )
        assignment.effective_to = plan.effective_from - timedelta(days=1)
        block.assignments.append(incoming)
        created.append(incoming)
    db.flush()
    return ended, [item.id for item in created]


def _forget_simulation(db: Session, plan: _Plan) -> None:
    """After the simulation savepoint is rolled back, drop what the session cached about the published rows."""
    for entry in plan.published:
        db.expire(entry.assignment)
        db.expire(entry.block, ["assignments"])


def _activities(plan: _Plan) -> set[str]:
    return {"practice" if _kind(item) == "practice" else "theory" for item in plan.designations}


def _hours(db: Session, plan: _Plan, teachers: set[str]) -> dict:
    start, end = month_bounds(plan.effective_from.year, plan.effective_from.month)
    return hours_by_teacher(db, plan.period, start, end, _activities(plan), teachers)


def _weekly_hours(db: Session, plan: _Plan) -> int:
    workloads = effective_workloads(
        db, academic_period=plan.period, target_date=plan.effective_from, teacher_ci=plan.incoming.ci
    )
    return sum(item.weekly_hours for item in workloads)


def _evaluate(db: Session, request: DesignationChangeRequest) -> tuple[_Plan, DesignationChangePreview]:
    plan = _resolve(db, request)
    blockers = _designation_blockers(db, plan)
    blockers.extend(_published_blockers(db, plan))
    clashes, warnings = _incoming_checks(db, plan)
    blockers.extend(clashes)
    payroll_blockers, regenerate = _payroll_checks(db, plan)
    blockers.extend(payroll_blockers)
    teachers = {item.teacher_ci for item in plan.designations} | {plan.incoming.ci}
    before = _hours(db, plan, teachers)
    load_before = _weekly_hours(db, plan)
    if any(b.code in STRUCTURAL_BLOCKERS for b in blockers):
        after = dict(before)
        load_after = load_before
    else:
        # Simulate the change with the real payroll source and discard it.
        savepoint = db.begin_nested()
        try:
            _mutate(db, plan)
            after = _hours(db, plan, teachers)
            load_after = _weekly_hours(db, plan)
        finally:
            savepoint.rollback()
            _forget_simulation(db, plan)
    if load_after > WEEKLY_HOURS_THRESHOLD:
        for item in plan.designations:
            warnings.append(DesignationChangeWarning(
                code="incoming_overload", designation_id=item.id,
                message=(f"{_label(item)}: {_name(plan, plan.incoming.ci)} pasaría de {load_before} h a "
                         f"{load_after} h por semana (el máximo recomendado es {WEEKLY_HOURS_THRESHOLD} h)."),
            ))
    warnings.extend(_published_warnings(plan))
    keys = set(before) | set(after) | {(ci, activity) for ci in teachers for activity in _activities(plan)}
    items = [
        DesignationChangeItem(
            designation_id=item.id, subject=item.subject, semester=str(item.semester), group_code=item.group_code,
            designation_type=item.designation_type, outgoing_teacher_ci=item.teacher_ci,
            incoming_teacher_ci=plan.incoming.ci, outgoing_until=plan.effective_from - timedelta(days=1),
            incoming_from=plan.effective_from, incoming_until=item.contract_end_date,
        )
        for item in plan.designations
    ]
    published_blocks = [
        DesignationChangePublishedBlock(
            published_assignment_id=entry.assignment.id, publication_id=entry.block.publication_id,
            designation_id=entry.designation.id, weekday=entry.block.weekday,
            start_time=entry.block.start_time, end_time=entry.block.end_time,
            subject=entry.block.subject_name, group_code=entry.block.group_code, semester=str(entry.block.semester),
            classroom_code=entry.block.classroom_code, activity_type=entry.block.activity_type,
        )
        for entry in plan.published
    ]
    preview = DesignationChangePreview(
        can_apply=not blockers,
        items=items,
        blockers=blockers,
        warnings=warnings,
        published_blocks=published_blocks,
        incoming_load=DesignationChangeIncomingLoad(
            hours_before=load_before, hours_after=load_after, threshold=WEEKLY_HOURS_THRESHOLD,
        ),
        regenerate=regenerate,
        impact=DesignationChangeImpact(
            month=plan.effective_from.month, year=plan.effective_from.year,
            teachers=[DesignationChangeTeacherImpact(**item) for item in teacher_impacts(db, before, after, keys)],
        ),
    )
    return plan, preview


def preview_change(db: Session, request: DesignationChangeRequest) -> DesignationChangePreview:
    _plan, preview = _evaluate(db, request)
    return preview


def apply_change(db: Session, request: DesignationChangeRequest, user: User | None = None) -> DesignationChangeResult:
    plan, preview = _evaluate(db, request)
    if not preview.can_apply:
        raise DesignationChangeBlocked(preview)
    mutation = _mutate(db, plan)
    change = teacher_change_history_service.record_change(
        db,
        academic_period=plan.period,
        effective_from=plan.effective_from,
        outgoing_teacher_ci=plan.designations[0].teacher_ci,
        incoming_teacher_ci=plan.incoming.ci,
        scope=request.scope,
        reason=request.reason,
        note=request.note,
        created_by=user.id if user else None,
        ended_designations=mutation.ended_designations,
        created_designation_ids=mutation.created_designation_ids,
        ended_assignments=mutation.ended_assignments,
        created_assignment_ids=mutation.created_assignment_ids,
    )
    return DesignationChangeResult(
        change_id=change.id,
        ended_designation_ids=[item["id"] for item in mutation.ended_designations],
        created_designation_ids=mutation.created_designation_ids,
        reassigned_assignment_ids=mutation.created_assignment_ids,
        regenerate=preview.regenerate,
        impact=preview.impact,
    )


def list_teacher_designations(db: Session, academic_period: str, teacher_ci: str) -> list[Designation]:
    return (
        db.query(Designation)
        .filter(Designation.academic_period == academic_period, Designation.teacher_ci == teacher_ci)
        .order_by(Designation.subject, Designation.group_code, Designation.id)
        .all()
    )


def _month_label(month: int, year: int) -> str:
    return f"{MONTHS[month - 1]} {year}"


def _touched_rows(
    db: Session, change: TeacherChange
) -> tuple[list[Designation], list[AcademicSchedulePublishedAssignment]]:
    """Designations and published assignments the change ended or created, as they are now."""
    designation_ids = [item["id"] for item in change.ended_designations] + list(change.created_designation_ids)
    assignment_ids = [item["id"] for item in change.ended_assignments] + list(change.created_assignment_ids)
    designations = db.query(Designation).filter(Designation.id.in_(designation_ids)).all() if designation_ids else []
    assignments = db.query(AcademicSchedulePublishedAssignment).filter(
        AcademicSchedulePublishedAssignment.id.in_(assignment_ids)
    ).all() if assignment_ids else []
    return designations, assignments


def _undo_payroll_scan(
    db: Session,
    change: TeacherChange,
    designations: list[Designation],
    assignments: list[AcademicSchedulePublishedAssignment],
) -> list[tuple[str, str, int, int, str]]:
    """Payrolls and billing the change affected, from its date to the last day it touched."""
    kinds = {_kind(item) for item in designations}
    kinds |= {"practice" if item.block.activity_type == "practice" else "regular" for item in assignments}
    ends = [
        date.fromisoformat(item["contract_end_date"]) if item["contract_end_date"] else None
        for item in change.ended_designations
    ] + [
        date.fromisoformat(item["effective_to"]) if item["effective_to"] else None
        for item in change.ended_assignments
    ]
    last_day = None if any(end is None for end in ends) else max(ends)
    return _payroll_scan(db, change.effective_from, sorted(kinds), last_day)


def _undo_blockers(db: Session, change: TeacherChange) -> list[DesignationChangeBlocker]:
    if change.status == "reverted":
        return [DesignationChangeBlocker(code="already_reverted", message=ALREADY_REVERTED)]
    day = change.effective_from
    cut = day - timedelta(days=1)
    created_ids = list(change.created_designation_ids)
    created_assignment_ids = list(change.created_assignment_ids)
    blockers: list[DesignationChangeBlocker] = []

    # Payroll and billing from the change date onwards, judged like the apply does.
    designations, assignments = _touched_rows(db, change)
    for event, kind, month, year, _status in _undo_payroll_scan(db, change, designations, assignments):
        if event == "approved":
            blockers.append(DesignationChangeBlocker(
                code="payroll_approved",
                message=(f"No se puede deshacer: la planilla de {PLANILLA_LABEL[kind]} de {_month_label(month, year)} "
                         "ya está aprobada. Rechazala para poder deshacer el cambio."),
            ))
        elif event == "billing":
            blockers.append(DesignationChangeBlocker(
                code="billing_published",
                message=(f"No se puede deshacer: la facturación de {PLANILLA_LABEL[kind]} de "
                         f"{_month_label(month, year)} ya está publicada."),
            ))

    incoming = db.get(Teacher, change.incoming_teacher_ci)
    incoming_name = incoming.full_name if incoming else change.incoming_teacher_ci
    attended: set[date] = set()
    if created_ids:
        attended.update(row[0] for row in db.query(AttendanceRecord.date).filter(
            AttendanceRecord.designation_id.in_(created_ids)))
        attended.update(row[0] for row in db.query(PracticeAttendanceLog.date).filter(
            PracticeAttendanceLog.designation_id.in_(created_ids)))
    if created_assignment_ids:
        attended.update(row[0] for row in db.query(AttendanceRecord.date).filter(
            AttendanceRecord.published_schedule_assignment_id.in_(created_assignment_ids)))
        attended.update(row[0] for row in db.query(PracticeAttendanceLog.date).filter(
            PracticeAttendanceLog.published_schedule_assignment_id.in_(created_assignment_ids)))
    if attended:
        dates = sorted(attended)
        blockers.append(DesignationChangeBlocker(
            code="incoming_attendance", dates=dates,
            message=(f"No se puede deshacer: {incoming_name} ya tiene asistencia registrada en las clases que "
                     f"recibió con este cambio ({', '.join(_date_es(d) for d in dates)})."),
        ))

    # Issued contracts restrict the deletion of the rows the change created.
    conditions = []
    if created_ids:
        conditions.append(ContractLine.designation_id.in_(created_ids))
    if created_assignment_ids:
        conditions.append(ContractLine.published_assignment_id.in_(created_assignment_ids))
    contracted = db.query(ContractLine.id).filter(or_(*conditions)).first() if conditions else None
    if contracted is not None:
        blockers.append(DesignationChangeBlocker(
            code="incoming_contract",
            message=(f"No se puede deshacer: {incoming_name} ya tiene un contrato emitido con las clases que "
                     "recibió con este cambio."),
        ))

    later = _changed_since(db, change, cut, designations, assignments)
    if later:
        blockers.append(DesignationChangeBlocker(code="changed_since", message=later))
    return blockers


def _changed_since(
    db: Session,
    change: TeacherChange,
    cut: date,
    designations: list[Designation],
    assignments: list[AcademicSchedulePublishedAssignment],
) -> str | None:
    """Reason text when the rows this change touched are not as it left them (None when untouched)."""
    touched_designations = {item["id"] for item in change.ended_designations} | set(change.created_designation_ids)
    touched_assignments = {item["id"] for item in change.ended_assignments} | set(change.created_assignment_ids)
    for other in db.query(TeacherChange).filter(TeacherChange.id > change.id, TeacherChange.status == "applied"):
        if (
            touched_designations & ({item["id"] for item in other.ended_designations} | set(other.created_designation_ids))
            or touched_assignments & ({item["id"] for item in other.ended_assignments} | set(other.created_assignment_ids))
        ):
            return ("No se puede deshacer: hay un cambio posterior sobre las mismas clases. "
                    "Deshacé primero ese cambio.")
    designation_by_id = {item.id: item for item in designations}
    assignment_by_id = {item.id: item for item in assignments}
    intact = (
        all(
            item["id"] in designation_by_id and designation_by_id[item["id"]].contract_end_date == cut
            for item in change.ended_designations
        )
        and all(item_id in designation_by_id for item_id in change.created_designation_ids)
        and all(
            item["id"] in assignment_by_id and assignment_by_id[item["id"]].effective_to == cut
            for item in change.ended_assignments
        )
        and all(item_id in assignment_by_id for item_id in change.created_assignment_ids)
    )
    if intact:
        return None
    return ("No se puede deshacer: las designaciones o los horarios de este cambio se modificaron después. "
            "Revisalos antes de deshacer.")


def list_changes(db: Session, academic_period: str) -> list[TeacherChangeHistoryItem]:
    return teacher_change_history_service.list_history(db, academic_period, lambda change: _undo_blockers(db, change))


def undo_change(db: Session, change_id: int, user: User | None = None) -> tuple[TeacherChangeHistoryItem, dict]:
    """Restore what the change ended, delete what it created and mark it reverted (one transaction)."""
    change = db.query(TeacherChange).filter(TeacherChange.id == change_id).with_for_update().one_or_none()
    if change is None:
        raise DesignationChangeNotFound("Cambio de docente no encontrado")
    blockers = _undo_blockers(db, change)
    if blockers:
        raise DesignationUndoBlocked(blockers)
    # Read before the rows go away: the scan depends on which kinds of payroll the change touched.
    regenerate = [
        DesignationChangeRegeneration(planilla=kind, month=month, year=year, status=status)
        for event, kind, month, year, status in _undo_payroll_scan(db, change, *_touched_rows(db, change))
        if event == "regenerate"
    ]

    # Published rows first: the created assignments go away, then the cut ones are open again.
    for assignment_id in change.created_assignment_ids:
        db.delete(db.get(AcademicSchedulePublishedAssignment, assignment_id))
    db.flush()
    for item in change.ended_assignments:
        db.get(AcademicSchedulePublishedAssignment, item["id"]).effective_to = (
            date.fromisoformat(item["effective_to"]) if item["effective_to"] else None
        )
    for designation_id in change.created_designation_ids:
        db.delete(db.get(Designation, designation_id))
    db.flush()
    for item in change.ended_designations:
        db.get(Designation, item["id"]).contract_end_date = (
            date.fromisoformat(item["contract_end_date"]) if item["contract_end_date"] else None
        )
    change.status = "reverted"
    change.reverted_by = user.id if user else None
    change.reverted_at = datetime.now()
    db.flush()
    details = {
        "change_id": change.id,
        "effective_from": change.effective_from.isoformat(),
        "restored_designation_ids": [item["id"] for item in change.ended_designations],
        "deleted_designation_ids": list(change.created_designation_ids),
        "restored_assignment_ids": [item["id"] for item in change.ended_assignments],
        "deleted_assignment_ids": list(change.created_assignment_ids),
    }
    item = teacher_change_history_service.describe(db, [change], lambda row: _undo_blockers(db, row))[0]
    item.regenerate = regenerate
    return item, details
