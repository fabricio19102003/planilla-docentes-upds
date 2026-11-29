from __future__ import annotations

from datetime import date, datetime, time
from typing import Literal

from pydantic import BaseModel, Field, model_validator


class DesignationChangeRequest(BaseModel):
    """Hand a legacy designation (or every active one of a teacher) to another teacher from a date."""

    academic_period: str | None = Field(default=None, max_length=20)
    effective_from: date
    incoming_teacher_ci: str = Field(min_length=1, max_length=20)
    scope: Literal["designation", "teacher"] = "designation"
    designation_id: int | None = None
    outgoing_teacher_ci: str | None = Field(default=None, max_length=20)
    reason: Literal["renuncia", "licencia", "reasignacion", "otro"]
    note: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def _scope_identifier(self) -> "DesignationChangeRequest":
        self.note = (self.note or "").strip() or None
        if self.reason == "otro" and self.note is None:
            raise ValueError("note es obligatorio cuando el motivo es 'otro'")
        if self.scope == "designation" and self.designation_id is None:
            raise ValueError("designation_id es obligatorio para cambiar una designación")
        if self.scope == "teacher" and not self.outgoing_teacher_ci:
            raise ValueError("outgoing_teacher_ci es obligatorio para cambiar todas las designaciones de un docente")
        return self


class DesignationChangeItem(BaseModel):
    designation_id: int
    subject: str
    semester: str
    group_code: str
    designation_type: str
    outgoing_teacher_ci: str
    incoming_teacher_ci: str
    outgoing_until: date
    incoming_from: date
    incoming_until: date | None


class DesignationChangeBlocker(BaseModel):
    code: str
    message: str
    designation_id: int | None = None
    dates: list[date] = Field(default_factory=list)


class DesignationChangeWarning(BaseModel):
    code: str
    message: str
    designation_id: int | None = None


class DesignationChangePublishedBlock(BaseModel):
    """A published block whose current assignment is cut by the change."""

    published_assignment_id: int
    publication_id: int
    designation_id: int
    weekday: str
    start_time: time
    end_time: time
    subject: str
    group_code: str
    semester: str
    classroom_code: str | None
    activity_type: str


class DesignationChangeIncomingLoad(BaseModel):
    hours_before: int
    hours_after: int
    threshold: int


class DesignationChangeRegeneration(BaseModel):
    planilla: Literal["regular", "practice"]
    month: int
    year: int
    status: str


class DesignationChangeTeacherImpact(BaseModel):
    teacher_ci: str
    teacher_name: str
    activity: Literal["theory", "practice"]
    hours_before: int
    hours_after: int
    amount_before: float
    amount_after: float


class DesignationChangeImpact(BaseModel):
    month: int
    year: int
    teachers: list[DesignationChangeTeacherImpact]


class DesignationChangePreview(BaseModel):
    can_apply: bool
    items: list[DesignationChangeItem]
    blockers: list[DesignationChangeBlocker]
    warnings: list[DesignationChangeWarning]
    published_blocks: list[DesignationChangePublishedBlock]
    incoming_load: DesignationChangeIncomingLoad
    regenerate: list[DesignationChangeRegeneration]
    impact: DesignationChangeImpact


class DesignationChangeResult(BaseModel):
    change_id: int
    ended_designation_ids: list[int]
    created_designation_ids: list[int]
    reassigned_assignment_ids: list[int]
    regenerate: list[DesignationChangeRegeneration]
    impact: DesignationChangeImpact


class PublicationPayrollSimulationRequest(BaseModel):
    effective_from: date
    month: int = Field(ge=1, le=12)
    year: int = Field(ge=2000, le=2100)


class PublicationPayrollSimulation(BaseModel):
    draft_id: int
    effective_from: date
    month: int
    year: int
    teachers: list[DesignationChangeTeacherImpact]
    total_before: float
    total_after: float


class TeacherDesignationSummary(BaseModel):
    id: int
    teacher_ci: str
    subject: str
    semester: str
    group_code: str
    designation_type: str
    monthly_hours: int | None
    weekly_hours: int | None
    schedule_raw: str | None
    contract_start_date: date | None
    contract_end_date: date | None


class TeacherChangeHistoryItem(BaseModel):
    id: int
    created_at: datetime
    created_by_name: str | None
    academic_period: str
    effective_from: date
    outgoing_teacher_ci: str
    outgoing_teacher_name: str
    incoming_teacher_ci: str
    incoming_teacher_name: str
    scope: Literal["designation", "teacher"]
    reason: Literal["renuncia", "licencia", "reasignacion", "otro"]
    note: str | None
    designation_count: int
    block_count: int
    status: Literal["applied", "reverted"]
    reverted_at: datetime | None
    can_undo: bool
    undo_blocked_reason: str | None
    # Filled only by the undo response: generated payrolls the undone change had affected.
    regenerate: list[DesignationChangeRegeneration] = []
