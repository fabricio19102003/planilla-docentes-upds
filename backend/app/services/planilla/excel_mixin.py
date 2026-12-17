"""Generator methods that are identical for the theory and practice workbooks."""
from __future__ import annotations

from typing import Optional

from app.services.planilla import amounts
from app.services.planilla.dto import MonthBlock, PlanillaRow
from app.services.planilla.excel_body import write_data_rows, write_totals_row
from app.services.planilla.excel_headers import write_headers, write_section_headers
from app.services.planilla.excel_profile import SheetProfile, summary_columns
from app.services.planilla.excel_styles import style_col_header, style_section_header


class PlanillaWorkbookMixin:
    """Excel and override helpers shared by ``PlanillaGenerator`` and ``PracticePlanillaGenerator``.

    Subclasses set ``profile``; the per-class methods whose signatures differ
    between the two generators stay on the classes.
    """

    profile: SheetProfile

    def _get_summary_cols(self, blocks: list[MonthBlock]) -> dict[str, int]:
        """Summary column positions, which live right after the last day-block."""
        return summary_columns(blocks, self.profile)

    def _write_headers(
        self, ws, month: int, year: int, blocks: list[MonthBlock],
        scols: dict[str, int], total_cols: int,
    ) -> None:
        """Write rows 1–6: title, university, empty, section headers, col headers, weekday row."""
        write_headers(ws, month, year, blocks, scols, total_cols, self.profile)

    def _write_section_headers(
        self, ws, month: int, month_name: str, year: int,
        blocks: list[MonthBlock], scols: dict[str, int],
    ) -> None:
        """Row 4: Merged section labels."""
        write_section_headers(ws, blocks, scols, self.profile)

    def _write_data_rows(
        self, ws, rows: list[PlanillaRow], month: int, year: int,
        payment_overrides: dict[str, float],
        blocks: list[MonthBlock], scols: dict[str, int],
    ) -> int:
        """Write all data rows. Returns the row number of the last written row."""
        return write_data_rows(
            ws, rows, payment_overrides, blocks, scols, self.profile, self._get_row_override,
        )

    def _write_totals_row(
        self, ws, rows: list[PlanillaRow], totals_row: int,
        payment_overrides: dict[str, float],
        blocks: list[MonthBlock], scols: dict[str, int], total_cols: int,
    ) -> None:
        """Write the totals row at the bottom of all data rows."""
        if not rows:
            return
        total_payment = self._calculate_total_payment(rows, payment_overrides)
        write_totals_row(ws, rows, totals_row, total_payment, blocks, scols, self.profile)

    def _style_section_header(self, cell) -> None:
        style_section_header(cell)

    def _style_col_header(self, cell, is_day: bool = False, wrap: bool = False) -> None:
        style_col_header(cell, is_day=is_day, wrap=wrap)

    def _get_row_override(
        self,
        row: PlanillaRow,
        payment_overrides: dict[str, float],
        all_rows: list[PlanillaRow],
    ) -> Optional[float]:
        """Resolve row display value, distributing teacher-level overrides."""
        return amounts.row_override(row, payment_overrides, all_rows)

    def _get_teacher_override_allocations(
        self,
        teacher_rows: list[PlanillaRow],
        payment_overrides: dict[str, float],
    ) -> dict[int, float] | None:
        return amounts.teacher_override_allocations(teacher_rows, payment_overrides)

    def _calculate_total_payment(
        self, rows: list[PlanillaRow], payment_overrides: dict[str, float],
    ) -> float:
        """Apply override precedence consistently across the full planilla."""
        return amounts.total_payment(rows, payment_overrides)
