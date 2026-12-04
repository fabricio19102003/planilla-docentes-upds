"""Server PDF receipt of a re-enrollment request (reenrollment-launch-readiness S5)."""
from __future__ import annotations

from datetime import datetime
from io import BytesIO
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfReader

from app.models.activity_log import ActivityLog
from app.services import reenrollment, reenrollment_receipt_pdf as receipt_pdf
from tests.test_reenrollment_api import ADMIN, PORTAL, TODAY, _group, _ready, _student_token, _window
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as

NO_REQUEST = "Todavía no enviaste tu solicitud de rematrícula"


@pytest.fixture(autouse=True)
def frozen_today(monkeypatch):
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: TODAY)


def _text(pdf: bytes) -> str:
    return "\n".join(page.extract_text() for page in PdfReader(BytesIO(pdf)).pages)


@pytest.fixture
def world(client, db_session):
    failing = _load(db_session, "FAIL-PDF", [
        ("Inglés Técnico I LIN-0130", "Reprobado", 40, I_2026),
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    idle = _load(db_session, "IDLE-PDF", [
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    main, retakes = _group(db_session, 3, "N-01", shift="N"), _group(db_session, 1, "M-01")
    _ready(db_session, main, retakes)
    _window(client)
    token = _student_token(client, failing)
    sent = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token), json={
        "main_group_id": main.id, "items": [{"subject_code": "LIN 0130", "group_id": retakes.id}],
    })
    assert sent.status_code == 200, sent.text
    return {"failing": failing, "idle": idle, "token": token, "request": sent.json(), "main": main}


# ── Pure builder ─────────────────────────────────────────────────────────────

def _fake_request(recursado_codes, charged_fee=1200):
    names = {code: f"Materia {code}" for code in recursado_codes}
    return SimpleNamespace(
        status="pendiente", submitted_at=datetime(2026, 12, 10, 1, 30),  # 21:30 of the 9th in Bolivia
        window=SimpleNamespace(term_code="I/2027"),
        student=SimpleNamespace(full_name="Valeria Mamani", document_number="9876543"),
        main_group=SimpleNamespace(code="M-01", shift="M"), target_semester=3,
        items=[SimpleNamespace(kind="recursado", subject_code=code, subject_name=names[code]) for code in recursado_codes]
              + [SimpleNamespace(kind="pendiente", subject_code="PEN 0100", subject_name="Pendiente")],
        snapshot={"scholarship": {"label": "Sin beca", "cuota": 1600, "cuotas": 5, "total": 8000},
                  "recursado_fee": {"per_subject": charged_fee}},
    )


def test_the_receipt_lists_cuotas_recursado_total_status_and_notes():
    result = receipt_pdf.build_receipt(_fake_request(["AAA 0100"]))

    assert result["title"] == "UPDS COBIJA"
    assert result["subtitle"] == ["Rematrícula I/2027", "Valeria Mamani · 9876543", "Semestre 3 · Grupo M-01 (M)"]
    assert result["items"] == [
        {"qty": 5, "label": "Cuotas × 1.600 Bs", "amount": "8.000 Bs"},
        {"qty": 1, "label": "Recursado: Materia AAA 0100", "amount": "1.200 Bs"},
    ]
    assert result["total"] == "9.200 Bs"
    assert result["status"] == "Pendiente"
    assert result["sent_on"] == "09/12/2026 21:30"
    assert result["notes"] == ["Montos informativos", "se paga en caja"]
    assert result["limit_note"] is None


def test_beyond_three_recursado_subjects_are_listed_without_charge():
    result = receipt_pdf.build_receipt(_fake_request(["A 1", "B 2", "C 3", "D 4"]))

    assert [item["amount"] for item in result["items"]] == ["8.000 Bs", "1.200 Bs", "1.200 Bs", "1.200 Bs", "Sin cobro"]
    assert result["items"][4]["label"] == "Recursado: Materia D 4"
    assert result["total"] == "11.600 Bs"
    assert result["limit_note"] == "Se cobran como máximo 3 materias."


def test_zero_cuotas_leave_no_cuotas_line():
    request = _fake_request([])
    request.snapshot["scholarship"] = {"label": "Beca completa", "cuota": 0, "cuotas": 0, "total": 0}

    result = receipt_pdf.build_receipt(request)

    assert result["items"] == []
    assert result["total"] == "0 Bs"


# ── Student endpoint ─────────────────────────────────────────────────────────

def test_the_student_downloads_the_pdf_of_their_own_request(client, db_session, world):
    response = client.get(f"{PORTAL}/reenrollment/receipt.pdf", headers=_as(world["token"]))

    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["content-disposition"].startswith("attachment; filename=")
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.content.startswith(b"%PDF")
    text = _text(response.content)
    for expected in ("UPDS COBIJA", "Rematrícula I/2027", world["failing"].full_name, "FAIL-PDF", "Semestre 3",
                     "N-01", "Cuotas × 1.600 Bs", "8.000 Bs", "Recursado: Inglés Técnico I", "1.200 Bs",
                     "9.200 Bs", "Pendiente", "Montos informativos", "se paga en caja"):
        assert expected in text, expected
    assert db_session.query(ActivityLog).filter_by(action="download_reenrollment_receipt").count() == 1


def test_a_student_without_a_request_gets_404_and_never_another_students_receipt(client, world):
    token = _student_token(client, world["idle"])

    response = client.get(f"{PORTAL}/reenrollment/receipt.pdf", headers=_as(token))

    assert (response.status_code, response.json()["detail"]) == (404, NO_REQUEST)


def test_the_student_receipt_needs_a_session(client, world):
    anonymous = TestClient(client.app)
    assert anonymous.get(f"{PORTAL}/reenrollment/receipt.pdf").status_code in (401, 403)


# ── Admin endpoint ───────────────────────────────────────────────────────────

def test_the_admin_downloads_the_pdf_of_any_request(client, db_session, world):
    request_id = world["request"]["id"]

    response = client.get(f"{ADMIN}/requests/{request_id}/receipt.pdf")

    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["content-disposition"].startswith("attachment; filename=")
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.content.startswith(b"%PDF")
    text = _text(response.content)
    for expected in (world["failing"].full_name, "FAIL-PDF", "Rematrícula I/2027", "9.200 Bs"):
        assert expected in text, expected
    assert db_session.query(ActivityLog).filter_by(action="download_reenrollment_receipt").count() == 1


def test_a_missing_request_receipt_is_404(client, world):
    response = client.get(f"{ADMIN}/requests/99999/receipt.pdf")

    assert (response.status_code, response.json()["detail"]) == (404, "Solicitud de rematrícula no encontrada")


def test_the_receipt_shows_the_current_status_of_the_request(client, db_session, world):
    request_id = world["request"]["id"]
    observed = client.post(f"{ADMIN}/requests/{request_id}/observe",
                           json={"reason": "otro", "message": "Falta un papel"})
    assert observed.status_code == 200, observed.text

    text = _text(client.get(f"{ADMIN}/requests/{request_id}/receipt.pdf").content)

    assert "Observada" in text
