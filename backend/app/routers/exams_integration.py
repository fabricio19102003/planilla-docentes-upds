"""Server-to-server API of the exam system (UPDS Cobija S7). Authenticated by an HMAC signature, never by a session."""
from __future__ import annotations

import time
from datetime import datetime
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.services import exams_integration_service as service

PREFIX = "/api/integrations/exams/v1"


async def require_signature(request: Request) -> None:
    query = request.scope.get("query_string", b"").decode("latin-1")
    # Some servers put the query into raw_path: keep only the path, then add the query exactly as it was sent.
    raw_path = (request.scope.get("raw_path") or request.scope["path"].encode()).decode("latin-1").split("?", 1)[0]
    service.verify(
        method=request.method,
        path=f"{raw_path}?{query}" if query else raw_path,
        body=await request.body(),
        timestamp=request.headers.get("x-exams-timestamp"),
        received=request.headers.get("x-exams-signature"),
        now=time.time(),
    )


router = APIRouter(prefix=PREFIX, tags=["integrations"], dependencies=[Depends(require_signature)])


@router.get("/teachers/{ci}/courses")
def teacher_courses(ci: str, db: Session = Depends(get_db)):
    return service.courses(db, ci)


@router.get("/courses/{designation_id}/roster")
def course_roster(designation_id: int, section: Optional[str] = Query(None, max_length=20), db: Session = Depends(get_db)):
    students = service.roster(db, designation_id, section)
    if students is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=service.COURSE_NOT_FOUND)
    return students


@router.get("/users/status")
def user_status(ci: Optional[str] = Query(None, max_length=20), student_id: Optional[int] = Query(None), db: Session = Depends(get_db)):
    if (ci is None) == (student_id is None):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Indica ci o student_id, uno solo")
    active = service.staff_active(db, ci) if ci is not None else service.student_active(db, student_id)
    return {"active": active}


class Recipient(BaseModel):
    sipad_student_id: int


class ExamEvent(BaseModel):
    event_id: str = Field(min_length=1, max_length=100)
    type: Literal["exam_assigned", "exam_result"]
    exam_title: str = Field(min_length=1, max_length=200)
    subject: str = Field(min_length=1, max_length=200)
    starts_at: Optional[datetime] = None
    score: Optional[float] = None
    max_score: Optional[float] = None
    recipients: list[Recipient] = Field(max_length=service.MAX_RECIPIENTS)


@router.post("/events")
def exam_event(event: ExamEvent, db: Session = Depends(get_db)):
    return service.record_event(db, event)
