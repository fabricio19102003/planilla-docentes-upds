from __future__ import annotations

import logging
from datetime import date, datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile, status
from pydantic import BaseModel, ConfigDict, field_validator
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.database import get_db
from app.domain.teacher_types import TeacherType, normalize_teacher_type
from app.models.billing_publication import BillingPublication
from app.models.notification import Notification
from app.models.teacher import Teacher
from app.models.teacher_ci_alias import TeacherCiAlias
from app.models.user import User
from app.schemas.push import PublicKeyResponse, PushEndpointPayload, PushSubscriptionPayload
from app.services import app_settings_service, push_notifications
from app.services.academic_schedule_view_service import workload_classrooms
from app.services.activity_logger import log_activity
from app.services.designation_window import contract_end_dates, is_zero_hours_row, period_note
from app.services.exclusion_matching import exclusion_matches_designation
from app.services.teacher_workload_service import active_period_effective_date, effective_workloads
from app.services.teacher_photo_service import (
    apply_photo_metadata,
    clear_photo_metadata,
    delete_photo_file,
    save_upload_file,
)
from app.utils.auth import require_docente

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/portal", tags=["docente-portal"])

# Month name lookup
MONTH_NAMES = {
    1: "Enero", 2: "Febrero", 3: "Marzo", 4: "Abril",
    5: "Mayo", 6: "Junio", 7: "Julio", 8: "Agosto",
    9: "Septiembre", 10: "Octubre", 11: "Noviembre", 12: "Diciembre",
}


# ------------------------------------------------------------------
# Response schemas (inline — portal-specific)
# ------------------------------------------------------------------


class DesignationBilling(BaseModel):
    subject: str
    group: str
    hours: int
    semester: str
    gross_payment: float
    retention_rate: float
    retention_amount: float
    admin_adjustment: float
    net_payment: float
    payment: float  # Compatibility alias for net_payment; do not use for new calculations.
    has_admin_override: bool
    source_kind: Literal["legacy", "published"] = "legacy"
    source_id: int | None = None
    source_key: str | None = None
    designation_id: int | None = None
    publication_id: int | None = None
    published_block_id: int | None = None
    published_schedule_assignment_id: int | None = None
    activity_kind: Literal["theory", "practice"] = "theory"
    effective_from: str | None = None
    effective_to: str | None = None
    period_note: str | None = None


class ExcludedDayInfo(BaseModel):
    date: str
    reason: str | None = None


class BillingResponse(BaseModel):
    month: int
    year: int
    month_name: str
    planilla_type: str = "regular"
    published_at: datetime | None = None
    start_date: str | None = None
    end_date: str | None = None
    excluded_days: list[ExcludedDayInfo] = []
    total_hours: int
    rate_per_hour: float
    gross_payment: float
    retention_rate: float
    retention_amount: float
    admin_adjustment: float
    net_payment: float
    has_admin_override: bool
    # Compatibility aliases for existing API consumers.
    total_payment: float
    adjusted_payment: Optional[float] = None
    has_retention: bool = False
    final_payment: float
    designations: list[DesignationBilling]


class BillingHistoryItem(BaseModel):
    month: int
    year: int
    month_name: str
    planilla_type: str = "regular"
    published_at: datetime | None = None
    start_date: str | None = None
    end_date: str | None = None
    excluded_days: list[ExcludedDayInfo] = []
    data_status: Literal["available", "legacy_unavailable"] = "available"
    unavailable_reason: Optional[str] = None
    total_hours: Optional[int] = None
    rate_per_hour: Optional[float] = None
    gross_payment: Optional[float] = None
    retention_rate: Optional[float] = None
    retention_amount: Optional[float] = None
    admin_adjustment: Optional[float] = None
    net_payment: Optional[float] = None
    has_admin_override: bool = False
    # Compatibility aliases for existing API consumers.
    total_payment: Optional[float] = None
    adjusted_payment: Optional[float] = None
    has_retention: bool = False
    final_payment: Optional[float] = None
    designations: list[DesignationBilling] = []


class BillingUnavailableResponse(BaseModel):
    month: int
    year: int
    month_name: str
    planilla_type: str
    data_status: Literal["published_unavailable"] = "published_unavailable"
    unavailable_reason: str
    total_hours: None = None
    gross_payment: None = None
    net_payment: None = None


class CombinedBillingResponse(BaseModel):
    regular: Optional[BillingResponse | BillingUnavailableResponse] = None
    practice: Optional[BillingResponse | BillingUnavailableResponse] = None


_MONEY_QUANTUM = Decimal("0.01")


