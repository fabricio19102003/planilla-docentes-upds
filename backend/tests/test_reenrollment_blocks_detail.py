"""What Registro reads before completing or looking at a file: the identity document of any student and the open
financial ticket (enrollment-order S1, S5, S19)."""
from __future__ import annotations

from datetime import date, datetime, timedelta

import pytest

from app.models.financial_tickets import FinancialTicket
from app.models.migration_documents import StudentMigrationSubmission
from tests.reenrollment_progress_support import clock, flow  # noqa: F401  (fixtures)
from tests.test_reenrollment_api import ADMIN, _cedula, _migratory

DOCS = "/api/admin/migration-documents"


def _detail(flow, request_id):
    response = flow.client.get(f"{ADMIN}/requests/{request_id}")
    assert response.status_code == 200, response.text
    return response.json()


def _file(flow, who="ana"):
    response = flow.client.get(f"{DOCS}/students/{flow.students[who].id}")
    assert response.status_code == 200, response.text
    return response.json()


def _newer(db, item, minutes):
    item.created_at = datetime(2026, 12, 1) + timedelta(minutes=minutes)
    db.flush()
    return item


def _ticket(flow, request_id, kind, status="abierto"):
    moment = flow.request(request_id).submitted_at
    resolved = {} if status == "abierto" else {"resolved_via": "reporte", "resolved_at": moment}
    ticket = FinancialTicket(
        student_id=flow.students["ana"].id, kind=kind, reenrollment_request_id=request_id, expected=[], assigned=[],
        status=status, opened_at=moment, updated_at=moment, **resolved)
    flow.db.add(ticket)
    flow.db.flush()
    return ticket


def test_a_national_without_any_upload_reads_as_without_document(flow):
    assert _file(flow)["document"] == {
        "kind": "cedula", "status": "sin_documento", "expires_on": None, "submission_id": None}


@pytest.mark.parametrize("status,expires_on,shown", [
    ("en_revision", None, "en_revision"),
    ("aprobado", date(2030, 1, 1), "aprobado"),
    ("rechazado", None, "rechazado"),
    ("aprobado", date(2020, 1, 1), "vencido"),
])
def test_the_file_points_at_the_upload_that_decides_the_status(flow, status, expires_on, shown):
    upload = _cedula(flow.db, flow.students["ana"], status)
    upload.expires_on = expires_on
    flow.db.flush()

    document = _file(flow)["document"]

    assert (document["kind"], document["status"], document["submission_id"]) == ("cedula", shown, upload.id)
    assert document["expires_on"] == (expires_on.isoformat() if expires_on else None)


def test_an_approval_in_force_wins_over_a_newer_upload(flow):
    student = flow.students["ana"]
    approved = _newer(flow.db, _cedula(flow.db, student, "aprobado"), 1)
    _newer(flow.db, _cedula(flow.db, student, "rechazado"), 2)

    assert _file(flow)["document"]["submission_id"] == approved.id


def test_a_foreign_student_reads_their_migratory_document_and_never_a_cedula(flow):
    student = flow.students["ana"]
    student.is_foreign = True
    _cedula(flow.db, student, "aprobado")
    upload = _migratory(flow.db, student, "en_revision")

    body = _file(flow)

    assert body["document"] == {
        "kind": "migratorio", "status": "en_revision", "expires_on": None, "submission_id": upload.id}
    assert body["applies"] is True  # the previous answer is unchanged


def test_the_request_detail_shows_the_document_and_no_ticket(flow):
    request_id = flow.chosen()
    upload = flow.db.query(StudentMigrationSubmission).filter_by(student_id=flow.students["ana"].id).one()

    body = _detail(flow, request_id)

    assert body["document"] == {"kind": "cedula", "status": "aprobado", "expires_on": None,
                                "submission_id": upload.id}
    assert body["open_financial_ticket"] is None


def test_the_request_detail_names_the_oldest_open_ticket_and_forgets_resolved_ones(flow):
    request_id = flow.chosen()
    _ticket(flow, request_id, "cobro_faltante", status="resuelto")
    assert _detail(flow, request_id)["open_financial_ticket"] is None
    first = _ticket(flow, request_id, "plan_distinto")
    _ticket(flow, request_id, "pago_fuera_de_plazo")

    assert _detail(flow, request_id)["open_financial_ticket"] == {"id": first.id, "kind": "plan_distinto"}
