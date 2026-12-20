"""Router: Practice Planilla

Endpoints for generating, viewing, and downloading the practice-teacher
(docentes asistenciales) payroll.  Separate from the regular planilla
router because practice teachers have their own rate, attendance source,
and output table.
"""
from __future__ import annotations

import json
import logging
from datetime import date
from decimal import Decimal
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.practice_planilla import PracticePlanillaOutput
from app.models.teacher import Teacher
from app.models.user import User
from app.schemas.practice_planilla import (
    PracticePlanillaGenerateRequest,
    PracticePlanillaGenerateResponse,
    PracticePlanillaOutputResponse,
)
from app.services import app_settings_service
from app.services.designation_window import contract_end_dates, is_zero_hours_row, period_note
from app.services.practice_planilla_generator import (
    PracticePlanillaCoverageError,
    PracticePlanillaGenerator,
)
from app.services.planilla_generator import PayrollDataError
from app.services.activity_logger import log_activity
from app.services.payment_overrides import (
    PaymentOverrideError,
    audit_override_details,
    normalize_payment_overrides,
    require_override_reasons,
)
from app.services.monetary_snapshot import (
    SnapshotReconciliationError,
    calculation_snapshot_rows,
    require_reconciled_snapshot,
)
from app.services.teacher_workload_service import active_period_effective_date, effective_workloads
from app.utils.auth import require_admin

MONTH_NAMES = {
    1: "Enero", 2: "Febrero", 3: "Marzo", 4: "Abril",
    5: "Mayo", 6: "Junio", 7: "Julio", 8: "Agosto",
    9: "Septiembre", 10: "Octubre", 11: "Noviembre", 12: "Diciembre",
}

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/practice-planilla", tags=["practice-planilla"])


def _output_dir() -> Path:
    path = Path(__file__).resolve().parents[2] / "data" / "output"
    path.mkdir(parents=True, exist_ok=True)
    return path


# ------------------------------------------------------------------
# POST /api/practice-planilla/generate
# ------------------------------------------------------------------

@router.post("/generate", response_model=PracticePlanillaGenerateResponse)
def generate_practice_planilla(
    payload: PracticePlanillaGenerateRequest,
    request: Request,
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> PracticePlanillaGenerateResponse:
    """Generate the practice-teacher planilla for a given month/year."""
    try:
        logger.info(
            "Generating practice planilla for %02d/%d", payload.month, payload.year
        )
        adjustments = normalize_payment_overrides(payload.payment_overrides)
        reasons = require_override_reasons(adjustments, payload.payment_override_reasons)
        generator = PracticePlanillaGenerator(output_dir=str(_output_dir()))
        result = generator.generate(
            db=db,
            month=payload.month,
            year=payload.year,
            payment_overrides=payload.payment_overrides,
            start_date=payload.start_date,
            end_date=payload.end_date,
            discount_mode=payload.discount_mode,
            excluded_days=payload.excluded_days,
        )

        log_activity(
            db,
            "generate_practice_planilla",
            "practice-planilla",
            f"Planilla prácticas generada: {MONTH_NAMES.get(payload.month, str(payload.month))} {payload.year}",
            user=current_user,
            details={
                "month": payload.month,
                "year": payload.year,
                "total_teachers": result.total_teachers,
                "total_hours": result.total_hours,
                "total_payment": float(result.total_payment),
                "discount_mode": payload.discount_mode,
                **({"payment_overrides": audit_override_details(adjustments, reasons)} if adjustments else {}),
            },
            request=request,
        )

        db.commit()

        if result.planilla_output_id is None:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="No se pudo registrar la planilla de prácticas generada",
            )

        return PracticePlanillaGenerateResponse(
            planilla_id=result.planilla_output_id,
            month=result.month,
            year=result.year,
            file_path=result.file_path,
            total_teachers=result.total_teachers,
            total_hours=result.total_hours,
            total_payment=result.total_payment,
            warnings=result.warnings,
            discount_mode=result.discount_mode,
        )
    except HTTPException:
        db.rollback()
        raise
    except PracticePlanillaCoverageError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=exc.as_detail(),
        ) from exc
    except PayrollDataError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=exc.as_detail(),
        ) from exc
    except PaymentOverrideError as exc:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=exc.as_detail()) from exc
    except Exception as exc:
        db.rollback()
        logger.exception("Practice planilla generation failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="No se pudo generar la planilla de prácticas",
        ) from exc


# ------------------------------------------------------------------
# GET /api/practice-planilla/history
# ------------------------------------------------------------------

