"""Reading and importing the SAADS registration report (saads-audit S3)."""
from __future__ import annotations

from io import BytesIO

import pytest
from openpyxl import Workbook

from app.models.activity_log import ActivityLog
from app.models.saads import SaadsReportImport, SaadsReportRegistration
from app.services import saads_report
from app.services.payment_portal_report import ReportError
from tests.test_reenrollment_api import ADMIN, _window, frozen_today, world  # noqa: F401  (fixtures)
from tests.test_saads_support import PERIOD_II_2026, offering, report_xlsx, upload_report


def _three_sheets(period=PERIOD_II_2026):
    return report_xlsx([
        offering("2926", "MRF-0100", "D", [("I-109011142-86", "Alves De Figueredo Rodrigo"), ("GOOD-API", "Bueno Uno")],
                 name="Anatomía Humana I", period=period),
        offering("2927", "SPC-0100", "A", [("GOOD-API", "Bueno Uno")], name="Salud Pública", period=period,
                 padded=False),
        offering("2928", "SVB 0800", "J", [("e-61481585", "Cerwall Isuiza"), ("E 61481585", "Cerwall Isuiza")],
                 name="Valores", period=period),
    ])


def test_the_parser_reads_offerings_letters_documents_and_the_period():
    report = saads_report.parse_report(_three_sheets())

    assert report.period_code == "II/2026"
    first, second, third = report.offerings
    assert (first.code, first.subject_code, first.letter, first.name) == ("2926", "MRF 0100", "D", "Anatomía Humana I")
    assert [(r.document_normalized, r.document_original, r.name) for r in first.registrations] == [
        ("I10901114286", "I-109011142-86", "Alves De Figueredo Rodrigo"), ("GOODAPI", "GOOD-API", "Bueno Uno"),
    ]
    # The SAADS codes SPC 0100 and SVB 0800 are SIPAD's SCP 0100 and CVB 0800; the letter may sit right after the code.
    assert (second.subject_code, second.letter, third.subject_code, third.letter) == ("SCP 0100", "A", "CVB 0800", "J")
    # The same student twice in a sheet (written two ways) counts once.
    assert [r.document_normalized for r in third.registrations] == ["E61481585"]
    assert report.students == 3


@pytest.mark.parametrize("period,term", [("1 / 1 / 2027", "I/2027"), ("2/1/2026", "II/2026")])
def test_the_period_is_the_term_of_the_first_number(period, term):
    content = report_xlsx([offering("1", "MRF-0100", "A", [], period=period)])
    assert saads_report.parse_report(content).period_code == term


def test_the_import_stores_the_report_and_lists_unknown_documents(client, db_session, world):
    window = _window(client)
    content = report_xlsx([
        offering("2926", "MRF-0100", "D", [("GOOD-API", "Bueno Uno"), ("NOBODY-1", "Nadie Uno")],
                 period="1 / 1 / 2027"),
        offering("2927", "FUN-0300", "A", [("GOOD-API", "Bueno Uno"), ("NOBODY-1", "Nadie Uno")], period="1 / 1 / 2027"),
    ])

    response = upload_report(client, window["id"], content, "reporte-saads-antiguo.xlsx")

    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["period"], body["offerings"], body["students"], body["replaced"]) == ("I/2027", 2, 2, False)
    assert body["unknown_documents"] == ["NOBODY-1"]
    receipt = db_session.get(SaadsReportImport, body["import_id"])
    assert (receipt.window_id, receipt.file_name, receipt.is_current, receipt.period_code) == (
        window["id"], "reporte-saads-antiguo.xlsx", True, "I/2027")
    rows = db_session.query(SaadsReportRegistration).filter_by(import_id=receipt.id).all()
    assert len(rows) == 4
    mine = next(r for r in rows if r.document_number_normalized == "GOODAPI" and r.offering_code == "2926")
    assert (mine.subject_code, mine.letter, mine.document_original, mine.student_id) == (
        "MRF 0100", "D", "GOOD-API", world["good"].id)
    assert next(r for r in rows if r.document_number_normalized == "NOBODY1").student_id is None
    log = db_session.query(ActivityLog).filter_by(action="import_saads_report").one()
    assert (log.category, log.details["offerings"], log.details["file_name"]) == (
        "reenrollment", 2, "reporte-saads-antiguo.xlsx")


def test_reimporting_replaces_the_current_report_and_keeps_the_history(client, db_session, world):
    window = _window(client)
    first = upload_report(client, window["id"], report_xlsx(
        [offering("1", "MRF-0100", "D", [("GOOD-API", "Bueno")], period="1 / 1 / 2027")]), "uno.xlsx").json()

    second = upload_report(client, window["id"], report_xlsx(
        [offering("1", "MRF-0100", "E", [("GOOD-API", "Bueno"), ("FAIL-API", "Malo")], period="1 / 1 / 2027")]),
        "dos.xlsx").json()

    assert (second["replaced"], second["students"]) == (True, 2)
    imports = client.get(f"{ADMIN}/windows/{window['id']}/saads-report/imports").json()
    assert [(i["id"], i["file_name"], i["is_current"], i["offerings"], i["students"]) for i in imports] == [
        (second["import_id"], "dos.xlsx", True, 1, 2), (first["import_id"], "uno.xlsx", False, 1, 1),
    ]
    assert imports[0]["period"] == "I/2027" and imports[0]["user"] and imports[0]["imported_at"]
    assert db_session.query(SaadsReportImport).filter_by(is_current=True).count() == 1
    assert db_session.query(SaadsReportRegistration).count() == 3  # the history keeps the old rows


