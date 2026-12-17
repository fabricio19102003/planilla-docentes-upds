"""Cell styles shared by every sheet of the planilla workbooks."""
from __future__ import annotations

from openpyxl.styles import Alignment, Font, PatternFill

from app.services.planilla.constants import (
    COLOR_COL_HEADER_BG,
    COLOR_SECTION_BG,
    COLOR_SPACER,
    COLOR_WHITE,
    THIN_BORDER,
)


def style_section_header(cell) -> None:
    """Apply section header style (blue bg, white bold text, centered)."""
    cell.font = Font(name="Calibri", size=10, bold=True, color=COLOR_WHITE)
    cell.fill = PatternFill("solid", fgColor=COLOR_SECTION_BG)
    cell.alignment = Alignment(horizontal="center", vertical="center")
    cell.border = THIN_BORDER


def style_col_header(cell, is_day: bool = False, wrap: bool = False) -> None:
    """Apply column header style (light blue bg, dark bold text)."""
    cell.font = Font(name="Calibri", size=9, bold=True, color="1F3864")
    cell.fill = PatternFill("solid", fgColor=COLOR_COL_HEADER_BG)
    cell.alignment = Alignment(
        horizontal="center",
        vertical="center",
        wrap_text=wrap,
    )
    cell.border = THIN_BORDER


def style_spacer(cell) -> None:
    """Neutral fill for the spacer column between month blocks."""
    cell.fill = PatternFill("solid", fgColor=COLOR_SPACER)
    cell.border = THIN_BORDER