@router.get("/history", response_model=list[PracticePlanillaOutputResponse])
def practice_planilla_history(
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> list[PracticePlanillaOutputResponse]:
    """List all generated practice planillas, ordered by most recent first."""
    try:
        rows = (
            db.query(PracticePlanillaOutput)
            .order_by(PracticePlanillaOutput.generated_at.desc())
            .all()
        )
        result = []
        for row in rows:
            item = PracticePlanillaOutputResponse.model_validate(row).model_dump()
            try:
                require_reconciled_snapshot(row.calculation_snapshot, row.total_payment)
                item["total_payment"] = Decimal(row.calculation_snapshot["total"])
            except SnapshotReconciliationError as exc:
                item.update(total_payment=None, data_status="legacy_unavailable", unavailable_reason=exc.code)
            result.append(PracticePlanillaOutputResponse(**item))
        return result
    except Exception as exc:
        logger.exception("Failed to load practice planilla history: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="No se pudo obtener el historial de planillas de prácticas",
        ) from exc


# ------------------------------------------------------------------
# GET /api/practice-planilla/designation-options
# ------------------------------------------------------------------

@router.get("/designation-options")
def get_practice_designation_options(
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Return active-period designation values for practice planilla filters."""
    try:
        from app.services import app_settings_service as _settings

        active_period = _settings.get_active_academic_period(db)

        workloads = effective_workloads(
            db,
            academic_period=active_period,
            target_date=active_period_effective_date(active_period),
            activity_kind="practice",
        )
        subject_rows = sorted({
            (item.subject, item.group_code, item.semester) for item in workloads
        })
        semesters = {item.semester for item in workloads}
        groups = sorted({item.group_code for item in workloads})

        semester_order = {
            "PRIMERO": 1, "SEGUNDO": 2, "TERCERO": 3, "CUARTO": 4,
            "QUINTO": 5, "SEXTO": 6, "SEPTIMO": 7, "OCTAVO": 8,
            "NOVENO": 9, "DECIMO": 10,
        }
        sorted_semesters = sorted(
            semesters,
            key=lambda s: semester_order.get(s.upper(), 99),
        )

        return {
            "subjects": [
                {"subject": subject, "group_code": group_code, "semester": semester}
                for subject, group_code, semester in subject_rows
            ],
            "semesters": sorted_semesters,
            "groups": groups,
        }
    except Exception as exc:
        logger.exception("Failed to load practice designation options: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="No se pudieron obtener las opciones de designaciones de prácticas",
        ) from exc


# ------------------------------------------------------------------
# POST /api/practice-planilla/{planilla_id}/approve
# ------------------------------------------------------------------

@router.post("/{planilla_id}/approve")
def approve_practice_planilla(
    request: Request,
    planilla_id: int,
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Approve a generated practice planilla for publication."""
    planilla = (
        db.query(PracticePlanillaOutput)
        .filter(PracticePlanillaOutput.id == planilla_id)
        .first()
    )
    if not planilla:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Planilla de prácticas no encontrada",
        )
    if planilla.status != "generated":
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                f"Solo se puede aprobar una planilla de prácticas en estado 'generada' "
                f"(estado actual: {planilla.status})"
            ),
        )

    try:
        require_reconciled_snapshot(planilla.calculation_snapshot, planilla.total_payment)
    except SnapshotReconciliationError as exc:
        if exc.code == "snapshot_missing":
            planilla.status = "snapshot_missing"
            db.commit()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=exc.as_detail()) from exc

    planilla.status = "approved"

    log_activity(
        db,
        "approve_practice_planilla",
        "practice-planilla",
        f"Planilla prácticas aprobada: {MONTH_NAMES.get(planilla.month)} {planilla.year}",
        user=current_user,
        details={"planilla_id": planilla.id, "month": planilla.month, "year": planilla.year},
        request=request,
    )

    db.commit()
    return {"success": True, "status": "approved", "planilla_id": planilla.id}


# ------------------------------------------------------------------
# POST /api/practice-planilla/{planilla_id}/reject
# ------------------------------------------------------------------

