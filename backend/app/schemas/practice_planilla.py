from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field, model_validator
from datetime import date, datetime
from typing import Literal, Optional
from decimal import Decimal

from app.schemas.planilla import ExcludedDaySchema, validate_optional_period


class PracticePlanillaGenerateRequest(BaseModel):
    """Request body to trigger practice planilla generation."""

    month: int
    year: int
    payment_overrides: dict[str, Decimal | float] = Field(default_factory=dict)
    # Why each manual adjustment was made, by the same key; kept in the audit trail of the generation.
    payment_override_reasons: dict[str, str] = Field(default_factory=dict)
    start_date: date | None = None
    end_date: date | None = None
    discount_mode: Literal["attendance", "full"] = "attendance"
    excluded_days: list[ExcludedDaySchema] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_period(self) -> "PracticePlanillaGenerateRequest":
        validate_optional_period(self.start_date, self.end_date)
        return self


class PracticePlanillaGenerateResponse(BaseModel):
    """Response after triggering practice planilla generation."""

    planilla_id: int
    month: int
    year: int
    file_path: Optional[str] = None
    total_teachers: int
    total_hours: int
    total_payment: Decimal
    warnings: list[str] = Field(default_factory=list)
    discount_mode: Literal["attendance", "full"] = "attendance"


class PracticePlanillaOutputResponse(BaseModel):
    """History list item for a generated practice planilla."""

    id: int
    month: int
    year: int
    generated_at: datetime
    file_path: Optional[str] = None
    total_teachers: int
    total_hours: int
    total_payment: Optional[Decimal]
    status: str
    discount_mode: Literal["attendance", "full"] = "attendance"
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    payment_overrides_json: Optional[dict[str, float]] = None
    excluded_days_json: Optional[list[dict]] = None
    data_status: Literal["available", "legacy_unavailable"] = "available"
    unavailable_reason: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)
