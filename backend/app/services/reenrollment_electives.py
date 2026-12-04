"""The subject the admin fixes for each elective slot of a re-enrollment window (reenrollment-launch-readiness S8)."""
from __future__ import annotations

from typing import Any, Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session, joinedload

from app.models.academic_management import AcademicSubject
from app.models.academic_records import CurriculumPlan, CurriculumSubject
from app.models.student_portal import ReenrollmentWindow, ReenrollmentWindowElective


def elective_slots(db: Session) -> list[CurriculumSubject]:
    """Elective slots of the active plans, in plan and curriculum order."""
    return (
        db.query(CurriculumSubject).join(CurriculumPlan, CurriculumPlan.id == CurriculumSubject.plan_id)
        .filter(CurriculumSubject.is_elective.is_(True), CurriculumPlan.active.is_(True))
        .order_by(CurriculumSubject.plan_id, CurriculumSubject.semester, CurriculumSubject.position,
                  CurriculumSubject.id)
        .all()
    )


def assigned_subjects(db: Session, window_id: int) -> dict[int, AcademicSubject]:
    """Slot id -> the subject fixed for it in the window."""
    rows = (
        db.query(ReenrollmentWindowElective).options(joinedload(ReenrollmentWindowElective.subject))
        .filter(ReenrollmentWindowElective.window_id == window_id).all()
    )
    return {row.curriculum_subject_id: row.subject for row in rows}


def _subject_payload(subject: Optional[AcademicSubject]) -> Optional[dict[str, Any]]:
    return None if subject is None else {"id": subject.id, "code": subject.code, "name": subject.name}


def list_for_window(db: Session, window: ReenrollmentWindow) -> list[dict[str, Any]]:
    assigned = assigned_subjects(db, window.id)
    return [
        {"slot_id": slot.id, "plan_id": slot.plan_id, "name": slot.slot_name, "semester": slot.semester,
         "subject": _subject_payload(assigned.get(slot.id))}
        for slot in elective_slots(db)
    ]


def unassigned(db: Session, window: ReenrollmentWindow) -> list[dict[str, Any]]:
    assigned = assigned_subjects(db, window.id)
    return [
        {"slot_id": slot.id, "name": slot.slot_name, "semester": slot.semester}
        for slot in elective_slots(db) if slot.id not in assigned
    ]


def assign(db: Session, window: ReenrollmentWindow, slot_id: int,
           subject_id: Optional[int]) -> tuple[CurriculumSubject, Optional[AcademicSubject]]:
    """Fix (or, with no subject, clear) the subject of one elective slot. Flushes, never commits."""
    slot = db.get(CurriculumSubject, slot_id)
    if slot is None:
        raise HTTPException(status_code=404, detail="Espacio de electiva no encontrado")
    if not slot.is_elective:
        raise HTTPException(status_code=422, detail=f"{slot.slot_name} no es una electiva")
    subject = None
    if subject_id is not None:
        subject = db.get(AcademicSubject, subject_id)
        if subject is None:
            raise HTTPException(status_code=404, detail="Materia no encontrada")
        taken_by = (
            db.query(CurriculumSubject)
            .join(ReenrollmentWindowElective, ReenrollmentWindowElective.curriculum_subject_id == CurriculumSubject.id)
            .filter(ReenrollmentWindowElective.window_id == window.id,
                    ReenrollmentWindowElective.subject_id == subject.id,
                    CurriculumSubject.plan_id == slot.plan_id, CurriculumSubject.id != slot.id)
            .first()
        )
        if taken_by is not None:
            raise HTTPException(
                status_code=422,
                detail=f"La materia {subject.code} ya está asignada a {taken_by.slot_name} en esta ventana",
            )
    row = (
        db.query(ReenrollmentWindowElective)
        .filter_by(window_id=window.id, curriculum_subject_id=slot.id).one_or_none()
    )
    if subject is None:
        if row is not None:
            db.delete(row)
    elif row is None:
        db.add(ReenrollmentWindowElective(window_id=window.id, curriculum_subject_id=slot.id, subject_id=subject.id))
    else:
        row.subject_id = subject.id
    db.flush()
    return slot, subject