@router.post("/{planilla_id}/reject")
def reject_practice_planilla(
    request: Request,
    planilla_id: int,
    notes: str = Query(default="", description="Reason for rejection"),
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Reject a practice planilla. Admin must regenerate."""
    planilla = (
        db.query(PracticePlanillaOutput)
        .filter(PracticePlanillaOutput.id == planilla_id)
        .first()
    )
    if not planilla:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Planilla de prácticas no encontrada",
        )
    if planilla.status not in ("generated", "approved"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                f"Solo se puede rechazar una planilla de prácticas en estado 'generada' o 'aprobada' "
                f"(estado actual: {planilla.status})"
            ),
        )

    planilla.status = "rejected"

    log_activity(
        db,
        "reject_practice_planilla",
        "practice-planilla",
        f"Planilla prácticas rechazada: {MONTH_NAMES.get(planilla.month)} {planilla.year} — {notes}",
        user=current_user,
        details={"planilla_id": planilla.id, "notes": notes},
        request=request,
    )

    db.commit()
    return {"success": True, "status": "rejected", "planilla_id": planilla.id}


# ------------------------------------------------------------------
# GET /api/practice-planilla/{month}/{year}/detail
# ------------------------------------------------------------------

@router.get("/{month}/{year}/detail")
def get_practice_planilla_detail(
    month: int,
    year: int,
    start_date: date | None = None,
    end_date: date | None = None,
    discount_mode: Literal["attendance", "full"] = Query("attendance"),
    excluded_days_json: str | None = Query(default=None),
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Return detailed practice planilla breakdown per teacher/designation.

    When ``excluded_days_json`` is provided, those exclusions override stored
    planilla exclusions so the UI can preview the current unsaved form state.
    """
    try:
        from app.schemas.planilla import ExcludedDaySchema

        exclusions_overridden = excluded_days_json is not None
        effective_exclusions: list[ExcludedDaySchema] = []

        if exclusions_overridden:
            try:
                raw_exclusions = json.loads(excluded_days_json)
                if not isinstance(raw_exclusions, list):
                    raise ValueError("excluded_days_json must be a JSON array")
                effective_exclusions = [
                    ExcludedDaySchema.model_validate(item)
                    for item in raw_exclusions
                ]
            except (json.JSONDecodeError, ValueError) as exc:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail="excluded_days_json debe ser un array JSON válido de días excluidos",
                ) from exc
        else:
            # Load stored exclusions to keep detail consistent with the saved planilla
            stored_for_exclusions = (
                db.query(PracticePlanillaOutput)
                .filter(
                    PracticePlanillaOutput.month == month,
                    PracticePlanillaOutput.year == year,
                )
                .order_by(PracticePlanillaOutput.generated_at.desc())
                .first()
            )
            if stored_for_exclusions and stored_for_exclusions.excluded_days_json:
                try:
                    effective_exclusions = [
                        ExcludedDaySchema.model_validate(item)
                        for item in stored_for_exclusions.excluded_days_json
                    ]
                except Exception as exc:
                    raise PayrollDataError(
                        "La planilla práctica almacenada contiene exclusiones inválidas; regenerala antes de previsualizar",
                        code="invalid_stored_exclusions",
                    ) from exc

        stored = (
            db.query(PracticePlanillaOutput)
            .filter(PracticePlanillaOutput.month == month, PracticePlanillaOutput.year == year)
            .order_by(PracticePlanillaOutput.generated_at.desc())
            .first()
        )
        if stored is not None:
            rows = calculation_snapshot_rows(stored.calculation_snapshot, stored.total_payment)
            warnings = []
        else:
            rows, warnings = PracticePlanillaGenerator()._build_planilla_data(
                db, month=month, year=year, start_date=start_date, end_date=end_date,
                discount_mode=discount_mode, excluded_days=effective_exclusions,
            )

        contract_ends = contract_end_dates(
            db,
            [
                row.designation_id
                for row in rows
                if is_zero_hours_row(row.base_monthly_hours, row.payable_hours)
            ],
        )
        row_list = []
        for row in rows:
            row_list.append({
                "period_note": period_note(
                    row.base_monthly_hours,
                    row.payable_hours,
                    getattr(row, "effective_from", None),
                    contract_ends.get(row.designation_id),
                ),
                "teacher_ci": row.teacher_ci,
                "teacher_name": row.teacher_name,
                "subject": row.subject,
                "semester": row.semester,
                "group_code": row.group_code,
                "source_kind": getattr(row, "source_kind", "legacy"),
                "source_key": getattr(row, "source_key", f"legacy:{row.designation_id}"),
                "activity_kind": getattr(row, "activity_kind", "practice"),
                "effective_from": getattr(row, "effective_from", None),
                "effective_to": getattr(row, "effective_to", None),
                "base_monthly_hours": row.base_monthly_hours,
                "absent_hours": row.absent_hours,
                "payable_hours": row.payable_hours,
                "rate_per_hour": row.rate_per_hour,
                "calculated_payment": row.calculated_payment,
                "has_retention": row.has_retention,
                "retention_rate": row.retention_rate,
                "retention_amount": row.retention_amount,
                "final_payment": row.final_payment,
                "has_biometric": row.has_biometric,
                "late_count": row.late_count,
                "absent_count": row.absent_count,
                # Join observations list into a single string for the frontend
                "observation": "; ".join(row.observations) if row.observations else "",
            })

        # Compute aggregate totals (gross / retention / net)
        total_gross = sum(r.calculated_payment for r in rows)
        total_retention = sum(r.retention_amount for r in rows)
        total_net = sum(r.final_payment for r in rows)

        return {
            "month": month,
            "year": year,
            "rows": row_list,
            "total_gross": total_gross,
            "total_retention": total_retention,
            "total_net": total_net,
            "total_teachers": len({r.teacher_ci for r in rows}),
            "warnings": warnings,
        }
    except HTTPException:
        raise
    except (PayrollDataError, SnapshotReconciliationError) as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=exc.as_detail(),
        ) from exc
    except Exception as exc:
        logger.exception("Failed to load practice planilla detail: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="No se pudo obtener el detalle de la planilla de prácticas",
        ) from exc


