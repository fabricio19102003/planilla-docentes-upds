"""Seams of the merge for intensive courses: no payment goes silent (enrollment-order S24), one plantilla per course
and the report date of a cut as the evidence of the deadline (S13, S16)."""
from __future__ import annotations

from datetime import datetime

import pytest
import sqlalchemy as sa

from app.models.financial_tickets import FinancialTicket
from app.models.intensive_courses import IntensiveCourse, IntensiveEnrollment, IntensiveEnrollmentEvent
from app.services import financial_tickets
from tests.cuts_support import apply_cut, map_plantilla, preview
from tests.payments_support import row, upload, xlsx
from tests.test_intensive_courses_api import (  # noqa: F401 - fixtures
    ADMIN, CLOCK, PORTAL, _create, _payload, catalog, configured, frozen_today, set_today, world,
)
from tests.test_intensive_payment_flow import (  # noqa: F401 - fixtures
    ON_TIME, PLANTILLA, TICKETS, _close, _course, _cut, _effects, _intensive, _notices, _report, _request, _status,
    _submission, _tickets, report_clock,
)
from tests.test_student_accounts import _as

KIND = "pago_sin_inscripcion"
LATE_PAID_AT = "24/12/2026 09:00:00 a. m."
LABEL = "Inglés Técnico I (LIN 0130)"
TAKEN = ("La plantilla «{plantilla}» ya la usa el curso intensivo de Inglés Técnico I (LIN 0130) para {term}: cada "
         "curso necesita su propia plantilla")
MAPPED = ("La plantilla «{plantilla}» está asignada a un concepto de pago (2027/1): quita la asignación o usa otra "
          "plantilla")


def _all_tickets(client, **params):
    response = client.get(TICKETS, params=params)
    assert response.status_code == 200, response.text
    return response.json()


def _detail(client, ticket):
    return client.get(f"{TICKETS}/{ticket['id']}").json()


def _annul(client, enrollment_id, reason="Pidió retirarse del curso"):
    return client.post(f"{ADMIN}/enrollments/{enrollment_id}/annul", json={"reason": reason})


def _summary(client):
    return [(t["kind"], t["status"], t["resolved_via"], t["student"]["document_number"]) for t in _tickets(client)]


# ── S24 · never requested ────────────────────────────────────────────────────

def test_a_payment_of_a_course_never_requested_opens_one_ticket(client, db_session, world):
    course = _course(client)

    shown = preview(client, [_report("IC-FAIL", "STRANGER")]).json()

    assert _intensive(shown["effects"]) == _effects(unenrolled=1)
    assert shown["unknown_documents"] == ["STRANGER"]  # a stranger is listed, there is nobody to ticket
    assert db_session.query(FinancialTicket).count() == 0

    assert _intensive(_cut(client, "IC-FAIL", "STRANGER")) == _effects(unenrolled=1)

    [ticket] = _tickets(client)
    assert (ticket["kind"], ticket["status"], ticket["term_code"]) == (KIND, "abierto", "VER/2027")
    assert ticket["source"] == {"type": "intensivo", "id": None, "course_id": course["id"]}
    detail = _detail(client, ticket)
    assert detail["expected"] == [{"concept": "intensivo", "label": LABEL, "amount": 1650.0, "cuotas": 1}]
    assert detail["assigned"] == [{"concept": "intensivo", "plantilla": PLANTILLA, "amount": 150.0, "cuotas": 1}]
    assert detail["payment_period"] is None
    assert db_session.query(IntensiveEnrollment).count() == 0
    assert _intensive(_cut(client, "IC-FAIL", "IC-OTHER")) == _effects()
    assert len(_tickets(client)) == 1


@pytest.mark.parametrize("values", [{"cuota": "Cuota 2"}, {"estado": "PENDIENTE"}])
def test_only_a_paid_first_cuota_is_money_to_explain(client, db_session, world, values):
    _course(client)

    assert _intensive(_cut(client, "IC-FAIL", **values)) == _effects()

    assert _tickets(client) == []


def test_a_resolved_ticket_is_not_opened_again_by_later_cuts(client, db_session, world):
    _course(client)
    _cut(client, "IC-FAIL")
    [ticket] = _tickets(client)
    assert client.post(f"{TICKETS}/{ticket['id']}/resolve", json={"reason": "Devuelto por Finanzas", "payment": "not_usable"}).status_code == 200

    assert _intensive(_cut(client, "IC-FAIL", "IC-X")) == _effects()

    assert _summary(client) == [(KIND, "resuelto", "registro", "IC-FAIL")]


