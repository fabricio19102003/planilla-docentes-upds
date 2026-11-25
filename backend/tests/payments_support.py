"""Builders shared by the payment-portal tests: XLSX reports and settled (paid) students."""
from __future__ import annotations

import io
from typing import Any, Iterable, Optional

from openpyxl import Workbook

HEADER = ["Plantilla", "Documento de Identidad", "Monto", "Código Cuota", "Estado Pago Nombre", "Fecha Pago"]
PAID_AT = "23/10/2026 03:15:42 p. m."
NEW_PLANTILLA = "PLANTILLA I/2027"
PREVIOUS_PLANTILLA = "PLANTILLA II/2026"


def row(plantilla: str = NEW_PLANTILLA, document: Any = "PAY-1234", monto: Any = "150.00", code: Any = "C-1",
        estado: Any = "PAGADO", paid_at: Any = PAID_AT) -> list[Any]:
    if estado != "PAGADO" and paid_at == PAID_AT:
        paid_at = None
    return [plantilla, document, monto, code, estado, paid_at]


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


def configure(client, window_id: int, new: Optional[str] = NEW_PLANTILLA, previous: Iterable[str] = (PREVIOUS_PLANTILLA,)):
    return client.put(f"/api/admin/reenrollment/windows/{window_id}/payment-config",
                      json={"new_plantilla": new, "previous_plantillas": list(previous)})


def pay(client, request_id: int) -> None:
    """Make the request's student al día through the real flow: configure the window, import a paid cuota 1."""
    detail = client.get(f"/api/admin/reenrollment/requests/{request_id}").json()
    assert configure(client, detail["window_id"]).status_code == 200
    document = detail["student"]["document_number"]
    assert upload(client, xlsx([row(document=document, code=f"PAID-{request_id}")])).status_code == 200
