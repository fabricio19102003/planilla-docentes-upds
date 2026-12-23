from __future__ import annotations

from dataclasses import dataclass
from datetime import date, time, timedelta
from collections.abc import Callable
from typing import Any, TypeVar

from fastapi import HTTPException, status
from sqlalchemy import and_, case, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, aliased, joinedload

from app.models.academic_management import (
    AcademicGroup,
    AcademicProgram,
    AcademicScheduleAssignment,
    AcademicScheduleBlock,
    AcademicScheduleDraft,
    AcademicSchedulePublishedBlock,
    AcademicSubject,
    Classroom,
    SubjectOffering,
    TeacherAvailability,
)
from app.models.teacher import Teacher
from app.services import app_settings_service
from app.services.reenrollment import bolivia_today

ModelT = TypeVar("ModelT")

ENTITY_LABELS = {
    AcademicProgram: "programa académico",
    AcademicSubject: "asignatura",
    SubjectOffering: "oferta académica",
    AcademicGroup: "grupo académico",
    Classroom: "aula",
    TeacherAvailability: "bloque de disponibilidad",
    AcademicScheduleDraft: "borrador de horario",
    AcademicScheduleBlock: "bloque de horario",
    AcademicScheduleAssignment: "asignación docente",
}


def list_catalog(db: Session, model: type[ModelT], search: str | None = None) -> list[ModelT]:
    query = db.query(model)
    if search and hasattr(model, "code") and hasattr(model, "name"):
        pattern = f"%{search.strip()}%"
        query = query.filter(or_(model.code.ilike(pattern), model.name.ilike(pattern)))
    if model is SubjectOffering:
        query = query.options(joinedload(SubjectOffering.subject), joinedload(SubjectOffering.program))
    elif model is AcademicGroup:
        query = query.options(joinedload(AcademicGroup.program))
    return query.order_by(model.id.desc()).limit(500).all()


def get_or_404(db: Session, model: type[ModelT], entity_id: int) -> ModelT:
    entity = db.get(model, entity_id)
    if entity is None:
        raise HTTPException(status_code=404, detail=f"No se encontró el {ENTITY_LABELS[model]} solicitado.")
    return entity


def ensure_references(db: Session, values: dict[str, Any]) -> None:
    if "program_id" in values:
        program = db.get(AcademicProgram, values["program_id"])
        if program is None or not program.active:
            raise HTTPException(409, detail="El programa académico no existe o está inactivo.")
    if "subject_id" in values:
        subject = db.get(AcademicSubject, values["subject_id"])
        if subject is None or not subject.active:
            raise HTTPException(409, detail="La asignatura no existe o está inactiva.")
    if "teacher_ci" in values and db.get(Teacher, values["teacher_ci"]) is None:
        raise HTTPException(404, detail="No se encontró el docente seleccionado.")


def create_entity(
    db: Session,
    model: type[ModelT],
    values: dict[str, Any],
    before_commit: Callable[[ModelT], None] | None = None,
) -> ModelT:
    ensure_references(db, values)
    entity = model(**values)
    try:
        db.add(entity)
        db.flush()
        if before_commit:
            before_commit(entity)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Ya existe un {ENTITY_LABELS[model]} con la misma identidad.",
        ) from exc
    db.refresh(entity)
    return entity


def update_entity(
    db: Session,
    entity: Any,
    values: dict[str, Any],
    before_commit: Callable[[Any], None] | None = None,
) -> Any:
    ensure_references(db, values)
    try:
        for key, value in values.items():
            setattr(entity, key, value)
        db.flush()
        if before_commit:
            before_commit(entity)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Ya existe un {ENTITY_LABELS[type(entity)]} con la misma identidad.",
        ) from exc
    db.refresh(entity)
    return entity


def deactivate_entity(
    db: Session,
    entity: Any,
    before_commit: Callable[[Any], None] | None = None,
) -> Any:
    if isinstance(entity, AcademicProgram):
        has_dependencies = db.query(SubjectOffering.id).filter(
            SubjectOffering.program_id == entity.id, SubjectOffering.active.is_(True)
        ).first() or db.query(AcademicGroup.id).filter(
            AcademicGroup.program_id == entity.id, AcademicGroup.active.is_(True)
        ).first()
        if has_dependencies:
            raise HTTPException(409, detail="No se puede desactivar el programa porque tiene ofertas o grupos activos.")
    elif isinstance(entity, AcademicSubject):
        if db.query(SubjectOffering.id).filter(
            SubjectOffering.subject_id == entity.id, SubjectOffering.active.is_(True)
        ).first():
            raise HTTPException(409, detail="No se puede desactivar la asignatura porque tiene ofertas activas.")
    try:
        entity.active = False
        db.flush()
        if before_commit:
            before_commit(entity)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"No se pudo desactivar el {ENTITY_LABELS[type(entity)]}.",
        ) from exc
    db.refresh(entity)
    return entity


def reactivate_entity(
    db: Session,
    entity: Any,
    before_commit: Callable[[Any], None] | None = None,
) -> Any:
    """Undo ``deactivate_entity``. A record whose parent is still inactive stays inactive."""
    if entity.active:
        return entity
    if isinstance(entity, AcademicGroup):
        program = db.get(AcademicProgram, entity.program_id)
        if program is None or not program.active:
            raise HTTPException(409, detail="No se puede reactivar el grupo porque su programa está inactivo.")
    elif isinstance(entity, SubjectOffering):
        program = db.get(AcademicProgram, entity.program_id)
        subject = db.get(AcademicSubject, entity.subject_id)
        if program is None or not program.active or subject is None or not subject.active:
            raise HTTPException(
                409, detail="No se puede reactivar la oferta porque su programa o su asignatura están inactivos."
            )
    elif isinstance(entity, TeacherAvailability):
        ensure_availability_no_overlap(
            db,
            {
                "teacher_ci": entity.teacher_ci,
                "academic_period": entity.academic_period,
                "weekday": entity.weekday,
                "start_time": entity.start_time,
                "end_time": entity.end_time,
            },
            exclude_id=entity.id,
        )
    try:
        entity.active = True
        db.flush()
        if before_commit:
            before_commit(entity)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"No se pudo reactivar el {ENTITY_LABELS[type(entity)]}.",
        ) from exc
    db.refresh(entity)
    return entity