def test_the_staff_list_files_these_tickets_under_intensive_courses(client, db_session, world):
    _course(client)
    _cut(client, "IC-FAIL")

    assert _all_tickets(client, source="intensivo")["total"] == 1
    assert _all_tickets(client, source="rematricula")["total"] == 0
    assert _all_tickets(client, kind=KIND)["total"] == 1
    assert _all_tickets(client)["counters"]["abiertos_por_tipo"][KIND] == 1


def test_the_database_keeps_one_source_and_one_open_ticket(client, db_session, world):
    course = _course(client)
    _cut(client, "IC-FAIL")
    found = db_session.query(FinancialTicket).one()
    enrollment = IntensiveEnrollment(course_id=course["id"], student_id=world["failing"].id)
    db_session.add(enrollment)
    db_session.flush()
    values = {"student_id": found.student_id, "kind": KIND, "expected": [], "assigned": [], "status": "abierto",
              "opened_at": found.opened_at, "updated_at": found.updated_at}

    for source in ({"intensive_course_id": course["id"]},  # a second open one of the same student and course
                   {"intensive_course_id": course["id"], "intensive_enrollment_id": enrollment.id},  # two sources
                   {}):  # none
        with pytest.raises(sa.exc.IntegrityError), db_session.begin_nested():
            db_session.add(FinancialTicket(**values, **source))
    with pytest.raises(ValueError):
        financial_tickets.open_ticket(db_session, kind=KIND, now=found.opened_at, course=found.course)


# ── S24 · cancelled, expired or annulled ─────────────────────────────────────

@pytest.mark.parametrize("paid_at", [ON_TIME, LATE_PAID_AT])
def test_a_payment_imported_after_cancelling_opens_the_ticket(client, db_session, world, paid_at):
    course = _course(client)
    token, body = _request(client, world, course)
    assert client.post(f"{PORTAL}/{course['id']}/cancel", headers=_as(token)).status_code == 200

    effects = _cut(client, "IC-FAIL", paid_at=paid_at)

    assert _intensive(effects) == _effects(unenrolled=1)
    [ticket] = _tickets(client)
    assert (ticket["kind"], ticket["source"]) == (
        KIND, {"type": "intensivo", "id": body["enrollment"]["id"], "course_id": course["id"]})
    assert _intensive(_cut(client, "IC-FAIL", paid_at=paid_at)) == _effects()
    assert _status(db_session, world["failing"]) == "anulada"


def test_a_timely_payment_missed_by_the_deadline_cut_is_ticketed(client, db_session, world):
    course = _course(client)
    _request(client, world, course)
    CLOCK["now"] = datetime(2026, 12, 26, 15)
    assert _intensive(_cut(client)) == _effects(annulled=1)

    assert _intensive(_cut(client, "IC-FAIL")) == _effects(unenrolled=1)

    assert _summary(client) == [(KIND, "abierto", None, "IC-FAIL")]


def test_a_payment_after_registro_annulled_an_unpaid_request_is_ticketed(client, db_session, world):
    course = _course(client)
    _token, body = _request(client, world, course)
    assert _annul(client, body["enrollment"]["id"]).status_code == 200
    assert _tickets(client) == []  # nothing paid yet

    assert _intensive(_cut(client, "IC-FAIL")) == _effects(unenrolled=1)


def test_a_cancelled_course_keeps_its_own_kind(client, db_session, world):
    course = _course(client)
    set_today(datetime(2026, 12, 24).date())
    assert _close(client, course, "not_open").status_code == 200

    assert _intensive(_cut(client, "IC-FAIL")) == _effects(not_open=1)

    [ticket] = _tickets(client)
    assert (ticket["kind"], ticket["source"]) == (
        "curso_no_abierto", {"type": "intensivo", "id": None, "course_id": course["id"]})
    assert _intensive(_cut(client, "IC-FAIL")) == _effects()


def test_a_course_not_opened_after_the_ticket_does_not_ticket_the_money_twice(client, db_session, world):
    course = _course(client)
    _cut(client, "IC-FAIL")
    set_today(datetime(2026, 12, 24).date())
    assert _close(client, course, "not_open").status_code == 200

    assert _intensive(_cut(client, "IC-FAIL")) == _effects()

    assert _summary(client) == [(KIND, "abierto", None, "IC-FAIL")]