# ------------------------------------------------------------------
# GET /api/practice-planilla/{planilla_id}/download
# ------------------------------------------------------------------

@router.get("/{planilla_id}/download")
def download_practice_planilla(
    planilla_id: int,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> FileResponse:
    """Download the Excel file for a generated practice planilla."""
    try:
        planilla = (
            db.query(PracticePlanillaOutput)
            .filter(PracticePlanillaOutput.id == planilla_id)
            .first()
        )
        if planilla is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Planilla de prácticas no encontrada",
            )

        file_path = Path(planilla.file_path or "")
        if not planilla.file_path or not file_path.exists():
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Archivo de planilla de prácticas no encontrado",
            )

        return FileResponse(
            path=file_path,
            filename=file_path.name,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Practice planilla download failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="No se pudo descargar la planilla de prácticas",
        ) from exc


# ------------------------------------------------------------------
# POST /api/practice-planilla/salary-report
# ------------------------------------------------------------------

@router.post("/salary-report")
def generate_practice_salary_report(
    payload: PracticePlanillaGenerateRequest,
    request: Request,
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> FileResponse:
    """Generate and return the salary report Excel for practice teachers.

    Formats reconciled snapshot rows using the shared salary-report template.
    """
    try:
        # Resolve discount_mode from stored planilla if available
        stored = (
            db.query(PracticePlanillaOutput)
            .filter(
                PracticePlanillaOutput.month == payload.month,
                PracticePlanillaOutput.year == payload.year,
            )
            .order_by(PracticePlanillaOutput.generated_at.desc())
            .first()
        )
        rows = calculation_snapshot_rows(
            stored.calculation_snapshot if stored else None,
            stored.total_payment if stored else 0,
            require_profiles=True,
        )
        rows.sort(key=lambda r: (r.teacher_name, r.subject, r.group_code))

        # Build salary report using the shared SalaryReportGenerator template
        from app.services.salary_report_generator import SalaryReportGenerator

        output_dir = _output_dir()
        salary_gen = SalaryReportGenerator(output_dir=str(output_dir))

        teachers: dict[str, Teacher] = {}

        from openpyxl import Workbook

        wb = Workbook()
        default_sheet = wb.active
        if default_sheet is not None:
            wb.remove(default_sheet)

        month_name = MONTH_NAMES.get(payload.month, str(payload.month)).upper()
        ws = wb.create_sheet(title=f"{month_name} {payload.year}")

        company_name = app_settings_service.get_company_name(db)
        company_nit = app_settings_service.get_company_nit(db)

        salary_gen._apply_column_widths(ws)
        # Override title to indicate practice teachers
        salary_gen._write_title_block(ws, company_name, company_nit, month_name, payload.year)
        # Update the title cell to mention practice
        ws["A4"].value = (
            f"PLANILLA HONORARIOS DOCENTES ASISTENCIALES - MES DE {month_name} {payload.year}"
        )
        salary_gen._write_header_row(ws)
        last_data_row = salary_gen._write_data_rows(ws, rows, teachers)
        total_row = last_data_row + 1 if rows else 7
        salary_gen._write_totals_row(ws, total_row, last_data_row if rows else 6)
        salary_gen._apply_print_setup(ws, total_row)

        filename = f"planilla_salario_practicas_{payload.month:02d}_{payload.year}.xlsx"
        file_path = output_dir / filename
        wb.save(str(file_path))

        download_name = f"Planilla_Salario_Practicas_{MONTH_NAMES.get(payload.month, str(payload.month))}_{payload.year}.xlsx"

        log_activity(
            db,
            "generate_practice_salary_report",
            "practice-planilla",
            f"Planilla salarios prácticas generada: {MONTH_NAMES.get(payload.month)} {payload.year}",
            user=current_user,
            details={
                "month": payload.month,
                "year": payload.year,
                "discount_mode": stored.discount_mode,
                "file": str(file_path),
            },
            request=request,
        )
        db.commit()

        return FileResponse(
            path=file_path,
            filename=download_name,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
    except HTTPException:
        db.rollback()
        raise
    except (PayrollDataError, SnapshotReconciliationError) as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=exc.as_detail(),
        ) from exc
    except Exception as exc:
        db.rollback()
        logger.exception("Practice salary report generation failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="No se pudo generar la planilla de salarios de prácticas",
        ) from exc
