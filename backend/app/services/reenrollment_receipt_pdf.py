"""PDF receipt of a re-enrollment, drawn as a narrow ticket (80 mm wide, as tall as its content).

It is built from the request's stored snapshot, never recomputed. Once Registro completed the request the ticket also
carries a QR (and a short code) that opens the public verification page of the receipt (reenrollment_verification.py).
Texts are Spanish (neutral «tú») or Brazilian Portuguese; they follow the on-screen comprobante (studentReceipt.ts).
"""
from __future__ import annotations

import re
from dataclasses import replace
from decimal import Decimal
from io import BytesIO
from typing import Any, Optional
from xml.sax.saxutils import escape

from reportlab.graphics import renderPDF
from reportlab.graphics.barcode import qr
from reportlab.graphics.shapes import Drawing
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_RIGHT
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import BaseDocTemplate, Flowable, Frame, PageTemplate, Paragraph, Spacer, Table, TableStyle
from sqlalchemy import inspect
from sqlalchemy.orm import object_session

from app.models.student_portal import ReenrollmentRequest
from app.services import payment_concepts, reenrollment, reenrollment_payments, reenrollment_plans, student_i18n
from app.services import reenrollment_change_history
from app.services import reenrollment_eligibility as eligibility

SPANISH, PORTUGUESE = student_i18n.SPANISH, student_i18n.PORTUGUESE
PAYMENT_URL = "https://pagos.upds.edu.bo/"
PAGE_WIDTH = 80 * mm
MARGIN = 4 * mm
CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN
QR_SIZE = 44 * mm
SLACK = 2  # points a page keeps below its content so rounding never pushes the last line to a second page

TEXTS: dict[str, dict[str, Any]] = {
    SPANISH: {
        "brand": "UPDS Cobija", "title": "Comprobante de rematrícula", "term": "Rematrícula {term}",
        "mark": "INFORMATIVO", "student": "Estudiante", "document": "Documento", "semester": "Semestre",
        "group": "Grupo principal", "status": "Estado", "sent": "Enviada",
        "changed": "Último cambio",
        "statuses": {"pendiente": "En revisión", "realizada": "Realizada", "observada": "Observada",
                     "anulada": "Anulada"},
        "regular": "Regulares ({n})", "recursado": "Recursadas ({n})", "pendiente": "Pendientes ({n})",
        "plans": "Plan de pagos",
        "review": "Plan diferenciado: Registro lo revisará antes de realizar la matrícula",
        "review_share": "{counted} de {total} materias del semestre ({percent}%)", "plan_line": "{n} cuotas × {cuota} = {total}",
        "reprobadas": "Materias reprobadas ({count})", "limit": "Se cobran como máximo {n} materias.",
        "plan_names": {"fundador": "Beca Fundador (50%)", "desafio": "Beca Desafío (20%)", "sin_beca": "Plan sin beca",
                       "diferenciado_20": "Plan diferenciado 20%", "diferenciado_50": "Plan diferenciado 50%"},
        "per_cuota": "Total por cuota", "total": "Total", "due": "Te falta pagar",
        "charges": "Cargos adicionales", "charge_line": {"one": "{n} cuota × {cuota} = {total}",
                                                        "many": "{n} cuotas × {cuota} = {total}"},
        "charge_names": {"carnet_universitario": "Carnet universitario", "rotacion": "Rotación"},
        "pay_how": "Puedes pagar todo de una vez o cuota por cuota, mes a mes.",
        "pay_at": f"Todas las cuotas (mensualidad, materias reprobadas, rotación, carnet, uniforme, etc.) se pagan en {PAYMENT_URL}",
        "informative": "Montos informativos", "footer": "Documento informativo; no es comprobante de pago",
        "scan": "Escanea para verificar este comprobante", "code": "Código de verificación",
        "pdf_title": "Comprobante de rematrícula {term}",
    },
    PORTUGUESE: {
        "brand": "UPDS Cobija", "title": "Comprovante de rematrícula", "term": "Rematrícula {term}",
        "mark": "INFORMATIVO", "student": "Estudante", "document": "Documento", "semester": "Semestre",
        "group": "Turma principal", "status": "Situação", "sent": "Enviada em",
        "changed": "Última mudança",
        "statuses": {"pendiente": "Em análise", "realizada": "Concluída", "observada": "Com observação",
                     "anulada": "Cancelada"},
        "regular": "Regulares ({n})", "recursado": "Repetições ({n})", "pendiente": "Pendentes ({n})",
        "plans": "Plano de pagamentos",
        "review": "Plano diferenciado: o Registro irá revisá-lo antes de realizar a matrícula",
        "review_share": "{counted} de {total} disciplinas do semestre ({percent}%)", "plan_line": "{n} parcelas × {cuota} = {total}",
        "reprobadas": "Disciplinas reprovadas ({count})", "limit": "São cobradas no máximo {n} disciplinas.",
        "plan_names": {"fundador": "Bolsa Fundador (50%)", "desafio": "Bolsa Desafio (20%)", "sin_beca": "Plano sem bolsa",
                       "diferenciado_20": "Plano diferenciado 20%", "diferenciado_50": "Plano diferenciado 50%"},
        "per_cuota": "Total por parcela", "total": "Total", "due": "Falta pagar",
        "charges": "Cobranças adicionais", "charge_line": {"one": "{n} parcela × {cuota} = {total}",
                                                          "many": "{n} parcelas × {cuota} = {total}"},
        "charge_names": {"carnet_universitario": "Carteirinha universitária", "rotacion": "Rodízio"},
        "pay_how": "Você pode pagar tudo de uma vez ou parcela por parcela, mês a mês.",
        "pay_at": f"Todas as parcelas (mensalidade, disciplinas reprovadas, rodízio, carteirinha, uniforme etc.) são pagas em {PAYMENT_URL}",
        "informative": "Valores informativos", "footer": "Documento informativo; não é comprovante de pagamento",
        "scan": "Escaneie para verificar este comprovante", "code": "Código de verificação",
        "pdf_title": "Comprovante de rematrícula {term}",
    },
}
SUBJECT_KINDS = ("regular", "recursado", "pendiente")