# ── S24 · a new request ──────────────────────────────────────────────────────

@pytest.mark.parametrize("cancelled_first", [False, True])
def test_requesting_the_course_closes_the_ticket_and_uses_the_payment(client, db_session, world, cancelled_first):
    course = _course(client)
    if cancelled_first:
        token, _body = _request(client, world, course)
        client.post(f"{PORTAL}/{course['id']}/cancel", headers=_as(token))
    _cut(client, "IC-FAIL")
    assert _summary(client) == [(KIND, "abierto", None, "IC-FAIL")]

    if cancelled_first:
        assert client.post(f"{PORTAL}/{course['id']}/enroll", headers=_as(token)).status_code == 200
    else:
        _request(client, world, course)

    assert _status(db_session, world["failing"]) == "pendiente"
    assert _summary(client) == [(KIND, "resuelto", "eleccion", "IC-FAIL")]


def test_a_late_payment_does_not_go_silent_when_the_course_is_requested(client, db_session, world):
    course = _course(client)
    _cut(client, "IC-FAIL", paid_at=LATE_PAID_AT)

    _request(client, world, course)

    assert sorted(_summary(client)) == [
        ("pago_fuera_de_plazo", "abierto", None, "IC-FAIL"), (KIND, "resuelto", "eleccion", "IC-FAIL")]


def test_a_refused_request_leaves_the_ticket_open(client, db_session, world):
    course = _course(client)
    _submission(db_session, world["failing"]).status = "rechazado"
    db_session.flush()
    _cut(client, "IC-FAIL")

    _request(client, world, course, status=409)

    assert _summary(client) == [(KIND, "abierto", None, "IC-FAIL")]


# ── S24 · Registro annuls a paid enrollment ──────────────────────────────────

@pytest.mark.parametrize("document,status", [("aprobado", "pendiente"), ("en_revision", "por_pagar")])
def test_annulling_a_paid_enrollment_opens_the_ticket_and_tells_the_student_neutrally(
        client, db_session, world, document, status):
    course = _course(client)
    _submission(db_session, world["failing"]).status = document
    db_session.flush()
    _token, body = _request(client, world, course)
    _cut(client, "IC-FAIL")
    assert _status(db_session, world["failing"]) == status
    before = len(_notices(db_session, world["failing"]))
    refused = _annul(client, body["enrollment"]["id"], "  no ")
    assert refused.status_code == 422
    assert (_status(db_session, world["failing"]), _tickets(client)) == (status, [])

    done = _annul(client, body["enrollment"]["id"], "Nota interna de Registro")

    assert done.status_code == 200, done.text
    assert (done.json()["status"], done.json()["observation"]["message"]) == ("anulada", None)
    [ticket] = _tickets(client)
    assert (ticket["kind"], ticket["source"]["id"]) == (KIND, body["enrollment"]["id"])
    assert _detail(client, ticket)["assigned"][0]["amount"] == 150.0
    [notice] = _notices(db_session, world["failing"])[before:]
    assert (notice.notification_type, notice.title, notice.message) == (
        "intensive_request_annulled", "Tu inscripción al curso intensivo fue anulada",
        f"Registro anuló tu inscripción al curso intensivo de {LABEL}. Revisará tu pago con Finanzas.")
    event = db_session.query(IntensiveEnrollmentEvent).filter_by(
        enrollment_id=body["enrollment"]["id"], kind="cancelled").one()
    assert event.message == "Nota interna de Registro"
    assert client.get(f"{ADMIN}/{course['id']}").json()["paid_enrolled"] == 0
    assert _intensive(_cut(client, "IC-FAIL")) == _effects()
    assert len(_tickets(client)) == 1
    again = _annul(client, body["enrollment"]["id"])
    assert (again.status_code, again.json()["detail"]) == (409, "La inscripción fue anulada")


def test_the_neutral_notice_is_translated(client, db_session, world):
    course = _course(client)
    token, body = _request(client, world, course)
    _cut(client, "IC-FAIL")
    _annul(client, body["enrollment"]["id"])

    history = client.get("/api/student-portal/notifications", headers={**_as(token), "Accept-Language": "pt-BR"})

    assert history.status_code == 200, history.text
    assert "Sua inscrição no curso intensivo foi anulada" in history.text
    assert f"O Registro anulou sua inscrição no curso intensivo de {LABEL}. Vai revisar seu pagamento" in history.text


