"""Excel header rows (1–6) and column widths of the planilla sheet."""
from __future__ import annotations

from datetime import date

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
    COLOR_HEADER_BG,
    COLOR_OUTSIDE_CUTOFF,
    COLOR_WEEKDAY_BG,
    COLOR_WHITE,
    MONTH_NAMES,
    ROW_COL_HEADERS,
    ROW_EMPTY,
    ROW_SECTION_HEADERS,
    ROW_TITLE,
    ROW_UNIVERSITY,
    ROW_WEEKDAY,
    THIN_BORDER,
    WEEKDAY_LETTERS,
)
from app.services.planilla.dto import MonthBlock
from app.services.planilla.excel_profile import SheetProfile
from app.services.planilla.excel_styles import style_col_header, style_section_header, style_spacer

IDENTITY_HEADERS = [
    "Semestre",
    "Apellidos y Nombres",
    "CI",
    "Correo Electrónico",
    "Nro. Celular",
    "Materia",
    "Grupo",
    "Tipo Docente",
    "Género",
    "Código SAP",
    "Factura/Retención",
    "Nro. Cuenta",
    "Nivel Académico",
    "Profesión",
    "Especialidad",
    "Banco",
]

IDENTITY_WIDTHS = {
    COL_SEMESTRE: 10,
    COL_NOMBRE: 28,
    COL_CI: 10,
    COL_EMAIL: 22,
    COL_PHONE: 12,
    COL_MATERIA: 28,
    COL_GRUPO: 8,
    COL_TIPO_DOCENTE: 12,
    COL_GENERO: 8,
    COL_SAP: 12,
    COL_FACTURA: 12,
    COL_CUENTA: 16,
    COL_NIVEL_ACAD: 14,
    COL_PROFESION: 16,
    COL_ESPECIALIDAD: 16,
    COL_BANCO: 14,
}


def write_headers(
    ws,
    month: int,
    year: int,
    blocks: list[MonthBlock],
    scols: dict[str, int],
    total_cols: int,
    profile: SheetProfile,
) -> None:
    """
    Write rows 1–6: title, university, empty, section headers, col headers, weekday row.
    Also sets column widths.
    """
    month_name = MONTH_NAMES.get(month, str(month)).upper()
    last_col_letter = get_column_letter(total_cols)

    # ── Row 1: Title ───────────────────────────────────────────────
    ws.merge_cells(f"A{ROW_TITLE}:{last_col_letter}{ROW_TITLE}")
    title_cell = ws.cell(row=ROW_TITLE, column=1)
    title_cell.value = f"{profile.title_prefix} — {month_name} {year}"
    title_cell.font = Font(name="Calibri", size=14, bold=True, color=COLOR_WHITE)
    title_cell.fill = PatternFill("solid", fgColor=COLOR_HEADER_BG)
    title_cell.alignment = Alignment(horizontal="center", vertical="center")
    ws.row_dimensions[ROW_TITLE].height = 24

    # ── Row 2: University ──────────────────────────────────────────
    ws.merge_cells(f"A{ROW_UNIVERSITY}:{last_col_letter}{ROW_UNIVERSITY}")
    univ_cell = ws.cell(row=ROW_UNIVERSITY, column=1)
    univ_cell.value = "Universidad Privada Domingo Savio — Facultad de Medicina"
    univ_cell.font = Font(name="Calibri", size=11, bold=True, color=COLOR_WHITE)
    univ_cell.fill = PatternFill("solid", fgColor=COLOR_HEADER_BG)
    univ_cell.alignment = Alignment(horizontal="center", vertical="center")
    ws.row_dimensions[ROW_UNIVERSITY].height = 18

    # ── Row 3: Empty (spacer) ──────────────────────────────────────
    ws.row_dimensions[ROW_EMPTY].height = 6

    write_section_headers(ws, blocks, scols, profile)
    write_column_headers(ws, blocks, scols, profile)
    write_weekday_row(ws, blocks, total_cols)
    set_column_widths(ws, blocks, scols, profile)


