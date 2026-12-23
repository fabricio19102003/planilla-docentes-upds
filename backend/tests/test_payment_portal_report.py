"""Reading the payment-portal XLSX report (reenrollment-launch-readiness S3)."""
from __future__ import annotations

from datetime import datetime
from decimal import Decimal

import pytest

from app.services import payment_portal_report as report
from tests.payments_support import HEADER, PAID_AT, row, xlsx

ROWS_INVALID = "El reporte tiene filas inválidas: no se importó nada"


def _errors(content: bytes) -> tuple[str, list[dict]]:
    with pytest.raises(report.ReportError) as raised:
        report.read_report(content)
    return raised.value.message, raised.value.errors


def test_a_valid_report_is_read_row_by_row_with_every_plantilla_period_and_cuota():
    rows = report.read_report(xlsx([
        row(document="ab-12 34x", monto="150,5", code="C-1", paid_at="23/10/2026 03:15:42 p. m."),
        row(plantilla="MEDICINAROT", document=7654321, monto=99, code="C-2", estado="vencido", anio=2026, periodo=2,
            cuota="Cuota 3"),
        row(code="C-3", estado=" Pendiente ", cuota=" cuota 12 "),
    ], extra_sheet=True))

    assert [(r.number, r.plantilla, r.year, r.period, r.cuota, r.document_original, r.document_normalized, r.code,
             r.amount, r.estado, r.paid_at) for r in rows] == [
        (2, "MED SIN BECA", 2027, 1, 1, "ab-12 34x", "AB1234X", "C-1", Decimal("150.50"), "PAGADO",
         datetime(2026, 10, 23, 19, 15, 42)),  # Bolivia is UTC-4, no daylight saving
        (3, "MEDICINAROT", 2026, 2, 3, "7654321", "7654321", "C-2", Decimal("99.00"), "VENCIDO", None),
        (4, "MED SIN BECA", 2027, 1, 12, "PAY-1234", "PAY1234", "C-3", Decimal("150.00"), "PENDIENTE", None),
    ]


@pytest.mark.parametrize("text,expected", [
    ("23/10/2026 12:05:00 a. m.", datetime(2026, 10, 23, 4, 5, 0)),
    ("23/10/2026 12:30:00 p. m.", datetime(2026, 10, 23, 16, 30, 0)),
    ("1/2/2026 09:00:00 a. m.", datetime(2026, 2, 1, 13, 0, 0)),
    ("23/10/2026\u00a003:15:42\u202fp.\u00a0m.", datetime(2026, 10, 23, 19, 15, 42)),
    ("23/10/2026 03:15:42\u202fp.\u202fm.", datetime(2026, 10, 23, 19, 15, 42)),
    ("23/10/2026 03:15:42 P. M.", datetime(2026, 10, 23, 19, 15, 42)),
])
def test_the_payment_date_is_read_as_bolivia_time(text, expected):
    assert report.read_report(xlsx([row(paid_at=text)]))[0].paid_at == expected


def test_a_payment_date_stored_as_an_excel_date_is_bolivia_time_too():
    assert report.read_report(xlsx([row(paid_at=datetime(2026, 10, 23, 15, 15, 42))]))[0].paid_at == datetime(
        2026, 10, 23, 19, 15, 42)


@pytest.mark.parametrize("overrides,message", [
    ({"plantilla": ""}, "Plantilla vacía"),
    ({"plantilla": "P" * 81}, "Plantilla inválida"),
    ({"document": ""}, "Documento de identidad vacío"),
    ({"document": "---"}, "Documento de identidad inválido"),
    ({"document": "1" * 81}, "Documento de identidad inválido"),
    ({"monto": "abc"}, "Monto inválido"),
    ({"monto": "123456789"}, "Monto inválido"),
    ({"monto": "10.123"}, "Monto inválido"),
    ({"monto": ""}, "Monto inválido"),
    ({"estado": "PAGADA"}, "Estado de pago desconocido"),
    ({"paid_at": None}, "PAGADO sin fecha de pago"),
    ({"paid_at": "31/02/2026 03:15:42 p. m."}, "Fecha de pago inválida"),
    ({"paid_at": "23/10/2026 13:15:42 p. m."}, "Fecha de pago inválida"),
    ({"paid_at": "23/10/2026 00:15:42 a. m."}, "Fecha de pago inválida"),
    ({"paid_at": "2026-10-23"}, "Fecha de pago inválida"),
    ({"code": ""}, "Código de cuota vacío"),
    ({"code": "C" * 81}, "Código de cuota inválido"),
    ({"anio": ""}, "Año inválido"),
    ({"anio": "26"}, "Año inválido"),
    ({"anio": "dos mil"}, "Año inválido"),
    ({"periodo": ""}, "Periodo inválido"),
    ({"periodo": "0"}, "Periodo inválido"),
    ({"periodo": "10"}, "Periodo inválido"),
    ({"periodo": "II"}, "Periodo inválido"),
    ({"cuota": ""}, "Cuota inválida"),
    ({"cuota": "Cuota"}, "Cuota inválida"),
    ({"cuota": "Cuota 0"}, "Cuota inválida"),
    ({"cuota": "Primera"}, "Cuota inválida"),
])
def test_an_invalid_row_refuses_the_whole_file_with_its_row_number(overrides, message):
    content = xlsx([row(code="OK-1"), row(**{"code": "BAD-1", **overrides})])

    refusal, errors = _errors(content)

    assert (refusal, errors) == (ROWS_INVALID, [{"row": 3, "message": message}])


