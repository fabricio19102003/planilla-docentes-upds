"""Excel body of the planilla sheet: data rows, totals row and sheet formatting."""
from __future__ import annotations

from datetime import date
from typing import Callable, Optional

from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from app.services.planilla.constants import (
    COL_BANCO,
    COL_CI,
    COL_CUENTA,
    COL_EMAIL,
    COL_ESPECIALIDAD,
    COL_FACTURA,
    COL_GENERO,
    COL_GRUPO,
    COL_MATERIA,
    COL_NIVEL_ACAD,
    COL_NOMBRE,
    COL_PHONE,
    COL_PROFESION,
    COL_SAP,
    COL_SEMESTRE,
    COL_TIPO_DOCENTE,
    COLOR_DAY_ABSENT,
    COLOR_DAY_CLASS,
    COLOR_DAY_EXCLUDED,
    COLOR_DAY_LATE,
    COLOR_DAY_WEEKEND,
    COLOR_OUTSIDE_CUTOFF,
    COLOR_TOTAL_ROW,
    DATA_ROW_START,
    ROW_COL_HEADERS,
    ROW_WEEKDAY,
    THIN_BORDER,
)
from app.services.planilla.dto import MonthBlock, PlanillaRow
from app.services.planilla.excel_profile import SheetProfile
from app.services.planilla.excel_styles import style_spacer

CURRENCY_FORMAT = '#,##0.00 "Bs"'


def write_data_rows(
    ws,
    rows: list[PlanillaRow],
    payment_overrides: dict[str, float],
    blocks: list[MonthBlock],
    scols: dict[str, int],
    profile: SheetProfile,
    row_override: Callable[[PlanillaRow, dict[str, float], list[PlanillaRow]], Optional[float]],
) -> int:
    """Write all data rows. Returns the row number of the last written row."""
    for i, data in enumerate(rows):
        write_data_row(
            ws, DATA_ROW_START + i, data, payment_overrides, rows, blocks, scols, profile, row_override,
        )

    last_row = DATA_ROW_START + len(rows) - 1
    return last_row if rows else DATA_ROW_START - 1


def write_data_row(
    ws,
    row_num: int,
    data: PlanillaRow,
    payment_overrides: dict[str, float],
    all_rows: list[PlanillaRow],
    blocks: list[MonthBlock],
    scols: dict[str, int],
    profile: SheetProfile,
    row_override: Callable[[PlanillaRow, dict[str, float], list[PlanillaRow]], Optional[float]],
) -> None:
    """Write one teacher×designation data row."""
    override = row_override(data, payment_overrides, all_rows)

    # Alternate row background for readability
    is_even = (row_num - DATA_ROW_START) % 2 == 0
    row_bg = "FFFFFF" if is_even else "F5F8FA"
    base_fill = PatternFill("solid", fgColor=row_bg)

    _write_identity_columns(ws, row_num, data, base_fill)
    _write_day_cells(ws, row_num, data, blocks)
    _write_summary_cells(ws, row_num, data, scols, profile)
    _write_payment_cells(ws, row_num, data, scols, override)
    _write_observations(ws, row_num, data, scols, base_fill)

    ws.row_dimensions[row_num].height = 15


def _write_identity_columns(ws, row_num: int, data: PlanillaRow, base_fill: PatternFill) -> None:
    base_font = Font(name="Calibri", size=9)
    base_align = Alignment(vertical="center", wrap_text=False)

    def write_identity(col: int, value) -> None:
        cell = ws.cell(row=row_num, column=col)
        cell.value = value
        cell.font = base_font
        cell.alignment = base_align
        cell.fill = base_fill
        cell.border = THIN_BORDER

    write_identity(COL_SEMESTRE, data.semester)
    write_identity(COL_NOMBRE, data.teacher_name)
    write_identity(COL_CI, data.teacher_ci)
    write_identity(COL_EMAIL, data.email)
    write_identity(COL_PHONE, data.phone)
    write_identity(COL_MATERIA, data.subject)
    write_identity(COL_GRUPO, data.group_code)
    write_identity(COL_TIPO_DOCENTE, data.teacher_type)
    write_identity(COL_GENERO, data.gender)
    write_identity(COL_SAP, data.sap_code)
    write_identity(COL_FACTURA, data.invoice_retention)
    write_identity(COL_CUENTA, data.account_number)
    write_identity(COL_NIVEL_ACAD, data.academic_level)
    write_identity(COL_PROFESION, data.profession)
    write_identity(COL_ESPECIALIDAD, data.specialty)
    write_identity(COL_BANCO, data.bank)