def normalize_language(value: Optional[str]) -> str:
    """``pt-BR`` for any Portuguese tag; every other value is Spanish."""
    tag = (value or "").strip().lower()
    return PORTUGUESE if tag == "pt" or tag.startswith("pt-") else SPANISH


def format_bs(amount: float) -> str:
    """``8.000 Bs`` (``3.705,50 Bs`` with cents): thousands with a dot, like the portal."""
    if float(amount).is_integer():
        return f"{int(amount):,}".replace(",", ".") + " Bs"
    return f"{amount:,.2f}".replace(",", "\0").replace(".", ",").replace("\0", ".") + " Bs"


def receipt_filename(request: ReenrollmentRequest) -> str:
    """The file Registro downloads: it names the document too, so several receipts do not overwrite each other."""
    safe = lambda value: re.sub(r"[^A-Za-z0-9.-]+", "_", value.replace("/", "-")).strip("_")  # noqa: E731
    return f"comprobante_rematricula_{safe(request.window.term_code)}_{safe(request.student.document_number)}.pdf"


def student_filename(term_code: str) -> str:
    """The file a student downloads: ``comprobante-rematricula-I-2027.pdf``."""
    return f"comprobante-rematricula-{re.sub(r'[^A-Za-z0-9.-]+', '-', term_code).strip('-')}.pdf"


# ── Content ──────────────────────────────────────────────────────────────────

def _subject(item: dict[str, Any]) -> tuple[Optional[str], str]:
    return item.get("code"), item.get("name") or ""


def _semester_size(request: ReenrollmentRequest) -> int:
    """The subjects of the request's target semester in the student's curriculum plan (requests stored before the
    plans carry no size: it is derived, never stored)."""
    plan = eligibility.plan_for(object_session(request), request.student)
    return eligibility.semester_size(plan, request.target_semester)