def catalog_usage(db: Session, entity: Any) -> dict[str, int]:
    """How much of the schedule and catalog still leans on a record, for the deactivation prompt."""
    usage = {"published_blocks": 0, "draft_blocks": 0, "active_offerings": 0, "active_groups": 0}
    published_column = {
        AcademicGroup: AcademicSchedulePublishedBlock.source_group_id,
        Classroom: AcademicSchedulePublishedBlock.source_classroom_id,
        SubjectOffering: AcademicSchedulePublishedBlock.source_offering_id,
        AcademicSubject: AcademicSchedulePublishedBlock.source_subject_id,
    }.get(type(entity))
    if published_column is not None:
        # A block republished in a later revision keeps its source id, so count each source block once.
        usage["published_blocks"] = db.query(AcademicSchedulePublishedBlock.source_block_id).filter(
            published_column == entity.id
        ).distinct().count()
    draft_column = {
        AcademicGroup: AcademicScheduleBlock.group_id,
        Classroom: AcademicScheduleBlock.classroom_id,
        SubjectOffering: AcademicScheduleBlock.offering_id,
    }.get(type(entity))
    if draft_column is not None:
        usage["draft_blocks"] = db.query(AcademicScheduleBlock.id).join(AcademicScheduleDraft).filter(
            draft_column == entity.id, AcademicScheduleDraft.status == "draft"
        ).count()
    if isinstance(entity, AcademicProgram):
        usage["active_offerings"] = db.query(SubjectOffering.id).filter(
            SubjectOffering.program_id == entity.id, SubjectOffering.active.is_(True)
        ).count()
        usage["active_groups"] = db.query(AcademicGroup.id).filter(
            AcademicGroup.program_id == entity.id, AcademicGroup.active.is_(True)
        ).count()
    elif isinstance(entity, AcademicSubject):
        usage["active_offerings"] = db.query(SubjectOffering.id).filter(
            SubjectOffering.subject_id == entity.id, SubjectOffering.active.is_(True)
        ).count()
    return usage


def ensure_availability_no_overlap(
    db: Session, values: dict[str, Any], exclude_id: int | None = None
) -> None:
    db.query(Teacher).filter(Teacher.ci == values["teacher_ci"]).with_for_update().first()
    query = db.query(TeacherAvailability.id).filter(
        TeacherAvailability.teacher_ci == values["teacher_ci"],
        TeacherAvailability.academic_period == values["academic_period"],
        TeacherAvailability.weekday == values["weekday"],
        TeacherAvailability.active.is_(True),
        TeacherAvailability.start_time < values["end_time"],
        TeacherAvailability.end_time > values["start_time"],
    )
    if exclude_id is not None:
        query = query.filter(TeacherAvailability.id != exclude_id)
    if query.first():
        raise HTTPException(
            409,
            detail="El bloque se superpone con otra disponibilidad activa del docente. Los bloques adyacentes sí están permitidos.",
        )


def list_availability(db: Session, teacher_ci: str, academic_period: str) -> list[TeacherAvailability]:
    return db.query(TeacherAvailability).options(joinedload(TeacherAvailability.teacher)).filter(
        TeacherAvailability.teacher_ci == teacher_ci,
        TeacherAvailability.academic_period == academic_period,
    ).order_by(TeacherAvailability.weekday, TeacherAvailability.start_time).limit(500).all()


def compatible_teachers(
    db: Session, academic_period: str, weekday: str, start_time: time, end_time: time
) -> list[Teacher]:
    if start_time >= end_time:
        raise HTTPException(422, detail="La hora de inicio debe ser anterior a la hora de fin.")
    return db.query(Teacher).join(TeacherAvailability).filter(
        TeacherAvailability.academic_period == academic_period,
        TeacherAvailability.weekday == weekday,
        TeacherAvailability.start_time <= start_time,
        TeacherAvailability.end_time >= end_time,
        TeacherAvailability.active.is_(True),
    ).distinct().order_by(Teacher.full_name).limit(500).all()


def _normalized_name(value: str) -> str:
    return " ".join(value.strip().split()).casefold()


def _lock_row(db: Session, model: type[ModelT], entity_id: int) -> ModelT | None:
    return db.query(model).filter(model.id == entity_id).with_for_update().first()


def _lock_schedule_draft(
    db: Session,
    draft_id: int,
    additional_program_ids: set[int] | None = None,
) -> AcademicScheduleDraft | None:
    """Lock schedule mutations in the global lock order.

    The order is program(s) -> draft -> block(s) -> assignment(s) -> teacher(s).
    Draft creation and publication cloning lock the program before inserts.
    All update, archive, block, assignment, and publication paths enter here.
    A concurrent program move is rejected instead of acquiring a newly observed
    program after the draft lock, which would invert the global order.
    """
    observed_program_id = db.query(AcademicScheduleDraft.program_id).filter(
        AcademicScheduleDraft.id == draft_id
    ).scalar()
    if observed_program_id is None:
        return None
    program_ids = {observed_program_id, *(additional_program_ids or set())}
    db.query(AcademicProgram.id).filter(
        AcademicProgram.id.in_(program_ids)
    ).order_by(AcademicProgram.id).with_for_update().all()
    draft = _lock_row(db, AcademicScheduleDraft, draft_id)
    if draft is not None and draft.program_id != observed_program_id:
        db.rollback()
        raise HTTPException(
            409,
            detail="El programa del borrador cambió durante la operación. Vuelve a intentarlo.",
        )
    return draft