def test_a_completed_enrollment_can_be_annulled_and_annulled_again_after_reopening(client, db_session, world):
    course = _course(client)
    token, body = _request(client, world, course)
    _cut(client, "IC-FAIL")
    enrollment = body["enrollment"]["id"]
    assert _annul(client, enrollment).status_code == 200
    assert client.post(f"{ADMIN}/enrollments/{enrollment}/reopen").status_code == 200
    assert _summary(client) == [(KIND, "resuelto", "eleccion", "IC-FAIL")]
    set_today(datetime(2026, 12, 24).date())
    assert _close(client, course, "confirm").status_code == 200
    assert client.post(f"{ADMIN}/enrollments/{enrollment}/complete").status_code == 200

    assert _annul(client, enrollment).status_code == 200

    assert [(t["kind"], t["status"]) for t in _tickets(client)] == [(KIND, "resuelto"), (KIND, "abierto")]


def test_only_staff_annul(client, db_session, world):
    course = _course(client)
    token, body = _request(client, world, course)
    _cut(client, "IC-FAIL")
    client.app.dependency_overrides.pop(_require_admin(), None)

    refused = client.post(f"{ADMIN}/enrollments/{body['enrollment']['id']}/annul", headers=_as(token),
                          json={"reason": "Quiero retirarme"})

    assert refused.status_code in (401, 403)
    assert _status(db_session, world["failing"]) == "pendiente"


def _require_admin():
    from app.utils.auth import require_admin

    return require_admin


# ── S24 · one plantilla per course ───────────────────────────────────────────

@pytest.mark.parametrize("name", [PLANTILLA, "  verano   méd "])
def test_another_course_cannot_take_the_plantilla_whatever_the_term(client, db_session, world, name):
    _course(client)
    other = _course(client, term_code="INV/2027", payment_plantilla=None)

    created = client.post(ADMIN, json=_payload(
        term_code="INV/2028", theory_hours=33, practice_hours=0, payment_plantilla=name))
    updated = client.put(f"{ADMIN}/{other['id']}", json={"payment_plantilla": name})

    message = TAKEN.format(plantilla=" ".join(name.split()), term="VER/2027")
    assert (created.status_code, created.json()["detail"]) == (409, message)
    assert (updated.status_code, updated.json()["detail"]) == (409, message)
    assert db_session.query(IntensiveCourse).count() == 2
    assert client.get(f"{ADMIN}/{other['id']}").json()["payment_plantilla"] is None


def test_a_course_keeps_its_own_plantilla_and_frees_it_when_it_leaves_it(client, db_session, world):
    course = _course(client)
    assert client.put(f"{ADMIN}/{course['id']}", json={"payment_plantilla": "verano med"}).status_code == 200

    assert client.put(f"{ADMIN}/{course['id']}", json={"payment_plantilla": None}).status_code == 200

    assert _course(client, term_code="INV/2027")["payment_plantilla"] == PLANTILLA


def test_a_plantilla_of_a_payment_concept_cannot_charge_a_course(client, db_session, world):
    assert map_plantilla(client, "MED SIN BECA", "sin_beca").status_code == 200
    course = _course(client, payment_plantilla=None)

    created = client.post(ADMIN, json=_payload(
        term_code="INV/2027", theory_hours=33, practice_hours=0, payment_plantilla="Med sin beca"))
    updated = client.put(f"{ADMIN}/{course['id']}", json={"payment_plantilla": "MED SIN BECA"})

    assert (created.status_code, created.json()["detail"]) == (409, MAPPED.format(plantilla="Med sin beca"))
    assert (updated.status_code, updated.json()["detail"]) == (409, MAPPED.format(plantilla="MED SIN BECA"))


def test_a_plantilla_of_a_course_cannot_be_mapped_to_a_concept(client, db_session, world):
    _course(client)

    refused = map_plantilla(client, "verano med", "sin_beca")

    assert (refused.status_code, refused.json()["detail"]) == (
        409, "La plantilla es de un curso intensivo: no necesita concepto")


def test_the_database_refuses_a_shared_plantilla(client, db_session, world):
    _course(client)
    other = _course(client, term_code="INV/2027", payment_plantilla=None)

    with pytest.raises(sa.exc.IntegrityError), db_session.begin_nested():
        db_session.get(IntensiveCourse, other["id"]).payment_plantilla = "Verano  MED"
        db_session.flush()


# ── S13/S16 · the report date is the evidence of the deadline ────────────────

