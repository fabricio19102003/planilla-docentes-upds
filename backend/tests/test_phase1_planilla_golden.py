"""Golden tests for the theory and practice planilla generators (Phase 1, S4).

The fixtures under ``tests/fixtures/phase1/`` were recorded from the monolithic
``planilla_generator.py`` / ``practice_planilla_generator.py`` BEFORE they were
split into ``app/services/planilla/``. They pin, for a fixed synthetic dataset:

* every cell value, number format, style, merged range, width/height, freeze
  pane, filter and print setting of the generated Excel files (Planilla,
  Detalle, and the salary report built from the stored snapshot);
* the rows the preview/detail endpoints are built from, and the detail
  responses of both routers;
* the persisted output row (including the calculation snapshot);
* error payloads, the pure helper functions and the import surface of the two
  public modules.

Only volatile values (temp paths, timestamps) are normalized. To re-record the
fixtures deliberately, run with ``PHASE1_GOLDEN_UPDATE=1``.
"""
from __future__ import annotations

import dataclasses
import json
import os
from datetime import date, datetime, time
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace

import pytest
from openpyxl import load_workbook
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

import app.models  # noqa: F401
from app.database import Base
from app.models.app_setting import AppSetting
from app.models.attendance import AttendanceRecord
from app.models.designation import Designation
from app.models.planilla import PlanillaOutput
from app.models.practice_attendance import PracticeAttendanceLog
from app.models.practice_planilla import PracticePlanillaOutput
from app.models.teacher import Teacher
from app.routers.planilla import get_planilla_detail
from app.routers.practice_planilla import get_practice_planilla_detail
from app.schemas.planilla import ExcludedDaySchema
from app.services import planilla_generator as theory_module
from app.services import practice_planilla_generator as practice_module
from app.services.monetary_snapshot import calculation_snapshot_rows
from app.services.planilla_generator import (
    PayrollDataError,
    PlanillaGenerator,
    _expand_schedule_to_slots,
)
from app.services.practice_planilla_generator import (
    PracticePlanillaCoverageError,
    PracticePlanillaGenerator,
)
from app.services.salary_report_generator import SalaryReportGenerator

FIXTURE_DIR = Path(__file__).parent / "fixtures" / "phase1"
UPDATE = os.environ.get("PHASE1_GOLDEN_UPDATE") == "1"

CUT_START = date(2026, 5, 21)
CUT_END = date(2026, 6, 20)
VOLATILE_COLUMNS = {"id", "generated_at", "created_at", "updated_at", "approved_at", "file_path"}


# ---------------------------------------------------------------------------
# Normalization and fixture comparison
# ---------------------------------------------------------------------------


def _plain(value):
    """Reduce any value to deterministic JSON-compatible data."""
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        return _plain(dataclasses.asdict(value))
    if isinstance(value, SimpleNamespace):
        return _plain(vars(value))
    if isinstance(value, dict):
        return {str(_plain(key)): _plain(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_plain(item) for item in value]
    if isinstance(value, (set, frozenset)):
        return sorted((_plain(item) for item in value), key=repr)
    if isinstance(value, Decimal):
        return {"decimal": str(value)}
    if isinstance(value, datetime):
        return {"datetime": value.isoformat()}
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, time):
        return value.strftime("%H:%M:%S")
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    raise TypeError(f"Cannot normalize {type(value)!r}: {value!r}")


def _diff(expected, actual, path: str = "$") -> list[str]:
    if type(expected) is not type(actual):
        return [f"{path}: type {type(expected).__name__} != {type(actual).__name__}"]
    if isinstance(expected, dict):
        out: list[str] = []
        for key in sorted(set(expected) | set(actual)):
            if key not in expected:
                out.append(f"{path}.{key}: unexpected key")
            elif key not in actual:
                out.append(f"{path}.{key}: missing key")
            else:
                out.extend(_diff(expected[key], actual[key], f"{path}.{key}"))
        return out
    if isinstance(expected, list):
        if len(expected) != len(actual):
            return [f"{path}: length {len(expected)} != {len(actual)}"]
        out = []
        for index, (left, right) in enumerate(zip(expected, actual)):
            out.extend(_diff(left, right, f"{path}[{index}]"))
        return out
    return [] if expected == actual else [f"{path}: {expected!r} != {actual!r}"]


