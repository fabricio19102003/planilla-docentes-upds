"""UX wave 1 (S3): a biometric upload that cannot be read says what file it expects."""
from __future__ import annotations

import app.routers.biometric as biometric_router

EXPECTED = (
    "No se pudo procesar el archivo biométrico. Subí el .xls exportado del reloj biométrico del mes 11/2026 "
    "y revisá que no esté dañado."
)


def _upload(client, name: str, content: bytes = b"not an excel file"):
    return client.post(
        "/api/uploads/biometric",
        data={"month": "11", "year": "2026"},
        files={"file": (name, content, "application/vnd.ms-excel")},
    )


def test_an_unreadable_xls_names_the_expected_file_and_the_month(client, monkeypatch, tmp_path):
    monkeypatch.setattr(biometric_router, "_uploads_dir", lambda: tmp_path)

    response = _upload(client, "reloj.xls")

    assert response.status_code == 400
    assert response.json()["detail"] == EXPECTED


def test_a_file_that_is_not_xls_keeps_its_own_message(client, monkeypatch, tmp_path):
    monkeypatch.setattr(biometric_router, "_uploads_dir", lambda: tmp_path)

    response = _upload(client, "reloj.csv")

    assert response.status_code == 400
    assert response.json()["detail"] == "El archivo biométrico debe ser .xls"