def _day_fill_color(status: str, hours: int, target_date: date) -> str:
    """Fill color of a day cell from its status and scheduled hours."""
    if status == "EXCLUDED":
        return COLOR_DAY_EXCLUDED
    if status == "ABSENT":
        return COLOR_DAY_ABSENT
    if status == "LATE":
        return COLOR_DAY_LATE
    if status in ("ATTENDED", "NO_EXIT"):
        return COLOR_DAY_CLASS
    if hours > 0:
        return COLOR_DAY_CLASS
    # No class on this day — check if it's a weekend
    if target_date.weekday() >= 5:  # Saturday=5, Sunday=6
        return "E8E8E8"   # Slightly darker gray for weekends
    return COLOR_DAY_WEEKEND


def _write_day_cells(ws, row_num: int, data: PlanillaRow, blocks: list[MonthBlock]) -> None:
    """Day columns — iterate each block. Days outside the active cutoff
    are grayed out (no value, no class coloring). Spacer columns between
    blocks are styled neutrally."""
    for idx, block in enumerate(blocks):
        for day in range(1, block.days_in_month + 1):
            col = block.col_start + (day - 1)
            cell = ws.cell(row=row_num, column=col)

            is_active = block.active_start <= day <= block.active_end
            if not is_active:
                # Outside cutoff — neutral fill, no value
                cell.value = None
                cell.fill = PatternFill("solid", fgColor=COLOR_OUTSIDE_CUTOFF)
                cell.border = THIN_BORDER
                continue

            # Active day — look up attendance by the full date
            target_date = date(block.year, block.month, day)
            hours = data.daily_hours.get(target_date, 0)
            status = data.daily_status.get(target_date, "")

            cell.value = hours if hours > 0 else (0 if status == "EXCLUDED" else None)
            cell.font = Font(name="Calibri", size=9, bold=(hours > 0))
            cell.alignment = Alignment(horizontal="center", vertical="center")
            cell.fill = PatternFill("solid", fgColor=_day_fill_color(status, hours, target_date))
            cell.border = THIN_BORDER

        # Spacer column styling (only present between blocks)
        if idx < len(blocks) - 1:
            spacer_cell = ws.cell(row=row_num, column=block.col_start + block.days_in_month)
            spacer_cell.value = None
            style_spacer(spacer_cell)


def _write_summary_cells(
    ws, row_num: int, data: PlanillaRow, scols: dict[str, int], profile: SheetProfile,
) -> None:
    """Model C summary columns (positions are dynamic via scols):

    total_horas = payable_hours (base - absent) — primary hours
    assigned    = base_monthly_hours (assigned load from designation)
    deducted    = absent_hours (hours deducted)
    attended    = attended hours (informational)
    check       = payable_hours (verification = base - deducted)
    """
    base_font = Font(name="Calibri", size=9)

    def write_summary(col: int, value, is_currency: bool = False) -> None:
        cell = ws.cell(row=row_num, column=col)
        cell.value = value
        cell.font = base_font
        cell.alignment = Alignment(horizontal="center", vertical="center")
        cell.fill = PatternFill("solid", fgColor="EBF3FB")
        cell.border = THIN_BORDER
        if is_currency:
            cell.number_format = CURRENCY_FORMAT

    write_summary(scols['total_horas'], data.payable_hours)
    write_summary(scols['grupo_resumen'], data.group_code)
    write_summary(scols['materia_resumen'], data.subject)
    write_summary(scols['pago_hora'], data.rate_per_hour, is_currency=True)
    write_summary(scols[profile.assigned_key], data.base_monthly_hours)
    write_summary(scols[profile.deducted_key], data.absent_hours if data.absent_hours > 0 else None)
    write_summary(
        scols[profile.attended_key],
        data.total_practice_external_hours if data.total_practice_external_hours > 0 else None,
    )
    write_summary(scols[profile.check_key], data.payable_hours)
    write_summary(scols['pago_calculado'], data.calculated_payment, is_currency=True)


