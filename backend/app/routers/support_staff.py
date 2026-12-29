"""Staff API of the support tickets, categories and common answers."""
from __future__ import annotations

from typing import Literal, Optional

from fastapi import APIRouter, Depends, File, Form, Query, Request, Response, UploadFile
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User
from app.routers.reenrollment_admin import assignee_filter
from app.schemas.support import AnswerBody, AssigneeBody, CategoryBody, GroupResolveBody, NoteBody, StatusBody
from app.services import support_catalog, support_staff
from app.utils.auth import require_admin

router = APIRouter(prefix="/api/admin/support", tags=["support"])


@router.get("/tickets")
def list_tickets(
    status: Optional[Literal["nuevo", "en_atencion", "esperando", "resuelto"]] = None,
    category_id: Optional[int] = None,
    assignee: Optional[str] = Query(None, max_length=10),
    source: Optional[Literal["portal", "public"]] = None,
    search: Optional[str] = Query(None, max_length=100),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    db: Session = Depends(get_db), admin: User = Depends(require_admin),
):
    return support_staff.list_tickets(
        db, status=status, category_id=category_id, assignee=assignee_filter(assignee, admin), source=source,
        search=search, page=page, page_size=page_size)


@router.get("/new-count")
def new_count(db: Session = Depends(get_db), _: User = Depends(require_admin)):
    return {"count": support_staff.new_count(db)}


@router.get("/tickets/{ticket_id}")
def get_ticket(ticket_id: int, db: Session = Depends(get_db), _: User = Depends(require_admin)):
    return support_staff.detail(db, ticket_id)


@router.post("/tickets/resolve")
def resolve_group(payload: GroupResolveBody, request: Request, db: Session = Depends(get_db),
                  admin: User = Depends(require_admin)):
    shown = [(t.id, t.last_message_id) for t in payload.tickets]
    return support_staff.resolve_group(db, admin, payload.body, shown, request)


@router.post("/tickets/{ticket_id}/messages")
def answer(ticket_id: int, request: Request, body: str = Form(""), files: list[UploadFile] = File(default=[]),
           resolve: bool = Form(False), last_message_id: int = Form(0), db: Session = Depends(get_db),
           admin: User = Depends(require_admin)):
    support_staff.answer(db, ticket_id, admin, body, files, resolve, request, last_message_id)
    return support_staff.detail(db, ticket_id)


@router.post("/tickets/{ticket_id}/status")
def move(ticket_id: int, payload: StatusBody, request: Request, db: Session = Depends(get_db),
         admin: User = Depends(require_admin)):
    support_staff.move(db, ticket_id, admin, payload.status, request)
    return support_staff.detail(db, ticket_id)


@router.post("/tickets/{ticket_id}/notes")
def add_note(ticket_id: int, payload: NoteBody, request: Request, db: Session = Depends(get_db),
             admin: User = Depends(require_admin)):
    support_staff.add_note(db, ticket_id, admin, payload.message, request)
    return support_staff.detail(db, ticket_id)


@router.put("/tickets/{ticket_id}/assignee")
def assign(ticket_id: int, payload: AssigneeBody, request: Request, db: Session = Depends(get_db),
           admin: User = Depends(require_admin)):
    support_staff.assign(db, ticket_id, admin, payload.user_id, payload.expected(), request)
    return support_staff.detail(db, ticket_id)


@router.post("/tickets/{ticket_id}/confirm-identity")
def confirm_identity(ticket_id: int, request: Request, db: Session = Depends(get_db),
                     admin: User = Depends(require_admin)):
    support_staff.confirm_identity(db, ticket_id, admin, request)
    return support_staff.detail(db, ticket_id)


@router.post("/tickets/{ticket_id}/reset-access")
def reset_access(ticket_id: int, request: Request, db: Session = Depends(get_db),
                 admin: User = Depends(require_admin)):
    support_staff.reset_access(db, ticket_id, admin, request)
    return support_staff.detail(db, ticket_id)


@router.get("/attachments/{attachment_id}")
def attachment(attachment_id: int, db: Session = Depends(get_db), _: User = Depends(require_admin)):
    return support_staff.attachment(db, attachment_id)


# ── Categories and common answers ────────────────────────────────────────────

def _save_category(db, request, admin, category_id: Optional[int], payload: CategoryBody, action: str,
                   description: str) -> dict:
    category = support_catalog.save_category(db, category_id, payload.model_dump())
    support_staff.log(db, request, admin, action, description, {"category_id": category.id})
    db.commit()
    return support_catalog.category_payload(category)


@router.get("/categories")
def list_categories(db: Session = Depends(get_db), _: User = Depends(require_admin)):
    return support_catalog.list_categories(db)


@router.post("/categories", status_code=201)
def create_category(payload: CategoryBody, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_admin)):
    return _save_category(db, request, admin, None, payload, "create_support_category",
                          "Creó una categoría de soporte")


@router.put("/categories/{category_id}")
def update_category(category_id: int, payload: CategoryBody, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_admin)):
    return _save_category(db, request, admin, category_id, payload, "update_support_category",
                          "Editó una categoría de soporte")


def _save_answer(db, request, admin, answer_id: Optional[int], payload: AnswerBody, action: str,
                 description: str) -> dict:
    answer = support_catalog.save_answer(db, answer_id, payload.model_dump())
    support_staff.log(db, request, admin, action, description, {"answer_id": answer.id})
    db.commit()
    return support_catalog.answer_payload(answer)


@router.get("/answers")
def list_answers(db: Session = Depends(get_db), _: User = Depends(require_admin)):
    return support_catalog.list_answers(db)


@router.post("/answers", status_code=201)
def create_answer(payload: AnswerBody, request: Request, db: Session = Depends(get_db),
                  admin: User = Depends(require_admin)):
    return _save_answer(db, request, admin, None, payload, "create_support_answer",
                        "Creó una respuesta frecuente")


@router.put("/answers/{answer_id}")
def update_answer(answer_id: int, payload: AnswerBody, request: Request, db: Session = Depends(get_db),
                  admin: User = Depends(require_admin)):
    return _save_answer(db, request, admin, answer_id, payload, "update_support_answer",
                        "Editó una respuesta frecuente")


@router.delete("/answers/{answer_id}", status_code=204)
def delete_answer(answer_id: int, request: Request, db: Session = Depends(get_db),
                  admin: User = Depends(require_admin)):
    db.delete(support_catalog.find_answer(db, answer_id))
    support_staff.log(db, request, admin, "delete_support_answer", "Eliminó una respuesta frecuente",
                      {"answer_id": answer_id})
    db.commit()
    return Response(status_code=204)
