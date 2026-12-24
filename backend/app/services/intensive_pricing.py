"""Cost of an intensive course and how many paid enrollments open it (enrollment-order S7, S8)."""
from __future__ import annotations

from decimal import ROUND_CEILING, Decimal

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models.intensive_courses import IntensiveCourseSettings

SETTINGS_ID = 1
NOT_CONFIGURED = "Configura las tarifas de cursos intensivos antes de abrir un curso"


def get_settings(db: Session) -> IntensiveCourseSettings:
    """The single settings row; the migration creates it, databases built from the models get it on first read."""
    settings = db.get(IntensiveCourseSettings, SETTINGS_ID)
    if settings is None:
        settings = IntensiveCourseSettings(id=SETTINGS_ID)
        db.add(settings)
        db.flush()
    return settings


def is_configured(settings: IntensiveCourseSettings) -> bool:
    return settings.theory_hourly_rate is not None and settings.practice_hourly_rate is not None


def require_configured(settings: IntensiveCourseSettings) -> None:
    if not is_configured(settings):
        raise HTTPException(status_code=409, detail=NOT_CONFIGURED)


def teacher_pay(settings: IntensiveCourseSettings, theory_hours: int, practice_hours: int) -> Decimal:
    require_configured(settings)
    return (theory_hours * Decimal(str(settings.theory_hourly_rate))
            + practice_hours * Decimal(str(settings.practice_hourly_rate)))


def required_enrolled(pay: Decimal, price: Decimal) -> int:
    """Paid enrollments whose price covers the teacher's pay, without any margin."""
    return int((Decimal(pay) / Decimal(price)).to_integral_value(rounding=ROUND_CEILING))
