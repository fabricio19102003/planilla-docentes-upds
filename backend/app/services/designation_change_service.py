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
from datetime import date, timedelta

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.models.academic_management import (
    AcademicSchedulePublishedAssignment,
    AcademicSchedulePublishedBlock,
    TeacherAvailability,
)
from app.models.attendance import AttendanceRecord
from app.models.billing_publication import BillingPublication
from app.models.designation import Designation
from app.models.planilla import PlanillaOutput
from app.models.practice_attendance import PracticeAttendanceLog
from app.models.practice_planilla import PracticePlanillaOutput
from app.models.teacher import Teacher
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
    return _Plan(period, day, incoming, designations, loaded, slots, published, unmatched)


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
                message=(f"{label}: la designación empieza el {item.contract_start_date.isoformat()}; "
                         "el cambio debe ser posterior a esa fecha."),
            ))
        if item.contract_end_date and day > item.contract_end_date:
            blockers.append(DesignationChangeBlocker(
                code="after_contract_end", designation_id=item.id,
                message=f"{label}: la designación terminó el {item.contract_end_date.isoformat()}.",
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
                         f"({', '.join(d.isoformat() for d in dates)}). Revisá la fecha del cambio."),
            ))
    return blockers


def _label(item: Designation) -> str:
    return f"{item.subject} ({item.group_code})"


def _clock(value) -> str:
    return value.strftime("%H:%M")


def _published_blockers(db: Session, plan: _Plan) -> list[DesignationChangeBlocker]:
    blockers: list[DesignationChangeBlocker] = []
    day = plan.effective_from
    for entry in plan.published:
        assignment, item = entry.assignment, entry.designation
        if assignment.effective_from >= day:
            blockers.append(DesignationChangeBlocker(
                code="before_assignment_start", designation_id=item.id,
                message=(f"{_label(item)}: el docente saliente empieza en el bloque publicado el "
                         f"{assignment.effective_from.isoformat()}; el cambio debe ser posterior a esa fecha."),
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
                message=(f"{_label(item)}: el docente saliente tiene asistencia registrada en el horario publicado "
                         f"desde la fecha del cambio ({', '.join(d.isoformat() for d in dates)}). "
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
            message=(f"El horario publicado de {first.program.name} tiene una publicación vigente desde "
                     f"{first.effective_from.isoformat()}, posterior a la fecha del cambio. Elegí una fecha desde "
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
        when = f"{weekday} {_clock(block.start_time)}-{_clock(block.end_time)}"
        for slot in own:
            if slot.weekday == weekday and slot.start_time < block.end_time and block.start_time < slot.end_time:
                blockers.append(DesignationChangeBlocker(
                    code="incoming_clash", designation_id=item.id,
                    message=(f"{_label(item)}: el docente entrante ya tiene {slot.subject} · {slot.group_code} el "
                             f"{weekday} de {_clock(slot.start_time)} a {_clock(slot.end_time)}, que se cruza con "
                             f"este bloque ({when})."),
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
                message=(f"{_label(item)}: el docente entrante no tiene disponibilidad activa que cubra "
                         f"el bloque del {when}."),
            ))
    return blockers, warnings


def _published_warnings(plan: _Plan) -> list[DesignationChangeWarning]:
    warnings = []
    for slot in plan.unmatched:
        warnings.append(DesignationChangeWarning(
            code="unmatched_published_block",
            message=(f"{slot.subject} ({slot.group_code}): bloque publicado del docente saliente "
                     f"({slot.weekday} {_clock(slot.start_time)}-{_clock(slot.end_time)}) que no corresponde "
                     "a las designaciones cambiadas; se deja sin tocar."),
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
                message=(f"{_label(item)} se paga desde el horario publicado y el docente saliente no tiene bloques "
                         "publicados de esa materia desde la fecha del cambio; el cambio no modifica la planilla."),
            ))
    return warnings


def _payroll_checks(
    db: Session, plan: _Plan
) -> tuple[list[DesignationChangeBlocker], list[DesignationChangeRegeneration]]:
    blockers: list[DesignationChangeBlocker] = []
    regenerate: list[DesignationChangeRegeneration] = []
    day = plan.effective_from
    kinds = sorted({_kind(item) for item in plan.designations})
    ends = [item.contract_end_date for item in plan.designations]
    last_day = None if any(end is None for end in ends) else max(ends)
    models = {"regular": PlanillaOutput, "practice": PracticePlanillaOutput}
    for kind in kinds:
        for output in db.query(models[kind]).order_by(models[kind].year, models[kind].month).all():
            month_start, month_end = month_bounds(output.year, output.month)
            start = output.start_date or month_start
            end = output.end_date or month_end
            if end < day or (last_day is not None and start > last_day):
                continue
            if output.status == "approved":
                blockers.append(DesignationChangeBlocker(
                    code="payroll_approved",
                    message=(f"La planilla de {PLANILLA_LABEL[kind]} {output.month}/{output.year} ya está aprobada "
                             "y cubre la fecha del cambio. Rechazala o elegí una fecha posterior."),
                ))
            else:
                regenerate.append(DesignationChangeRegeneration(
                    planilla=kind, month=output.month, year=output.year, status=output.status,
                ))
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
            blockers.append(DesignationChangeBlocker(
                code="billing_published",
                message=(f"La facturación de {PLANILLA_LABEL[kind]} {publication.month}/{publication.year} "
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
                message=(f"{_label(item)}: el docente entrante pasaría de {load_before} h a {load_after} h "
                         f"semanales (límite {WEEKLY_HOURS_THRESHOLD} h)."),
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