def _ensure_active_draft_name(
    db: Session,
    program_id: int,
    academic_period: str,
    name: str,
    exclude_id: int | None = None,
    lock_program: bool = True,
) -> str:
    if lock_program:
        _lock_row(db, AcademicProgram, program_id)
    normalized = _normalized_name(name)
    query = db.query(AcademicScheduleDraft.id).filter(
        AcademicScheduleDraft.program_id == program_id,
        AcademicScheduleDraft.academic_period == academic_period,
        AcademicScheduleDraft.normalized_name == normalized,
        AcademicScheduleDraft.status == "draft",
    )
    if exclude_id is not None:
        query = query.filter(AcademicScheduleDraft.id != exclude_id)
    if query.first():
        raise HTTPException(409, detail="Ya existe un borrador activo con el mismo nombre para el programa y período.")
    return normalized


def list_schedule_drafts(
    db: Session, program_id: int | None = None, academic_period: str | None = None
) -> list[AcademicScheduleDraft]:
    query = db.query(AcademicScheduleDraft).options(joinedload(AcademicScheduleDraft.program))
    if program_id is not None:
        query = query.filter(AcademicScheduleDraft.program_id == program_id)
    if academic_period:
        query = query.filter(AcademicScheduleDraft.academic_period == academic_period.strip())
    return query.order_by(AcademicScheduleDraft.updated_at.desc(), AcademicScheduleDraft.id.desc()).limit(500).all()


def create_schedule_draft(
    db: Session, values: dict[str, Any], before_commit: Callable[[AcademicScheduleDraft], None] | None = None
) -> AcademicScheduleDraft:
    ensure_references(db, values)
    values["normalized_name"] = _ensure_active_draft_name(
        db, values["program_id"], values["academic_period"], values["name"]
    )
    return create_entity(db, AcademicScheduleDraft, values, before_commit)


def update_schedule_draft(
    db: Session,
    draft_id: int,
    values: dict[str, Any],
    before_commit: Callable[[AcademicScheduleDraft], None] | None = None,
) -> AcademicScheduleDraft:
    draft = _lock_schedule_draft(db, draft_id, {values["program_id"]})
    if draft is None:
        raise HTTPException(404, detail="No se encontró el borrador de horario solicitado.")
    if draft.status != "draft":
        raise HTTPException(409, detail="Un borrador archivado no se puede modificar.")
    scope_changed = (
        draft.program_id != values["program_id"]
        or draft.academic_period != values["academic_period"]
    )
    if scope_changed and db.query(AcademicScheduleBlock.id).filter(
        AcademicScheduleBlock.draft_id == draft.id
    ).first():
        raise HTTPException(
            409, detail="No se puede cambiar el programa o período de un borrador que ya tiene bloques."
        )
    ensure_references(db, values)
    values["normalized_name"] = _ensure_active_draft_name(
        db,
        values["program_id"],
        values["academic_period"],
        values["name"],
        draft.id,
        lock_program=False,
    )
    return update_entity(db, draft, values, before_commit)


def archive_schedule_draft(
    db: Session,
    draft_id: int,
    before_commit: Callable[[AcademicScheduleDraft], None] | None = None,
) -> AcademicScheduleDraft:
    draft = _lock_schedule_draft(db, draft_id)
    if draft is None:
        raise HTTPException(404, detail="No se encontró el borrador de horario solicitado.")
    if draft.status == "archived":
        return draft
    if draft.status != "draft":
        raise HTTPException(409, detail="Un borrador publicado es inmutable y no se puede archivar.")
    try:
        draft.status = "archived"
        if before_commit:
            before_commit(draft)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, detail="No se pudo archivar el borrador de horario.") from exc
    db.refresh(draft)
    return draft


def _minutes(value: time) -> int:
    return value.hour * 60 + value.minute


def _schedule_block_query(db: Session):
    return db.query(AcademicScheduleBlock).options(
        joinedload(AcademicScheduleBlock.offering).joinedload(SubjectOffering.subject),
        joinedload(AcademicScheduleBlock.offering).joinedload(SubjectOffering.program),
        joinedload(AcademicScheduleBlock.group).joinedload(AcademicGroup.program),
        joinedload(AcademicScheduleBlock.classroom),
    )


def list_schedule_blocks(db: Session, draft_id: int) -> list[AcademicScheduleBlock]:
    get_or_404(db, AcademicScheduleDraft, draft_id)
    return _schedule_block_query(db).filter(
        AcademicScheduleBlock.draft_id == draft_id
    ).order_by(AcademicScheduleBlock.weekday, AcademicScheduleBlock.start_time).all()


BLOCK_DAY_START = 6 * 60
BLOCK_DAY_END = 23 * 60 + 30
BLOCK_STEP_MINUTES = 5
BLOCK_MIN_MINUTES = 15
BLOCK_MAX_MINUTES = 6 * 60