def _money(value: Any) -> Decimal:
    try:
        return Decimal(str(value if value is not None else 0)).quantize(
            _MONEY_QUANTUM,
            rounding=ROUND_HALF_UP,
        )
    except (InvalidOperation, TypeError, ValueError):
        return Decimal("0.00")


def _designation_billings_from_snapshot(
    items: list[dict[str, Any]],
    has_retention: bool,
    db: Session,
) -> list[DesignationBilling]:
    zero_ids = [
        item.get("designation_id")
        for item in items
        if is_zero_hours_row(item.get("base_hours"), item.get("payable_hours"))
    ]
    contract_ends = contract_end_dates(db, zero_ids)
    return [_designation_billing_from_snapshot(item, has_retention, contract_ends) for item in items]


def _designation_billing_from_snapshot(
    data: dict[str, Any],
    has_retention: bool,
    contract_ends: dict[int, Any] | None = None,
) -> DesignationBilling:
    financials = _snapshot_financials({**data, "has_retention": has_retention})
    return DesignationBilling(
        subject=str(data.get("subject", "")),
        group=str(data.get("group", data.get("group_code", ""))),
        hours=int(data.get("payable_hours", data.get("hours", 0)) or 0),
        semester=str(data.get("semester", "")),
        source_kind=data.get("source_kind", "legacy"),
        source_id=data.get("source_id", data.get("designation_id")),
        source_key=data.get("source_key"),
        designation_id=data.get("designation_id"),
        publication_id=data.get("publication_id"),
        published_block_id=data.get("published_block_id"),
        published_schedule_assignment_id=data.get("published_schedule_assignment_id"),
        activity_kind=data.get("activity_kind", "theory"),
        effective_from=data.get("effective_from"),
        effective_to=data.get("effective_to"),
        period_note=period_note(
            data.get("base_hours"),
            data.get("payable_hours"),
            data.get("effective_from"),
            (contract_ends or {}).get(data.get("designation_id")),
        ),
        **financials,
        payment=financials["net_payment"],
    )


def _snapshot_financials(teacher_data: dict[str, Any]) -> dict[str, Any]:
    retention = _money(teacher_data.get("retention_amount", 0))
    net = _money(
        teacher_data.get(
            "net_payment",
            teacher_data.get(
                "final_payment",
                teacher_data.get("total_payment", teacher_data.get("payment", 0)),
            ),
        )
    )
    gross = (
        _money(teacher_data["gross_payment"])
        if "gross_payment" in teacher_data
        else _money(net + retention)
    )
    rate_value = teacher_data.get("retention_rate")
    try:
        retention_rate = Decimal(str(rate_value)) if rate_value is not None else None
        if retention_rate is not None and not (retention_rate.is_finite() and 0 <= retention_rate <= 1):
            retention_rate = None
    except (InvalidOperation, TypeError, ValueError):
        retention_rate = None
    if retention > 0 and retention_rate is None:
        retention_rate = retention / gross if gross else Decimal("0")
    elif retention == 0 and retention_rate is None and teacher_data.get("has_retention") and gross > 0:
        retention_rate = Decimal("0.13")
        retention = _money(gross * retention_rate)
    retention_rate = retention_rate if retention_rate is not None else Decimal("0")
    adjustment = _money(teacher_data.get("admin_adjustment", net - (gross - retention)))
    has_override = bool(teacher_data.get("has_admin_override", adjustment != Decimal("0.00")))
    return {
        "gross_payment": gross,
        "retention_rate": retention_rate,
        "retention_amount": retention,
        "admin_adjustment": adjustment,
        "net_payment": net,
        "has_admin_override": has_override,
    }


class ProfileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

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
    avatar_url: Optional[str] = None
    docente_can_edit_profile: bool = False
    docente_can_edit_photo: bool = False
    designation_count: int = 0
    subject_count: int = 0
    group_count: int = 0
    # RC-IVA retention teachers sign a retention letter instead of invoicing.
    has_retention: bool = False

    @field_validator("external_permanent", mode="before")
    @classmethod
    def validate_teacher_type(cls, value):
        return normalize_teacher_type(value)


class ProfileUpdateRequest(BaseModel):
    email: Optional[str] = None
    phone: Optional[str] = None
    gender: Optional[str] = None
    external_permanent: Optional[TeacherType] = None
    academic_level: Optional[str] = None
    profession: Optional[str] = None
    specialty: Optional[str] = None
    bank: Optional[str] = None
    account_number: Optional[str] = None

    @field_validator("external_permanent", mode="before")
    @classmethod
    def validate_teacher_type(cls, value):
        return normalize_teacher_type(value)