def write_section_headers(
    ws,
    blocks: list[MonthBlock],
    scols: dict[str, int],
    profile: SheetProfile,
) -> None:
    """Row 4: Merged section labels.

    Single-month: one merged "ASISTENCIA {MONTH} {YEAR}" label spanning the
    block's day columns.

    Cross-month: one merged section header PER block. The spacer column
    between blocks gets a neutral styled cell (no value). Each block's
    label includes the active cutoff hint ("desde día X" / "hasta día Y").
    """
    row = ROW_SECTION_HEADERS

    # DATOS DOCENTE (cols A–P) — same in both modes
    ws.merge_cells(
        start_row=row, start_column=COL_SEMESTRE,
        end_row=row, end_column=COL_BANCO
    )
    cell = ws.cell(row=row, column=COL_SEMESTRE)
    cell.value = "DATOS DOCENTE"
    style_section_header(cell)

    # ASISTENCIA — one merge per block
    is_cross_month = len(blocks) > 1
    for idx, block in enumerate(blocks):
        start_col = block.col_start
        end_col = block.col_start + block.days_in_month - 1
        ws.merge_cells(
            start_row=row, start_column=start_col,
            end_row=row, end_column=end_col,
        )
        cell = ws.cell(row=row, column=start_col)
        bname = block.month_name.upper()
        if not is_cross_month:
            cell.value = f"{profile.attendance_prefix} {bname} {block.year}"
        elif idx == 0:
            # First block: "desde día X"
            cell.value = (
                f"ASISTENCIA {bname} {block.year} (desde día {block.active_start})"
            )
        else:
            # Last block: "hasta día Y"
            cell.value = (
                f"ASISTENCIA {bname} {block.year} (hasta día {block.active_end})"
            )
        style_section_header(cell)

        # Style the spacer column (only present between blocks)
        if idx < len(blocks) - 1:
            style_spacer(ws.cell(row=row, column=end_col + 1))

    # RESUMEN Y PAGOS — shifts based on block layout via scols
    ws.merge_cells(
        start_row=row, start_column=scols['total_horas'],
        end_row=row, end_column=scols['observaciones']
    )
    cell = ws.cell(row=row, column=scols['total_horas'])
    cell.value = "RESUMEN Y PAGOS"
    style_section_header(cell)

    ws.row_dimensions[row].height = 20


def _write_day_number_headers(ws, blocks: list[MonthBlock]) -> None:
    """Day numbers per block; days outside the active cutoff are muted."""
    row = ROW_COL_HEADERS
    for idx, block in enumerate(blocks):
        for day in range(1, block.days_in_month + 1):
            col = block.col_start + (day - 1)
            cell = ws.cell(row=row, column=col)
            cell.value = day
            is_active = block.active_start <= day <= block.active_end
            if is_active:
                style_col_header(cell, is_day=True)
            else:
                # Outside cutoff — muted header style
                cell.font = Font(
                    name="Calibri", size=9, bold=False, color="A6A6A6"
                )
                cell.fill = PatternFill("solid", fgColor=COLOR_OUTSIDE_CUTOFF)
                cell.alignment = Alignment(
                    horizontal="center", vertical="center"
                )
                cell.border = THIN_BORDER

        # Spacer column styling (only between blocks)
        if idx < len(blocks) - 1:
            style_spacer(ws.cell(row=row, column=block.col_start + block.days_in_month))


def write_column_headers(
    ws,
    blocks: list[MonthBlock],
    scols: dict[str, int],
    profile: SheetProfile,
) -> None:
    """Row 5: Actual column headers including day numbers."""
    row = ROW_COL_HEADERS

    for i, header in enumerate(IDENTITY_HEADERS, start=1):
        cell = ws.cell(row=row, column=i)
        cell.value = header
        style_col_header(cell)

    _write_day_number_headers(ws, blocks)

    # Summary column headers — Model C semantics, positions are dynamic
    summary_headers = {
        scols['total_horas']: "Hrs\nPagables",        # payable_hours (base - absent)
        scols['grupo_resumen']: "Grupo",
        scols['materia_resumen']: "Materia",
        scols['pago_hora']: "Pago\n/Hora",
        scols[profile.assigned_key]: "Hrs\nAsignadas",         # base_monthly_hours
        scols[profile.deducted_key]: "Hrs\nDescontadas",       # absent_hours (deducted)
        scols[profile.attended_key]: "Hrs\nAsistidas",         # attended hours (info)
        scols[profile.check_key]: "Total\nPagable",            # payable_hours (check)
        scols['pago_calculado']: "Total Bruto\n(Bs)",
        scols['retencion_amt']: "Retención\nRC-IVA",   # 13% if has_retention
        scols['pago_neto']: "Pago Neto\n(Bs)",         # final_payment
        scols['pago_ajustado']: "Pago\nAjustado",
        scols['observaciones']: "Observaciones",
    }
    for col, header in summary_headers.items():
        cell = ws.cell(row=row, column=col)
        cell.value = header
        style_col_header(cell, wrap=True)

    ws.row_dimensions[row].height = 30