def default_academic_hours(db: Session, start: time, end: time) -> int:
    """Duration divided by the configured academic-hour length, rounded half up, at least 1."""
    minutes = _minutes(end) - _minutes(start)
    length = app_settings_service.get_academic_hour_minutes(db)
    return max(1, (2 * minutes + length) // (2 * length))


def _validate_schedule_block(
    db: Session,
    draft: AcademicScheduleDraft,
    values: dict[str, Any],
    exclude_id: int | None = None,
) -> None:
    if draft.status != "draft":
        raise HTTPException(409, detail="Un borrador archivado no se puede modificar.")

    start = values["start_time"]
    end = values["end_time"]
    start_minutes, end_minutes = _minutes(start), _minutes(end)
    if start_minutes < BLOCK_DAY_START or end_minutes > BLOCK_DAY_END:
        raise HTTPException(422, detail="El bloque debe estar entre las 06:00 y las 23:30.")
    if (start.second or start.microsecond or end.second or end.microsecond
            or start_minutes % BLOCK_STEP_MINUTES or end_minutes % BLOCK_STEP_MINUTES):
        raise HTTPException(422, detail="Las horas deben usar intervalos de 5 minutos.")
    if not BLOCK_MIN_MINUTES <= end_minutes - start_minutes <= BLOCK_MAX_MINUTES:
        raise HTTPException(422, detail="El bloque debe durar entre 15 minutos y 6 horas.")

    offering = db.get(SubjectOffering, values["offering_id"])
    group = db.get(AcademicGroup, values["group_id"])
    classroom = db.get(Classroom, values["classroom_id"])
    if offering is None or not offering.active:
        raise HTTPException(409, detail="La oferta académica no existe o está inactiva.")
    if group is None or not group.active:
        raise HTTPException(409, detail="El grupo académico no existe o está inactivo.")
    if classroom is None or not classroom.active:
        raise HTTPException(409, detail="El aula no existe o está inactiva.")
    if offering.program_id != draft.program_id or offering.academic_period != draft.academic_period:
        raise HTTPException(409, detail="La oferta no pertenece al programa y período del borrador.")
    if group.program_id != draft.program_id or group.academic_period != draft.academic_period:
        raise HTTPException(409, detail="El grupo no pertenece al programa y período del borrador.")
    if offering.semester != group.semester:
        raise HTTPException(409, detail="La oferta y el grupo deben pertenecer al mismo semestre.")
    if (
        group.expected_size is not None
        and classroom.capacity is not None
        and classroom.capacity < group.expected_size
    ):
        raise HTTPException(409, detail="La capacidad del aula es menor que el tamaño esperado del grupo.")

    configured_hours = offering.theory_hours if values["activity_type"] == "theory" else offering.practice_hours
    if configured_hours <= 0:
        raise HTTPException(409, detail="La oferta no tiene horas configuradas para este tipo de actividad.")
    existing = db.query(AcademicScheduleBlock).filter(
        AcademicScheduleBlock.draft_id == draft.id,
        AcademicScheduleBlock.offering_id == offering.id,
        AcademicScheduleBlock.group_id == group.id,
        AcademicScheduleBlock.activity_type == values["activity_type"],
    )
    if exclude_id is not None:
        existing = existing.filter(AcademicScheduleBlock.id != exclude_id)
    scheduled_minutes = sum(_minutes(item.end_time) - _minutes(item.start_time) for item in existing.all())
    if scheduled_minutes + end_minutes - start_minutes > configured_hours * 60:
        raise HTTPException(409, detail="El bloque excede las horas configuradas para la actividad.")

    overlap = db.query(AcademicScheduleBlock).filter(
        AcademicScheduleBlock.draft_id == draft.id,
        AcademicScheduleBlock.weekday == values["weekday"],
        AcademicScheduleBlock.start_time < end,
        AcademicScheduleBlock.end_time > start,
        or_(
            AcademicScheduleBlock.group_id == group.id,
            AcademicScheduleBlock.classroom_id == classroom.id,
        ),
    )
    if exclude_id is not None:
        overlap = overlap.filter(AcademicScheduleBlock.id != exclude_id)
    clash = overlap.order_by(AcademicScheduleBlock.start_time, AcademicScheduleBlock.id).first()
    if clash is not None:
        raise HTTPException(409, detail=_overlap_message(clash, group.id, classroom.id))


_WEEKDAY_NAMES = {
    "monday": "lunes", "tuesday": "martes", "wednesday": "miércoles",
    "thursday": "jueves", "friday": "viernes", "saturday": "sábado",
}


def _overlap_message(clash: AcademicScheduleBlock, group_id: int, classroom_id: int) -> str:
    """Names the block a new block collides with and which shared resource causes it."""
    shared = [
        label for label, same in (
            ("el mismo grupo", clash.group_id == group_id),
            ("la misma aula", clash.classroom_id == classroom_id),
        ) if same
    ]
    span = f"{clash.start_time.strftime('%H:%M')}–{clash.end_time.strftime('%H:%M')}"
    return (
        f"Se superpone con {clash.offering.subject.code} · {clash.group.code}, aula {clash.classroom.code} "
        f"({_WEEKDAY_NAMES.get(clash.weekday, clash.weekday)} {span}), que usa {' y '.join(shared)}. "
        "Los bloques adyacentes sí están permitidos."
    )


class BlockEditRefused(HTTPException):
    """A refusal whose message is already a complete sentence naming the class, teacher and clash."""


def _block_title(block: AcademicScheduleBlock) -> str:
    return f"{block.offering.subject.name} · {block.group.code}"


def _slot_text(weekday: str, start: time, end: time) -> str:
    return f"{_WEEKDAY_NAMES.get(weekday, weekday)} {start.strftime('%H:%M')}–{end.strftime('%H:%M')}"


def _block_label(block: AcademicScheduleBlock) -> str:
    """Names a class the way admins read the grid: subject · group (day hh:mm–hh:mm)."""
    return f"{_block_title(block)} ({_slot_text(block.weekday, block.start_time, block.end_time)})"


def _block_assignments(db: Session, block: AcademicScheduleBlock) -> list[AcademicScheduleAssignment]:
    return db.query(AcademicScheduleAssignment).options(
        joinedload(AcademicScheduleAssignment.teacher)
    ).filter(AcademicScheduleAssignment.block_id == block.id).all()


def _ensure_block_identity_kept(
    block: AcademicScheduleBlock, values: dict[str, Any], assignments: list[AcademicScheduleAssignment]
) -> None:
    """Subject, group and activity define what a teacher history is about, so they stay fixed."""
    if assignments and (
        values["offering_id"] != block.offering_id
        or values["group_id"] != block.group_id
        or values["activity_type"] != block.activity_type
    ):
        raise BlockEditRefused(
            409,
            detail=(
                "Para cambiar la materia, el grupo o el tipo de actividad de un bloque con docente, "
                "quita primero sus asignaciones."
            ),
        )


def _ensure_block_edit_keeps_teachers(
    db: Session,
    draft: AcademicScheduleDraft,
    block: AcademicScheduleBlock,
    values: dict[str, Any],
    assignments: list[AcademicScheduleAssignment],
    reference_date: date | None,
) -> None:
    """Allow moving or resizing a block with assignments while its current and future teachers still fit.

    A new slot is accepted when every assignment that is current or future on the reference date
    (today in Bolivia when none is given) is available in it and free of other classes; past
    intervals are not re-validated. An edit that keeps the slot (for example a classroom change)
    skips the slot checks.
    """
    new_slot = _Slot(block.id, values["weekday"], values["start_time"], values["end_time"])
    if not assignments or new_slot == _slot_of(block):
        return
    reference = reference_date or bolivia_today()
    moved_to = _slot_text(new_slot.weekday, new_slot.start_time, new_slot.end_time)
    for assignment in assignments:
        if assignment.effective_to is not None and assignment.effective_to < reference:
            continue
        prefix = (
            f"No se puede mover {_block_title(block)} al {moved_to} "
            f"conservando a {assignment.teacher.full_name}:"
        )
        advice = "Elige otro horario o cambia primero el docente del bloque."
        if not _teacher_covers_slot(db, draft.academic_period, assignment.teacher_ci, new_slot):
            raise BlockEditRefused(409, detail=f"{prefix} no tiene disponibilidad en ese horario. {advice}")
        clash = _find_teacher_clash(
            db, draft.id, new_slot, assignment.teacher_ci,
            max(assignment.effective_from, reference), assignment.effective_to, set(),
        )
        if clash is not None:
            raise BlockEditRefused(
                409, detail=f"{prefix} ya da {_block_label(clash)} en ese horario. {advice}"
            )


def prepare_schedule_block_save(
    db: Session,
    draft: AcademicScheduleDraft,
    values: dict[str, Any],
    block: AcademicScheduleBlock | None,
    reference_date: date | None = None,
) -> AcademicScheduleBlock:
    """Validate and stage a block create or edit without committing (shared by single and batch paths)."""
    assignments = _block_assignments(db, block) if block is not None else []
    if block is not None:
        _ensure_block_identity_kept(block, values, assignments)
    _validate_schedule_block(db, draft, values, block.id if block is not None else None)
    if block is not None:
        _ensure_block_edit_keeps_teachers(db, draft, block, values, assignments, reference_date)
    values = dict(values)
    if values.get("academic_hours") is None:
        if block is None:
            values["academic_hours"] = default_academic_hours(db, values["start_time"], values["end_time"])
        else:
            # An edit that does not send hours keeps what the block pays today, including
            # NULL (blocks cloned from publications made before hours were stored).
            values["academic_hours"] = block.academic_hours
    if block is None:
        block = AcademicScheduleBlock(draft_id=draft.id, **values)
        db.add(block)
    else:
        for key, value in values.items():
            setattr(block, key, value)
    db.flush()
    return block


def save_schedule_block(
    db: Session,
    draft_id: int,
    values: dict[str, Any],
    block_id: int | None = None,
    before_commit: Callable[[AcademicScheduleBlock], None] | None = None,
    reference_date: date | None = None,
) -> AcademicScheduleBlock:
    draft = _lock_schedule_draft(db, draft_id)
    if draft is None:
        raise HTTPException(404, detail="No se encontró el borrador de horario solicitado.")
    block = None
    if block_id is not None:
        block = _lock_row(db, AcademicScheduleBlock, block_id)
        if block is None or block.draft_id != draft.id:
            raise HTTPException(404, detail="No se encontró el bloque de horario solicitado.")
        block = _schedule_block_query(db).filter(AcademicScheduleBlock.id == block.id).one()
    try:
        block = prepare_schedule_block_save(db, draft, values, block, reference_date)
        if before_commit:
            before_commit(block)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, detail="No se pudo guardar el bloque de horario.") from exc
    return _schedule_block_query(db).filter(AcademicScheduleBlock.id == block.id).one()