def _write_payment_cells(
    ws, row_num: int, data: PlanillaRow, scols: dict[str, int], override: Optional[float],
) -> None:
    """Retención RC-IVA, Pago Neto and Pago Ajustado cells."""
    ret_cell = ws.cell(row=row_num, column=scols['retencion_amt'])
    ret_cell.value = data.retention_amount if data.has_retention else None
    ret_cell.font = Font(name="Calibri", size=9, color="C00000" if data.has_retention else "000000")
    ret_cell.alignment = Alignment(horizontal="center", vertical="center")
    ret_cell.fill = PatternFill("solid", fgColor="FFF0F0" if data.has_retention else "EBF3FB")
    ret_cell.border = THIN_BORDER
    if data.has_retention:
        ret_cell.number_format = CURRENCY_FORMAT

    net_cell = ws.cell(row=row_num, column=scols['pago_neto'])
    net_cell.value = data.final_payment
    net_cell.font = Font(name="Calibri", size=9, bold=True, color="1F4E79")
    net_cell.alignment = Alignment(horizontal="center", vertical="center")
    net_cell.fill = PatternFill("solid", fgColor="DEEAF1")
    net_cell.border = THIN_BORDER
    net_cell.number_format = CURRENCY_FORMAT

    adj_cell = ws.cell(row=row_num, column=scols['pago_ajustado'])
    adj_cell.value = override if override is not None else None
    adj_cell.font = Font(
        name="Calibri", size=9, bold=(override is not None),
        color="C00000" if override is not None else "000000",
    )
    adj_cell.alignment = Alignment(horizontal="center", vertical="center")
    adj_cell.fill = PatternFill("solid", fgColor="FFF0F0" if override is not None else "EBF3FB")
    adj_cell.border = THIN_BORDER
    if override is not None:
        adj_cell.number_format = CURRENCY_FORMAT


def _write_observations(
    ws, row_num: int, data: PlanillaRow, scols: dict[str, int], base_fill: PatternFill,
) -> None:
    obs_cell = ws.cell(row=row_num, column=scols['observaciones'])
    obs_text = "; ".join(data.observations) if data.observations else ""
    obs_cell.value = obs_text if obs_text else None
    obs_cell.font = Font(name="Calibri", size=8, color="595959")
    obs_cell.alignment = Alignment(vertical="center", wrap_text=True)
    obs_cell.fill = base_fill
    obs_cell.border = THIN_BORDER


def _write_totals_day_cells(
    ws, rows: list[PlanillaRow], totals_row: int, blocks: list[MonthBlock], totals_fill, totals_font, totals_align,
) -> None:
    """Day columns — sum per day using full-date keys. Inactive days and
    spacer columns get styled but empty cells so the row looks coherent."""
    for idx, block in enumerate(blocks):
        for day in range(1, block.days_in_month + 1):
            col = block.col_start + (day - 1)
            cell = ws.cell(row=totals_row, column=col)
            cell.font = totals_font
            cell.alignment = totals_align
            cell.border = THIN_BORDER

            is_active = block.active_start <= day <= block.active_end
            if not is_active:
                cell.value = None
                cell.fill = PatternFill("solid", fgColor=COLOR_OUTSIDE_CUTOFF)
                continue

            target_date = date(block.year, block.month, day)
            day_total = sum(r.daily_hours.get(target_date, 0) for r in rows)
            cell.value = day_total if day_total > 0 else None
            cell.fill = totals_fill

        # Spacer column (only between blocks)
        if idx < len(blocks) - 1:
            spacer_cell = ws.cell(row=totals_row, column=block.col_start + block.days_in_month)
            spacer_cell.value = None
            style_spacer(spacer_cell)


