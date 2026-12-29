"""Courses: a Cuota 1 of 0 Bs is settled and covers nothing; a correction never touches money a later decision or a
later payment replaced (enrollment-order S45, S46)."""
from __future__ import annotations

import pytest

from app.models.financial_tickets import FinancialTicket
from tests.cuts_support import apply_cut, resolve_ticket
from tests.payments_support import row, xlsx
from tests.test_intensive_courses_api import (  # noqa: F401 - fixtures
    ADMIN, CLOCK, PORTAL, catalog, configured, frozen_today, set_today, world,
)
from tests.test_intensive_payment_flow import (  # noqa: F401 - fixtures
    PLANTILLA, _close, _course, _cut, _notices, _report, _request, _status, _submission, _tickets, report_clock,
)
from tests.test_student_accounts import _as

TICKETS = "/api/admin/financial-tickets"


def _free(client, *documents):
    """A cut whose course plantilla charges these students 0 Bs, unpaid."""
    return _cut(client, *documents, estado="PENDIENTE", paid_at=None, monto="0.00")


def _course_now(client, course):
    return next(c for c in client.get(ADMIN).json() if c["id"] == course["id"])


def _student_view(client, token, language=None):
    headers = {**_as(token), **({"Accept-Language": language} if language else {})}
    return client.get(PORTAL, headers=headers).json()["enrollments"][0]


def test_a_course_charged_at_zero_enrolls_and_covers_nothing(client, db_session, world):
    course = _course(client)
    token, _body = _request(client, world, course)

    _free(client, "IC-FAIL")

    assert _status(db_session, world["failing"]) == "pendiente"
    shown = _student_view(client, token)
    payment = shown["enrollment"]["payment"]
    assert (payment["status"], payment["amount"], payment["label"]) == ("pagado", 0, "Sin costo")
    assert shown["enrollment"]["can_cancel"] is False
    assert _student_view(client, token, "pt-BR")["enrollment"]["payment"]["label"] == "Sem custo"
    assert (shown["paid_enrolled"], shown["missing_enrolled"]) == (0, 2)
    staff = _course_now(client, course)
    assert (staff["paid_enrolled"], staff["free_enrolled"], staff["requested"], staff["is_covered"]) == (0, 1, 0, False)


def test_annulling_or_not_opening_a_free_enrollment_opens_no_money_ticket(client, db_session, world):
    course = _course(client)
    _request(client, world, course)
    _free(client, "IC-FAIL")
    enrollment_id = client.get(ADMIN.replace("courses", "courses") + "/enrollments").json()["items"][0]["id"]

    annulled = client.post(f"{ADMIN}/enrollments/{enrollment_id}/annul", json={"reason": "Lo pidió"})

    assert annulled.status_code == 200, annulled.text
    assert _tickets(client) == []
    assert client.post(f"{ADMIN}/enrollments/{enrollment_id}/reopen").status_code == 200
    set_today(CLOCK["now"].date().replace(day=24))
    assert client.get(f"{ADMIN}/{course['id']}/closing").json()["tickets_on_not_open"] == 0
    assert _close(client, course, "not_open").status_code == 200
    assert _tickets(client) == []


def test_a_correction_never_annuls_for_money_a_newer_payment_replaced(client, db_session, world):
    course = _course(client)
    _submission(db_session, world["failing"]).status = "en_revision"
    db_session.flush()
    _request(client, world, course)
    _cut(client, "IC-FAIL")
    enrollment_id = client.get(f"{ADMIN}/enrollments", params={"status": "por_pagar"}).json()["items"][0]["id"]
    client.post(f"{ADMIN}/enrollments/{enrollment_id}/annul", json={"reason": "Lo pidió"})
    ticket = db_session.query(FinancialTicket).one().id
    resolve_ticket(client, ticket, {"reason": "Se puede usar", "payment": "usable"})
    assert client.post(f"{ADMIN}/enrollments/{enrollment_id}/reopen").status_code == 200
    _cut(client, "IC-FAIL", estado="PENDIENTE", paid_at=None)  # returned
    _cut(client, "IC-FAIL", paid_at="11/12/2026 09:00:00 a. m.")
    assert client.get(f"{TICKETS}/{ticket}").json()["not_usable_annuls"] is False

    corrected = client.post(f"{TICKETS}/{ticket}/correct", json={"reason": "Se devolvió", "payment": "not_usable"})

    assert corrected.status_code == 200, corrected.text
    assert _status(db_session, world["failing"]) == "por_pagar"


def test_the_numbers_before_closing_say_the_free_enrollments_apart(client, db_session, world):
    course = _course(client)
    _request(client, world, course)
    _free(client, "IC-FAIL")

    numbers = client.get(f"{ADMIN}/{course['id']}/closing").json()

    assert (numbers["paid"], numbers["free"], numbers["unpaid"]) == (0, 1, 0)


@pytest.mark.parametrize("language,expected", (
    (None, "Quedaste inscrito en el curso intensivo de {}: no tenías nada que pagar."),
    ("pt-BR", "Você está inscrito no curso intensivo de {}: não havia nada a pagar."),
))
def test_a_free_course_never_says_a_payment_was_validated(client, db_session, world, language, expected):
    course = _course(client)
    token, _body = _request(client, world, course)

    _free(client, "IC-FAIL")

    headers = {**_as(token), **({"Accept-Language": language} if language else {})}
    items = client.get("/api/student-portal/notifications", headers=headers).json()
    [message] = [n["message"] for n in items if n["notification_type"] == "intensive_enrollment_paid"]
    start, _, end = expected.partition("{}")
    assert message.startswith(start) and message.endswith(end), message