def delete_schedule_block(
    db: Session,
    draft_id: int,
    block_id: int,
    before_commit: Callable[[AcademicScheduleBlock], None] | None = None,
) -> None:
    draft = _lock_schedule_draft(db, draft_id)
    if draft is None:
        raise HTTPException(404, detail="No se encontró el borrador de horario solicitado.")
    if draft.status != "draft":
        raise HTTPException(409, detail="Un borrador archivado no se puede modificar.")
    block = _lock_row(db, AcademicScheduleBlock, block_id)
    if block is None or block.draft_id != draft.id:
        raise HTTPException(404, detail="No se encontró el bloque de horario solicitado.")
    if db.query(AcademicScheduleAssignment.id).filter(
        AcademicScheduleAssignment.block_id == block.id
    ).first():
        raise HTTPException(
            409,
            detail="Quite explícitamente el historial de asignaciones antes de eliminar el bloque.",
        )
    try:
        if before_commit:
            before_commit(block)
        db.delete(block)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, detail="No se pudo eliminar el bloque de horario.") from exc


def _assignment_query(db: Session):
    return db.query(AcademicScheduleAssignment).options(
        joinedload(AcademicScheduleAssignment.teacher),
        joinedload(AcademicScheduleAssignment.block),
    )


def _assignment_response_ready(assignment: AcademicScheduleAssignment) -> AcademicScheduleAssignment:
    assignment.teacher_name = assignment.teacher.full_name
    return assignment