def _clean_optional_text(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    cleaned = value.strip()
    return cleaned or None


class RetentionLetterRequest(BaseModel):
    titulo: str        # "Dr.", "Lic.", "Ing.", etc.
    matricula: str     # Professional license number
    mes_cobro: int     # Month (1-12)
    anio_cobro: int    # Year
    periodo: str       # e.g. "I/2026"


class ScheduleSlotResponse(BaseModel):
    dia: str
    hora_inicio: str
    hora_fin: str
    horas_academicas: int


class DesignationScheduleResponse(BaseModel):
    subject: str
    semester: str
    group_code: str
    weekly_hours: Optional[int] = None
    monthly_hours: Optional[int] = None
    source_kind: Literal["legacy", "published"] = "legacy"
    source_id: int
    source_key: str
    designation_id: Optional[int] = None
    publication_id: Optional[int] = None
    published_block_id: Optional[int] = None
    published_assignment_id: Optional[int] = None
    activity_kind: Literal["theory", "practice"] = "theory"
    effective_from: Optional[date] = None
    effective_to: Optional[date] = None
    classroom_code: Optional[str] = None
    classroom_name: Optional[str] = None
    schedule: list[ScheduleSlotResponse]


class MyScheduleResponse(BaseModel):
    teacher_name: str
    designation_count: int
    subject_count: int
    group_count: int
    total_weekly_hours: int
    designations: list[DesignationScheduleResponse]


class NotificationResponse(BaseModel):
    id: int
    title: str
    message: str
    notification_type: str
    is_read: bool
    reference_month: Optional[int] = None
    reference_year: Optional[int] = None
    url: Optional[str] = None
    created_at: datetime


class UnreadCountResponse(BaseModel):
    count: int


# ------------------------------------------------------------------
# Helpers
# ------------------------------------------------------------------


def _get_teacher_or_raise(current_user: User, db: Session) -> Teacher:
    if not current_user.teacher_ci:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tu cuenta no tiene un docente vinculado",
        )
    teacher = db.query(Teacher).filter(Teacher.ci == current_user.teacher_ci).first()
    if teacher is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Docente vinculado no encontrado",
        )
    return teacher


def _filter_excluded_days_for_teacher(
    excluded_days: list[Any],
    teacher_detail: dict[str, Any],
) -> list[ExcludedDayInfo]:
    teacher_designations = teacher_detail.get("designations", [])
    if not isinstance(teacher_designations, list):
        teacher_designations = []

    reasons_by_date: dict[str, list[str]] = {}
    for excluded in excluded_days:
        if not isinstance(excluded, dict):
            continue

        date_value = excluded.get("date")
        if date_value is None:
            continue

        applies = excluded.get("scope") == "global" or any(
            exclusion_matches_designation(
                excluded,
                semester=designation.get("semester"),
                subject=designation.get("subject"),
                group_code=designation.get("group") or designation.get("group_code"),
            )
            for designation in teacher_designations
            if isinstance(designation, dict)
        )
        if not applies:
            continue

        date_key = str(date_value)
        reason = excluded.get("reason")
        reason_text = str(reason).strip() if reason is not None else ""
        reasons = reasons_by_date.setdefault(date_key, [])
        if reason_text and reason_text not in reasons:
            reasons.append(reason_text)

    return [
        ExcludedDayInfo(date=date_key, reason="; ".join(reasons) if reasons else None)
        for date_key, reasons in reasons_by_date.items()
    ]


# ------------------------------------------------------------------
# Endpoints
# ------------------------------------------------------------------


def _teacher_ci_aliases(db: Session, teacher_ci: str) -> list[TeacherCiAlias]:
    return db.query(TeacherCiAlias).filter(TeacherCiAlias.teacher_ci == teacher_ci).all()


def _snapshot_teacher_entry(
    snapshot: dict,
    pub: BillingPublication,
    teacher_ci: str,
    aliases: list[TeacherCiAlias],
) -> Optional[dict]:
    """Find the teacher's row in an immutable snapshot, including rows stored under a previous CI.

    A previous CI only matches publications made before the correction, so a CI later
    assigned to another teacher never leaks that person's months.
    """
    entries = snapshot.get("teacher_details", [])
    current = next((t for t in entries if t.get("teacher_ci") == teacher_ci), None)
    if current is not None:
        return current
    published_at = pub.published_at or pub.created_at
    for alias in aliases:
        if published_at is not None and published_at > alias.changed_at:
            continue
        previous = next((t for t in entries if t.get("teacher_ci") == alias.previous_ci), None)
        if previous is not None:
            return previous
    return None


