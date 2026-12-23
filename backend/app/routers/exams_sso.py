"""Hand logged-in staff over to the exam system with a short-lived signed ticket."""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User
from app.services import exams_sso_service
from app.services.activity_logger import log_activity
from app.utils.auth import get_current_user

router = APIRouter(prefix="/api/integrations/exams", tags=["integrations"])

STAFF_ROLES = ("admin", "docente")


@router.post("/handoff")
def staff_handoff(
    request: Request,
    hints: Optional[exams_sso_service.ContinuityHints] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if current_user.role not in STAFF_ROLES:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="No tienes acceso al sistema de exámenes.")
    result = exams_sso_service.staff_handoff(current_user, hints)
    log_activity(
        db, action="exams_sso_handoff", category="integrations",
        description="Ingreso al sistema de exámenes desde UPDS Cobija", user=current_user, request=request,
    )
    db.commit()
    return result
