"""Bulk operations of the schedule planner: teacher replace, its undo, and all-or-nothing block batches.

Every operation locks the draft once, follows the global lock order (draft -> blocks -> assignments ->
teachers), processes ids in ascending order, and commits once. A dry run runs the very same checks inside
a savepoint and rolls it back, so the preview can never promise what the apply would refuse.
"""
from __future__ import annotations

from collections.abc import Callable
from datetime import date, timedelta
from typing import Any

from fastapi import HTTPException
from sqlalchemy import or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.models.academic_management import (
    AcademicGroup,
    AcademicScheduleAssignment,
    AcademicScheduleBlock,
    AcademicScheduleDraft,
    SubjectOffering,
)
from app.models.teacher import Teacher
from app.schemas.academic_management import ScheduleBatchRequest, ScheduleBulkReplaceRequest
from app.services import academic_management_service as core
from app.services.reenrollment import bolivia_today

WEEKLY_LOAD_THRESHOLD_HOURS = 40
BLOCK_NOT_FOUND = "No encontramos este bloque en el borrador."
ASSIGNMENT_NOT_FOUND = "No encontramos esta asignación en el borrador."
Assignment = AcademicScheduleAssignment
Block = AcademicScheduleBlock


def _lock_editable_draft(db: Session, draft_id: int) -> AcademicScheduleDraft:
    draft = core._lock_schedule_draft(db, draft_id)
    if draft is None:
        raise HTTPException(404, detail="No se encontró el borrador de horario solicitado.")
    if draft.status != "draft":
        raise HTTPException(409, detail="Un borrador archivado no se puede modificar.")
    return draft


def _lock_blocks_and_assignments(db: Session, draft_id: int, block_ids: set[int]) -> set[int]:
    """Locks the draft's blocks among `block_ids`, then their assignments; returns the ids that exist."""
    found = {
        row[0] for row in db.query(Block.id).filter(
            Block.draft_id == draft_id, Block.id.in_(block_ids)
        ).order_by(Block.id).with_for_update().all()
    }
    db.query(Assignment.id).filter(Assignment.block_id.in_(found)).order_by(
        Assignment.id
    ).with_for_update().all()
    return found


def _teacher_week_hours(db: Session, draft_id: int, teacher_ci: str, on_date: date) -> float:
    rows = db.query(Block.start_time, Block.end_time).join(
        Assignment, Assignment.block_id == Block.id
    ).filter(
        Block.draft_id == draft_id,
        Assignment.teacher_ci == teacher_ci,
        Assignment.effective_from <= on_date,
        or_(Assignment.effective_to.is_(None), Assignment.effective_to >= on_date),
    ).all()
    minutes = sum(core._minutes(end) - core._minutes(start) for start, end in rows)
    return round(minutes / 60, 2)


def _rejected(detail: Any) -> HTTPException:
    return HTTPException(409, detail=detail)


# ── Bulk teacher replace ──────────────────────────────────────────────────────

def _problem(code: str, label: str, text: str) -> dict[str, str]:
    return {"code": code, "message": f"{label}: {text}"}


