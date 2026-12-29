"""Intensive courses: documents that keep a paid request out, what happens to the money, and the plantilla
(enrollment-order S24, S28, S30; report defects 5 and 6). Also the limits of the report reader."""
import io
import zipfile
from datetime import date

import pytest
from openpyxl import Workbook

from app.services import payment_portal_report
from app.services.payment_portal_report import ReportError, read_report
from tests.cuts_support import resolve_ticket
from tests.payments_support import HEADER, row
from tests.test_intensive_courses_api import (  # noqa: F401 - fixtures
    ADMIN, PORTAL, catalog, configured, frozen_today, set_today, world,
)
from tests.test_intensive_payment_flow import (  # noqa: F401 - fixtures
    PLANTILLA, TICKETS, _close, _course, _cut, _effects, _intensive, _request, _status, _submission, _tickets,
    report_clock,
)

AFTER = date(2026, 12, 24)  # the course's deadline was the 23rd
LATE_PAID_AT = "24/12/2026 09:00:00 a. m."


def _resolve(client, ticket, payment):
    response = resolve_ticket(client, ticket['id'], {"reason": "Finanzas lo revisó", "payment": payment})
    assert response.status_code == 200, response.text
    return response.json()


def _paid_without_document(client, db_session, world):
    course = _course(client)
    token, body = _request(client, world, course)
    submission = _submission(db_session, world["failing"])
    submission.status = "rechazado"
    db_session.commit()
    _cut(client, "IC-FAIL")
    assert _status(db_session, world["failing"]) == "por_pagar" and _tickets(client) == []
    return course, token, body["enrollment"]["id"], submission


def _kinds(client):
    return [(t["kind"], t["status"], t["resolved_via"]) for t in _tickets(client)]


@pytest.mark.parametrize("trigger", ("close", "cut"))
def test_a_paid_course_request_kept_out_by_its_document_is_ticketed(client, db_session, world, trigger):
    course, _token, _id, submission = _paid_without_document(client, db_session, world)
    set_today(AFTER)

    if trigger == "close":
        assert _close(client, course, "confirm").status_code == 200
    else:
        assert _intensive(_cut(client, "IC-FAIL")) == _effects(unenrolled=1)

    assert _kinds(client) == [("pago_sin_inscripcion", "abierto", None)]
    submission.status = "aprobado"
    db_session.commit()
    _cut(client, "IC-FAIL")
    assert _status(db_session, world["failing"]) == "pendiente"
    assert _kinds(client) == [("pago_sin_inscripcion", "resuelto", "eleccion")]


@pytest.mark.parametrize("payment, status", [("not_usable", "anulada"), ("usable", "por_pagar")])
def test_registro_decides_the_money_of_a_course_request_kept_out(client, db_session, world, payment, status):
    course, token, enrollment_id, submission = _paid_without_document(client, db_session, world)
    set_today(AFTER)
    _cut(client, "IC-FAIL")

    assert _resolve(client, _tickets(client)[0], payment)["payment"] == payment

    assert _status(db_session, world["failing"]) == status
    submission.status = "aprobado"
    db_session.commit()
    _cut(client, "IC-FAIL")
    assert _status(db_session, world["failing"]) == ("anulada" if payment == "not_usable" else "pendiente")
    assert [t for t in _tickets(client) if t["status"] == "abierto"] == []


@pytest.mark.parametrize("payment", ["usable", "not_usable"])
def test_a_late_course_payment_counts_only_when_registro_says_it_is_usable(client, db_session, world, payment):
    course = _course(client)
    token, body = _request(client, world, course)
    set_today(AFTER)
    _cut(client, "IC-FAIL", paid_at=LATE_PAID_AT)
    assert _status(db_session, world["failing"]) == "anulada"
    ticket = next(t for t in _tickets(client) if t["kind"] == "pago_fuera_de_plazo")

    _resolve(client, ticket, payment)
    reopened = client.post(f"{ADMIN}/enrollments/{body['enrollment']['id']}/reopen")

    if payment == "not_usable":
        assert reopened.status_code == 409 and "pago" in reopened.json()["detail"]
        assert _status(db_session, world["failing"]) == "anulada"
    else:
        assert reopened.status_code == 200, reopened.text
        assert _status(db_session, world["failing"]) == "pendiente"
        _cut(client, "IC-FAIL", paid_at=LATE_PAID_AT)
        assert [t for t in _tickets(client) if t["status"] == "abierto"] == []