def _build_billing_response_from_publication(
    pub: BillingPublication,
    teacher_ci: str,
    month: int,
    year: int,
    db: Session,
    aliases: Optional[list[TeacherCiAlias]] = None,
) -> Optional[BillingResponse]:
    """Build a BillingResponse from a published BillingPublication for a specific teacher.

    Returns None if the teacher has no data in this publication's snapshot.
    Publications without snapshots are never reconstructed from mutable live data.
    """
    snapshot = pub.billing_snapshot
    ptype = pub.planilla_type or "regular"

    if snapshot:
        teacher_data = _snapshot_teacher_entry(snapshot, pub, teacher_ci, aliases or [])
        if teacher_data:
            designations = _designation_billings_from_snapshot(
                teacher_data.get("designations", []), bool(teacher_data.get("has_retention", False)), db,
            )
            excluded_days = snapshot.get("excluded_days_json")
            snap_has_retention = teacher_data.get("has_retention", False)
            financials = _snapshot_financials(teacher_data)
            total_hours = int(teacher_data.get("total_hours", 0) or 0)
            fallback_rate = (
                financials["gross_payment"] / total_hours
                if total_hours
                else Decimal("0")
            )
            return BillingResponse(
                month=month,
                year=year,
                month_name=MONTH_NAMES.get(month, str(month)),
                planilla_type=ptype,
                published_at=pub.published_at,
                start_date=snapshot.get("start_date"),
                end_date=snapshot.get("end_date"),
                excluded_days=_filter_excluded_days_for_teacher(
                    excluded_days if isinstance(excluded_days, list) else [],
                    teacher_data,
                ),
                total_hours=total_hours,
                rate_per_hour=_money(snapshot.get("rate_per_hour", fallback_rate)),
                **financials,
                total_payment=financials["gross_payment"],
                adjusted_payment=(
                    financials["net_payment"] if financials["has_admin_override"] else None
                ),
                has_retention=snap_has_retention,
                final_payment=financials["net_payment"],
                designations=designations,
            )
        # Teacher not in snapshot — they have no data in this publication
        return None

    # Legacy publications cannot be reconstructed safely from current settings/designations.
    return None


@router.get("/billing/current", response_model=CombinedBillingResponse)
def get_current_billing(
    current_user: User = Depends(require_docente),
    db: Session = Depends(get_db),
) -> CombinedBillingResponse:
    """Get current month billing summary for the authenticated docente.

    Returns regular and/or practice billing for the current month.
    Returns 404 if no billing has been published for this month at all.
    """
    teacher = _get_teacher_or_raise(current_user, db)
    now = datetime.now()

    # Fetch all published publications for current month (regular + practice)
    publications = (
        db.query(BillingPublication)
        .filter(
            BillingPublication.month == now.month,
            BillingPublication.year == now.year,
            BillingPublication.status == "published",
        )
        .all()
    )
    if not publications:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La facturación de este mes aún no ha sido publicada",
        )

    regular_billing: Optional[BillingResponse | BillingUnavailableResponse] = None
    practice_billing: Optional[BillingResponse | BillingUnavailableResponse] = None

    for pub in publications:
        ptype = pub.planilla_type or "regular"
        if pub.billing_snapshot is None:
            billing: BillingResponse | BillingUnavailableResponse | None = BillingUnavailableResponse(
                month=now.month,
                year=now.year,
                month_name=MONTH_NAMES.get(now.month, str(now.month)),
                planilla_type=ptype,
                unavailable_reason=(
                    "La facturación está publicada, pero sus horas y montos no están disponibles "
                    "porque esta publicación no conserva el detalle conciliado."
                ),
            )
        else:
            billing = _build_billing_response_from_publication(
                pub, teacher.ci, now.month, now.year, db, aliases=_teacher_ci_aliases(db, teacher.ci)
            )
        if billing is None:
            continue
        if ptype == "practice":
            practice_billing = billing
        else:
            regular_billing = billing

    if regular_billing is None and practice_billing is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="La facturación de este mes aún no ha sido publicada",
        )

    return CombinedBillingResponse(regular=regular_billing, practice=practice_billing)