def _assignment_context(
    db: Session, draft_id: int, block_id: int, teacher_ci: str | None = None
) -> tuple[AcademicScheduleDraft, AcademicScheduleBlock, Teacher | None]:
    draft = _lock_schedule_draft(db, draft_id)
    if draft is None:
        raise HTTPException(404, detail="No se encontró el borrador de horario solicitado.")
    if draft.status != "draft":
        raise HTTPException(409, detail="Un borrador archivado no se puede modificar.")
    block = _lock_row(db, AcademicScheduleBlock, block_id)
    if block is None or block.draft_id != draft.id:
        raise HTTPException(404, detail="No se encontró el bloque de horario solicitado.")
    block = _schedule_block_query(db).filter(
        AcademicScheduleBlock.id == block_id,
        AcademicScheduleBlock.draft_id == draft.id,
    ).first()
    if not block.offering.active or not block.group.active or not block.classroom.active:
        raise HTTPException(409, detail="La oferta, el grupo y el aula del bloque deben permanecer activos.")
    teacher = None
    if teacher_ci is not None:
        teacher = db.query(Teacher).filter(Teacher.ci == teacher_ci).with_for_update().first()
        if teacher is None:
            raise HTTPException(404, detail="No se encontró el docente seleccionado.")
    return draft, block, teacher


def _date_overlap_filters(
    model: type[AcademicScheduleAssignment], effective_from: date, effective_to: date | None
):
    filters = [or_(model.effective_to.is_(None), model.effective_to >= effective_from)]
    if effective_to is not None:
        filters.append(model.effective_from <= effective_to)
    return filters


@dataclass(frozen=True)
class _Slot:
    """Where and when a class happens; lets checks run against a slot a block has not moved to yet."""

    block_id: int
    weekday: str
    start_time: time
    end_time: time


def _slot_of(block: AcademicScheduleBlock) -> _Slot:
    return _Slot(block.id, block.weekday, block.start_time, block.end_time)


def _teacher_covers_slot(db: Session, academic_period: str, teacher_ci: str, slot: _Slot) -> bool:
    return db.query(TeacherAvailability.id).filter(
        TeacherAvailability.teacher_ci == teacher_ci,
        TeacherAvailability.academic_period == academic_period,
        TeacherAvailability.weekday == slot.weekday,
        TeacherAvailability.start_time <= slot.start_time,
        TeacherAvailability.end_time >= slot.end_time,
        TeacherAvailability.active.is_(True),
    ).first() is not None


def _block_taken(
    db: Session,
    slot: _Slot,
    effective_from: date,
    effective_to: date | None,
    excluded: set[int],
) -> bool:
    """True when the block already has an assignment inside the interval."""
    same_block = db.query(AcademicScheduleAssignment.id).filter(
        AcademicScheduleAssignment.block_id == slot.block_id,
        *_date_overlap_filters(AcademicScheduleAssignment, effective_from, effective_to),
    )
    if excluded:
        same_block = same_block.filter(~AcademicScheduleAssignment.id.in_(excluded))
    return same_block.first() is not None


def _find_teacher_clash(
    db: Session,
    draft_id: int,
    slot: _Slot,
    teacher_ci: str,
    effective_from: date,
    effective_to: date | None,
    excluded: set[int],
) -> AcademicScheduleBlock | None:
    """The other block of the draft the teacher already gives in an overlapping slot and interval."""
    conflict = _schedule_block_query(db).join(
        AcademicScheduleAssignment, AcademicScheduleAssignment.block_id == AcademicScheduleBlock.id
    ).filter(
        AcademicScheduleAssignment.teacher_ci == teacher_ci,
        AcademicScheduleBlock.draft_id == draft_id,
        AcademicScheduleBlock.id != slot.block_id,
        AcademicScheduleBlock.weekday == slot.weekday,
        AcademicScheduleBlock.start_time < slot.end_time,
        AcademicScheduleBlock.end_time > slot.start_time,
        *_date_overlap_filters(AcademicScheduleAssignment, effective_from, effective_to),
    )
    if excluded:
        conflict = conflict.filter(~AcademicScheduleAssignment.id.in_(excluded))
    return conflict.order_by(AcademicScheduleBlock.start_time, AcademicScheduleBlock.id).first()


def _ensure_teacher_availability(
    db: Session, draft: AcademicScheduleDraft, block: AcademicScheduleBlock, teacher_ci: str
) -> None:
    if not _teacher_covers_slot(db, draft.academic_period, teacher_ci, _slot_of(block)):
        raise HTTPException(
            409,
            detail="El docente no tiene una disponibilidad activa que cubra completamente este bloque.",
        )


def _ensure_assignment_available(
    db: Session,
    draft: AcademicScheduleDraft,
    block: AcademicScheduleBlock,
    teacher_ci: str,
    effective_from: date,
    effective_to: date | None,
    exclude_assignment_ids: set[int] | None = None,
) -> None:
    excluded = exclude_assignment_ids or set()
    slot = _slot_of(block)
    if _block_taken(db, slot, effective_from, effective_to, excluded):
        raise HTTPException(409, detail="El bloque ya tiene una asignación docente en ese intervalo efectivo.")
    if _find_teacher_clash(db, draft.id, slot, teacher_ci, effective_from, effective_to, excluded):
        raise HTTPException(
            409,
            detail="El docente ya está asignado a otro bloque superpuesto de este borrador durante ese intervalo.",
        )


def _commit_assignment(
    db: Session,
    assignment: AcademicScheduleAssignment,
    before_commit: Callable[[AcademicScheduleAssignment], None] | None,
) -> AcademicScheduleAssignment:
    try:
        db.add(assignment)
        db.flush()
        if before_commit:
            before_commit(assignment)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, detail="No se pudo guardar la asignación docente.") from exc
    loaded = _assignment_query(db).filter(AcademicScheduleAssignment.id == assignment.id).one()
    return _assignment_response_ready(loaded)