def _legacy_plans(request: ReenrollmentRequest, snapshot: dict[str, Any],
                  recursado_count: int) -> Optional[dict[str, Any]]:
    """The plans of a request sent before they were stored, from its scholarship and the subjects it holds."""
    scholarship = snapshot.get("scholarship") or {}
    if not scholarship.get("category"):
        return None
    # A beca ignores the size of the semester: it is only looked up when the share decides the plan.
    size = 0 if scholarship["category"] in reenrollment_plans.BECA_CATEGORIES else _semester_size(request)
    return reenrollment_plans.plans_for(
        scholarship, len(snapshot.get("regular") or []), recursado_count, size, _legacy_prices(request, scholarship))


def _legacy_prices(request: ReenrollmentRequest,
                   scholarship: dict[str, Any]) -> dict[str, payment_concepts.Concept]:
    """The concepts of the request's period, with the beca amount the request was sent with."""
    if inspect(request, raiseerr=False) is None:  # content built by hand, outside the database
        prices = payment_concepts.defaults()
    else:
        prices = payment_concepts.for_period(
            object_session(request), reenrollment_payments.window_period(request.window))
    if scholarship["category"] in reenrollment_plans.BECA_CATEGORIES and scholarship.get("cuota"):
        code = reenrollment_plans.CONCEPT_OF_CATEGORY[scholarship["category"]]
        prices[code] = replace(prices[code], amount=Decimal(str(scholarship["cuota"])),
                               cuotas=scholarship.get("cuotas") or prices[code].cuotas)
    return prices


def _recursado_count(request: ReenrollmentRequest, snapshot: dict[str, Any]) -> int:
    """The recursadas the ticket lists: the stored snapshot's, else the request's items."""
    if "recursado" in snapshot:
        return len(snapshot["recursado"])
    return sum(1 for item in request.items if item.kind == "recursado")


def plans_of(request: ReenrollmentRequest) -> Optional[dict[str, Any]]:
    """The plans of a request: the stored ones, else (a request sent before they were stored) those its scholarship
    and subjects give. Computed on every call and never written, so the stored snapshot stays as it was sent. The
    ticket, the public page and the student payload share it."""
    snapshot = request.snapshot or {}
    return snapshot.get("plans") or _legacy_plans(request, snapshot, _recursado_count(request, snapshot))


def _changed_on(request: ReenrollmentRequest) -> str:
    """When the last change was completed (enrollment-changes C13); empty when there is none."""
    if inspect(request, raiseerr=False) is None:  # content built by hand, outside the database
        return ""
    db = object_session(request)
    change = None if db is None else reenrollment_change_history.last_completed(db, request.id)
    return "" if change is None else reenrollment.bolivia_label(change.resolved_at)


def request_content(request: ReenrollmentRequest, due: Optional[dict[str, Any]] = None,
                    verification: Optional[dict[str, str]] = None) -> dict[str, Any]:
    """What the ticket of a sent request shows, from the snapshot stored when it was sent; ``verification`` is the
    ``url`` the QR encodes and the printed ``code`` of a completed request."""
    snapshot = request.snapshot or {}
    by_kind = {kind: [{"code": item.subject_code, "name": item.subject_name}
                      for item in request.items if item.kind == kind] for kind in ("recursado", "pendiente")}
    subjects = {
        "regular": [_subject(item) for item in snapshot.get("regular") or []],
        "recursado": [_subject(item) for item in (snapshot["recursado"] if "recursado" in snapshot
                                                  else by_kind["recursado"])],
        "pendiente": [_subject(item) for item in (snapshot["pending"] if "pending" in snapshot
                                                  else by_kind["pendiente"])],
    }
    group = request.main_group
    return {
        "term": request.window.term_code, "student": request.student.full_name,
        "document": request.student.document_number, "semester": request.target_semester,
        "group": f"{group.code} ({group.shift})" if group else None, "status": request.status,
        "sent_on": reenrollment.bolivia_label(request.submitted_at), "changed_on": _changed_on(request),
        "subjects": subjects,
        "plans": plans_of(request), "charges": snapshot.get("charges") or [], "due": due,
        "verification": verification,
    }


def _plan_name(plan: dict[str, Any], texts: dict[str, Any]) -> str:
    return texts["plan_names"].get(plan.get("category")) or plan.get("label") or ""


