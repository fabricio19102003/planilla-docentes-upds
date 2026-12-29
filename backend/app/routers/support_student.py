"""Tickets of the student portal."""
from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.student_portal import StudentAccount
from app.services import student_i18n, support_catalog, support_student
from app.utils.student_auth import require_student

router = APIRouter(prefix="/api/student-portal/support", tags=["student-support"])


@router.get("/categories")
def categories(request: Request, db: Session = Depends(get_db), _: StudentAccount = Depends(require_student)):
    return support_catalog.student_categories(db, student_i18n.language_from(request))


@router.get("/tickets")
def list_tickets(request: Request, db: Session = Depends(get_db),
                 account: StudentAccount = Depends(require_student)):
    return support_student.list_tickets(db, account, student_i18n.language_from(request))


@router.post("/tickets", status_code=201)
def open_ticket(request: Request, category_id: int = Form(...), subject: str = Form(""), body: str = Form(""),
                files: list[UploadFile] = File(default=[]), db: Session = Depends(get_db),
                account: StudentAccount = Depends(require_student)):
    ticket_id = support_student.open_ticket(db, account, category_id, subject, body, files)
    return support_student.detail(db, account, ticket_id, student_i18n.language_from(request))


@router.get("/tickets/{ticket_id}")
def get_ticket(ticket_id: int, request: Request, db: Session = Depends(get_db),
               account: StudentAccount = Depends(require_student)):
    return support_student.detail(db, account, ticket_id, student_i18n.language_from(request))


@router.post("/tickets/{ticket_id}/messages")
def reply(ticket_id: int, request: Request, body: str = Form(""), files: list[UploadFile] = File(default=[]),
          db: Session = Depends(get_db), account: StudentAccount = Depends(require_student)):
    support_student.reply(db, account, ticket_id, body, files)
    return support_student.detail(db, account, ticket_id, student_i18n.language_from(request))


@router.post("/tickets/{ticket_id}/read")
def mark_read(ticket_id: int, db: Session = Depends(get_db), account: StudentAccount = Depends(require_student)):
    support_student.mark_read(db, account, ticket_id)
    return {"count": support_student.unread_count(db, account)}


@router.get("/unread-count")
def unread_count(db: Session = Depends(get_db), account: StudentAccount = Depends(require_student)):
    return {"count": support_student.unread_count(db, account)}


@router.get("/attachments/{attachment_id}")
def attachment(attachment_id: int, db: Session = Depends(get_db),
               account: StudentAccount = Depends(require_student)):
    return support_student.attachment(db, account, attachment_id)