def _replace_one(
    db: Session,
    draft: AcademicScheduleDraft,
    block: Block,
    teacher: Teacher,
    cutover: date,
) -> tuple[list[dict[str, str]], int | None, int | None]:
    """Replaces the teacher of one block from `cutover` on; returns (problems, replaced id, created id)."""
    label = core._block_label(block)
    slot = core._slot_of(block)
    rows = db.query(Assignment).filter(Assignment.block_id == block.id).order_by(
        Assignment.effective_from, Assignment.id
    ).all()
    if any(row.effective_from == cutover for row in rows):
        return [_problem(
            "same_start_date", label,
            "ya hay un docente asignado que empieza ese mismo día. Elige una fecha posterior.",
        )], None, None
    previous_day = cutover - timedelta(days=1)
    prior = next((
        row for row in rows
        if row.effective_from <= previous_day and (row.effective_to is None or row.effective_to >= cutover)
    ), None)
    if prior is None:
        return [_problem(
            "no_current_teacher", label,
            "este bloque no tiene docente asignado en esa fecha, así que no hay a quién reemplazar.",
        )], None, None
    if prior.teacher_ci == teacher.ci:
        return [_problem(
            "same_teacher", label, f"{teacher.full_name} ya es el docente de este bloque en esa fecha."
        )], prior.id, None
    problems = []
    if not core._teacher_covers_slot(db, draft.academic_period, teacher.ci, slot):
        problems.append(_problem(
            "teacher_unavailable", label,
            f"{teacher.full_name} no tiene disponibilidad en ese horario. "
            "Deja este bloque sin marcar o carga su disponibilidad primero.",
        ))
    clash = core._find_teacher_clash(db, draft.id, slot, teacher.ci, cutover, prior.effective_to, {prior.id})
    if clash is not None:
        problems.append(_problem(
            "teacher_clash", label,
            f"{teacher.full_name} ya da {core._block_label(clash)} y se superpone con este bloque.",
        ))
    if core._block_taken(db, slot, cutover, prior.effective_to, {prior.id}):
        problems.append(_problem(
            "block_taken", label, "este bloque ya tiene otro cambio de docente programado después de esa fecha."
        ))
    if problems:
        return problems, prior.id, None
    # The new row inherits the end of the one it replaces, so undoing can restore that end exactly.
    created = Assignment(
        block_id=block.id, teacher_ci=teacher.ci, effective_from=cutover, effective_to=prior.effective_to
    )
    prior.effective_to = previous_day
    db.add(created)
    db.flush()
    return [], prior.id, created.id


def bulk_replace(
    db: Session,
    draft_id: int,
    request: ScheduleBulkReplaceRequest,
    before_commit: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    draft = _lock_editable_draft(db, draft_id)
    block_ids = sorted(set(request.block_ids))
    existing = _lock_blocks_and_assignments(db, draft.id, set(block_ids))
    teacher = db.query(Teacher).filter(Teacher.ci == request.to_teacher_ci).with_for_update().first()
    if teacher is None:
        raise HTTPException(404, detail="No se encontró el docente seleccionado.")
    blocks = {
        block.id: block for block in core._schedule_block_query(db).filter(Block.id.in_(existing)).all()
    }
    hours_before = _teacher_week_hours(db, draft.id, teacher.ci, request.effective_from)
    savepoint = db.begin_nested() if request.dry_run else None
    try:
        items = []
        for block_id in block_ids:
            if block_id not in blocks:
                items.append({
                    "block_id": block_id, "ok": False, "replaced_assignment_id": None,
                    "created_assignment_id": None,
                    "problems": [{"code": "block_not_found", "message": BLOCK_NOT_FOUND}],
                })
                continue
            problems, replaced_id, created_id = _replace_one(
                db, draft, blocks[block_id], teacher, request.effective_from
            )
            items.append({
                "block_id": block_id, "ok": not problems, "problems": problems,
                "replaced_assignment_id": replaced_id, "created_assignment_id": created_id,
            })
        body = {
            "items": items,
            "load": {
                "teacher_ci": teacher.ci,
                "hours_before": hours_before,
                "hours_after": _teacher_week_hours(db, draft.id, teacher.ci, request.effective_from),
                "threshold": WEEKLY_LOAD_THRESHOLD_HOURS,
            },
        }
        applied_ids = [(item["block_id"], item["created_assignment_id"]) for item in items if item["ok"]]
        if savepoint is not None or not all(item["ok"] for item in items):
            for item in items:
                item["created_assignment_id"] = None
            if savepoint is not None:
                savepoint.rollback()
                return body
            db.rollback()
            raise _rejected(body)
        if before_commit:
            before_commit({
                "teacher_ci": teacher.ci,
                "effective_from": request.effective_from.isoformat(),
                "block_ids": [block_id for block_id, _created in applied_ids],
                "created_assignment_ids": [created for _block, created in applied_ids],
            })
        db.commit()
        return body
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, detail="No se pudo reemplazar a los docentes. Prueba de nuevo.") from exc