@pytest.mark.parametrize("report_date,annulled", [(None, 0), ("2026-12-23", 0), ("2026-12-24", 1)])
def test_unpaid_requests_are_annulled_only_by_a_report_exported_after_the_deadline(
        client, db_session, world, report_date, annulled):
    course = _course(client)
    _request(client, world, course)
    CLOCK["now"] = datetime(2026, 12, 26, 15)  # imported after the deadline in every case
    data = {"report_date": report_date} if report_date else {}

    effects = apply_cut(client, [_report()], **data)["effects"]

    assert _intensive(effects) == _effects(annulled=annulled)
    assert _status(db_session, world["failing"]) == ("anulada" if annulled else "por_pagar")
    assert len(_notices(db_session, world["failing"])) == annulled
    assert _intensive(apply_cut(client, [_report("IC-X")], **data)["effects"]) == _effects()


def test_the_single_file_import_never_annuls_but_still_enrolls(client, db_session, world):
    course = _course(client)
    _request(client, world, course)
    _request(client, world, course, "failing2")
    CLOCK["now"] = datetime(2026, 12, 26, 15)

    done = upload(client, xlsx([row(plantilla=PLANTILLA, document="IC-FAIL", code="V-1", paid_at=ON_TIME)]))

    assert done.status_code == 200, done.text
    assert (_status(db_session, world["failing"]), _status(db_session, world["failing2"])) == ("pendiente", "por_pagar")


# ── A payment Registro already settled is not used twice ─────────────────────

SETTLED = "Registro revisa o ya resolvió tu pago de este curso. Consulta con Registro para inscribirte."


def _enroll_again(client, course, token):
    return client.post(f"{PORTAL}/{course['id']}/enroll", headers=_as(token))


@pytest.mark.parametrize("resolved", [False, True])
def test_a_student_annulled_after_paying_cannot_enroll_again_with_that_payment(client, db_session, world, resolved):
    course = _course(client)
    token, body = _request(client, world, course)
    _cut(client, "IC-FAIL")
    assert _annul(client, body["enrollment"]["id"]).status_code == 200
    if resolved:
        [ticket] = _tickets(client)
        assert client.post(f"{TICKETS}/{ticket['id']}/resolve", json={"reason": "Devuelto por Finanzas", "payment": "not_usable"}).status_code == 200

    again = _enroll_again(client, course, token)

    assert (again.status_code, again.json()["detail"]) == (409, SETTLED)
    assert _status(db_session, world["failing"]) == "anulada"
    reopened = client.post(f"{ADMIN}/enrollments/{body['enrollment']['id']}/reopen")
    if resolved:  # refunded: Registro cannot bring it back with that money either
        assert reopened.status_code == 409 and _status(db_session, world["failing"]) == "anulada"
        return
    assert reopened.status_code == 200, reopened.text
    assert _status(db_session, world["failing"]) == "pendiente"
    assert all(t["status"] == "resuelto" for t in _tickets(client))
    assert client.get(f"{ADMIN}/{course['id']}").json()["paid_enrolled"] == 1


def test_a_refunded_payment_of_a_cancelled_request_cannot_be_used_again(client, db_session, world):
    course = _course(client)
    token, _body = _request(client, world, course)
    assert client.post(f"{PORTAL}/{course['id']}/cancel", headers=_as(token)).status_code == 200
    _cut(client, "IC-FAIL")
    [ticket] = _tickets(client)
    assert client.post(f"{TICKETS}/{ticket['id']}/resolve", json={"reason": "Devuelto por Finanzas", "payment": "not_usable"}).status_code == 200

    assert _enroll_again(client, course, token).json()["detail"] == SETTLED


def test_only_an_enrollment_registro_annulled_after_paying_is_reopened(client, db_session, world):
    course = _course(client)
    token, body = _request(client, world, course)
    reopen = f"{ADMIN}/enrollments/{body['enrollment']['id']}/reopen"
    assert client.post(f"{PORTAL}/{course['id']}/cancel", headers=_as(token)).status_code == 200
    refused = client.post(reopen)
    assert refused.status_code == 409 and refused.json()["detail"].startswith("Se reabre solo con un pago")
    assert _enroll_again(client, course, token).status_code == 200  # nothing paid: free to request again
    assert _annul(client, body["enrollment"]["id"]).status_code == 200
    assert client.post(reopen).status_code == 409
    assert _enroll_again(client, course, token).status_code == 200