def list_schedule_assignments(
    db: Session, draft_id: int, block_id: int
) -> list[AcademicScheduleAssignment]:
    draft = db.get(AcademicScheduleDraft, draft_id)
    block = db.get(AcademicScheduleBlock, block_id)
    if draft is None or block is None or block.draft_id != draft.id:
        raise HTTPException(404, detail="No se encontró el bloque de horario solicitado.")
    rows = _assignment_query(db).filter(
        AcademicScheduleAssignment.block_id == block.id
    ).order_by(AcademicScheduleAssignment.effective_from.desc(), AcademicScheduleAssignment.id.desc()).all()
    return [_assignment_response_ready(row) for row in rows]


def list_draft_assignments(db: Session, draft_id: int) -> list[AcademicScheduleAssignment]:
    """Every assignment of the draft in one query, so the planner needs no request per block."""
    get_or_404(db, AcademicScheduleDraft, draft_id)
    rows = _assignment_query(db).join(
        AcademicScheduleBlock, AcademicScheduleAssignment.block_id == AcademicScheduleBlock.id
    ).filter(AcademicScheduleBlock.draft_id == draft_id).order_by(
        AcademicScheduleAssignment.block_id,
        AcademicScheduleAssignment.effective_from,
        AcademicScheduleAssignment.id,
    ).all()
    return [_assignment_response_ready(row) for row in rows]


def create_schedule_assignment(
    db: Session,
    draft_id: int,
    block_id: int,
    values: dict[str, Any],
    before_commit: Callable[[AcademicScheduleAssignment], None] | None = None,
) -> AcademicScheduleAssignment:
    draft, block, _teacher = _assignment_context(db, draft_id, block_id, values["teacher_ci"])
    _ensure_teacher_availability(db, draft, block, values["teacher_ci"])
    _ensure_assignment_available(
        db, draft, block, values["teacher_ci"], values["effective_from"], values["effective_to"]
    )
    return _commit_assignment(
        db, AcademicScheduleAssignment(block_id=block.id, **values), before_commit
    )


def replace_schedule_assignment(
    db: Session,
    draft_id: int,
    block_id: int,
    values: dict[str, Any],
    before_commit: Callable[[AcademicScheduleAssignment], None] | None = None,
) -> AcademicScheduleAssignment:
    draft, block, _teacher = _assignment_context(db, draft_id, block_id)
    cutover = values["effective_from"]
    if cutover == date.min:
        raise HTTPException(422, detail="La fecha de reemplazo no admite un día anterior válido.")
    same_start = db.query(AcademicScheduleAssignment.id).filter(
        AcademicScheduleAssignment.block_id == block.id,
        AcademicScheduleAssignment.effective_from == cutover,
    ).first()
    if same_start:
        raise HTTPException(
            409,
            detail="La fecha de reemplazo debe ser posterior al inicio de la asignación vigente; corrige o elimina explícitamente la fila iniciada ese día.",
        )
    previous_day = cutover - timedelta(days=1)
    prior = db.query(AcademicScheduleAssignment).filter(
        AcademicScheduleAssignment.block_id == block.id,
        AcademicScheduleAssignment.effective_from <= previous_day,
        or_(
            AcademicScheduleAssignment.effective_to.is_(None),
            AcademicScheduleAssignment.effective_to >= previous_day,
        ),
    ).order_by(AcademicScheduleAssignment.effective_from.desc()).with_for_update().first()
    if prior is None:
        raise HTTPException(
            409, detail="No existe una asignación activa inmediatamente antes de la fecha de reemplazo."
        )
    teacher = db.query(Teacher).filter(
        Teacher.ci == values["teacher_ci"]
    ).with_for_update().first()
    if teacher is None:
        raise HTTPException(404, detail="No se encontró el docente seleccionado.")
    if prior.teacher_ci == values["teacher_ci"]:
        raise HTTPException(409, detail="El docente seleccionado ya es el docente vigente del bloque.")
    _ensure_teacher_availability(db, draft, block, values["teacher_ci"])
    _ensure_assignment_available(
        db,
        draft,
        block,
        values["teacher_ci"],
        values["effective_from"],
        values["effective_to"],
        {prior.id},
    )
    prior.effective_to = previous_day
    replacement = AcademicScheduleAssignment(block_id=block.id, **values)
    try:
        db.add(replacement)
        db.flush()
        if before_commit:
            before_commit(replacement)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, detail="No se pudo reemplazar la asignación docente.") from exc
    loaded = _assignment_query(db).filter(AcademicScheduleAssignment.id == replacement.id).one()
    return _assignment_response_ready(loaded)


def correct_schedule_assignment(
    db: Session,
    draft_id: int,
    block_id: int,
    assignment_id: int,
    values: dict[str, Any],
    before_commit: Callable[[AcademicScheduleAssignment], None] | None = None,
) -> AcademicScheduleAssignment:
    draft, block, _teacher = _assignment_context(db, draft_id, block_id)
    assignment = db.query(AcademicScheduleAssignment).filter(
        AcademicScheduleAssignment.id == assignment_id,
        AcademicScheduleAssignment.block_id == block.id,
    ).with_for_update().first()
    if assignment is None:
        raise HTTPException(404, detail="No se encontró la asignación docente solicitada.")
    _ensure_teacher_availability(db, draft, block, assignment.teacher_ci)
    _ensure_assignment_available(
        db,
        draft,
        block,
        assignment.teacher_ci,
        values["effective_from"],
        values["effective_to"],
        {assignment.id},
    )
    assignment.effective_from = values["effective_from"]
    assignment.effective_to = values["effective_to"]
    return _commit_assignment(db, assignment, before_commit)


def delete_schedule_assignment(
    db: Session,
    draft_id: int,
    block_id: int,
    assignment_id: int,
    before_commit: Callable[[AcademicScheduleAssignment], None] | None = None,
) -> None:
    _draft, block, _teacher = _assignment_context(db, draft_id, block_id)
    assignment = db.query(AcademicScheduleAssignment).filter(
        AcademicScheduleAssignment.id == assignment_id,
        AcademicScheduleAssignment.block_id == block.id,
    ).with_for_update().first()
    if assignment is None:
        raise HTTPException(404, detail="No se encontró la asignación docente solicitada.")
    try:
        if before_commit:
            before_commit(assignment)
        db.delete(assignment)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, detail="No se pudo eliminar la asignación docente.") from exc


