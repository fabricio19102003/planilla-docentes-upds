"""Per-planilla wording and summary-column naming for the shared Excel writer."""
from __future__ import annotations

from dataclasses import dataclass

from app.services.planilla.dto import MonthBlock

# Summary columns in sheet order; the four ``role`` slots are named per profile.
_SUMMARY_ORDER = (
    "total_horas", "grupo_resumen", "materia_resumen", "pago_hora",
    "assigned", "deducted", "attended", "check",
    "pago_calculado", "retencion_amt", "pago_neto", "pago_ajustado", "observaciones",
)


@dataclass(frozen=True)
class SheetProfile:
    """What differs between the theory and the practice workbook."""

    sheet_title: str
    title_prefix: str        # row 1, followed by "— MONTH YEAR"
    attendance_prefix: str   # single-month ASISTENCIA section label
    totals_suffix: str       # appended to "TOTALES — N docente(s)"
    assigned_key: str
    deducted_key: str
    attended_key: str
    check_key: str

    def summary_keys(self) -> tuple[str, ...]:
        roles = {
            "assigned": self.assigned_key,
            "deducted": self.deducted_key,
            "attended": self.attended_key,
            "check": self.check_key,
        }
        return tuple(roles.get(key, key) for key in _SUMMARY_ORDER)


THEORY_PROFILE = SheetProfile(
    sheet_title="Planilla",
    title_prefix="UPDS COBIJA — PLANILLA DOCENTE MEDICINA",
    attendance_prefix="ASISTENCIA",
    totals_suffix="",
    assigned_key="hrs_teoria",
    deducted_key="hrs_pract_int",
    attended_key="hrs_pract_ext",
    check_key="total_hrs_check",
)

PRACTICE_PROFILE = SheetProfile(
    sheet_title="Planilla Prácticas",
    title_prefix="UPDS COBIJA — PLANILLA DOCENTES ASISTENCIALES",
    attendance_prefix="ASISTENCIA PRÁCTICAS",
    totals_suffix=" asistencial(es)",
    assigned_key="hrs_asignadas",
    deducted_key="hrs_descontadas",
    attended_key="hrs_asistidas",
    check_key="total_pagable",
)


def summary_columns(blocks: list[MonthBlock], profile: SheetProfile) -> dict[str, int]:
    """Compute summary column positions based on the block layout.

    Summary columns live immediately after the LAST day-block. For a
    single-month layout this is the legacy ``DAY_COL_START + 31 = 48``; for a
    cross-month layout it shifts right by block 0 + 1 spacer + block 1.
    """
    last_block = blocks[-1]
    # First col after the last day-block (last_block.col_start is day 1,
    # so last day sits at col_start + days_in_month - 1).
    base = last_block.col_start + last_block.days_in_month
    return {key: base + offset for offset, key in enumerate(profile.summary_keys())}
