"""The "Detalle" sheet of the theory planilla: one row per class slot."""
from __future__ import annotations

from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from app.services.planilla.constants import (
    COLOR_DAY_ABSENT,
    COLOR_DAY_CLASS,
    COLOR_DAY_LATE,
    COLOR_HEADER_BG,
    COLOR_SECTION_BG,
    COLOR_WHITE,
    MONTH_NAMES,
    THIN_BORDER,
)
from app.services.planilla.dto import DetailRow

DETAIL_HEADERS = [
    "CI", "Docente", "Fecha", "Día", "Materia", "Grupo",
    "Semestre", "Hora Inicio", "Hora Fin", "Hrs Académicas", "Estado", "Observación"
]
DETAIL_WIDTHS = [10, 28, 12, 5, 28, 8, 10, 10, 10, 12, 12, 40]

# Status color mapping
STATUS_COLORS = {
    "ATTENDED": COLOR_DAY_CLASS,
    "LATE": COLOR_DAY_LATE,
    "ABSENT": COLOR_DAY_ABSENT,
    "NO_EXIT": "E6F0FF",   # Light blue
}


def _write_title_and_headers(ws, month: int, year: int) -> None:
    month_name = MONTH_NAMES.get(month, str(month)).upper()

    # Title
    ws.merge_cells("A1:L1")
    title = ws.cell(row=1, column=1)
    title.value = f"DETALLE DE ASISTENCIA — {month_name} {year}"
    title.font = Font(name="Calibri", size=12, bold=True, color=COLOR_WHITE)
    title.fill = PatternFill("solid", fgColor=COLOR_HEADER_BG)
    title.alignment = Alignment(horizontal="center", vertical="center")
    ws.row_dimensions[1].height = 22

    # Column headers
    for col, (header, width) in enumerate(zip(DETAIL_HEADERS, DETAIL_WIDTHS), start=1):
        cell = ws.cell(row=2, column=col)
        cell.value = header
        cell.font = Font(name="Calibri", size=9, bold=True, color=COLOR_WHITE)
        cell.fill = PatternFill("solid", fgColor=COLOR_SECTION_BG)
        cell.alignment = Alignment(horizontal="center", vertical="center")
        cell.border = THIN_BORDER
        ws.column_dimensions[get_column_letter(col)].width = width

    ws.row_dimensions[2].height = 18
    ws.freeze_panes = ws.cell(row=3, column=1)


def _write_detail_row(ws, row_num: int, index: int, detail: DetailRow) -> None:
    bg = "FFFFFF" if index % 2 == 0 else "F5F8FA"
    status_bg = STATUS_COLORS.get(detail.status.upper(), bg)

    row_data = [
        detail.ci,
        detail.teacher_name,
        detail.date.strftime("%d/%m/%Y"),
        detail.day_letter,
        detail.subject,
        detail.group_code,
        detail.semester,
        detail.scheduled_start,
        detail.scheduled_end,
        detail.academic_hours,
        detail.status,
        detail.observation or "",
    ]

    for col, value in enumerate(row_data, start=1):
        cell = ws.cell(row=row_num, column=col)
        cell.value = value
        # Status column and hours get special coloring
        if col == 11:  # Estado
            cell.fill = PatternFill("solid", fgColor=status_bg)
            cell.font = Font(name="Calibri", size=9, bold=True)
        elif col == 10:  # Hrs Académicas
            cell.font = Font(name="Calibri", size=9, bold=True)
            cell.fill = PatternFill("solid", fgColor=bg)
        else:
            cell.font = Font(name="Calibri", size=9)
            cell.fill = PatternFill("solid", fgColor=bg)
        cell.alignment = Alignment(
            horizontal="center" if col in (1, 3, 4, 7, 8, 9, 10, 11) else "left",
            vertical="center",
        )
        cell.border = THIN_BORDER

    ws.row_dimensions[row_num].height = 14


def write_detail_sheet(ws, detail_rows: list[DetailRow], month: int, year: int) -> None:
    """
    Write the Detalle sheet with granular class-slot data.

    Columns: CI | Docente | Fecha | Día | Materia | Grupo | Semestre |
             Hora Inicio | Hora Fin | Hrs Académicas | Estado | Observación
    """
    _write_title_and_headers(ws, month, year)

    for i, detail in enumerate(detail_rows):
        _write_detail_row(ws, 3 + i, i, detail)

    # Auto-filter
    if detail_rows:
        last_row = 2 + len(detail_rows)
        ws.auto_filter.ref = f"A2:L{last_row}"

    # Add summary at bottom
    if detail_rows:
        summary_row = 3 + len(detail_rows) + 1
        ws.cell(row=summary_row, column=1).value = "TOTAL REGISTROS:"
        ws.cell(row=summary_row, column=2).value = len(detail_rows)
        total_hrs_cell = ws.cell(row=summary_row, column=10)
        total_hrs_cell.value = sum(d.academic_hours for d in detail_rows)
        total_hrs_cell.font = Font(name="Calibri", size=9, bold=True)
        ws.cell(row=summary_row, column=1).font = Font(name="Calibri", size=9, bold=True)
        ws.cell(row=summary_row, column=2).font = Font(name="Calibri", size=9, bold=True)