def _check(name: str, data) -> None:
    actual = json.loads(json.dumps(_plain(data), ensure_ascii=False))
    path = FIXTURE_DIR / f"{name}.json"
    if UPDATE:
        FIXTURE_DIR.mkdir(parents=True, exist_ok=True)
        path.write_text(
            json.dumps(actual, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n",
            encoding="utf-8",
        )
        return
    assert path.exists(), f"golden fixture missing: {path} (record with PHASE1_GOLDEN_UPDATE=1)"
    expected = json.loads(path.read_text(encoding="utf-8"))
    differences = _diff(expected, actual)
    assert not differences, f"{name}: {len(differences)} difference(s); first: " + "; ".join(differences[:15])


def _load(name: str):
    return json.loads((FIXTURE_DIR / f"{name}.json").read_text(encoding="utf-8"))


def _capture(call) -> dict:
    """Record the observable shape of an expected failure."""
    try:
        result = call()
    except Exception as exc:  # noqa: BLE001 - the exact failure is what is pinned
        detail = exc.as_detail() if hasattr(exc, "as_detail") else None
        if hasattr(exc, "detail"):
            detail = exc.detail
        return {
            "type": type(exc).__name__,
            "code": getattr(exc, "code", None),
            "message": str(exc),
            "sample": getattr(exc, "sample", None),
            "counts": {
                key: getattr(exc, key)
                for key in ("missing_count", "duplicate_count", "unexpected_count", "invalid_count")
                if hasattr(exc, key)
            },
            "detail": detail,
        }
    return {"returned": result}


# ---------------------------------------------------------------------------
# Workbook dump
# ---------------------------------------------------------------------------


def _color(color) -> object:
    if color is None:
        return None
    if color.type == "rgb":
        return color.rgb
    return {color.type: getattr(color, color.type)}


def _style_signature(cell) -> list:
    font, fill, align, border = cell.font, cell.fill, cell.alignment, cell.border
    return [
        [font.name, font.size, font.bold, font.italic, _color(font.color)],
        [fill.fill_type, _color(fill.fgColor)],
        [align.horizontal, align.vertical, align.wrap_text],
        [[getattr(side, "style", None), _color(getattr(side, "color", None))]
         for side in (border.left, border.right, border.top, border.bottom)],
    ]


def _dump_workbook(path: str | Path) -> dict:
    workbook = load_workbook(path)
    sheets = {}
    for ws in workbook.worksheets:
        styles: list[list] = []
        cells = []
        for row in ws.iter_rows():
            for cell in row:
                if cell.value is None and not cell.has_style:
                    continue
                signature = _style_signature(cell)
                if signature not in styles:
                    styles.append(signature)
                cells.append([cell.coordinate, _plain(cell.value), cell.number_format, styles.index(signature)])
        sheets[ws.title] = {
            "dimensions": ws.dimensions,
            "merged": sorted(str(item) for item in ws.merged_cells.ranges),
            "freeze_panes": ws.freeze_panes,
            "auto_filter": ws.auto_filter.ref,
            "print_title_rows": ws.print_title_rows,
            "print_title_cols": ws.print_title_cols,
            "show_grid_lines": ws.sheet_view.showGridLines,
            "column_widths": {
                letter: dim.width for letter, dim in sorted(ws.column_dimensions.items()) if dim.width
            },
            "row_heights": {
                str(index): dim.height for index, dim in sorted(ws.row_dimensions.items()) if dim.height
            },
            "styles": styles,
            "cells": cells,
        }
    return {"sheet_names": workbook.sheetnames, "sheets": sheets}


# ---------------------------------------------------------------------------
# Dataset
# ---------------------------------------------------------------------------


@pytest.fixture
def db() -> Session:
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(engine)
        engine.dispose()


def _teacher(db: Session, ci: str, name: str, retention: str | None, **extra) -> None:
    db.add(
        Teacher(
            ci=ci,
            full_name=name,
            email=f"{ci.lower()}@example.test",
            phone="70000000",
            gender="F",
            external_permanent="Externo",
            academic_level="Maestría",
            profession="Médico",
            specialty="Especialidad",
            bank="Banco Unión",
            account_number=f"10{ci[-3:]}",
            sap_code=f"SAP{ci[-3:]}",
            invoice_retention=retention,
            **extra,
        )
    )


def _designation(
    db: Session,
    ci: str,
    subject: str,
    semester: str,
    group: str,
    slots: list[tuple[str, str, str, int]],
    monthly_hours: int,
    *,
    practice: bool = False,
    start: date | None = None,
    end: date | None = None,
) -> Designation:
    designation = Designation(
        teacher_ci=ci,
        academic_period="II/2026",
        subject=subject,
        semester=semester,
        group_code=group,
        designation_type="practice" if practice else "regular",
        schedule_json=[
            {"dia": day, "hora_inicio": begin, "hora_fin": finish, "horas_academicas": hours}
            for day, begin, finish, hours in slots
        ],
        monthly_hours=monthly_hours,
        weekly_hours=sum(slot[3] for slot in slots),
        contract_start_date=start,
        contract_end_date=end,
    )
    db.add(designation)
    db.flush()
    return designation


THEORY_STATUS_CYCLE = ["ATTENDED", "ATTENDED", "LATE", "ABSENT", "ATTENDED", "NO_EXIT"]
PRACTICE_STATUS_CYCLE = ["attended", "absent", "late", "justified", "attended"]


def _seed_coverage(db: Session, designation: Designation, *, practice: bool) -> None:
    """Attendance for every contract-window slot between May 1 and June 30."""
    start = max(designation.contract_start_date or date(2026, 5, 1), date(2026, 5, 1))
    end = min(designation.contract_end_date or date(2026, 6, 30), date(2026, 6, 30))
    slots = _expand_schedule_to_slots(designation.schedule_json, start, end, designation_id=designation.id)
    cycle = PRACTICE_STATUS_CYCLE if practice else THEORY_STATUS_CYCLE
    for index, slot in enumerate(slots):
        status = cycle[index % len(cycle)]
        if practice:
            db.add(
                PracticeAttendanceLog(
                    teacher_ci=designation.teacher_ci,
                    designation_id=designation.id,
                    date=slot.slot_date,
                    scheduled_start=slot.scheduled_start,
                    scheduled_end=slot.scheduled_end,
                    academic_hours=slot.academic_hours,
                    status=status,
                    observation="Sin firma de salida" if status == "late" else None,
                )
            )
        else:
            absent = status == "ABSENT"
            db.add(
                AttendanceRecord(
                    teacher_ci=designation.teacher_ci,
                    designation_id=designation.id,
                    date=slot.slot_date,
                    scheduled_start=slot.scheduled_start,
                    scheduled_end=slot.scheduled_end,
                    actual_entry=None if absent else slot.scheduled_start,
                    actual_exit=None if absent else slot.scheduled_end,
                    status=status,
                    academic_hours=0 if absent else slot.academic_hours,
                    late_minutes=12 if status == "LATE" else 0,
                    observation="Ingreso con retraso" if status == "LATE" else None,
                    month=slot.slot_date.month,
                    year=slot.slot_date.year,
                )
            )
    db.flush()


def _seed(db: Session) -> dict[str, int]:
    db.add_all(
        [
            AppSetting(key="HOURLY_RATE", value="70", description="golden"),
            AppSetting(key="PRACTICE_HOURLY_RATE", value="50", description="golden"),
            AppSetting(key="ACTIVE_ACADEMIC_PERIOD", value="II/2026", description="golden"),
        ]
    )
    _teacher(db, "T1001", "ALVAREZ ANA", None)              # several designations
    _teacher(db, "T1002", "BENITEZ BRUNO", "RETENCION")     # RC-IVA retention
    _teacher(db, "T1003", "CASTRO CARLA", None)             # contract opens/closes inside the cut
    _teacher(db, "T1004", "DELGADO DAVID", "FACTURA")       # billing teacher
    _teacher(db, "P2001", "ESPINOZA ELSA", "RETENCION")
    _teacher(db, "P2002", "FUENTES FABIO", "FACTURA")
    _teacher(db, "P2003", "GUTIERREZ GINA", None)
    db.flush()

    theory = {
        "anatomia": _designation(db, "T1001", "Anatomía", "1", "A", [("lunes", "08:00", "10:00", 2)], 8),
        "histologia": _designation(
            db, "T1001", "Histología", "1", "B",
            [("miércoles", "10:00", "12:00", 2), ("jueves", "10:00", "12:00", 2)], 16,
        ),
        "embriologia": _designation(db, "T1001", "Embriología", "3", "A", [("viernes", "14:00", "16:15", 3)], 12),
        "fisiologia": _designation(db, "T1002", "Fisiología", "5", "C", [("martes", "15:00", "17:15", 3)], 12),
        "bioquimica_cierra": _designation(
            db, "T1003", "Bioquímica", "2", "A", [("jueves", "17:30", "19:45", 3)], 12,
            end=date(2026, 6, 5),
        ),
        "farmacologia_abre": _designation(
            db, "T1003", "Farmacología", "2", "B", [("sábado", "08:00", "10:15", 3)], 12,
            start=date(2026, 6, 1),
        ),
        "salud_publica_cerrada": _designation(
            db, "T1003", "Salud Pública", "4", "A", [("lunes", "18:00", "20:15", 3)], 12,
            end=date(2026, 5, 15),
        ),
        "patologia": _designation(db, "T1004", "Patología", "6", "A", [("miércoles", "08:00", "10:00", 2)], 8),
    }
    practice = {
        "clinica": _designation(
            db, "P2001", "Clínica Médica", "6", "P1", [("jueves", "08:00", "12:15", 6)], 24, practice=True,
        ),
        "pediatria": _designation(
            db, "P2001", "Pediatría", "7", "P2", [("martes", "14:00", "17:30", 4)], 16, practice=True,
        ),
        "cirugia": _designation(
            db, "P2002", "Cirugía", "8", "P1", [("viernes", "08:00", "11:00", 4)], 16, practice=True,
        ),
        "ginecologia_cierra": _designation(
            db, "P2003", "Ginecología", "8", "P2", [("lunes", "14:00", "17:30", 4)], 16, practice=True,
            end=date(2026, 6, 8),
        ),
        "cirugia_t1001": _designation(
            db, "T1001", "Cirugía", "8", "P3", [("sábado", "08:00", "10:15", 3)], 12, practice=True,
        ),
    }
    for designation in theory.values():
        _seed_coverage(db, designation, practice=False)
    for designation in practice.values():
        _seed_coverage(db, designation, practice=True)
    db.flush()
    return {name: designation.id for name, designation in {**theory, **practice}.items()}


def _exclusions(*items: dict) -> list[ExcludedDaySchema]:
    return [ExcludedDaySchema(**item) for item in items]


THEORY_EXCLUSIONS = [
    {"date": date(2026, 5, 28), "scope": "global", "reason": "Feriado"},
    {"date": date(2026, 6, 5), "scope": "semester", "semester_id": "3"},
    {"date": date(2026, 6, 2), "scope": "subject", "subject_id": "Fisiología", "group_id": "C", "semester_id": "5"},
]
PRACTICE_EXCLUSIONS = [
    {"date": date(2026, 5, 28), "scope": "global", "reason": "Feriado"},
    {"date": date(2026, 6, 4), "scope": "semester", "semester_id": "6"},
    {"date": date(2026, 6, 5), "scope": "subject", "subject_id": "Cirugía", "group_id": "P1", "semester_id": "8"},
]


def _scenarios(ids: dict[str, int]) -> dict[str, dict]:
    """Four configurations per generator: cut/month x attendance/full."""
    return {
        "theory_cut_attendance": dict(
            kind="theory", month=6, start_date=CUT_START, end_date=CUT_END, discount_mode="attendance",
            exclusions=THEORY_EXCLUSIONS,
            overrides={"T1001": "1500.00", f"T1002:{ids['fisiologia']}": "400.00"},
        ),
        "theory_cut_full": dict(
            kind="theory", month=6, start_date=CUT_START, end_date=CUT_END, discount_mode="full",
            exclusions=THEORY_EXCLUSIONS[:1],
            overrides={f"T1004:{ids['patologia']}": "500.00"},
        ),
        "theory_month_attendance": dict(
            kind="theory", month=6, start_date=None, end_date=None, discount_mode="attendance",
            exclusions=[], overrides={},
        ),
        "theory_month_full": dict(
            kind="theory", month=6, start_date=None, end_date=None, discount_mode="full",
            exclusions=THEORY_EXCLUSIONS, overrides={"T1001": "1000.00"},
        ),
        "practice_cut_attendance": dict(
            kind="practice", month=6, start_date=CUT_START, end_date=CUT_END, discount_mode="attendance",
            exclusions=PRACTICE_EXCLUSIONS,
            overrides={"P2001": "900.00", f"P2002:{ids['cirugia']}": "300.00"},
        ),
        "practice_cut_full": dict(
            kind="practice", month=6, start_date=CUT_START, end_date=CUT_END, discount_mode="full",
            exclusions=PRACTICE_EXCLUSIONS[:1],
            overrides={f"P2003:{ids['ginecologia_cierra']}": "250.00"},
        ),
        "practice_month_attendance": dict(
            kind="practice", month=6, start_date=None, end_date=None, discount_mode="attendance",
            exclusions=[], overrides={},
        ),
        "practice_month_full": dict(
            kind="practice", month=6, start_date=None, end_date=None, discount_mode="full",
            exclusions=PRACTICE_EXCLUSIONS, overrides={"P2001": "800.00"},
        ),
    }


def _detail_call(kind: str, db: Session, scenario: dict, *, with_exclusions: bool) -> dict:
    route = get_planilla_detail if kind == "theory" else get_practice_planilla_detail
    exclusions_json = (
        json.dumps([item.model_dump(mode="json") for item in _exclusions(*scenario["exclusions"])])
        if with_exclusions
        else None
    )
    return _capture(
        lambda: route(
            month=scenario["month"],
            year=2026,
            start_date=scenario["start_date"],
            end_date=scenario["end_date"],
            discount_mode=scenario["discount_mode"],
            excluded_days_json=exclusions_json,
            _=None,
            db=db,
        )
    )


def _output_row(db: Session, model) -> dict:
    row = db.query(model).one()
    return {
        column.name: getattr(row, column.name)
        for column in model.__table__.columns
        if column.name not in VOLATILE_COLUMNS
    } | {"file_name": Path(row.file_path).name}


def _run_scenario(db: Session, tmp_path: Path, name: str, scenario: dict) -> dict:
    kind = scenario["kind"]
    generator_cls = PlanillaGenerator if kind == "theory" else PracticePlanillaGenerator
    model = PlanillaOutput if kind == "theory" else PracticePlanillaOutput
    exclusions = _exclusions(*scenario["exclusions"])
    period = dict(
        start_date=scenario["start_date"], end_date=scenario["end_date"],
        discount_mode=scenario["discount_mode"], excluded_days=exclusions,
    )

    generator = generator_cls(output_dir=str(tmp_path))
    built = generator._build_planilla_data(db, scenario["month"], 2026, **period)
    preview_detail = _detail_call(kind, db, scenario, with_exclusions=True)

    result = generator.generate(
        db, scenario["month"], 2026, payment_overrides=scenario["overrides"], **period,
    )
    stored = db.query(model).one()
    salary_rows = calculation_snapshot_rows(stored.calculation_snapshot, stored.total_payment, require_profiles=True)
    salary_path = SalaryReportGenerator(output_dir=str(tmp_path)).generate_snapshot(
        rows=salary_rows, month=scenario["month"], year=2026,
        company_name="UNIPANDO GOLDEN", company_nit="1020304050",
    )
    return {
        "name": name,
        "build": {
            "rows": built[0],
            "detail_rows": built[1] if kind == "theory" else None,
            "warnings": built[-1],
        },
        "preview_detail": preview_detail,
        "result": dataclasses.replace(result, file_path=Path(result.file_path).name),
        "output_row": _output_row(db, model),
        "stored_detail": _detail_call(kind, db, scenario, with_exclusions=True),
        "stored_detail_without_request_exclusions": _detail_call(kind, db, scenario, with_exclusions=False),
        "workbook": _dump_workbook(result.file_path),
        "salary_workbook": _dump_workbook(salary_path),
    }


SCENARIO_NAMES = [
    "theory_cut_attendance", "theory_cut_full", "theory_month_attendance", "theory_month_full",
    "practice_cut_attendance", "practice_cut_full", "practice_month_attendance", "practice_month_full",
]


@pytest.mark.parametrize("name", SCENARIO_NAMES)
def test_golden_planilla_scenario(db: Session, tmp_path: Path, name: str) -> None:
    ids = _seed(db)
    scenario = _scenarios(ids)[name]
    _check(name, _run_scenario(db, tmp_path, name, scenario))


# ---------------------------------------------------------------------------
# The fixtures must actually exercise what the task says they cover
# ---------------------------------------------------------------------------


def _rows(name: str) -> list[dict]:
    return _load(name)["build"]["rows"]


@pytest.mark.skipif(UPDATE, reason="recording")
def test_golden_dataset_exercises_the_required_cases() -> None:
    cut = _rows("theory_cut_attendance")
    by_designation = {row["subject"]: row for row in cut}

    # Several designations for one teacher, retention vs billing vs neither.
    assert len([row for row in cut if row["teacher_ci"] == "T1001"]) == 3
    assert {row["has_retention"] for row in cut} == {True, False}
    assert by_designation["Patología"]["invoice_retention"] == "FACTURA"
    assert by_designation["Patología"]["has_retention"] is False
    assert by_designation["Fisiología"]["has_retention"] is True
    assert by_designation["Fisiología"]["retention_amount"] > 0

    # Attendance mode deducts, full mode never does.
    assert any(row["absent_hours"] > 0 for row in cut)
    assert all(row["absent_hours"] == 0 for row in _rows("theory_cut_full"))
    assert any("Modo sin descuentos — pago completo" in row["observations"] for row in _rows("theory_cut_full"))

    # Excluded days reach the daily grid.
    assert any("EXCLUDED" in row["daily_status"].values() for row in cut)

    # Closed / opened designations inside the cut; closed-before-cut is skipped.
    assert by_designation["Bioquímica"]["effective_to"] == "2026-06-05"
    assert by_designation["Farmacología"]["effective_from"] == "2026-06-01"
    assert "Salud Pública" not in by_designation

    # Overrides were applied in the persisted row and the workbook.
    output = _load("theory_cut_attendance")["output_row"]
    assert output["payment_overrides_json"] == {"T1001": "1500.00", "T1002:4": "400.00"}
    assert len(output["excluded_days_json"]) == 3

    practice = _rows("practice_cut_attendance")
    assert {row["teacher_ci"] for row in practice} == {"P2001", "P2002", "P2003", "T1001"}
    assert any(row["absent_hours"] > 0 for row in practice)
    assert any(row["has_retention"] for row in practice)
    assert any(row["has_retention"] is False and row["invoice_retention"] == "FACTURA" for row in practice)
    assert any(row["effective_to"] == "2026-06-08" for row in practice)

    for name in SCENARIO_NAMES:
        workbook = _load(name)["workbook"]
        assert len(workbook["sheets"]["Planilla Prácticas" if name.startswith("practice") else "Planilla"]["cells"]) > 100
        assert workbook["sheets"][next(iter(workbook["sheets"]))]["merged"]


# ---------------------------------------------------------------------------
# Failure payloads
# ---------------------------------------------------------------------------


def test_golden_error_payloads(db: Session, tmp_path: Path) -> None:
    ids = _seed(db)
    # Remove coverage for one designation of each kind to trigger the coverage guards.
    db.query(AttendanceRecord).filter(AttendanceRecord.designation_id == ids["fisiologia"]).delete()
    db.query(PracticeAttendanceLog).filter(PracticeAttendanceLog.designation_id == ids["cirugia"]).delete()
    db.flush()
    theory = PlanillaGenerator(output_dir=str(tmp_path))
    practice = PracticePlanillaGenerator(output_dir=str(tmp_path))

    errors = {
        "theory_missing_coverage": _capture(lambda: theory._build_planilla_data(db, 6, 2026)),
        "practice_missing_coverage": _capture(lambda: practice._build_planilla_data(db, 6, 2026)),
        "theory_unknown_override": _capture(
            lambda: theory.generate(db, 6, 2026, payment_overrides={"NOPE": "1.00"}, discount_mode="full")
        ),
        "practice_unknown_override": _capture(
            lambda: practice.generate(db, 6, 2026, payment_overrides={"NOPE": "1.00"}, discount_mode="full")
        ),
        "theory_incomplete_range": _capture(
            lambda: theory._build_planilla_data(db, 6, 2026, start_date=CUT_START, discount_mode="full")
        ),
        "theory_inverted_range": _capture(
            lambda: theory._build_planilla_data(
                db, 6, 2026, start_date=CUT_END, end_date=CUT_START, discount_mode="full"
            )
        ),
        "practice_range_too_large": _capture(
            lambda: practice._build_planilla_data(
                db, 6, 2026, start_date=date(2026, 4, 1), end_date=date(2026, 6, 30), discount_mode="full"
            )
        ),
        "theory_invalid_month": _capture(lambda: theory._build_planilla_data(db, 13, 2026, discount_mode="full")),
        "router_detail_missing_coverage": _detail_call(
            "theory", db, {"month": 6, "start_date": None, "end_date": None, "discount_mode": "attendance",
                           "exclusions": []}, with_exclusions=False,
        ),
    }
    assert errors["theory_missing_coverage"]["type"] == PayrollDataError.__name__
    assert errors["practice_missing_coverage"]["type"] == PracticePlanillaCoverageError.__name__
    _check("errors", errors)


def test_golden_invalid_schedule_and_contract_errors(db: Session, tmp_path: Path) -> None:
    _seed(db)
    broken = _designation(db, "T1004", "Rota", "6", "Z", [("lunes", "10:00", "09:00", 2)], 8)
    inverted = _designation(
        db, "T1004", "Contrato", "6", "Y", [("martes", "10:00", "12:00", 2)], 8,
        start=date(2026, 6, 10), end=date(2026, 6, 1),
    )
    generator = PlanillaGenerator(output_dir=str(tmp_path))
    errors = {
        "invalid_schedule": _capture(lambda: generator._build_planilla_data(db, 6, 2026, discount_mode="full")),
        "inverted_contract_after_schedule_fix": None,
    }
    broken.schedule_json = [{"dia": "lunes", "hora_inicio": "09:00", "hora_fin": "10:00", "horas_academicas": 2}]
    db.flush()
    errors["inverted_contract_after_schedule_fix"] = _capture(
        lambda: generator._build_planilla_data(db, 6, 2026, discount_mode="full")
    )
    assert inverted.id
    _check("errors_schedule_contract", errors)


# ---------------------------------------------------------------------------
# Pure helpers and the import surface
# ---------------------------------------------------------------------------


def test_golden_pure_helpers() -> None:
    t = theory_module
    schedule = [
        {"dia": "lunes", "hora_inicio": "08:00", "hora_fin": "10:00", "horas_academicas": 2},
        {"dia": "miércoles", "hora_inicio": "10:00", "hora_fin": "12:30", "horas_academicas": 3},
        {"dia": "sábado", "hora_inicio": "08:00", "hora_fin": "09:00", "horas_academicas": "x"},
    ]
    global_exclusion = ExcludedDaySchema(date=date(2026, 6, 3), scope="global")
    subject_exclusion = ExcludedDaySchema(
        date=date(2026, 6, 8), scope="subject", subject_id="Anatomía", group_id="A", semester_id="1",
    )
    designation = SimpleNamespace(
        id=9, semester="1", subject="Anatomía", group_code="A", monthly_hours=8,
        schedule_json=schedule[:2], contract_start_date=date(2026, 6, 10), contract_end_date=None,
    )
    daily = [  # hours cap/reconciliation mutate in place, so record the mutation too
        {date(2026, 6, 1): 2, date(2026, 6, 3): 3, date(2026, 6, 8): 2},
        {date(2026, 6, 3): "EXCLUDED"},
    ]
    t._reconcile_daily_hours(daily[0], daily[1], 4)
    contract_range = t._effective_designation_range(designation, 6, 2026)

    data = {
        "month_names": t.MONTH_NAMES,
        "weekday_letters": t.WEEKDAY_LETTERS,
        "get_month_from_name": [t._get_month_from_name(name) for name in ("Enero", "septiembre", "DICIEMBRE", "nope")],
        "resolve_period": {
            "month": t._resolve_payroll_period(2, 2028),
            "explicit": t._resolve_payroll_period(6, 2026, CUT_START, CUT_END),
        },
        "month_blocks": {
            "single": t._build_month_blocks(6, 2026),
            "cut": t._build_month_blocks(6, 2026, CUT_START, CUT_END),
            "three_months": t._build_month_blocks(6, 2026, date(2026, 4, 30), date(2026, 6, 30)),
            "same_month_cut": t._build_month_blocks(6, 2026, date(2026, 6, 3), date(2026, 6, 20)),
        },
        "day_window": {
            "month": len(t._build_day_window(2, 2026)),
            "cut": [t._build_day_window(6, 2026, CUT_START, CUT_END)[i] for i in (0, -1)],
        },
        "is_excluded": [
            t._is_excluded(date(2026, 6, 3), "1", "Anatomía", "A", [global_exclusion]),
            t._is_excluded(date(2026, 6, 4), "1", "Anatomía", "A", [global_exclusion]),
            t._is_excluded(date(2026, 6, 8), "1", "Anatomía", "A", [subject_exclusion]),
            t._is_excluded(date(2026, 6, 8), "2", "Anatomía", "A", [subject_exclusion]),
        ],
        "index_schedule": t._index_schedule_by_weekday(schedule),
        "expand_daily": t._expand_schedule_to_daily(schedule, date(2026, 6, 1), date(2026, 6, 14)),
        "period_hours": [
            t._calculate_period_hours(schedule, date(2026, 6, 1), date(2026, 6, 14)),
            t._calculate_period_hours(
                schedule, date(2026, 6, 1), date(2026, 6, 14), "1", "Anatomía", "A", [global_exclusion],
            ),
        ],
        "expand_slots": t._expand_schedule_to_slots(schedule[:2], date(2026, 6, 1), date(2026, 6, 14), designation_id=9),
        "parse_time": [t._parse_schedule_time(raw) for raw in ("8:05", "x", 5, time(9, 30))],
        "effective_range": contract_range,
        "base_hours": [
            t._calculate_designation_base_hours(designation, contract_range, [global_exclusion]),
            t._calculate_designation_base_hours(
                SimpleNamespace(**{**vars(designation), "contract_start_date": None}),
                t._effective_designation_range(
                    SimpleNamespace(**{**vars(designation), "contract_start_date": None}), 6, 2026,
                ),
                [subject_exclusion],
            ),
        ],
        "reconciled": daily,
        "invalid_slot": _capture(
            lambda: t._expand_schedule_to_slots(schedule, date(2026, 6, 1), date(2026, 6, 14), designation_id=9)
        ),
        "reconcile_mismatch": _capture(lambda: t._reconcile_daily_hours({date(2026, 6, 1): 1}, {}, 5)),
        "practice_shares_helpers": [
            practice_module._is_excluded is t._is_excluded,
            practice_module._build_month_blocks is t._build_month_blocks,
            practice_module.PlanillaRow is t.PlanillaRow,
            issubclass(practice_module.PracticePlanillaCoverageError, t.PayrollDataError),
        ],
    }
    _check("helpers", data)


LEGACY_MODULES = {"app.services.planilla_generator", "app.services.practice_planilla_generator"}
IMPORTED_CONSTANTS = {"WEEKDAY_MAP", "TYPE_CHECKING"}  # constants the legacy modules only imported from elsewhere


def _surface(module) -> dict[str, object]:
    """Names the legacy modules defined (or re-exported from each other) plus their constants."""
    surface: dict[str, object] = {}
    for name, value in vars(module).items():
        if name.startswith("__"):
            continue
        own_object = (
            (isinstance(value, type) or callable(value))
            and getattr(value, "__module__", "") in LEGACY_MODULES
        )
        constant = name.isupper() and not callable(value) and name not in IMPORTED_CONSTANTS
        if own_object or constant or name == "logger":
            primitive = isinstance(value, (str, int, float, bool, dict, tuple)) and constant
            surface[name] = _plain(value) if primitive else "object"
    return surface


def test_golden_import_surface_is_preserved() -> None:
    surfaces = {
        "app.services.planilla_generator": _surface(theory_module),
        "app.services.practice_planilla_generator": _surface(practice_module),
    }
    if UPDATE:
        _check("import_surface", surfaces)
        return
    recorded = _load("import_surface")
    for module_name, module in (
        ("app.services.planilla_generator", theory_module),
        ("app.services.practice_planilla_generator", practice_module),
    ):
        missing = [name for name in recorded[module_name] if not hasattr(module, name)]
        assert not missing, f"{module_name} lost names: {missing}"
        for name, value in recorded[module_name].items():
            if value != "object":
                assert _plain(getattr(module, name)) == value, f"{module_name}.{name} changed"
