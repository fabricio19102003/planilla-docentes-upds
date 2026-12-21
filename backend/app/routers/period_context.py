"""Router: the periods the staff screens start from (billing month, academic periods that exist)."""
from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User
from app.services import app_settings_service, period_context_service
from app.utils.auth import require_admin

router = APIRouter(prefix="/api", tags=["periods"])


@router.get("/periods")
def period_context(_: User = Depends(require_admin), db: Session = Depends(get_db)) -> dict:
    billing = period_context_service.latest_billing_period(db, period_context_service.latest_attendance_period(db))
    return {
        "billing": {"month": billing.month, "year": billing.year} if billing is not None else None,
        "academic": {
            "active": app_settings_service.get_active_academic_period(db),
            "periods": period_context_service.academic_periods(db),
        },
    }
