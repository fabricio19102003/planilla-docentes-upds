"""Excel export of the re-enrollment inbox: one row per request, with the staff filters already applied."""
from __future__ import annotations

import re
from io import BytesIO
from typing import Any, Optional

from openpyxl import Workbook
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter

from app.models.student_portal import ReenrollmentRequest, ReenrollmentWindow
from app.services import reenrollment

HEADERS = ["CI", "Nombre", "Extranjero", "Semestre", "Grupo", "Turno", "Estado", "Beca", "Materias recursadas",
           "Materias pendientes", "Estado de pago", "Enviada", "Atendida", "Observación", "Responsable",
           "Plan del semestre", "Revisión de Registro", "Letras SAADS"]
WIDTHS = [14, 32, 11, 10, 10, 8, 12, 22, 44, 44, 22, 17, 17, 48, 28, 22, 48, 60]
STATUS_LABELS = {"pendiente": "Pendiente", "realizada": "Realizada", "observada": "Observada", "anulada": "Anulada"}
PAYMENT_LABELS = {"al_dia": "Al día", "no_al_dia": "Con pagos pendientes", "sin_configurar": "Pagos sin controlar"}


UNASSIGNED = "Por asignar"


def _subjects(request: ReenrollmentRequest, kind: str) -> str:
    """«CODE Name (group)», with «Por asignar» while Registro has not given the subject a group."""
    return "; ".join(
        f"{item.subject_code} {item.subject_name} ({item.group.code if item.group else UNASSIGNED})"
        for item in request.items if item.kind == kind
    )


def _observation(request: ReenrollmentRequest) -> str:
    if request.status != "observada":
        return ""
    label = reenrollment.OBSERVATION_LABELS.get(request.observation_reason or "", "")
    return ": ".join(part for part in (label, request.observation_message) if part)


def export_filename(window: Optional[ReenrollmentWindow]) -> str:
    term = re.sub(r"[^A-Za-z0-9.-]+", "_", window.term_code.replace("/", "-")).strip("_") if window else ""
    return f"solicitudes_rematricula_{term}.xlsx" if term else "solicitudes_rematricula.xlsx"


def _saads_letters(plan: list[dict[str, Any]]) -> str:
    """«FUN-0300 B; MRF-0100 Sin letra»: the SAADS code and letter of every subject, in registration order."""
    return "; ".join(f"{p['saads_code']} {p['letter'] or 'Sin letra'}" for p in plan)


def requests_workbook(requests: list[ReenrollmentRequest], payments: dict[int, dict[str, Any]],
                      plans: Optional[dict[int, list[dict[str, Any]]]] = None) -> bytes:
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Solicitudes"
    sheet.append(HEADERS)
    for cell in sheet[1]:
        cell.font = Font(bold=True)
    for request in requests:
        student = request.student
        semester_plan = reenrollment.semester_plan_of(request)
        sheet.append([
            student.document_number, student.full_name, "Sí" if student.is_foreign else "No", request.target_semester,
            request.main_group.code, request.main_group.shift, STATUS_LABELS.get(request.status, request.status),
            (request.snapshot.get("scholarship") or {}).get("label") or "",
            _subjects(request, "recursado"), _subjects(request, "pendiente"),
            PAYMENT_LABELS.get(payments[request.student_id]["status"], payments[request.student_id]["status"]),
            reenrollment.bolivia_label(request.submitted_at), reenrollment.bolivia_label(request.handled_at),
            _observation(request), request.assignee.full_name if request.assignee else "",
            semester_plan.get("label") or "", semester_plan.get("review_reason") or "",
            _saads_letters((plans or {}).get(request.id, [])),
        ])
    for index, width in enumerate(WIDTHS, start=1):
        sheet.column_dimensions[get_column_letter(index)].width = width
    sheet.freeze_panes = "A2"
    buffer = BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()
