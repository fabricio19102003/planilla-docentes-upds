"""Builders shared by the payment-portal tests: XLSX reports and settled (paid) students."""
from __future__ import annotations

import io
from typing import Any, Iterable, Optional

from openpyxl import Workbook

HEADER = ["Plantilla", "Año", "Periodo", "Documento de Identidad", "Monto", "Código Cuota", "Cuota",
          "Estado Pago Nombre", "Fecha Pago"]
PAID_AT = "23/10/2026 03:15:42 p. m."
NEW_PLANTILLA = "MED SIN BECA"  # the default test window is I/2027, so its payment period is 2027/1
PREVIOUS_PLANTILLA = "MED Beca DESAFIO"
YEAR, PERIOD = "2027", "1"


def row(plantilla: str = NEW_PLANTILLA, document: Any = "PAY-1234", monto: Any = "150.00", code: Any = "C-1",
        estado: Any = "PAGADO", paid_at: Any = PAID_AT, anio: Any = YEAR, periodo: Any = PERIOD,
        cuota: Any = "Cuota 1") -> list[Any]:
    if estado != "PAGADO" and paid_at == PAID_AT:
        paid_at = None
    return [plantilla, anio, periodo, document, monto, code, cuota, estado, paid_at]


def xlsx(rows: Iterable[list[Any]], header: Optional[list[str]] = None, extra_sheet: bool = False) -> bytes:
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(HEADER if header is None else header)
    for values in rows:
        sheet.append(values)
    if extra_sheet:
        workbook.create_sheet("Otra").append(["ignorada"])
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def upload(client, content: bytes, name: str = "reporte.xlsx"):
    return client.post(
        "/api/admin/reenrollment/payments/import",
        files={"file": (name, content, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )


def configure(client, window_id: int, year: Optional[int] = 2027, period: Optional[int] = 1):
    return client.put(f"/api/admin/reenrollment/windows/{window_id}/payment-config",
                      json={"year": year, "period": period})


def pay(client, request_id: int) -> None:
    """Make the request's student al día through the real flow: import a paid cuota 1 of the window's period."""
    detail = client.get(f"/api/admin/reenrollment/requests/{request_id}").json()
    window = next(w for w in client.get("/api/admin/reenrollment/windows").json() if w["id"] == detail["window_id"])
    config = window["payment_config"]
    document = detail["student"]["document_number"]
    content = xlsx([row(document=document, code=f"PAID-{request_id}", anio=str(config["year"]),
                        periodo=str(config["period"]))])
    assert upload(client, content).status_code == 200


def pay_document(client, document: str, plantilla: str = NEW_PLANTILLA) -> None:
    """Make a student al día before sending: import a paid cuota 1 of the default window period (2027/1)."""
    content = xlsx([row(plantilla=plantilla, document=document, code=f"PRE-{document}-{plantilla}")])
    assert upload(client, content).status_code == 200
