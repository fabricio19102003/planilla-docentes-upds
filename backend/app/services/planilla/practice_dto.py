"""Result and error types specific to the practice planilla."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

from app.services.planilla.dto import PayrollDataError


@dataclass
class PracticePlanillaResult:
    """Result returned by PracticePlanillaGenerator.generate()."""

    file_path: str
    month: int
    year: int
    total_teachers: int
    total_rows: int
    total_hours: int
    total_payment: float
    planilla_output_id: Optional[int]
    warnings: list[str] = field(default_factory=list)
    discount_mode: str = "attendance"


class PracticePlanillaCoverageError(PayrollDataError):
    """Raised when practice payroll would pay slots with no attendance logs."""

    def __init__(
        self,
        message: str,
        *,
        missing_count: int = 0,
        duplicate_count: int = 0,
        unexpected_count: int = 0,
        invalid_count: int = 0,
        sample: list[str] | None = None,
    ):
        self.missing_count = missing_count
        self.duplicate_count = duplicate_count
        self.unexpected_count = unexpected_count
        self.invalid_count = invalid_count
        super().__init__(message, code="practice_attendance_coverage", sample=sample)
