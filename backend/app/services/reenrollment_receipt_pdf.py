"""PDF receipt of a re-enrollment request: the same lines the student sees before sending (studentReceipt.ts)."""
from __future__ import annotations

import re
from io import BytesIO
from typing import Any
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A5
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.models.student_portal import ReenrollmentRequest
from app.services import reenrollment
from app.services.reenrollment_eligibility import RECURSADO_CHARGED_MAX

NAVY = colors.HexColor("#003366")
STATUS_LABELS = {"pendiente": "Pendiente", "realizada": "Realizada", "observada": "Observada", "anulada": "Anulada"}
NOTES = ["Montos informativos", "Cuotas: pagos.upds.edu.bo", "Recursado: en caja"]


def format_bs(amount: float) -> str:
    """``8.000 Bs``: thousands with a dot, like the portal."""
    number = int(amount) if float(amount).is_integer() else amount
    return f"{number:,}".replace(",", ".") + " Bs"


def build_receipt(request: ReenrollmentRequest) -> dict[str, Any]:
    """Pure content of the receipt, mirroring ``buildReceipt`` plus the request status and sent date."""
    snapshot = request.snapshot or {}
    scholarship = snapshot.get("scholarship") or {}
    per_subject = (snapshot.get("recursado_fee") or {}).get("per_subject") or 0
    # The snapshot keeps the order the student saw the subjects in; items follow it.
    order = {subject.get("code"): index for index, subject in enumerate(snapshot.get("recursado") or [])}
    chosen = sorted((item for item in request.items if item.kind == "recursado"),
                    key=lambda item: order.get(item.subject_code, len(order)))
    charged = min(len(chosen), RECURSADO_CHARGED_MAX)

    items: list[dict[str, Any]] = []
    if (scholarship.get("cuotas") or 0) > 0:
        items.append({"qty": scholarship["cuotas"], "label": f"Cuotas × {format_bs(scholarship['cuota'])}",
                      "amount": format_bs(scholarship["total"])})
    for index, item in enumerate(chosen):
        items.append({"qty": 1, "label": f"Recursado: {item.subject_name}",
                      "amount": format_bs(per_subject) if index < charged else "Sin cobro"})
    who = " · ".join(part for part in (request.student.full_name, request.student.document_number) if part)
    group = request.main_group
    return {
        "title": "UPDS COBIJA",
        "subtitle": [f"Rematrícula {request.window.term_code}", who,
                     f"Semestre {request.target_semester} · Grupo {group.code} ({group.shift})"],
        "items": items,
        "total": format_bs((scholarship.get("total") or 0) + charged * per_subject),
        "status": STATUS_LABELS.get(request.status, request.status),
        "sent_on": reenrollment.bolivia_label(request.submitted_at),
        "notes": list(NOTES),
        "limit_note": f"Se cobran como máximo {charged} materias." if len(chosen) > charged else None,
    }


def receipt_filename(request: ReenrollmentRequest) -> str:
    safe = lambda value: re.sub(r"[^A-Za-z0-9.-]+", "_", value.replace("/", "-")).strip("_")  # noqa: E731
    return f"comprobante_rematricula_{safe(request.window.term_code)}_{safe(request.student.document_number)}.pdf"


def generate_receipt_pdf(request: ReenrollmentRequest) -> bytes:
    receipt = build_receipt(request)
    styles = getSampleStyleSheet()
    title = ParagraphStyle("title", parent=styles["Title"], fontName="Helvetica-Bold", fontSize=18, textColor=NAVY)
    centered = ParagraphStyle("centered", parent=styles["Normal"], alignment=TA_CENTER, fontSize=10, leading=14)
    cell = ParagraphStyle("cell", parent=styles["Normal"], fontSize=10, leading=13)
    small = ParagraphStyle("small", parent=styles["Normal"], fontSize=8, textColor=colors.grey, alignment=TA_CENTER)

    story: list[Any] = [Paragraph(escape(receipt["title"]), title)]
    story += [Paragraph(escape(line), centered) for line in receipt["subtitle"]]
    story.append(Paragraph(f"Estado: <b>{escape(receipt['status'])}</b> · Enviada: {escape(receipt['sent_on'])}", centered))
    story.append(Spacer(1, 6 * mm))
    rows = [[Paragraph(str(item["qty"]), cell), Paragraph(escape(item["label"]), cell),
             Paragraph(escape(item["amount"]), cell)] for item in receipt["items"]]
    rows.append([Paragraph("", cell), Paragraph("<b>Total</b>", cell), Paragraph(f"<b>{escape(receipt['total'])}</b>", cell)])
    table = Table(rows, colWidths=[12 * mm, 72 * mm, 28 * mm])
    table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"), ("ALIGN", (2, 0), (2, -1), "RIGHT"),
        ("LINEBELOW", (0, 0), (-1, -2), 0.25, colors.lightgrey), ("LINEABOVE", (0, -1), (-1, -1), 0.75, NAVY),
    ]))
    story += [table, Spacer(1, 4 * mm)]
    if receipt["limit_note"]:
        story.append(Paragraph(escape(receipt["limit_note"]), small))
    story.append(Paragraph(" · ".join(escape(note) for note in receipt["notes"]), small))

    buffer = BytesIO()
    SimpleDocTemplate(buffer, pagesize=A5, leftMargin=12 * mm, rightMargin=12 * mm, topMargin=14 * mm,
                      bottomMargin=14 * mm, title=f"Comprobante de rematrícula {request.window.term_code}",
                      author="UPDS Cobija").build(story)
    return buffer.getvalue()