@router.get("/billing/history", response_model=list[BillingHistoryItem])
def get_billing_history(
    current_user: User = Depends(require_docente),
    db: Session = Depends(get_db),
) -> list[BillingHistoryItem]:
    """Get billing history for the authenticated docente.

    Returns all published billing entries (regular and practice), sorted newest first.
    Each item includes a planilla_type field to distinguish entry type in the UI.
    """
    teacher = _get_teacher_or_raise(current_user, db)

    # Discover periods directly from published BillingPublications (not attendance).
    # This ensures docentes without biometric data still see their published months.
    # Returns both regular and practice publications — sorted newest first.
    published_publications = (
        db.query(BillingPublication)
        .filter(BillingPublication.status == "published")
        .order_by(BillingPublication.year.desc(), BillingPublication.month.desc())
        .all()
    )

    aliases = _teacher_ci_aliases(db, teacher.ci)
    history: list[BillingHistoryItem] = []
    for pub in published_publications:
        ptype = pub.planilla_type or "regular"

        # Read from snapshot if available — prevents retroactive recalculation
        snapshot = pub.billing_snapshot
        if snapshot:
            teacher_data = _snapshot_teacher_entry(snapshot, pub, teacher.ci, aliases)
            if teacher_data:
                designations = _designation_billings_from_snapshot(
                    teacher_data.get("designations", []), bool(teacher_data.get("has_retention", False)), db,
                )
                excluded_days = snapshot.get("excluded_days_json")
                financials = _snapshot_financials(teacher_data)
                total_hours = int(teacher_data.get("total_hours", 0) or 0)
                fallback_rate = (
                    financials["gross_payment"] / total_hours
                    if total_hours
                    else Decimal("0")
                )
                history.append(
                    BillingHistoryItem(
                        month=pub.month,
                        year=pub.year,
                        month_name=MONTH_NAMES.get(pub.month, str(pub.month)),
                        planilla_type=ptype,
                        published_at=pub.published_at,
                        start_date=snapshot.get("start_date"),
                        end_date=snapshot.get("end_date"),
                        excluded_days=_filter_excluded_days_for_teacher(
                            excluded_days if isinstance(excluded_days, list) else [],
                            teacher_data,
                        ),
                        data_status="available",
                        total_hours=total_hours,
                        rate_per_hour=_money(snapshot.get("rate_per_hour", fallback_rate)),
                        **financials,
                        total_payment=financials["gross_payment"],
                        adjusted_payment=(
                            financials["net_payment"] if financials["has_admin_override"] else None
                        ),
                        has_retention=bool(teacher_data.get("has_retention", False)),
                        final_payment=financials["net_payment"],
                        designations=designations,
                    )
                )
                continue
            # Teacher not in snapshot — skip this publication entry for this teacher
            continue

        # Never infer personal history membership from current designations.
        continue

    return history


@router.get("/profile", response_model=ProfileResponse)
def get_docente_profile(
    current_user: User = Depends(require_docente),
    db: Session = Depends(get_db),
) -> ProfileResponse:
    """Get authenticated docente's own teacher profile with designation count."""
    teacher = _get_teacher_or_raise(current_user, db)

    academic_period = app_settings_service.get_active_academic_period(db)
    workloads = effective_workloads(
        db,
        academic_period=academic_period,
        target_date=active_period_effective_date(academic_period),
        teacher_ci=teacher.ci,
    )
    subject_count = len({item.subject.strip().casefold() for item in workloads if item.subject.strip()})
    group_count = len(workloads)

    return ProfileResponse(
        ci=teacher.ci,
        full_name=teacher.full_name,
        email=teacher.email,
        phone=teacher.phone,
        gender=teacher.gender,
        external_permanent=teacher.external_permanent,
        academic_level=teacher.academic_level,
        profession=teacher.profession,
        specialty=teacher.specialty,
        bank=teacher.bank,
        account_number=teacher.account_number,
        avatar_url=teacher.avatar_url,
        docente_can_edit_profile=app_settings_service.get_docente_can_edit_profile(db),
        docente_can_edit_photo=app_settings_service.get_docente_can_edit_photo(db),
        designation_count=group_count,
        subject_count=subject_count,
        group_count=group_count,
        has_retention=(teacher.invoice_retention or "").strip().upper() == "RETENCION",
    )