def _review_note(plans: dict[str, Any], texts: dict[str, Any]) -> Optional[tuple[str, str]]:
    """(headline, «3 de 6 materias del semestre (50%)») when Registro must review the semester plan."""
    semester = plans["semester"]
    if not semester.get("review_required"):
        return None
    counted, total = semester["counted_subjects"], semester["total_subjects"]
    return texts["review"], texts["review_share"].format(
        counted=counted, total=total, percent=reenrollment_plans.share_percent(counted, total))


def _plan_lines(plans: dict[str, Any], texts: dict[str, Any]) -> list[tuple[str, str]]:
    """(title, «5 cuotas × 1.650 Bs = 8.250 Bs») of the semester plan and of the reprobadas plan."""
    lines = []
    semester, reprobadas = plans["semester"], plans.get("reprobadas")
    for title, plan in ((_plan_name(semester, texts), semester),
                        (texts["reprobadas"].format(count=reprobadas["subjects"]) if reprobadas else "", reprobadas)):
        if plan:
            lines.append((title, texts["plan_line"].format(n=plan["cuotas"], cuota=format_bs(plan["cuota"]),
                                                           total=format_bs(plan["total"]))))
    return lines


# ── Drawing ──────────────────────────────────────────────────────────────────

class QrCode(Flowable):
    """A QR (reportlab's own encoder) centered on the ticket; on a phone a tap on it opens the same link."""

    def __init__(self, url: str, size: float) -> None:
        super().__init__()
        self.url, self.size, self.hAlign = url, size, "CENTER"

    def wrap(self, available_width: float, available_height: float) -> tuple[float, float]:
        return self.size, self.size

    def draw(self) -> None:
        widget = qr.QrCodeWidget(self.url)
        x0, y0, x1, y1 = widget.getBounds()
        drawing = Drawing(self.size, self.size,
                          transform=[self.size / (x1 - x0), 0, 0, self.size / (y1 - y0), 0, 0])
        drawing.add(widget)
        renderPDF.draw(drawing, self.canv, 0, 0)
        self.canv.linkURL(self.url, (0, 0, self.size, self.size), relative=1)


class Dashed(Flowable):
    """A dashed separator, as between the parts of a printed receipt."""

    def wrap(self, available_width: float, available_height: float) -> tuple[float, float]:
        self.width = available_width
        return available_width, 7

    def draw(self) -> None:
        self.canv.setStrokeColor(colors.black)
        self.canv.setLineWidth(0.6)
        self.canv.setDash(2.2, 2.2)
        self.canv.line(0, 3.5, self.width, 3.5)


def _styles() -> dict[str, ParagraphStyle]:
    base = ParagraphStyle("ticket", fontName="Courier", fontSize=8, leading=10, textColor=colors.black)
    return {
        "body": base,
        "bold": ParagraphStyle("bold", parent=base, fontName="Courier-Bold"),
        "brand": ParagraphStyle("brand", parent=base, fontName="Courier-Bold", fontSize=15, leading=18,
                                alignment=TA_CENTER),
        "title": ParagraphStyle("title", parent=base, fontName="Courier-Bold", fontSize=9, leading=11,
                                alignment=TA_CENTER),
        "center": ParagraphStyle("center", parent=base, alignment=TA_CENTER),
        "mark": ParagraphStyle("mark", parent=base, fontName="Courier-Bold", alignment=TA_CENTER,
                               textColor=colors.white),
        "small": ParagraphStyle("small", parent=base, fontSize=7, leading=8.5),
        "small_right": ParagraphStyle("small_right", parent=base, fontSize=7, leading=8.5, alignment=TA_RIGHT),
        "right": ParagraphStyle("right", parent=base, alignment=TA_RIGHT),
        "right_bold": ParagraphStyle("right_bold", parent=base, fontName="Courier-Bold", alignment=TA_RIGHT),
        "total": ParagraphStyle("total", parent=base, fontName="Courier-Bold", fontSize=11, leading=13),
        "total_right": ParagraphStyle("total_right", parent=base, fontName="Courier-Bold", fontSize=11, leading=13,
                                      alignment=TA_RIGHT),
        "notice": ParagraphStyle("notice", parent=base, fontName="Courier-Bold"),
        "notice_detail": ParagraphStyle("notice_detail", parent=base, fontSize=7, leading=8.5),
        "code": ParagraphStyle("code", parent=base, fontName="Courier-Bold", fontSize=11, leading=13,
                               alignment=TA_CENTER),
        "foot": ParagraphStyle("foot", parent=base, fontName="Courier-Bold", fontSize=7, leading=8.5,
                               alignment=TA_CENTER),
    }