def test_a_report_of_another_period_is_refused(client, db_session, world):
    window = _window(client)

    response = upload_report(client, window["id"], _three_sheets())

    assert response.status_code == 422
    body = response.json()
    assert body["detail"] == "El reporte es de II/2026 y la ventana es I/2027"
    assert body["errors"] == [{"sheet": None, "row": None, "message": "El reporte es de II/2026 y la ventana es I/2027"}]
    assert db_session.query(SaadsReportImport).count() == 0


def test_a_bad_sheet_refuses_the_whole_report_with_sheet_errors(client, db_session, world):
    window = _window(client)
    good = offering("1", "MRF-0100", "D", [("GOOD-API", "Bueno")], period="1 / 1 / 2027")
    content = report_xlsx([good])
    workbook_bytes = _with_broken_sheets(content)

    response = upload_report(client, window["id"], workbook_bytes)

    assert response.status_code == 422
    assert response.json()["errors"] == [
        {"sheet": "Rota", "row": None, "message": "No se encontró el código de la oferta («Código: 1234»)"},
        {"sheet": "Rota", "row": None, "message": "No se encontró el período («1 / 1 / 2027»)"},
        {"sheet": "Rota", "row": None, "message": "No se encontró la materia y la letra («MRF-0100  D»)"},
        {"sheet": "SinDocumento", "row": 8, "message": "El estudiante 1 no tiene documento"},
    ]
    assert db_session.query(SaadsReportImport).count() == 0
    assert db_session.query(SaadsReportRegistration).count() == 0


def _with_broken_sheets(content: bytes) -> bytes:
    from openpyxl import load_workbook

    workbook = load_workbook(BytesIO(content))
    broken = workbook.create_sheet("Rota")
    broken["B3"] = "algo que no es un reporte"
    sheet = workbook.create_sheet("SinDocumento")
    sheet["G2"], sheet["E4"], sheet["E5"], sheet["F5"] = "Código: 77", "1 / 1 / 2027", "MRF-0200   A", "Anatomía II"
    sheet["B8"], sheet["D8"] = "1", "Sin Documento"
    buffer = BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def test_an_unknown_period_number_or_a_mix_of_periods_is_refused():
    with pytest.raises(ReportError) as unknown:
        saads_report.parse_report(report_xlsx([offering("1", "MRF-0100", "A", [], period="3 / 1 / 2027")]))
    assert unknown.value.errors[0]["message"] == "Período no reconocido: «3 / 1 / 2027»"

    with pytest.raises(ReportError) as mixed:
        saads_report.parse_report(report_xlsx([
            offering("1", "MRF-0100", "A", [], period="1 / 1 / 2027"),
            offering("2", "MRF-0200", "A", [], period="2 / 1 / 2026")]))
    assert mixed.value.message == "El reporte mezcla períodos: I/2027 y II/2026"

    with pytest.raises(ReportError) as repeated:
        saads_report.parse_report(report_xlsx([
            offering("1", "MRF-0100", "A", [], period="1 / 1 / 2027"),
            offering("1", "MRF-0200", "A", [], period="1 / 1 / 2027")]))
    assert repeated.value.errors[0]["message"] == "El código de oferta 1 se repite (hoja Hoja2)"


def test_an_unreadable_or_empty_file_is_refused(client, world):
    window = _window(client)
    garbage = upload_report(client, window["id"], b"not an excel")
    assert (garbage.status_code, garbage.json()["detail"]) == (422, "No se pudo leer el archivo: sube el reporte como Excel (.xlsx)")
    empty = upload_report(client, window["id"], b"")
    assert (empty.status_code, empty.json()["detail"]) == (422, "El archivo está vacío")
    workbook = Workbook()
    buffer = BytesIO()
    workbook.save(buffer)
    blank = upload_report(client, window["id"], buffer.getvalue())
    assert (blank.status_code, blank.json()["detail"]) == (422, "El reporte no tiene hojas con materias")


@pytest.mark.parametrize("method,path", [
    ("post", "/windows/1/saads-report"), ("get", "/windows/1/saads-report/imports"),
])
def test_the_report_endpoints_are_admin_only(client, db_session, method, path):
    from app.models.user import User
    from app.services.auth_service import auth_service

    authorization = client.headers.pop("Authorization")
    try:
        assert getattr(client, method)(f"{ADMIN}{path}").status_code == 401
        docente = User(ci="SAADS-REPORT-DOCENTE", full_name="Docente", role="docente", is_active=True,
                       password_hash=auth_service.hash_password("testpass123"))
        db_session.add(docente)
        db_session.flush()
        client.headers["Authorization"] = "Bearer " + auth_service.create_access_token(
            {"sub": str(docente.id), "role": "docente"})
        assert getattr(client, method)(f"{ADMIN}{path}").status_code == 403
    finally:
        client.headers["Authorization"] = authorization


# ── Resource limits (verifier probe) ─────────────────────────────────────────

def test_a_sheet_with_too_many_rows_is_refused_before_storing_anything(monkeypatch):
    monkeypatch.setattr(saads_report, "MAX_ROWS_PER_SHEET", 50)
    rows = [(f"I-{n:08d}", f"Estudiante {n}") for n in range(80)]
    content = report_xlsx([offering("2926", "MRF-0100", "D", rows)])

    with pytest.raises(ReportError) as refused:
        saads_report.parse_report(content)

    assert "demasiadas filas" in refused.value.message


def test_a_workbook_with_too_many_sheets_is_refused(monkeypatch):
    monkeypatch.setattr(saads_report, "MAX_SHEETS", 2)
    content = report_xlsx([offering(str(2926 + n), "MRF-0100", letter, [("I-1", "A")]) for n, letter in enumerate("DEF")])

    with pytest.raises(ReportError) as refused:
        saads_report.parse_report(content)

    assert "demasiadas hojas" in refused.value.message
