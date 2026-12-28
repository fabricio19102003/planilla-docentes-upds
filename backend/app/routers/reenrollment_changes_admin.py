"""Staff API of the changes after a completed re-enrollment (enrollment-changes C11, C13)."""
from __future__ import annotations

from typing import Literal, Optional

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User
from app.routers.reenrollment_admin import AssigneeChange, NoteCreate, assignee_filter
from app.services import reenrollment, reenrollment_changes
from app.services.activity_logger import log_activity
from app.utils.auth import require_admin

router = APIRouter(prefix="/api/admin/reenrollment/changes", tags=["reenrollment-changes"])


class Target(BaseModel):
    scope: Literal["main", "item"]
    item_id: Optional[int] = None
    group_id: int


class ChangeCreate(BaseModel):
    request_id: int
    kind: Literal["cambio_grupo", "retiro_materia"]
    target: Optional[Target] = None
    subject_codes: Optional[list[str]] = Field(default=None, max_length=30)
    reason: str = Field("", max_length=2000)  # validated by the service, so the refusal is a plain-text 422


class Completion(BaseModel):
    saads_done: bool = False  # Registro confirms the change was made in the old SAADS


class Rejection(BaseModel):
    reason: str = Field("", max_length=2000)


def _log(db: Session, request: Request, admin: User, action: str, description: str, change_id: int,
         **details) -> None:
    change = reenrollment_changes.get_change(db, change_id)
    log_activity(db, action=action, category="reenrollment", description=description, user=admin, request=request,
                 details={"change_id": change.id, "request_id": change.request_id, "kind": change.kind, **details})


@router.get("")
def list_changes(
    window_id: Optional[int] = None,
    status: Optional[Literal["pendiente", "realizado", "rechazado", "cancelado"]] = None,
    kind: Optional[Literal["cambio_grupo", "retiro_materia"]] = None,
    assignee: Optional[str] = Query(None, max_length=10),
    search: Optional[str] = Query(None, max_length=120),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """The changes of a window, oldest first; without ``status`` the cancelled ones are left out."""
    return reenrollment_changes.board(db, window_id=window_id, status=status, kind=kind,
                                      assignee=assignee_filter(assignee, admin), search=search, page=page,
                                      page_size=page_size)


@router.get("/pending-count")
def pending_count(window_id: Optional[int] = None, db: Session = Depends(get_db),
                  _admin: User = Depends(require_admin)):
    return {"count": reenrollment_changes.pending_count(db, window_id)}


@router.get("/options")
def change_options(request_id: int, db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    return reenrollment_changes.staff_options(db, request_id)


@router.get("/{change_id}")
def get_change(change_id: int, db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    return reenrollment_changes.detail(db, change_id)


@router.post("", status_code=201)
def create_change(payload: ChangeCreate, request: Request, db: Session = Depends(get_db),
                  admin: User = Depends(require_admin)):
    change = reenrollment_changes.create(
        db, reenrollment.get_request(db, payload.request_id).id, kind=payload.kind,
        reason=payload.reason, target=payload.target.model_dump() if payload.target else None,
        subject_codes=payload.subject_codes, staff=admin)
    _log(db, request, admin, "create_reenrollment_change", "Creó un cambio de una rematrícula", change.id)
    db.commit()
    return reenrollment_changes.staff_row(db, change.id)


@router.post("/{change_id}/complete")
def complete_change(change_id: int, payload: Completion, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_admin)):
    reenrollment_changes.complete(db, change_id, admin, payload.saads_done)
    _log(db, request, admin, "complete_reenrollment_change", "Realizó un cambio de una rematrícula", change_id)
    db.commit()
    return reenrollment_changes.detail(db, change_id)


@router.post("/{change_id}/reject")
def reject_change(change_id: int, payload: Rejection, request: Request, db: Session = Depends(get_db),
                  admin: User = Depends(require_admin)):
    change = reenrollment_changes.reject(db, change_id, admin, payload.reason)
    _log(db, request, admin, "reject_reenrollment_change", "Rechazó un cambio de una rematrícula", change_id,
         reason=change.resolution_reason)
    db.commit()
    return reenrollment_changes.detail(db, change_id)


@router.put("/{change_id}/assignee")
def change_assignee(change_id: int, payload: AssigneeChange, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_admin)):
    target = reenrollment_changes.set_assignee(db, change_id, admin, payload.user_id)
    _log(db, request, admin, "assign_reenrollment_change", "Cambió el responsable de un cambio de rematrícula",
         change_id, assignee_id=target.id if target else None)
    db.commit()
    return reenrollment_changes.detail(db, change_id)


@router.post("/{change_id}/notes", status_code=201)
def add_note(change_id: int, payload: NoteCreate, request: Request, db: Session = Depends(get_db),
             admin: User = Depends(require_admin)):
    note = reenrollment_changes.add_note(db, change_id, admin, payload.message)
    _log(db, request, admin, "note_reenrollment_change", "Agregó una nota interna a un cambio de rematrícula",
         change_id)
    db.commit()
    return note
