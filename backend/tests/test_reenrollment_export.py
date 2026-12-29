"""Excel export of the re-enrollment inbox (reenrollment-launch-readiness S9)."""
from __future__ import annotations

from io import BytesIO

import pytest
from openpyxl import load_workbook

from app.models.activity_log import ActivityLog
from app.services import reenrollment
from app.database import get_db
from app.main import app
from tests.payments_support import row as cuota_row, upload, xlsx
from tests.test_reenrollment_api import (
    ADMIN, PORTAL, TODAY, _assign, _group, _migratory, _ready, _student_token, _window,
)
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as

# These tests start from a request Finance has in order: the plantillas are not what they check.
pytestmark = pytest.mark.usefixtures("finance_in_order")

EXPORT = f"{ADMIN}/requests/export.xlsx"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
HEADERS = ["CI", "Nombre", "Extranjero", "Semestre", "Grupo", "Turno", "Estado", "Beca", "Materias recursadas",
           "Materias pendientes", "Estado de pago", "Enviada", "Atendida", "Observación", "Responsable",
           "Plan del semestre", "Revisión de Registro", "Letras SAADS"]


@pytest.fixture(autouse=True)
def frozen_today(monkeypatch):
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: TODAY)


def _sheet(response):
    assert response.status_code == 200, response.text
    return load_workbook(BytesIO(response.content)).worksheets[0]


def _rows(response):
    sheet = _sheet(response)
    return [dict(zip(HEADERS, row)) for row in sheet.iter_rows(min_row=2, values_only=True)]


def _send(client, student, main):
    token = _student_token(client, student)
    if student.is_foreign:
        _migratory(next(app.dependency_overrides[get_db]()), student)
    sent = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token), json={"main_group_id": main.id})
    assert sent.status_code == 200, sent.text
    return sent.json()["id"]