@router.put("/profile")
def update_profile(
    payload: ProfileUpdateRequest,
    request: Request,
    current_user: User = Depends(require_docente),
    db: Session = Depends(get_db),
) -> dict:
    """Update docente's personal information."""
    if not app_settings_service.get_docente_can_edit_profile(db):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="La edición del perfil docente está deshabilitada por administración",
        )

    teacher = _get_teacher_or_raise(current_user, db)

    updated_fields = []
    update_data = payload.model_dump(exclude_unset=True)
    if "email" in update_data:
        teacher.email = _clean_optional_text(payload.email)
        current_user.email = teacher.email
        updated_fields.append("email")
    if "phone" in update_data:
        teacher.phone = _clean_optional_text(payload.phone)
        updated_fields.append("phone")
    if "gender" in update_data:
        teacher.gender = _clean_optional_text(payload.gender)
        updated_fields.append("gender")
    if "external_permanent" in update_data:
        teacher.external_permanent = _clean_optional_text(payload.external_permanent)
        updated_fields.append("external_permanent")
    if "academic_level" in update_data:
        teacher.academic_level = _clean_optional_text(payload.academic_level)
        updated_fields.append("academic_level")
    if "profession" in update_data:
        teacher.profession = _clean_optional_text(payload.profession)
        updated_fields.append("profession")
    if "specialty" in update_data:
        teacher.specialty = _clean_optional_text(payload.specialty)
        updated_fields.append("specialty")
    if "bank" in update_data:
        teacher.bank = _clean_optional_text(payload.bank)
        updated_fields.append("bank")
    if "account_number" in update_data:
        teacher.account_number = _clean_optional_text(payload.account_number)
        updated_fields.append("account_number")

    log_activity(
        db,
        "update_profile",
        "profile",
        f"Perfil actualizado por docente: {teacher.full_name}",
        user=current_user,
        details={"updated_fields": updated_fields},
        request=request,
    )

    db.commit()
    db.refresh(teacher)

    return {
        "success": True,
        "message": "Perfil actualizado correctamente",
    }


@router.put("/profile/photo", response_model=ProfileResponse)
def upload_own_profile_photo(
    request: Request,
    file: UploadFile = File(...),
    current_user: User = Depends(require_docente),
    db: Session = Depends(get_db),
) -> ProfileResponse:
    """Upload or replace the authenticated docente's own profile photo."""
    if not app_settings_service.get_docente_can_edit_photo(db):
        file.file.close()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="La edición de foto de perfil docente está deshabilitada por administración",
        )

    new_filename: str | None = None
    old_filename: str | None = None
    try:
        teacher = _get_teacher_or_raise(current_user, db)
        new_filename, content_type = save_upload_file(file)
        old_filename = apply_photo_metadata(teacher, new_filename, content_type)

        log_activity(
            db,
            "upload_own_profile_photo",
            "profile",
            f"Foto de perfil actualizada por docente: {teacher.full_name}",
            user=current_user,
            details={"teacher_ci": teacher.ci, "content_type": content_type},
            request=request,
        )

        db.commit()
        db.refresh(teacher)
        delete_photo_file(old_filename)
        return get_docente_profile(current_user=current_user, db=db)
    except HTTPException:
        delete_photo_file(new_filename)
        raise
    except Exception as exc:
        db.rollback()
        delete_photo_file(new_filename)
        logger.exception("Failed to upload own docente profile photo for %s: %s", teacher.ci, exc)
        raise HTTPException(status_code=500, detail="No se pudo actualizar la foto de perfil") from exc
    finally:
        file.file.close()


@router.delete("/profile/photo", response_model=ProfileResponse)
def delete_own_profile_photo(
    request: Request,
    current_user: User = Depends(require_docente),
    db: Session = Depends(get_db),
) -> ProfileResponse:
    """Remove the authenticated docente's own profile photo."""
    if not app_settings_service.get_docente_can_edit_photo(db):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="La edición de foto de perfil docente está deshabilitada por administración",
        )

    teacher = _get_teacher_or_raise(current_user, db)
    old_filename: str | None = None
    try:
        old_filename = clear_photo_metadata(teacher)
        log_activity(
            db,
            "delete_own_profile_photo",
            "profile",
            f"Foto de perfil eliminada por docente: {teacher.full_name}",
            user=current_user,
            details={"teacher_ci": teacher.ci},
            request=request,
        )

        db.commit()
        db.refresh(teacher)
        delete_photo_file(old_filename)
        return get_docente_profile(current_user=current_user, db=db)
    except HTTPException:
        raise
    except Exception as exc:
        db.rollback()
        logger.exception("Failed to delete own docente profile photo for %s: %s", teacher.ci, exc)
        raise HTTPException(status_code=500, detail="No se pudo eliminar la foto de perfil") from exc