def bulk_revert(
    db: Session,
    draft_id: int,
    created_assignment_ids: list[int],
    before_commit: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    """Undo of `bulk_replace`: deletes the created rows and gives the replaced rows back their previous end.

    The previous end is the end the created row inherited. Anything that changed the block's teachers
    after the replace (a corrected or newer assignment) makes the undo unsafe, so it is refused whole.
    """
    draft = _lock_editable_draft(db, draft_id)
    ids = sorted(set(created_assignment_ids), reverse=True)
    owned = {
        row.id: row.block_id for row in db.query(Assignment.id, Assignment.block_id).join(
            Block, Assignment.block_id == Block.id
        ).filter(Assignment.id.in_(ids), Block.draft_id == draft.id).all()
    }
    if len(owned) != len(ids):
        raise HTTPException(404, detail="No se encontró la asignación docente solicitada.")
    _lock_blocks_and_assignments(db, draft.id, set(owned.values()))
    blocks = {
        block.id: block for block in core._schedule_block_query(db).filter(
            Block.id.in_(set(owned.values()))
        ).all()
    }
    requested = set(ids)
    restored: list[int] = []
    try:
        for assignment_id in ids:
            created = db.query(Assignment).filter(Assignment.id == assignment_id).one()
            block = blocks[created.block_id]
            label = core._block_label(block)
            rows = db.query(Assignment).options(
                joinedload(Assignment.teacher)
            ).filter(Assignment.block_id == block.id).all()
            day_before = created.effective_from - timedelta(days=1)
            prior = next((row for row in rows if row.id != created.id and row.effective_to == day_before), None)
            newer = any(row.effective_from > created.effective_from and row.id not in requested for row in rows)
            edited = created.updated_at is not None and created.updated_at > created.created_at
            if prior is None or newer or edited:
                db.rollback()
                raise _rejected(
                    f"No se puede deshacer el cambio en {label}: el docente de ese bloque se modificó "
                    "después. Revisa el historial del bloque y corrígelo a mano."
                )
            restored_to = created.effective_to
            db.delete(created)
            db.flush()
            clash = core._find_teacher_clash(
                db, draft.id, core._slot_of(block), prior.teacher_ci,
                prior.effective_from, restored_to, {prior.id},
            )
            if clash is not None:
                db.rollback()
                raise _rejected(
                    f"No se puede deshacer el cambio en {label}: {prior.teacher.full_name} ya da "
                    f"{core._block_label(clash)} en ese horario. Resuelve ese choque primero."
                )
            prior.effective_to = restored_to
            db.flush()
            restored.append(prior.id)
        if before_commit:
            before_commit({
                "deleted_assignment_ids": sorted(ids), "restored_assignment_ids": sorted(restored),
            })
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, detail="No se pudo deshacer el reemplazo. Prueba de nuevo.") from exc
    return {"deleted_assignment_ids": sorted(ids), "restored_assignment_ids": sorted(restored)}


# ── Block batches ─────────────────────────────────────────────────────────────

def _item(kind: str, index: int) -> dict[str, Any]:
    return {
        "kind": kind, "index": index, "block_id": None, "assignment_id": None, "ok": True, "message": None,
    }


def _fail(item: dict[str, Any], message: str) -> None:
    item["ok"] = False
    item["message"] = message


def _refusal_message(label: str, exc: HTTPException) -> str:
    detail = exc.detail if isinstance(exc.detail, str) else "No se pudo guardar el bloque."
    return detail if isinstance(exc, core.BlockEditRefused) else f"{label}: {detail}"


def _payload_label(db: Session, values: dict[str, Any]) -> str:
    offering = db.get(SubjectOffering, values["offering_id"])
    group = db.get(AcademicGroup, values["group_id"])
    slot = core._slot_text(values["weekday"], values["start_time"], values["end_time"])
    if offering is None or group is None:
        return f"Bloque nuevo ({slot})"
    return f"{offering.subject.name} · {group.code} ({slot})"


