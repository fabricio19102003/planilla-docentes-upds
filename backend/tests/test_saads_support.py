"""Builders shared by the SAADS tests: letter tables, SAADS registration reports and sent tickets."""
from __future__ import annotations

import io
from typing import Any, Iterable, Optional

from openpyxl import Workbook

from tests.test_reenrollment_api import ADMIN, PORTAL
from tests.test_reenrollment_api import _student_token
from tests.test_student_accounts import _as

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
PERIOD_I_2027 = "1 / 1 / 2027"
PERIOD_II_2026 = "2 / 1 / 2026"
# The seven regular subjects of semester 3 in curriculum order.
SEMESTER_3 = ["FUN 0300", "FUN 0310", "CIR 0300", "SCP 0300", "INF 0310", "CBC 0300", "LIN 0330"]


def offering(code: str, subject: str, letter: str, students: Iterable[tuple[str, str]], name: str = "Materia",
             period: str = PERIOD_I_2027, padded: bool = True) -> dict[str, Any]:
    return {"code": code, "subject": subject, "letter": letter, "students": list(students), "name": name,
            "period": period, "padded": padded}


def report_xlsx(offerings: list[dict[str, Any]], extra_empty_sheet: bool = False) -> bytes:
    """A workbook with the layout of the old SAADS report: one sheet per opened subject."""
    workbook = Workbook()
    workbook.remove(workbook.active)
    for number, item in enumerate(offerings, start=1):
        sheet = workbook.create_sheet(f"Hoja{number}")
        gap = " " * 21 if item["padded"] else " "
        sheet["G2"] = f"Código:  {item['code']}           "
        sheet["E4"] = item["period"]
        sheet["G4"] = "DOCENTE DE PRUEBA "
        sheet["E5"] = f"{item['subject']}{gap}{item['letter']}"
        sheet["F5"] = item["name"]
        sheet["E6"] = "AULA 01   LUN Y JUE 11:20-12:05"
        for index, (document, student) in enumerate(item["students"], start=1):
            sheet.cell(row=7 + index, column=2, value=str(index))
            sheet.cell(row=7 + index, column=3, value=document)
            sheet.cell(row=7 + index, column=4, value=f"    {student}")
    if extra_empty_sheet:
        workbook.create_sheet("Vacia")
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def upload_report(client, window_id: int, content: bytes, name: str = "reporte.xlsx"):
    return client.post(f"{ADMIN}/windows/{window_id}/saads-report", files={"file": (name, content, XLSX)})


def upload_letters(client, window_id: int, content: bytes, name: str = "letras.xlsx"):
    return client.post(f"{ADMIN}/windows/{window_id}/saads-letters/import", files={"file": (name, content, XLSX)})


def set_letters(client, window_id: int, entries: list[dict[str, Any]]):
    return client.put(f"{ADMIN}/windows/{window_id}/saads-letters", json={"entries": entries})


def default_letters(client, window_id: int, world: dict[str, Any], main: str = "A", night: str = "B",
                    first: str = "C"):
    """Group-wide letters for the three ready groups of the ``world`` fixture of test_reenrollment_api."""
    groups = world["groups"]
    response = set_letters(client, window_id, [
        {"group_id": groups["M-01"].id, "subject_code": None, "letter": main},
        {"group_id": groups["N-01"].id, "subject_code": None, "letter": night},
        {"group_id": groups["S1-M-01"].id, "subject_code": None, "letter": first},
    ])
    assert response.status_code == 200, response.text
    return response.json()


def send(client, student, group, paid: bool = True) -> int:
    """The student sends a ticket to ``group``; returns the request id."""
    token = _student_token(client, student, paid=paid)
    response = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token), json={"main_group_id": group.id})
    assert response.status_code == 200, response.text
    return response.json()["id"]


def regular_registrations(document: str, name: str, letter: str, codes: Optional[list[str]] = None):
    """(offering code, subject code, letter, student) tuples for a student registered in ``codes`` with one letter."""
    return [(code, letter, document, name) for code in (codes or SEMESTER_3)]


def report_for(registrations: Iterable[tuple[str, str, str, str]], period: str = PERIOD_I_2027) -> bytes:
    """A report with one offering per (subject, letter) holding every student registered in it."""
    grouped: dict[tuple[str, str], list[tuple[str, str]]] = {}
    for subject, letter, document, name in registrations:
        grouped.setdefault((subject, letter), []).append((document, name))
    items = [
        offering(str(1000 + index), subject.replace(" ", "-"), letter, students, name=subject, period=period)
        for index, ((subject, letter), students) in enumerate(sorted(grouped.items()), start=1)
    ]
    return report_xlsx(items)