@router.post("/retention-letter")
def generate_retention_letter_endpoint(
    request: Request,
    payload: RetentionLetterRequest,
    current_user: User = Depends(require_docente),
    db: Session = Depends(get_db),
):
    """Generate a retention letter PDF for the authenticated docente."""
    from fastapi.responses import FileResponse

    from app.services.retention_letter_pdf import generate_retention_letter

    teacher = _get_teacher_or_raise(current_user, db)

    publications = (
        db.query(BillingPublication)
        .filter(
            BillingPublication.month == payload.mes_cobro,
            BillingPublication.year == payload.anio_cobro,
            BillingPublication.status == "published",
        )
        .all()
    )
    if not publications:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="No existe facturación publicada e inmutable para el período solicitado.",
        )
    materias: set[str] = set()
    for publication in publications:
        snapshot = publication.billing_snapshot
        if not isinstance(snapshot, dict):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="La publicación no conserva evidencia inmutable para generar la carta.",
            )
        teacher_detail = next((
            item for item in snapshot.get("teacher_details", [])
            if isinstance(item, dict) and item.get("teacher_ci") == teacher.ci
        ), None)
        if teacher_detail:
            materias.update(
                str(item.get("subject", "")).strip()
                for item in teacher_detail.get("designations", [])
                if isinstance(item, dict) and str(item.get("subject", "")).strip()
            )
    if not materias:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="La publicación no contiene carga pagada para este docente.",
        )

    pdf_path = generate_retention_letter(
        teacher_name=teacher.full_name,
        teacher_ci=teacher.ci,
        titulo=payload.titulo,
        matricula=payload.matricula,
        materias=sorted(materias),
        mes_cobro=payload.mes_cobro,
        anio_cobro=payload.anio_cobro,
        periodo=payload.periodo,
    )

    log_activity(
        db,
        "generate_retention_letter",
        "profile",
        f"Carta de retención generada: {MONTH_NAMES.get(payload.mes_cobro)} {payload.anio_cobro}",
        user=current_user,
        details={"mes": payload.mes_cobro, "anio": payload.anio_cobro, "periodo": payload.periodo},
        request=request,
    )
    db.commit()

    safe_name = teacher.full_name.replace(' ', '_')
    return FileResponse(
        path=pdf_path,
        filename=f"Carta_Retencion_{safe_name}_{payload.mes_cobro}_{payload.anio_cobro}.pdf",
        media_type="application/pdf",
    )


@router.get("/schedule/pdf")
def export_schedule_pdf(
    request: Request,
    current_user: User = Depends(require_docente),
    db: Session = Depends(get_db),
):
    """Generate and return a PDF of the docente's weekly schedule."""
    from app.services.schedule_pdf import generate_schedule_pdf, schedule_download_filename

    teacher = _get_teacher_or_raise(current_user, db)
    academic_period = app_settings_service.get_active_academic_period(db)
    workloads = effective_workloads(
        db,
        academic_period=academic_period,
        target_date=active_period_effective_date(academic_period),
        teacher_ci=teacher.ci,
    )

    pdf = generate_schedule_pdf(teacher, workloads)

    log_activity(
        db,
        "export_schedule",
        "profile",
        f"Horario exportado en PDF: {teacher.full_name}",
        user=current_user,
        details={"teacher_ci": teacher.ci, "source_count": len(workloads)},
        request=request,
    )
    db.commit()

    return Response(
        content=pdf,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{schedule_download_filename(teacher.full_name)}"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/schedule", response_model=MyScheduleResponse)
def get_my_schedule(
    current_user: User = Depends(require_docente),
    db: Session = Depends(get_db),
) -> MyScheduleResponse:
    """Get the authenticated docente's weekly schedule with all designations."""
    teacher = _get_teacher_or_raise(current_user, db)

    DAY_ORDER: dict[str, int] = {
        "lunes": 0, "martes": 1, "miércoles": 2, "miercoles": 2,
        "jueves": 3, "viernes": 4, "sábado": 5, "sabado": 5,
    }

    academic_period = app_settings_service.get_active_academic_period(db)
    workloads = effective_workloads(
        db,
        academic_period=academic_period,
        target_date=active_period_effective_date(academic_period),
        teacher_ci=teacher.ci,
    )

    rooms = workload_classrooms(db, workloads)
    result: list[DesignationScheduleResponse] = []
    for workload in workloads:
        classroom_code, classroom_name = rooms.get(workload.source_key, (None, None))
        slots = workload.schedule_json
        sorted_slots = sorted(
            slots,
            key=lambda s: (DAY_ORDER.get(s.get("dia", "").lower(), 99), s.get("hora_inicio", "")),
        )
        result.append(
            DesignationScheduleResponse(
                subject=workload.subject,
                semester=workload.semester,
                group_code=workload.group_code,
                weekly_hours=workload.weekly_hours,
                monthly_hours=workload.monthly_hours,
                source_kind=workload.source_kind,
                source_id=workload.source_id,
                source_key=workload.source_key,
                designation_id=workload.designation_id,
                publication_id=workload.publication_id,
                published_block_id=workload.published_block_id,
                published_assignment_id=workload.published_assignment_id,
                activity_kind=workload.activity_kind,
                effective_from=workload.effective_from,
                effective_to=workload.effective_to,
                classroom_code=classroom_code,
                classroom_name=classroom_name,
                schedule=[
                    ScheduleSlotResponse(
                        dia=s.get("dia", ""),
                        hora_inicio=s.get("hora_inicio", ""),
                        hora_fin=s.get("hora_fin", ""),
                        horas_academicas=int(s.get("horas_academicas", 0)),
                    )
                    for s in sorted_slots
                ],
            )
        )

    total_weekly_hours = sum(item.weekly_hours for item in workloads)
    subject_count = len({item.subject.strip().casefold() for item in workloads if item.subject.strip()})
    group_count = len(result)

    return MyScheduleResponse(
        teacher_name=teacher.full_name,
        designation_count=group_count,
        subject_count=subject_count,
        group_count=group_count,
        total_weekly_hours=total_weekly_hours,
        designations=result,
    )