def _batch_delete_assignments(
    db: Session, request: ScheduleBatchRequest, owned: dict[int, int], items: list[dict[str, Any]]
) -> None:
    seen: set[int] = set()
    for index, assignment_id in enumerate(request.delete_assignment_ids):
        item = _item("delete_assignment", index)
        items.append(item)
        if assignment_id in seen:
            _fail(item, "Esta asignación aparece más de una vez en el pedido.")
        elif assignment_id not in owned:
            _fail(item, ASSIGNMENT_NOT_FOUND)
        else:
            db.delete(db.get(Assignment, assignment_id))
            db.flush()
            item["block_id"] = owned[assignment_id]
            item["assignment_id"] = assignment_id
        seen.add(assignment_id)


def _batch_delete_blocks(
    db: Session, request: ScheduleBatchRequest, blocks: dict[int, Block], removed: set[int],
    items: list[dict[str, Any]],
) -> None:
    seen: set[int] = set()
    for index, block_id in enumerate(request.deletes):
        item = _item("delete", index)
        items.append(item)
        if block_id in seen:
            _fail(item, "Este bloque aparece más de una vez en el pedido.")
        elif block_id not in blocks:
            _fail(item, BLOCK_NOT_FOUND)
        elif db.query(Assignment.id).filter(Assignment.block_id == block_id).first():
            item["block_id"] = block_id
            _fail(item, (
                f"{core._block_label(blocks[block_id])}: tiene docentes asignados. "
                "Quita primero sus asignaciones para poder eliminarlo."
            ))
        else:
            db.expire(blocks[block_id], ["assignments"])
            db.delete(blocks[block_id])
            db.flush()
            item["block_id"] = block_id
            removed.add(block_id)
        seen.add(block_id)


def _batch_updates(
    db: Session, draft: AcademicScheduleDraft, request: ScheduleBatchRequest, blocks: dict[int, Block],
    removed: set[int], reference: date, items: list[dict[str, Any]],
) -> list[int]:
    """Applies the updates in id order; one that fails is retried after the others moved out of its way."""
    pending: list[tuple[dict[str, Any], Any]] = []
    seen: set[int] = set()
    by_index = {}
    for index, update in sorted(enumerate(request.updates), key=lambda pair: (pair[1].id, pair[0])):
        item = _item("update", index)
        by_index[index] = item
        if update.id in seen:
            _fail(item, "Este bloque aparece más de una vez en el pedido.")
        elif update.id in removed:
            _fail(item, "Este bloque se elimina en el mismo pedido.")
        elif update.id not in blocks:
            _fail(item, BLOCK_NOT_FOUND)
        else:
            item["block_id"] = update.id
            pending.append((item, update))
        seen.add(update.id)
    items.extend(by_index[index] for index in sorted(by_index))
    updated: list[int] = []
    while pending:
        failed: list[tuple[dict[str, Any], Any]] = []
        for item, update in pending:
            block = blocks[update.id]
            label = core._block_label(block)
            try:
                core.prepare_schedule_block_save(db, draft, update.payload.model_dump(), block, reference)
            except HTTPException as exc:
                _fail(item, _refusal_message(label, exc))
                failed.append((item, update))
            else:
                item["ok"], item["message"] = True, None
                updated.append(update.id)
        if not failed or len(failed) == len(pending):
            break
        pending = failed
    return updated