def _notice(headline: str, detail: str, styles: dict[str, ParagraphStyle]) -> Table:
    """A boxed, shaded note that stands out on the ticket."""
    table = Table([[Paragraph(escape(headline), styles["notice"])], [Paragraph(escape(detail), styles["notice_detail"])]],
                  colWidths=[CONTENT_WIDTH])
    table.setStyle(TableStyle([("BOX", (0, 0), (-1, -1), 1.4, colors.black),
                               ("BACKGROUND", (0, 0), (-1, -1), colors.Color(0.88, 0.88, 0.88)),
                               ("LEFTPADDING", (0, 0), (-1, -1), 3), ("RIGHTPADDING", (0, 0), (-1, -1), 3),
                               ("TOPPADDING", (0, 0), (-1, -1), 2), ("BOTTOMPADDING", (0, 0), (-1, -1), 2)]))
    return table


def _amount_row(label: str, amount: str, left: str, right: str, styles: dict[str, ParagraphStyle]) -> Table:
    width = 24 * mm
    table = Table([[Paragraph(escape(label), styles[left]), Paragraph(escape(amount), styles[right])]],
                  colWidths=[CONTENT_WIDTH - width, width])
    table.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0),
                               ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 0),
                               ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]))
    return table


def _mark(text: str, styles: dict[str, ParagraphStyle]) -> Table:
    table = Table([[Paragraph(escape(text), styles["mark"])]], colWidths=[34 * mm])
    table.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), colors.black), ("TOPPADDING", (0, 0), (-1, -1), 2),
                               ("BOTTOMPADDING", (0, 0), (-1, -1), 3)]))
    return table


