"""PDF receipt of a re-enrollment, drawn as a narrow ticket (80 mm wide, as tall as its content).

Two variants share one layout: the request the student sent (built from its stored snapshot, never recomputed) and the
quote of the choice the student is still composing (a draft). Texts are Spanish (neutral «tú») or Brazilian Portuguese;
they follow the on-screen comprobante (studentReceipt.ts).
"""
from __future__ import annotations

import re
from io import BytesIO
from typing import Any, Optional
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_RIGHT
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import BaseDocTemplate, Flowable, Frame, PageTemplate, Paragraph, Spacer, Table, TableStyle
from sqlalchemy.orm import Session, object_session

from app.models.student_portal import ReenrollmentRequest, StudentAccount
from app.services import reenrollment, reenrollment_plans, student_i18n
from app.services import reenrollment_eligibility as eligibility

SPANISH, PORTUGUESE = student_i18n.SPANISH, student_i18n.PORTUGUESE
PAYMENT_URL = "https://pagos.upds.edu.bo/"
PAGE_WIDTH = 80 * mm
MARGIN = 4 * mm
CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN
SLACK = 2  # points a page keeps below its content so rounding never pushes the last line to a second page

TEXTS: dict[str, dict[str, Any]] = {
    SPANISH: {
        "brand": "UPDS · SIPAD", "title": "Comprobante de rematrícula", "term": "Rematrícula {term}",
        "mark": "INFORMATIVO", "student": "Estudiante", "document": "Documento", "semester": "Semestre",
        "group": "Grupo principal", "status": "Estado", "sent": "Enviada", "draft": "Borrador — aún no enviada",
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
        "pay_how": "Puedes pagar todo de una vez o cuota por cuota, mes a mes.",
        "pay_at": f"Todas las cuotas (mensualidad, materias reprobadas, rotación, carnet, uniforme, etc.) se pagan en {PAYMENT_URL}",
        "informative": "Montos informativos", "footer": "Documento informativo; no es comprobante de pago",
        "pdf_title": "Comprobante de rematrícula {term}",
    },
    PORTUGUESE: {
        "brand": "UPDS · SIPAD", "title": "Comprovante de rematrícula", "term": "Rematrícula {term}",
        "mark": "INFORMATIVO", "student": "Estudante", "document": "Documento", "semester": "Semestre",
        "group": "Turma principal", "status": "Situação", "sent": "Enviada em", "draft": "Rascunho — ainda não enviada",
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
        "pay_how": "Você pode pagar tudo de uma vez ou parcela por parcela, mês a mês.",
        "pay_at": f"Todas as parcelas (mensalidade, disciplinas reprovadas, rodízio, carteirinha, uniforme etc.) são pagas em {PAYMENT_URL}",
        "informative": "Valores informativos", "footer": "Documento informativo; não é comprovante de pagamento",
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
    return reenrollment_plans.plans_for(scholarship, len(snapshot.get("regular") or []), recursado_count, size)


def request_content(request: ReenrollmentRequest, due: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    """What the ticket of a sent request shows, from the snapshot stored when it was sent."""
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
        "sent_on": reenrollment.bolivia_label(request.submitted_at), "draft": False, "subjects": subjects,
        "plans": snapshot.get("plans") or _legacy_plans(request, snapshot, len(subjects["recursado"])), "due": due,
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
        "draft": ParagraphStyle("draft", parent=base, fontName="Courier-Bold", alignment=TA_CENTER),
        "small": ParagraphStyle("small", parent=base, fontSize=7, leading=8.5),
        "small_right": ParagraphStyle("small_right", parent=base, fontSize=7, leading=8.5, alignment=TA_RIGHT),
        "right": ParagraphStyle("right", parent=base, alignment=TA_RIGHT),
        "right_bold": ParagraphStyle("right_bold", parent=base, fontName="Courier-Bold", alignment=TA_RIGHT),
        "total": ParagraphStyle("total", parent=base, fontName="Courier-Bold", fontSize=11, leading=13),
        "total_right": ParagraphStyle("total_right", parent=base, fontName="Courier-Bold", fontSize=11, leading=13,
                                      alignment=TA_RIGHT),
        "notice": ParagraphStyle("notice", parent=base, fontName="Courier-Bold"),
        "notice_detail": ParagraphStyle("notice_detail", parent=base, fontSize=7, leading=8.5),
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
    if content["draft"]:
        story += [gap(), Paragraph(escape(texts["draft"]), styles["draft"])]
    else:
        story += [label_value(texts["status"], texts["statuses"].get(content["status"], content["status"])),
                  label_value(texts["sent"], content["sent_on"])]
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
        Paragraph(escape(texts["footer"]), styles["foot"]),
    ]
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

def generate_receipt_pdf(request: ReenrollmentRequest, lang: str = SPANISH, due: Optional[dict[str, Any]] = None) -> bytes:
    """The ticket of a sent request; ``due`` is the amount the student still has to pay, when it is known."""
    return render(request_content(request, due), lang)


def quote_receipt_pdf(db: Session, account: StudentAccount, regular: Optional[list[str]],
                      recursado: Optional[list[str]], lang: str = SPANISH) -> tuple[bytes, str]:
    """The ticket of a choice not sent yet and the term it is for. ``reenrollment.quote`` validates the choice (same
    refusals as the quote)."""
    quote = reenrollment.quote(db, account, regular, recursado)
    window = reenrollment.current_window(db)
    result = eligibility.evaluate(db, account.student, window)
    chosen_regular, chosen_recursado = reenrollment.resolve_choice(result, regular, recursado, require_subject=True)
    student = account.student
    content = render({
        "term": window.term_code, "student": student.full_name, "document": student.document_number,
        "semester": result["target_semester"], "group": None, "status": None, "sent_on": None, "draft": True,
        "subjects": {"regular": [_subject(item) for item in chosen_regular],
                     "recursado": [_subject(item) for item in chosen_recursado],
                     "pendiente": [_subject(item) for item in result["pending"]]},
        "plans": quote["plans"], "due": quote["due"],
    }, lang)
    return content, window.term_code