# ------------------------------------------------------------------
# Notification endpoints
# ------------------------------------------------------------------


@router.get("/notifications", response_model=list[NotificationResponse])
def get_notifications(
    current_user: User = Depends(require_docente),
    db: Session = Depends(get_db),
) -> list[NotificationResponse]:
    """Get the 20 most recent notifications for the authenticated docente."""
    notifications = (
        db.query(Notification)
        .filter(Notification.user_id == current_user.id)
        .order_by(Notification.created_at.desc())
        .limit(20)
        .all()
    )
    return [
        NotificationResponse(
            id=n.id,
            title=n.title,
            message=n.message,
            notification_type=n.notification_type,
            is_read=n.is_read,
            reference_month=n.reference_month,
            reference_year=n.reference_year,
            url=n.url,
            created_at=n.created_at,
        )
        for n in notifications
    ]


@router.get("/notifications/unread-count", response_model=UnreadCountResponse)
def get_unread_count(
    current_user: User = Depends(require_docente),
    db: Session = Depends(get_db),
) -> UnreadCountResponse:
    """Get the count of unread notifications for the authenticated docente."""
    count = (
        db.query(func.count(Notification.id))
        .filter(Notification.user_id == current_user.id, Notification.is_read == False)  # noqa: E712
        .scalar()
        or 0
    )
    return UnreadCountResponse(count=int(count))


@router.post("/notifications/{notification_id}/read")
def mark_notification_read(
    notification_id: int,
    current_user: User = Depends(require_docente),
    db: Session = Depends(get_db),
) -> dict:
    """Mark a specific notification as read."""
    notification = (
        db.query(Notification)
        .filter(
            Notification.id == notification_id,
            Notification.user_id == current_user.id,
        )
        .first()
    )
    if notification is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Notificación no encontrada",
        )
    notification.is_read = True
    db.commit()
    return {"success": True}


@router.post("/notifications/read-all")
def mark_all_notifications_read(
    current_user: User = Depends(require_docente),
    db: Session = Depends(get_db),
) -> dict:
    """Mark all notifications as read for the authenticated docente."""
    db.query(Notification).filter(
        Notification.user_id == current_user.id,
        Notification.is_read == False,  # noqa: E712
    ).update({"is_read": True})
    db.commit()
    return {"success": True}


# ------------------------------------------------------------------
# Web Push subscriptions (one per browser; the same browser may hold a student one too)
# ------------------------------------------------------------------


@router.get("/push/public-key", response_model=PublicKeyResponse)
def get_push_public_key(current_user: User = Depends(require_docente)) -> PublicKeyResponse:
    """The VAPID public key the browser subscribes with; null while push is not configured."""
    return PublicKeyResponse(public_key=push_notifications.public_key())


@router.post("/push/subscriptions", status_code=status.HTTP_204_NO_CONTENT)
def subscribe_push(
    payload: PushSubscriptionPayload,
    current_user: User = Depends(require_docente),
    db: Session = Depends(get_db),
) -> Response:
    push_notifications.upsert_subscription(
        db, audience=push_notifications.TEACHER, owner_id=current_user.id, endpoint=payload.endpoint,
        p256dh=payload.keys.p256dh, auth=payload.keys.auth,
    )
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/push/subscriptions", status_code=status.HTTP_204_NO_CONTENT)
def unsubscribe_push(
    payload: PushEndpointPayload,
    current_user: User = Depends(require_docente),
    db: Session = Depends(get_db),
) -> Response:
    push_notifications.remove_subscription(
        db, audience=push_notifications.TEACHER, owner_id=current_user.id, endpoint=payload.endpoint)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