def compatible_schedule_teachers(
    db: Session,
    draft_id: int,
    block_id: int,
    effective_from: date,
    effective_to: date | None,
    search: str | None,
    page: int,
    per_page: int,
    *,
    include_unavailable: bool = False,
    explain: bool = False,
) -> dict[str, Any]:
    """Teachers that can take the block; ``explain`` adds why the others cannot, ``include_unavailable`` lists
    the active ones that only lack availability for it (the assignment itself still requires availability)."""
    draft = db.get(AcademicScheduleDraft, draft_id)
    block = db.get(AcademicScheduleBlock, block_id)
    if draft is None or block is None or block.draft_id != draft.id:
        raise HTTPException(404, detail="No se encontró el bloque de horario solicitado.")
    availability = db.query(TeacherAvailability.teacher_ci).filter(
        TeacherAvailability.teacher_ci == Teacher.ci,
        TeacherAvailability.academic_period == draft.academic_period,
        TeacherAvailability.weekday == block.weekday,
        TeacherAvailability.start_time <= block.start_time,
        TeacherAvailability.end_time >= block.end_time,
        TeacherAvailability.active.is_(True),
    ).exists()
    other_block = aliased(AcademicScheduleBlock)
    conflict = db.query(AcademicScheduleAssignment.id).join(
        other_block, AcademicScheduleAssignment.block_id == other_block.id
    ).filter(
        AcademicScheduleAssignment.teacher_ci == Teacher.ci,
        other_block.draft_id == draft.id,
        other_block.id != block.id,
        other_block.weekday == block.weekday,
        other_block.start_time < block.end_time,
        other_block.end_time > block.start_time,
        *_date_overlap_filters(AcademicScheduleAssignment, effective_from, effective_to),
    ).exists()
    same_block_teacher = db.query(AcademicScheduleAssignment.id).filter(
        AcademicScheduleAssignment.teacher_ci == Teacher.ci,
        AcademicScheduleAssignment.block_id == block.id,
        *_date_overlap_filters(AcademicScheduleAssignment, effective_from, effective_to),
    ).exists()
    period_availability = db.query(TeacherAvailability.teacher_ci).filter(
        TeacherAvailability.teacher_ci == Teacher.ci,
        TeacherAvailability.academic_period == draft.academic_period,
        TeacherAvailability.active.is_(True),
    ).exists()
    if include_unavailable:
        query = db.query(Teacher).filter(Teacher.is_active.is_(True), ~conflict, ~same_block_teacher)
    else:
        query = db.query(Teacher).filter(availability, ~conflict, ~same_block_teacher)
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        query = query.filter(or_(Teacher.full_name.ilike(pattern), Teacher.ci.ilike(pattern)))
    total = query.count()
    ordered = query
    if include_unavailable:
        ordered = query.order_by(case((availability, 0), else_=1))
    teachers = ordered.order_by(Teacher.full_name, Teacher.ci).offset((page - 1) * per_page).limit(per_page).all()
    if include_unavailable:
        covering = {ci for (ci,) in db.query(Teacher.ci).filter(
            Teacher.ci.in_([teacher.ci for teacher in teachers]), availability)}
        loaded = {ci for (ci,) in db.query(Teacher.ci).filter(
            Teacher.ci.in_([teacher.ci for teacher in teachers]), period_availability)}
        items: list[Any] = [
            {"ci": teacher.ci, "full_name": teacher.full_name,
             "availability": "covers" if teacher.ci in covering else "outside" if teacher.ci in loaded else "none"}
            for teacher in teachers
        ]
    else:
        items = teachers
    result: dict[str, Any] = {"items": items, "total": total, "page": page, "per_page": per_page}
    if explain:
        active = db.query(Teacher).filter(Teacher.is_active.is_(True), ~same_block_teacher)
        result["diagnostics"] = {
            "without_availability": active.filter(~period_availability).count(),
            "outside_availability": active.filter(period_availability, ~availability).count(),
            "with_conflicts": active.filter(availability, conflict).count(),
        }
    return result


def schedule_workload_summary(
    db: Session, draft_id: int, reference_date: date
) -> dict[str, Any]:
    if db.get(AcademicScheduleDraft, draft_id) is None:
        raise HTTPException(404, detail="No se encontró el borrador de horario solicitado.")
    rows = db.query(AcademicScheduleAssignment, AcademicScheduleBlock, Teacher).join(
        AcademicScheduleBlock, AcademicScheduleAssignment.block_id == AcademicScheduleBlock.id
    ).join(Teacher, AcademicScheduleAssignment.teacher_ci == Teacher.ci).filter(
        AcademicScheduleBlock.draft_id == draft_id,
        AcademicScheduleAssignment.effective_from <= reference_date,
        or_(
            AcademicScheduleAssignment.effective_to.is_(None),
            AcademicScheduleAssignment.effective_to >= reference_date,
        ),
    ).all()
    totals: dict[str, dict[str, Any]] = {}
    for _assignment, block, teacher in rows:
        item = totals.setdefault(teacher.ci, {
            "teacher_ci": teacher.ci,
            "teacher_name": teacher.full_name,
            "theory_minutes_week": 0,
            "practice_minutes_week": 0,
            "total_minutes_week": 0,
        })
        minutes = _minutes(block.end_time) - _minutes(block.start_time)
        item[f"{block.activity_type}_minutes_week"] += minutes
        item["total_minutes_week"] += minutes
    return {
        "draft_id": draft_id,
        "reference_date": reference_date,
        "items": sorted(totals.values(), key=lambda item: (item["teacher_name"], item["teacher_ci"])),
    }