@pytest.fixture
def world(client, db_session):
    failing = _load(db_session, "FAIL-XLS", [
        ("Inglés Técnico I LIN-0130", "Reprobado", 40, I_2026),
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    good = _load(db_session, "GOOD-XLS", [
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    foreign = _load(db_session, "FOR-XLS", [
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    foreign.is_foreign = True
    night, morning, retakes = (_group(db_session, 3, "N-01", shift="N"), _group(db_session, 3, "M-01"),
                               _group(db_session, 1, "M-01"))
    _ready(db_session, night, morning, retakes)
    _window(client)
    ids = {
        "failing": _send(client, failing, night),
        "good": _send(client, good, morning),
        "foreign": _send(client, foreign, morning),
    }
    _assign(client, ids["failing"], "LIN 0130", retakes)  # Registro gives the retaken subject its group
    return {"ids": ids, "night": night, "morning": morning, "retakes": retakes, "good": good, "failing": failing}


def test_the_export_is_an_xlsx_download_with_the_spec_columns_in_order(client, world, db_session):
    response = client.get(EXPORT)

    assert response.status_code == 200
    assert response.headers["content-type"] == XLSX
    assert response.headers["content-disposition"].startswith("attachment; filename=")
    assert response.headers["x-content-type-options"] == "nosniff"
    sheet = _sheet(response)
    assert [cell.value for cell in sheet[1]] == HEADERS
    assert db_session.query(ActivityLog).filter_by(action="export_reenrollment_requests").count() == 1


def test_there_is_one_row_per_request_with_its_data(client, world):
    rows = {row["CI"]: row for row in _rows(client.get(EXPORT))}

    assert set(rows) == {"FAIL-XLS", "GOOD-XLS", "FOR-XLS"}
    failing = rows["FAIL-XLS"]
    assert failing["Nombre"] == world["failing"].full_name
    assert (failing["Extranjero"], failing["Semestre"], failing["Grupo"], failing["Turno"]) == ("No", 3, "N-01", "N")
    assert failing["Estado"] == "Pendiente"
    assert failing["Beca"] == "Sin beca"
    assert failing["Plan del semestre"] == "Sin beca"  # 8 subjects taken of the 7 of the semester
    assert failing["Revisión de Registro"] in (None, "")
    assert failing["Materias recursadas"] == "LIN 0130 Inglés Técnico I (M-01)"
    assert failing["Materias pendientes"] in (None, "")
    assert failing["Enviada"] and "/" in failing["Enviada"]
    assert failing["Atendida"] in (None, "")
    assert failing["Observación"] in (None, "")
    assert rows["FOR-XLS"]["Extranjero"] == "Sí"
    assert rows["GOOD-XLS"]["Materias recursadas"] in (None, "")


def test_the_inbox_filters_apply_to_the_export(client, world):
    ids = world["ids"]
    client.post(f"{ADMIN}/requests/{ids['good']}/observe", json={"reason": "otro", "message": "Falta un papel"})

    def cis(**params):
        return sorted(row["CI"] for row in _rows(client.get(EXPORT, params=params)))

    assert cis() == ["FAIL-XLS", "FOR-XLS", "GOOD-XLS"]
    assert cis(status="observada") == ["GOOD-XLS"]
    assert cis(status="pendiente") == ["FAIL-XLS", "FOR-XLS"]
    assert cis(foreign="true") == ["FOR-XLS"]
    assert cis(foreign="false") == ["FAIL-XLS", "GOOD-XLS"]
    assert cis(search="fail") == ["FAIL-XLS"]
    assert cis(semester=3) == ["FAIL-XLS", "FOR-XLS", "GOOD-XLS"]
    assert cis(semester=5) == []
    assert cis(group_id=world["night"].id) == ["FAIL-XLS"]
    assert cis(group_id=world["retakes"].id) == ["FAIL-XLS"]
    window_id = client.get(f"{ADMIN}/windows").json()[0]["id"]
    assert cis(window_id=window_id) == ["FAIL-XLS", "FOR-XLS", "GOOD-XLS"]


def test_observed_requests_carry_their_observation_and_handled_time(client, world):
    ids = world["ids"]
    client.post(f"{ADMIN}/requests/{ids['good']}/observe", json={"reason": "pago_pendiente", "message": "Falta pagar"})

    observed = {row["CI"]: row for row in _rows(client.get(EXPORT, params={"status": "observada"}))}

    assert observed["GOOD-XLS"]["Estado"] == "Observada"
    assert observed["GOOD-XLS"]["Observación"] == "Pago pendiente: Falta pagar"
    assert observed["GOOD-XLS"]["Atendida"]


def test_cancelled_requests_are_filterable(client, world):
    cancelled = client.post(f"{ADMIN}/requests/{world['ids']['good']}/annul", json={"reason": "Datos duplicados"})
    assert cancelled.status_code == 200, cancelled.text

    rows = _rows(client.get(EXPORT, params={"status": "anulada"}))

    assert [(row["CI"], row["Estado"]) for row in rows] == [("GOOD-XLS", "Anulada")]


def test_the_payment_status_column_follows_the_payment_control(client, world):
    before = {row["CI"]: row["Estado de pago"] for row in _rows(client.get(EXPORT))}
    # A new plantilla with its cuota 1 unpaid: the student was al día to send and is not any more.
    upload(client, xlsx([cuota_row(plantilla="MED OTRA", document="FAIL-XLS", code="UNPAID-1", estado="PENDIENTE")]))
    after = {row["CI"]: row["Estado de pago"] for row in _rows(client.get(EXPORT))}

    assert set(before.values()) == {"Al día"}
    assert after["GOOD-XLS"] == "Al día"
    assert after["FAIL-XLS"] == "Con pagos pendientes"


def test_the_export_is_not_paginated(client, world):
    rows = _rows(client.get(EXPORT, params={"page": 2, "page_size": 1}))

    assert len(rows) == 3


def test_an_unknown_window_is_404(client, world):
    missing = client.get(EXPORT, params={"window_id": 9999})

    assert (missing.status_code, missing.json()["detail"]) == (404, "Ventana de rematrícula no encontrada")


def test_the_inbox_listing_still_filters_and_paginates_as_before(client, world):
    body = client.get(f"{ADMIN}/requests", params={"page_size": 2}).json()

    assert (body["total"], len(body["items"])) == (3, 2)
    assert [r["document_number"] for r in client.get(f"{ADMIN}/requests", params={"foreign": "true"}).json()["items"]] == ["FOR-XLS"]


def test_the_export_names_the_assignee(client, world, db_session):
    from app.models.user import User

    me = db_session.query(User).filter(User.ci == "TEST_ADMIN_9999").one()
    client.put(f"{ADMIN}/requests/{world['ids']['good']}/assignee", json={"user_id": me.id})

    rows = {row["CI"]: row for row in _rows(client.get(EXPORT))}

    assert (rows["GOOD-XLS"]["Responsable"], rows["FAIL-XLS"]["Responsable"]) == ("Test Admin", None)
    only_mine = _rows(client.get(EXPORT, params={"assignee": "me"}))
    assert [row["CI"] for row in only_mine] == ["GOOD-XLS"]


def test_the_export_lists_the_saads_code_and_letter_of_every_subject(client, world):
    from tests.test_saads_support import set_letters

    window_id = client.get(f"{ADMIN}/windows").json()[0]["id"]
    assert set_letters(client, window_id, [
        {"group_id": world["night"].id, "subject_code": None, "letter": "B"},
        {"group_id": world["retakes"].id, "subject_code": "LIN 0130", "letter": "j"},
    ]).status_code == 200

    rows = {row["CI"]: row for row in _rows(client.get(EXPORT))}

    assert rows["FAIL-XLS"]["Letras SAADS"] == (
        "FUN-0300 B; FUN-0310 B; CIR-0300 B; SCP-0300 B; INF-0310 B; CBC-0300 B; LIN-0330 B; LIN-0130 J")
    # No letters configured for the morning group: every subject says so.
    assert rows["GOOD-XLS"]["Letras SAADS"].startswith("FUN-0300 Sin letra; FUN-0310 Sin letra")