def write_totals_row(
    ws,
    rows: list[PlanillaRow],
    totals_row: int,
    total_payment: float,
    blocks: list[MonthBlock],
    scols: dict[str, int],
    profile: SheetProfile,
) -> None:
    """Write the totals row at the bottom of all data rows (``rows`` is non-empty)."""
    total_hours = sum(r.payable_hours for r in rows)                      # total payable hours
    total_assigned = sum(r.base_monthly_hours for r in rows)              # total assigned hours
    total_deducted = sum(r.absent_hours for r in rows)                    # total deducted hours
    total_attended = sum(r.total_practice_external_hours for r in rows)   # total attended (info)
    total_bruto = sum(r.calculated_payment for r in rows)                 # total gross before retention
    total_retention = sum(r.retention_amount for r in rows)               # total RC-IVA deducted
    total_teachers = len({r.teacher_ci for r in rows})

    totals_fill = PatternFill("solid", fgColor=COLOR_TOTAL_ROW)
    totals_font = Font(name="Calibri", size=9, bold=True)
    totals_align = Alignment(horizontal="center", vertical="center")

    # Label
    ws.merge_cells(
        start_row=totals_row, start_column=1,
        end_row=totals_row, end_column=COL_BANCO
    )
    label_cell = ws.cell(row=totals_row, column=1)
    label_cell.value = f"TOTALES — {total_teachers} docente(s){profile.totals_suffix}"
    label_cell.font = totals_font
    label_cell.fill = totals_fill
    label_cell.alignment = Alignment(horizontal="right", vertical="center")
    label_cell.border = THIN_BORDER

    _write_totals_day_cells(ws, rows, totals_row, blocks, totals_fill, totals_font, totals_align)

    # Summary totals
    def write_total(col: int, value, is_currency: bool = False) -> None:
        cell = ws.cell(row=totals_row, column=col)
        cell.value = value
        cell.font = totals_font
        cell.alignment = totals_align
        cell.fill = totals_fill
        cell.border = THIN_BORDER
        if is_currency:
            cell.number_format = CURRENCY_FORMAT

    write_total(scols['total_horas'], total_hours)
    write_total(scols['grupo_resumen'], None)
    write_total(scols['materia_resumen'], None)
    write_total(scols['pago_hora'], None)
    write_total(scols[profile.assigned_key], total_assigned)
    write_total(scols[profile.deducted_key], total_deducted)
    write_total(scols[profile.attended_key], total_attended)
    write_total(scols[profile.check_key], total_hours)
    write_total(scols['pago_calculado'], total_bruto, is_currency=True)
    write_total(scols['retencion_amt'], total_retention if total_retention > 0 else None, is_currency=True)
    write_total(scols['pago_neto'], total_payment, is_currency=True)
    write_total(scols['pago_ajustado'], None)
    write_total(scols['observaciones'], None)

    ws.row_dimensions[totals_row].height = 18


def apply_formatting(ws, last_row: int, total_cols: int) -> None:
    """Apply freeze panes and print settings."""
    # Freeze panes: rows 1-6 (headers) and cols 1-3 (CI + name columns)
    ws.freeze_panes = ws.cell(row=DATA_ROW_START, column=COL_CI + 1)

    # Print settings
    ws.print_title_rows = f"1:{ROW_WEEKDAY}"
    ws.print_title_cols = f"A:{get_column_letter(COL_BANCO)}"
    ws.sheet_view.showGridLines = True

    # Auto-filter on column headers row — use dynamic total_cols so the
    # filter always ends at the real last column (varies with day-window).
    if last_row >= DATA_ROW_START:
        ws.auto_filter.ref = (
            f"A{ROW_COL_HEADERS}:{get_column_letter(total_cols)}{last_row}"
        )
