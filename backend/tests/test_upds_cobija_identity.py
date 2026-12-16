"""UPDS Cobija identity (S1/S2): what SIPAD used to print is now «UPDS Cobija» in every document generated from now on."""
from __future__ import annotations

from io import BytesIO
from types import SimpleNamespace

from openpyxl import Workbook
from pypdf import PdfReader
from reportlab.lib.styles import getSampleStyleSheet

from app.config import Settings
from app.models.activity_log import ActivityLog
from app.models.user import User
from app.services import audit_report_pdf, planilla_generator, practice_attendance_export, report_generator
from app.services.auth_service import auth_service
from app.services.planilla_generator import PlanillaGenerator
from app.services.practice_planilla_generator import PracticePlanillaGenerator
from app.services.schedule_pdf import generate_schedule_pdf
from tests.test_exams_sso import configured, key_pair  # noqa: F401  (fixtures)

OLD_NAMES = ("SIPAD", "Sistema Integrado de Pago Docente")


def _pdf_text(pdf: bytes) -> str:
    return " ".join(" ".join(page.extract_text() for page in PdfReader(BytesIO(pdf)).pages).split())


def _footer_text(add_footer) -> str:
    elements: list = []
    add_footer(elements, getSampleStyleSheet(), "Ana Pérez")
    return " ".join(element.getPlainText() for element in elements if hasattr(element, "getPlainText"))


def _assert_renamed(text: str) -> None:
    assert "UPDS Cobija" in text
    for old in OLD_NAMES:
        assert old not in text, old


def test_schedule_pdf_footer_names_upds_cobija():
    teacher = SimpleNamespace(ci="1234567", full_name="Teacher Name")
    designation = SimpleNamespace(
        subject="Anatomy", group_code="M1", semester="I", weekly_hours=2,
        schedule_json=[{"dia": "Lunes", "hora_inicio": "08:00", "hora_fin": "09:30", "horas_academicas": 2}],
    )

    _assert_renamed(_pdf_text(generate_schedule_pdf(teacher, [designation])))


def test_attendance_report_footer_names_upds_cobija():
    _assert_renamed(_footer_text(report_generator._add_footer))


def test_audit_report_footer_names_upds_cobija():
    _assert_renamed(_footer_text(audit_report_pdf._add_footer))


def test_planilla_excel_titles_name_upds_cobija():
    for generator, kind in ((PlanillaGenerator, "DOCENTE MEDICINA"), (PracticePlanillaGenerator, "DOCENTES ASISTENCIALES")):
        ws = Workbook().active
        sheet = generator()
        blocks = planilla_generator._build_month_blocks(5, 2026)
        columns = sheet._get_summary_cols(blocks)
        sheet._write_headers(ws, 5, 2026, blocks, columns, columns["observaciones"])

        assert ws["A1"].value == f"UPDS COBIJA — PLANILLA {kind} — MAYO 2026"


def test_practice_attendance_pdf_names_upds_cobija(db_session, tmp_path, monkeypatch):
    monkeypatch.setattr(practice_attendance_export, "OUTPUT_DIR", tmp_path)

    path = practice_attendance_export.generate_practice_attendance_pdf(db_session, 5, 2026)

    text = _pdf_text(path.read_bytes())
    assert "Sistema: UPDS Cobija — Universidad Privada Domingo Savio" in text
    assert "generado automaticamente por UPDS Cobija" in text
    for old in OLD_NAMES:
        assert old not in text, old


def test_api_title_is_upds_cobija():
    title = Settings.model_fields["APP_TITLE"].default

    assert title == "UPDS Cobija"
    assert Settings.model_fields["APP_DESCRIPTION"].default == "Sistema académico y administrativo de la sede Cobija"


def test_exam_handoff_audit_text_names_upds_cobija(client, db_session, configured):
    user = User(
        ci="COBIJA-1", full_name="Ana Docente", password_hash=auth_service.hash_password("Testpass123"),
        role="docente", is_active=True,
    )
    db_session.add(user)
    db_session.flush()
    token = auth_service.create_access_token(data={"sub": str(user.id), "role": user.role})

    response = client.post("/api/integrations/exams/handoff", headers={"Authorization": f"Bearer {token}"})

    assert response.status_code == 200, response.text
    entry = db_session.query(ActivityLog).filter(ActivityLog.action == "exams_sso_handoff").one()
    assert entry.description == "Ingreso al sistema de exámenes desde UPDS Cobija"