def _batch_creates(
    db: Session, draft: AcademicScheduleDraft, request: ScheduleBatchRequest,
    teachers: dict[str, Teacher], reference: date, items: list[dict[str, Any]],
) -> None:
    for index, create in enumerate(request.creates):
        item = _item("create", index)
        items.append(item)
        values = create.payload.model_dump()
        label = _payload_label(db, values)
        teacher = None
        if create.teacher_ci is not None:
            teacher = teachers.get(create.teacher_ci)
            if teacher is None:
                _fail(item, f"{label}: no encontramos al docente seleccionado.")
                continue
        try:
            block = core.prepare_schedule_block_save(db, draft, values, None, reference)
        except HTTPException as exc:
            _fail(item, _refusal_message(label, exc))
            continue
        item["block_id"] = block.id
        if teacher is None:
            continue
        starts = create.effective_from or reference
        slot = core._slot_of(block)
        reason = None
        if not core._teacher_covers_slot(db, draft.academic_period, teacher.ci, slot):
            reason = f"{teacher.full_name} no tiene disponibilidad en ese horario."
        else:
            clash = core._find_teacher_clash(db, draft.id, slot, teacher.ci, starts, None, set())
            if clash is not None:
                reason = f"{teacher.full_name} ya da {core._block_label(clash)} en ese horario."
        if reason is not None:
            item["message"] = f"Se creó {label}, pero sin docente: {reason}"
            continue
        assignment = Assignment(block_id=block.id, teacher_ci=teacher.ci, effective_from=starts)
        db.add(assignment)
        db.flush()
        item["assignment_id"] = assignment.id


def batch_blocks(
    db: Session,
    draft_id: int,
    request: ScheduleBatchRequest,
    before_commit: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    """Assignment removals, block deletes, updates (id order) and creates (request order), all or nothing."""
    draft = _lock_editable_draft(db, draft_id)
    reference = request.reference_date or bolivia_today()
    owned = {
        row.id: row.block_id for row in db.query(Assignment.id, Assignment.block_id).join(
            Block, Assignment.block_id == Block.id
        ).filter(Assignment.id.in_(request.delete_assignment_ids), Block.draft_id == draft.id).all()
    }
    wanted = {update.id for update in request.updates} | set(request.deletes) | set(owned.values())
    existing = _lock_blocks_and_assignments(db, draft.id, wanted)
    teacher_cis = sorted({create.teacher_ci for create in request.creates if create.teacher_ci})
    teachers = {
        teacher.ci: teacher for teacher in db.query(Teacher).filter(
            Teacher.ci.in_(teacher_cis)
        ).order_by(Teacher.ci).with_for_update().all()
    }
    blocks = {
        block.id: block for block in core._schedule_block_query(db).filter(Block.id.in_(existing)).all()
    }
    savepoint = db.begin_nested() if request.dry_run else None
    removed: set[int] = set()
    assignment_items: list[dict[str, Any]] = []
    delete_items: list[dict[str, Any]] = []
    update_items: list[dict[str, Any]] = []
    create_items: list[dict[str, Any]] = []
    try:
        _batch_delete_assignments(db, request, owned, assignment_items)
        _batch_delete_blocks(db, request, blocks, removed, delete_items)
        updated = _batch_updates(db, draft, request, blocks, removed, reference, update_items)
        _batch_creates(db, draft, request, teachers, reference, create_items)
        items = assignment_items + create_items + update_items + delete_items
        touched = sorted({*updated, *(item["block_id"] for item in create_items if item["block_id"])})
        summary = {
            "created_blocks": sum(1 for item in create_items if item["block_id"]),
            "updated_block_ids": sorted(updated),
            "deleted_block_ids": sorted(removed),
            "deleted_assignment_ids": [i["assignment_id"] for i in assignment_items if i["ok"]],
            "created_assignment_ids": [i["assignment_id"] for i in create_items if i["assignment_id"]],
        }
        if savepoint is not None or not all(item["ok"] for item in items):
            for item in create_items:
                item["block_id"] = None
                item["assignment_id"] = None
            body = {"items": items, "blocks": []}
            if savepoint is not None:
                savepoint.rollback()
                return body
            db.rollback()
            raise _rejected(body)
        if before_commit:
            before_commit(summary)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, detail="No se pudieron guardar los cambios del horario. Prueba de nuevo.") from exc
    saved = core._schedule_block_query(db).filter(Block.id.in_(touched)).order_by(Block.id).all()
    return {"items": items, "blocks": saved}
