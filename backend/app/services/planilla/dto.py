"""Data transfer objects and the blocking payroll error of the theory planilla."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, time
from typing import Optional

from app.services.planilla.constants import RATE_PER_HOUR

# ---------------------------------------------------------------------------
# Data Transfer Objects
# ---------------------------------------------------------------------------


@dataclass
class MonthBlock:
    """Describes one block of day columns in the Excel.

    When the payroll period fits within a single calendar month (legacy
    behavior), there is ONE block covering days 1..days_in_month with
    ``active_start=1`` and ``active_end=days_in_month``.

    When the cutoff crosses months (e.g. Mar 21 → Apr 20), there are TWO
    blocks — one per calendar month — and ``active_start``/``active_end``
    mark the sub-range that holds real attendance data. Days OUTSIDE that
    range are rendered grayed out to signal "outside cutoff period".
    """

    month: int
    year: int
    month_name: str
    days_in_month: int     # total calendar days in this month
    col_start: int         # Excel column index (1-based) for day 1 of this block
    active_start: int      # first day (1-based) within the cutoff window
    active_end: int        # last day (1-based) within the cutoff window


@dataclass
class PlanillaRow:
    """One row in the planilla = one teacher × one subject × one group."""

    # Identity
    teacher_ci: str
    designation_id: int
    teacher_name: str
    email: Optional[str]
    phone: Optional[str]
    subject: str
    semester: str
    group_code: str
    teacher_type: Optional[str]        # Externo/Permanente/Titular
    gender: Optional[str]
    sap_code: Optional[str]
    invoice_retention: Optional[str]
    account_number: Optional[str]
    academic_level: Optional[str]
    profession: Optional[str]
    specialty: Optional[str]
    bank: Optional[str]
    nit: Optional[str] = None

    # Daily hours: {date: academic_hours} — keyed by full date to support
    # cross-month attendance windows (e.g. Mar 21 → Apr 20).
    daily_hours: dict[date, int] = field(default_factory=dict)

    # Status per day: {date: status_string} — for background coloring
    daily_status: dict[date, str] = field(default_factory=dict)

    # Model C payment fields
    base_monthly_hours: int = 0        # From designation.monthly_hours (assigned load)
    absent_hours: int = 0              # Hours deducted for ABSENT slots
    payable_hours: int = 0             # base_monthly_hours - absent_hours (effective pay)

    # Legacy totals (kept for backward compat and Excel day-column sums)
    total_hours: int = 0               # payable_hours — used for payment calculation
    total_theory_hours: int = 0        # base_monthly_hours shown in summary
    total_practice_internal_hours: int = 0   # absent_hours shown as deductions
    total_practice_external_hours: int = 0   # attended hours (informational)

    # Payment
    rate_per_hour: float = RATE_PER_HOUR
    calculated_payment: float = 0.0

    # RC-IVA 13% retention
    has_retention: bool = False           # True if teacher has invoice_retention = "RETENCION"
    retention_rate: float = 0.0           # 0.13 if has_retention, else 0.0
    retention_amount: float = 0.0         # calculated_payment * retention_rate
    final_payment: float = 0.0           # calculated_payment - retention_amount

    # Observations
    observations: list[str] = field(default_factory=list)
    late_count: int = 0
    absent_count: int = 0
    has_biometric: bool = True         # False = no biometric records at all → full pay
    source_kind: str = "legacy"
    source_id: int | None = None
    source_key: str | None = None
    published_schedule_assignment_id: int | None = None
    publication_id: int | None = None
    published_block_id: int | None = None
    activity_kind: str = "theory"
    effective_from: date | None = None
    effective_to: date | None = None


@dataclass
class DetailRow:
    """One granular class-slot row for the Detalle sheet."""

    ci: str
    teacher_name: str
    date: date
    day_letter: str
    subject: str
    group_code: str
    semester: str
    scheduled_start: str
    scheduled_end: str
    academic_hours: int
    status: str
    observation: Optional[str]


@dataclass
class PlanillaResult:
    """Result returned by PlanillaGenerator.generate()."""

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


@dataclass(frozen=True)
class ScheduledSlot:
    slot_date: date
    scheduled_start: time
    scheduled_end: time
    academic_hours: int


@dataclass(frozen=True)
class EffectiveDesignationRange:
    requested_start: date
    requested_end: date
    start: date | None
    end: date | None
    is_explicit: bool

    @property
    def is_contract_limited(self) -> bool:
        return self.start != self.requested_start or self.end != self.requested_end


class PayrollDataError(ValueError):
    """Blocking payroll validation error with an actionable API payload."""

    def __init__(
        self,
        message: str,
        *,
        code: str = "invalid_payroll_data",
        sample: list[str] | None = None,
    ):
        self.code = code
        self.sample = sample or []
        super().__init__(message)

    def as_detail(self) -> dict[str, object]:
        return {"message": str(self), "code": self.code, "sample": self.sample}
