"""Service: Practice Planilla Generator (re-export shim).

The implementation lives in ``app.services.planilla`` (see its docstring for the
layout). This module keeps every name the monolithic ``practice_planilla_generator``
module exposed — the generator, its result/error types and the names it used to
import from ``planilla_generator`` — so existing imports keep working unchanged.
"""
from __future__ import annotations

from app.services.planilla.practice import PracticePlanillaGenerator, logger
from app.services.planilla.practice_dto import PracticePlanillaCoverageError, PracticePlanillaResult
from app.services.planilla_generator import (
    PlanillaRow,
    MonthBlock,
    EffectiveDesignationRange,
    PayrollDataError,
    _calculate_designation_base_hours,
    _effective_designation_range,
    _expand_schedule_to_slots,
    _is_excluded,
    _build_month_blocks,
    _reconcile_daily_hours,
    _resolve_payroll_period,
    MONTH_NAMES,
    WEEKDAY_LETTERS,
    DAY_COL_START,
    ROW_COL_HEADERS,
    COLOR_DAY_ABSENT,
    COLOR_DAY_EXCLUDED,
    COLOR_DAY_LATE,
    COLOR_DAY_CLASS,
    COLOR_DAY_WEEKEND,
    THIN_BORDER,
    COLOR_HEADER_BG,
    COLOR_SECTION_BG,
    COLOR_COL_HEADER_BG,
    COLOR_WEEKDAY_BG,
    COLOR_TOTAL_ROW,
    COLOR_WHITE,
    COLOR_OUTSIDE_CUTOFF,
    COLOR_SPACER,
    MEDIUM_BORDER,
    COL_SEMESTRE,
    COL_NOMBRE,
    COL_CI,
    COL_EMAIL,
    COL_PHONE,
    COL_MATERIA,
    COL_GRUPO,
    COL_TIPO_DOCENTE,
    COL_GENERO,
    COL_SAP,
    COL_FACTURA,
    COL_CUENTA,
    COL_NIVEL_ACAD,
    COL_PROFESION,
    COL_ESPECIALIDAD,
    COL_BANCO,
    DATA_ROW_START,
    ROW_TITLE,
    ROW_UNIVERSITY,
    ROW_EMPTY,
    ROW_SECTION_HEADERS,
    ROW_WEEKDAY,
)