def test_the_first_reason_that_applies_wins_in_the_documented_order():
    content = xlsx([row(anio="x", periodo="x", document="", cuota="x")])
    assert _errors(content)[1] == [{"row": 2, "message": "Año inválido"}]
    content = xlsx([row(periodo="x", document="", cuota="x")])
    assert _errors(content)[1] == [{"row": 2, "message": "Periodo inválido"}]
    content = xlsx([row(document="", monto="x", estado="??", code="")])
    assert _errors(content)[1] == [{"row": 2, "message": "Documento de identidad vacío"}]
    content = xlsx([row(monto="x", estado="??", code="")])
    assert _errors(content)[1] == [{"row": 2, "message": "Monto inválido"}]
    content = xlsx([row(estado="??", code="")])
    assert _errors(content)[1] == [{"row": 2, "message": "Estado de pago desconocido"}]
    content = xlsx([row(paid_at=None, code="")])
    assert _errors(content)[1] == [{"row": 2, "message": "PAGADO sin fecha de pago"}]
    content = xlsx([row(code="", cuota="x")])
    assert _errors(content)[1] == [{"row": 2, "message": "Código de cuota vacío"}]


def test_a_repeated_cuota_code_is_refused_on_its_second_row():
    refusal, errors = _errors(xlsx([row(code="C-1"), row(code="C-2"), row(code="C-1")]))

    assert (refusal, errors) == (ROWS_INVALID, [{"row": 4, "message": "Código de cuota repetido"}])


def test_only_the_paid_rows_need_a_payment_date_and_other_states_ignore_it():
    rows = report.read_report(xlsx([row(estado="VENCIDO", paid_at="no es una fecha", code="C-9")]))

    assert (rows[0].estado, rows[0].paid_at) == ("VENCIDO", None)


def test_at_most_200_errors_are_returned_but_the_file_is_still_refused():
    refusal, errors = _errors(xlsx([row(code=f"C-{n}", monto="x") for n in range(250)]))

    assert refusal == ROWS_INVALID
    assert len(errors) == 200
    assert errors[0] == {"row": 2, "message": "Monto inválido"}
    assert errors[-1]["row"] == 201


def test_blank_rows_are_skipped_and_the_numbers_stay_the_ones_of_the_file():
    rows = report.read_report(xlsx([row(code="C-1"), [None] * 9, row(code="C-2")]))

    assert [(r.number, r.code) for r in rows] == [(2, "C-1"), (4, "C-2")]


def test_a_missing_column_is_named_and_refuses_the_file():
    refusal, errors = _errors(xlsx([], header=[h for h in HEADER if h not in ("Monto", "Fecha Pago")]))

    assert refusal == "Al reporte le falta la columna «Monto»"
    assert errors == [{"row": 1, "message": "Al reporte le falta la columna «Monto»"},
                      {"row": 1, "message": "Al reporte le falta la columna «Fecha Pago»"}]


def test_a_missing_period_or_cuota_column_is_named_too():
    refusal, errors = _errors(xlsx([], header=[h for h in HEADER if h not in ("Año", "Periodo", "Cuota")]))

    assert refusal == "Al reporte le falta la columna «Año»"
    assert [e["message"] for e in errors] == ["Al reporte le falta la columna «Año»",
                                              "Al reporte le falta la columna «Periodo»",
                                              "Al reporte le falta la columna «Cuota»"]


def test_columns_are_found_by_name_not_position_and_the_other_columns_are_ignored():
    header = ["Nombre", "Cuota", "Estado Pago Nombre", "Código Cuota", "Periodo", "Monto", "Documento de Identidad",
              "Año", "Plantilla", "Fecha Pago", "Estado Pago Id"]
    content = xlsx([["Ana", "Cuota 2", "PAGADO", "C-1", "2", "10", "123", "2026", "P", PAID_AT, "1"]], header=header)

    assert [(r.plantilla, r.year, r.period, r.cuota, r.document_normalized, r.code, r.estado)
            for r in report.read_report(content)] == [("P", 2026, 2, 2, "123", "C-1", "PAGADO")]



@pytest.mark.parametrize("content,message", [
    (b"", "El archivo está vacío"),
    (b"esto no es un excel", "No se pudo leer el archivo: sube el reporte como Excel (.xlsx)"),
    (xlsx([]), "El reporte no tiene filas"),
], ids=["empty-file", "not-an-excel", "headers-only"])
def test_unreadable_empty_and_headers_only_files_are_refused(content, message):
    assert _errors(content) == (message, [])