def write_weekday_row(ws, blocks: list[MonthBlock], total_cols: int) -> None:
    """Row 6: Day-of-week letter under each day column.

    Iterates blocks and writes weekday letters (L/M/M/J/V/S/D) for every
    day of each block. Days outside the active cutoff get a muted gray
    style. Spacer columns between blocks get a neutral fill.
    """
    row = ROW_WEEKDAY

    # Collect the set of columns occupied by day-blocks + spacers so we
    # can skip them when filling "non-day" columns with the weekday bg.
    block_cols: set[int] = set()

    for idx, block in enumerate(blocks):
        for day in range(1, block.days_in_month + 1):
            col = block.col_start + (day - 1)
            block_cols.add(col)
            cell = ws.cell(row=row, column=col)
            target_date = date(block.year, block.month, day)
            cell.value = WEEKDAY_LETTERS[target_date.weekday()]
            cell.alignment = Alignment(horizontal="center", vertical="center")
            cell.border = THIN_BORDER

            is_active = block.active_start <= day <= block.active_end
            if is_active:
                cell.font = Font(
                    name="Calibri", size=8, bold=True, color="595959"
                )
                cell.fill = PatternFill("solid", fgColor=COLOR_WEEKDAY_BG)
            else:
                cell.font = Font(
                    name="Calibri", size=8, bold=False, color="A6A6A6"
                )
                cell.fill = PatternFill("solid", fgColor=COLOR_OUTSIDE_CUTOFF)

        # Spacer column (only present between blocks)
        if idx < len(blocks) - 1:
            spacer_col = block.col_start + block.days_in_month
            block_cols.add(spacer_col)
            style_spacer(ws.cell(row=row, column=spacer_col))

    # Fill non-day/non-spacer columns in this row with the weekday bg.
    for col in range(1, total_cols + 1):
        if col in block_cols:
            continue
        cell = ws.cell(row=row, column=col)
        cell.fill = PatternFill("solid", fgColor=COLOR_WEEKDAY_BG)
        cell.border = THIN_BORDER

    ws.row_dimensions[row].height = 14


def set_column_widths(
    ws,
    blocks: list[MonthBlock],
    scols: dict[str, int],
    profile: SheetProfile,
) -> None:
    """Set optimized column widths.

    All day columns (active AND outside-cutoff) use width 3.5 because the
    header shows a plain day number 1..N. The spacer column between blocks
    uses a narrow 1.5 to visually separate months.
    """
    for col, width in IDENTITY_WIDTHS.items():
        ws.column_dimensions[get_column_letter(col)].width = width

    # Day + spacer columns
    for idx, block in enumerate(blocks):
        for day in range(1, block.days_in_month + 1):
            col = block.col_start + (day - 1)
            ws.column_dimensions[get_column_letter(col)].width = 3.5
        if idx < len(blocks) - 1:
            spacer_col = block.col_start + block.days_in_month
            ws.column_dimensions[get_column_letter(spacer_col)].width = 1.5

    # Summary columns — positions are dynamic (scols)
    summary_widths = {
        scols['total_horas']: 8,
        scols['grupo_resumen']: 8,
        scols['materia_resumen']: 22,
        scols['pago_hora']: 8,
        scols[profile.assigned_key]: 8,
        scols[profile.deducted_key]: 9,
        scols[profile.attended_key]: 9,
        scols[profile.check_key]: 8,
        scols['pago_calculado']: 12,
        scols['retencion_amt']: 11,
        scols['pago_neto']: 12,
        scols['pago_ajustado']: 12,
        scols['observaciones']: 30,
    }
    for col, width in summary_widths.items():
        ws.column_dimensions[get_column_letter(col)].width = width
