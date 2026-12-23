"""Frozen copy of what leaves the system (ux-wave3 L6): the WhatsApp free-text body, the teacher notification texts and the
practice attendance export title.

The register of the staff UI is «tú» (L2), and the teachers, the WhatsApp sandbox body and the practice export follow it.
These tests pin the wording as it is today, so changing a word that reaches a teacher's phone or a file somebody keeps is a
deliberate decision, not a side effect of a copy sweep. They pin; they do not change behaviour.
"""
import inspect
from decimal import Decimal
from io import BytesIO
from types import SimpleNamespace as N

from openpyxl import load_workbook
from pypdf import PdfReader

from app.services import notification_copy as nc, practice_attendance_export as pae, whatsapp_service as ws


def test_whatsapp_sandbox_body_is_unchanged():
    regular = ws._billing_message(N(month=11, year=2026, planilla_type="regular"), N(full_name=" Ana Pérez "))
    practice = ws._billing_message(N(month=3, year=2027, planilla_type="practice"), N(full_name=None))

    assert regular == (
        "Hola Ana Pérez. Tu detalle de honorarios de noviembre 2026 ya está disponible en UPDS Cobija. "
        "Ingresa al portal para revisarlo."
    )
    assert practice == (
        "Hola Docente. Tu detalle de honorarios de prácticas de marzo 2027 ya está disponible en UPDS Cobija. "
        "Ingresa al portal para revisarlo."
    )


def test_teacher_push_texts_are_unchanged():
    assert nc.CHAT_TITLE == "Nuevo mensaje de Registro"
    assert nc.CHAT_ATTACHMENT == "Registro te envió un archivo adjunto."
    assert nc.CONTRACT_TITLE == "Se emitió tu contrato"
    assert nc.CONTRACT_MESSAGE == "Se emitió la versión {version} de tu contrato del período {period}. Consulta con Administración."

    assert nc.money(Decimal("1234.5")) == "Bs 1,234.50"
    assert nc.billing_title("noviembre", 2026, False) == "Facturación noviembre 2026 publicada"
    assert nc.billing_title("noviembre", 2026, True) == "Facturación de prácticas noviembre 2026 publicada"
    assert nc.billing_message("noviembre", 2026, Decimal("1234.5"), False) == (
        "El monto a facturar para noviembre 2026 ya está disponible: Bs 1,234.50. Revisa tu portal para ver el detalle."
    )
    assert nc.billing_message("noviembre", 2026, 800, True) == (
        "El monto a facturar por prácticas para noviembre 2026 ya está disponible: Bs 800.00. Revisa tu portal para ver el detalle."
    )
    assert nc.contract_message(3, "2026-2") == (
        "Se emitió la versión 3 de tu contrato del período 2026-2. Consulta con Administración."
    )
    assert nc.chat_preview("   ") == "Registro te envió un archivo adjunto."
    assert nc.chat_preview("Hola   equipo\nnos vemos") == "Hola equipo nos vemos"
    assert nc.chat_preview("a" * 200) == "a" * 139 + "…"


def test_every_public_builder_of_the_teacher_copy_is_pinned():
    builders = {name for name, member in inspect.getmembers(nc, inspect.isfunction)
                if not name.startswith("_") and member.__module__ == nc.__name__}

    # A new builder must be added here and have its text pinned above or in a test of its own.
    assert builders == {"money", "billing_title", "billing_message", "contract_message", "chat_preview", "subject_label", "day"}


def test_practice_attendance_export_text_is_unchanged(db_session, tmp_path, monkeypatch):
    monkeypatch.setattr(pae, "OUTPUT_DIR", tmp_path)

    sheet = load_workbook(pae.generate_practice_attendance_excel(db_session, 5, 2026)).active
    pdf = PdfReader(BytesIO(pae.generate_practice_attendance_pdf(db_session, 5, 2026).read_bytes()))
    pdf_text = " ".join(" ".join(page.extract_text() for page in pdf.pages).split())

    assert sheet.title == "Asistencia Prácticas"
    assert str(sheet["A2"].value).startswith("Control de Asistencia — Prácticas Internas — ")
    assert "Control de Asistencia — Prácticas Internas" in pdf_text


def test_the_remaining_builders_are_pinned():
    from datetime import date

    assert nc.subject_label(N(name="Anatomía Humana I", code="MED-101")) == "Anatomía Humana I (MED-101)"
    assert nc.day(date(2026, 3, 5)) == "05/03/2026"