def test_registro_reopens_a_course_request_the_deadline_annulled_while_its_money_is_undecided(client, db_session,
                                                                                               world):
    course = _course(client)
    _token, body = _request(client, world, course)
    set_today(AFTER)
    _cut(client, "IC-FAIL", paid_at=LATE_PAID_AT)

    reopened = client.post(f"{ADMIN}/enrollments/{body['enrollment']['id']}/reopen")

    assert reopened.status_code == 200, reopened.text
    assert _kinds(client) == [("pago_fuera_de_plazo", "resuelto", "registro")]
    assert _tickets(client)[0]["payment"] == "usable"


@pytest.mark.parametrize("new", ["OTRA PLANTILLA", None])
def test_a_plantilla_with_payments_cannot_be_changed_or_removed(client, db_session, world, new):
    course = _course(client)
    assert client.put(f"{ADMIN}/{course['id']}", json={"payment_plantilla": "SIN PAGOS"}).status_code == 200
    assert client.put(f"{ADMIN}/{course['id']}", json={"payment_plantilla": PLANTILLA}).status_code == 200
    _cut(client, "IC-FAIL")

    refused = client.put(f"{ADMIN}/{course['id']}", json={"payment_plantilla": new})

    assert refused.status_code == 409 and "plantilla" in refused.json()["detail"]
    assert client.get(f"{ADMIN}/{course['id']}").json()["payment_plantilla"] == PLANTILLA
    respelled = client.put(f"{ADMIN}/{course['id']}", json={"payment_plantilla": PLANTILLA.lower()})
    assert respelled.status_code == 200, respelled.text


@pytest.mark.parametrize("paid, reason", [
    (["IC-FAIL", "IC-FAIL2"], "Registro decidió no abrir el curso"),
    (["IC-FAIL"], "El curso no se abrió por falta de inscritos"),
])
def test_a_course_not_opened_says_who_decided(client, db_session, world, paid, reason):
    course = _course(client)
    for key in ("failing", "failing2"):
        _request(client, world, course, key)
    _cut(client, *paid)
    set_today(AFTER)

    closed = _close(client, course, "not_open")

    assert closed.status_code == 200 and closed.json()["cancel_reason"] == reason


def test_a_course_not_opened_after_the_document_ticket_keeps_one_ticket_of_that_kind(client, db_session, world):
    course, _token, _id, _submission_ = _paid_without_document(client, db_session, world)
    set_today(AFTER)
    _cut(client, "IC-FAIL")

    assert _close(client, course, "not_open").status_code == 200

    assert _kinds(client) == [("curso_no_abierto", "abierto", None)]


# ── the report reader ────────────────────────────────────────────────────────

def _workbook(build) -> bytes:
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(HEADER)
    build(sheet)
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


@pytest.mark.parametrize("build", [
    lambda sheet: sheet.cell(row=900_000, column=1, value="x"),
    lambda sheet: sheet.cell(row=2, column=16_000, value="x"),
], ids=["rows", "columns"])
def test_a_report_with_too_many_rows_or_columns_is_refused(build):
    with pytest.raises(ReportError, match="demasiado grande"):
        read_report(_workbook(build))


def test_a_report_that_unpacks_too_large_is_refused():
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("xl/worksheets/sheet1.xml", b" " * (payment_portal_report.MAX_UNPACKED_BYTES + 1))
    with pytest.raises(ReportError, match="demasiado grande"):
        read_report(buffer.getvalue())


def test_a_report_of_thirteen_thousand_rows_is_read():
    def build(sheet):
        for number in range(13_000):
            sheet.append(row(document=f"D-{number}", code=f"C-{number}"))

    assert len(read_report(_workbook(build))) == 13_000
