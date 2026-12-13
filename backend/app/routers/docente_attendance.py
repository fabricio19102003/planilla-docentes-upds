from __future__ import annotations

from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User
from app.routers.docente_portal import _get_teacher_or_raise
from app.services.docente_attendance import DocenteAttendanceResponse, build_my_attendance
from app.utils.auth import require_docente

router = APIRouter(prefix="/api/portal", tags=["docente-portal"])


@router.get("/attendance", response_model=DocenteAttendanceResponse)
def get_my_attendance(
    month: Optional[int] = Query(default=None, ge=1, le=12),
    year: Optional[int] = Query(default=None, ge=2020, le=2100),
    current_user: User = Depends(require_docente),
    db: Session = Depends(get_db),
) -> DocenteAttendanceResponse:
    """Own theory and practice attendance for one billing month (corte 21 → 20).

    Scoped to ``current_user.teacher_ci``; no teacher parameter exists. Without
    ``month``/``year`` it returns the latest month that has data.
    """
    if (month is None) != (year is None):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="month y year deben enviarse juntos, o ambos deben omitirse",
        )
    teacher = _get_teacher_or_raise(current_user, db)
    return build_my_attendance(db, teacher.ci, month, year, today=date.today())
