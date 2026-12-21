from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field, field_validator
from datetime import datetime
from typing import Any, Literal, Optional, TYPE_CHECKING

from app.domain.teacher_types import TeacherType, normalize_teacher_type

if TYPE_CHECKING:
    from app.schemas.designation import DesignationResponse


class TeacherBase(BaseModel):
    ci: str
    full_name: str
    email: Optional[str] = None
    phone: Optional[str] = None
    gender: Optional[str] = None
    external_permanent: Optional[TeacherType] = None
    academic_level: Optional[str] = None
    profession: Optional[str] = None
    specialty: Optional[str] = None
    bank: Optional[str] = None
    account_number: Optional[str] = None
    nit: Optional[str] = None
    sap_code: Optional[str] = None
    invoice_retention: Optional[str] = None

    @field_validator("external_permanent", mode="before")
    @classmethod
    def validate_teacher_type(cls, value):
        return normalize_teacher_type(value)


class TeacherCreate(TeacherBase):
    pass


class TeacherUpdate(BaseModel):
    ci: Optional[str] = None  # Changing CI cascades to designations, attendance, users
    full_name: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    gender: Optional[str] = None
    external_permanent: Optional[TeacherType] = None
    academic_level: Optional[str] = None
    profession: Optional[str] = None
    specialty: Optional[str] = None
    bank: Optional[str] = None
    account_number: Optional[str] = None
    nit: Optional[str] = None
    sap_code: Optional[str] = None
    invoice_retention: Optional[str] = None

    @field_validator("external_permanent", mode="before")
    @classmethod
    def validate_teacher_type(cls, value):
        return normalize_teacher_type(value)


class TeacherResponse(TeacherBase):
    avatar_url: Optional[str] = None
    is_active: bool = True
    created_at: datetime
    updated_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class TeacherWithDesignations(TeacherResponse):
    designations: list[DesignationResponse] = Field(default_factory=list)

    model_config = ConfigDict(from_attributes=True)


class TeacherAttendanceSummary(BaseModel):
    total_records: int = 0
    attended: int = 0
    late: int = 0
    absent: int = 0
    no_exit: int = 0
    total_academic_hours: int = 0


class TeacherWorkloadResponse(BaseModel):
    source_kind: Literal["legacy", "published"]
    source_id: int
    source_key: str
    designation_id: int | None = None
    publication_id: int | None = None
    published_block_id: int | None = None
    published_assignment_id: int | None = None
    activity_kind: str
    subject: str
    semester: str
    group_code: str
    schedule_json: list[dict[str, Any]] = Field(default_factory=list)
    monthly_hours: int | None = None
    weekly_hours: int
    effective_from: str | None = None
    effective_to: str | None = None


class PaginatedTeachersResponse(BaseModel):
    items: list[TeacherResponse] = Field(default_factory=list)
    total: int
    page: int
    per_page: int


class TeacherDesignationSummary(BaseModel):
    """Designations of the active period that already ended, which the current workload leaves out."""

    academic_period: str
    finalized: int = 0


class TeacherContractsSummary(BaseModel):
    count: int = 0
    latest_period: Optional[str] = None


class TeacherRecentPayment(BaseModel):
    month: int
    year: int
    planilla_type: Literal["regular", "practice"]
    published_at: Optional[datetime] = None
    total_hours: int = 0
    gross_payment: float = 0
    net_payment: float = 0


class TeacherDetailResponse(TeacherResponse):
    designations: list[TeacherWorkloadResponse] = Field(default_factory=list)
    designation_summary: Optional[TeacherDesignationSummary] = None
    contracts_summary: Optional[TeacherContractsSummary] = None
    attendance_summary: TeacherAttendanceSummary = Field(default_factory=TeacherAttendanceSummary)

    model_config = ConfigDict(from_attributes=True)


class TeacherProfileFieldCoverage(BaseModel):
    creates: int = 0
    fills: int = 0
    noops: int = 0
    conflicts: int = 0
    missing: int = 0


class TeacherProfileIdentityCoverage(BaseModel):
    matched: int = 0
    missing: int = 0
    duplicates: int = 0
    conflicts: int = 0


class TeacherProfileImportPreviewResponse(BaseModel):
    digest: str
    parsed_format: str
    academic_period: str
    scope: str
    policy: str
    total_rows: int
    rows_with_fills: int
    can_apply: bool
    identity: TeacherProfileIdentityCoverage
    fields: dict[str, TeacherProfileFieldCoverage]
    warnings: list[str] = Field(default_factory=list)
    errors: list[str] = Field(default_factory=list)


class TeacherProfileImportApplyResponse(TeacherProfileImportPreviewResponse):
    applied: bool = True