def _story(content: dict[str, Any], lang: str) -> list[Flowable]:
    texts, styles = TEXTS[lang], _styles()
    label_value = lambda label, value: Paragraph(f"<b>{escape(label)}:</b> {escape(str(value))}", styles["body"])  # noqa: E731
    gap = lambda: Spacer(1, 3)  # noqa: E731

    story: list[Flowable] = [
        Paragraph(escape(texts["brand"]), styles["brand"]), Paragraph(escape(texts["title"]), styles["title"]),
        Paragraph(escape(texts["term"].format(term=content["term"])), styles["center"]), Spacer(1, 4),
        _mark(texts["mark"], styles), Spacer(1, 2), Dashed(),
        label_value(texts["student"], content["student"]),
    ]
    if content["document"]:
        story.append(label_value(texts["document"], content["document"]))
    if content["semester"] is not None:
        story.append(label_value(texts["semester"], content["semester"]))
    if content["group"]:
        story.append(label_value(texts["group"], content["group"]))
    story += [label_value(texts["status"], texts["statuses"].get(content["status"], content["status"])),
              label_value(texts["sent"], content["sent_on"])]
    if content.get("changed_on"):
        story.append(label_value(texts["changed"], content["changed_on"]))
    story.append(Dashed())

    groups = [(kind, content["subjects"][kind]) for kind in SUBJECT_KINDS if content["subjects"][kind]]
    for kind, subjects in groups:
        story.append(Paragraph(escape(texts[kind].format(n=len(subjects))), styles["bold"]))
        for code, name in subjects:
            code_part = f"<b>{escape(code)}</b> " if code else ""
            story.append(Paragraph(f"{code_part}{escape(name)}", styles["small"]))
        story.append(gap())
    if groups:
        story.append(Dashed())

    plans = content["plans"]
    if plans:
        story.append(Paragraph(escape(texts["plans"]), styles["bold"]))
        review = _review_note(plans, texts)
        if review:
            story += [Spacer(1, 2), _notice(*review, styles), Spacer(1, 3)]
        for title, line in _plan_lines(plans, texts):
            story += [Paragraph(f"<b>{escape(title)}</b>", styles["body"]), Paragraph(escape(line), styles["body"]),
                      Spacer(1, 2)]
        reprobadas = plans.get("reprobadas")
        if reprobadas and reprobadas["subjects"] > reprobadas["charged"]:
            story.append(Paragraph(escape(texts["limit"].format(n=reprobadas["charged"])), styles["small"]))
        parts = [plans["semester"], *([reprobadas] if reprobadas else [])]
        story += [Dashed(), _amount_row(texts["per_cuota"], format_bs(sum(p["cuota"] for p in parts)), "body", "right",
                                        styles),
                  Spacer(1, 2), _amount_row(texts["total"], format_bs(sum(p["total"] for p in parts)), "total",
                                            "total_right", styles), Dashed()]

    if content["charges"]:  # paid besides the plan, so outside its totals
        story.append(Paragraph(escape(texts["charges"]), styles["bold"]))
        for charge in content["charges"]:
            line = texts["charge_line"]["one" if charge["cuotas"] == 1 else "many"].format(
                n=charge["cuotas"], cuota=format_bs(charge["amount"]), total=format_bs(charge["total"]))
            name = texts["charge_names"].get(charge["code"], charge["label"])
            story += [Paragraph(f"<b>{escape(name)}</b>", styles["body"]), Paragraph(escape(line), styles["body"]),
                      Spacer(1, 2)]
        story.append(Dashed())

    due = content["due"]
    if due and due["amount"] > 0:
        story.append(_amount_row(texts["due"], format_bs(due["amount"]), "bold", "right_bold", styles))
        for line in due["lines"]:
            story.append(_amount_row(student_i18n.translate(line["label"], lang), format_bs(line["amount"]), "small",
                                     "small_right", styles))
        story += [Spacer(1, 2), Dashed()]

    story += [
        Paragraph(escape(texts["pay_how"]), styles["small"]), Spacer(1, 2),
        Paragraph(escape(texts["pay_at"]).replace(escape(PAYMENT_URL), f'<link href="{PAYMENT_URL}">{PAYMENT_URL}</link>'),
                  styles["small"]),
        Spacer(1, 2), Paragraph(escape(texts["informative"]), styles["small"]), Dashed(),
    ]
    verification = content.get("verification")
    if verification:
        story += [
            QrCode(verification["url"], QR_SIZE), Spacer(1, 2),
            Paragraph(escape(texts["scan"]), styles["foot"]), Spacer(1, 2),
            Paragraph(escape(texts["code"]), styles["center"]),
            Paragraph(escape(verification["code"]), styles["code"]), Dashed(),
        ]
    story.append(Paragraph(escape(texts["footer"]), styles["foot"]))
    return story


def render(content: dict[str, Any], lang: str = SPANISH) -> bytes:
    """The ticket as a PDF: 80 mm wide, with the height its content needs (one page)."""
    lang = normalize_language(lang)
    story = _story(content, lang)
    height = sum(flowable.wrap(CONTENT_WIDTH, 100000)[1] for flowable in story) + SLACK
    page_height = height + 2 * MARGIN
    frame = Frame(MARGIN, MARGIN, CONTENT_WIDTH, height, leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
    buffer = BytesIO()
    BaseDocTemplate(buffer, pagesize=(PAGE_WIDTH, page_height), pageTemplates=[PageTemplate("ticket", [frame])],
                    title=TEXTS[lang]["pdf_title"].format(term=content["term"]), author="UPDS Cobija").build(story)
    return buffer.getvalue()


# ── Entry points ─────────────────────────────────────────────────────────────

def generate_receipt_pdf(request: ReenrollmentRequest, lang: str = SPANISH, due: Optional[dict[str, Any]] = None,
                         verification: Optional[dict[str, str]] = None) -> bytes:
    """The ticket of a sent request; ``due`` is the amount the student still has to pay, when it is known, and
    ``verification`` the QR ``url`` and ``code`` of a completed request (``reenrollment_verification.link_for``)."""
    return render(request_content(request, due, verification), lang)
