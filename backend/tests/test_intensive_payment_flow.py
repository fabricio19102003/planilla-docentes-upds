"""Intensive courses, pay before the ticket: document, payment deadline, coverage, closing and cuts
(enrollment-order S7-S13, S21)."""
from __future__ import annotations

from datetime import date, datetime

import pytest

from app.models.academic_management import Classroom
from app.models.intensive_courses import IntensiveCourse, IntensiveEnrollment, IntensiveEnrollmentEvent
from app.models.migration_documents import StudentMigrationSubmission
from app.models.payment_portal import PaymentPortalInstallment
from app.services import (
    intensive_progress, migration_rules, notification_scheduler, reenrollment, reenrollment_payments,
)
from app.services.payment_portal_report import normalize_document
from tests.cuts_support import apply_cut, preview, resolve_ticket
from tests.notification_support import student_notifications
from tests.payments_support import row, xlsx
from tests.test_intensive_courses_api import (  # noqa: F401 - fixtures
    ADMIN, CLOCK, PORTAL, TODAY, _create, _settings, catalog, configured, frozen_today, set_today, world,
)
from tests.test_reenrollment_api import _student_token
from tests.test_student_accounts import _as

PLANTILLA = "VERANO MED"
TICKETS = "/api/admin/financial-tickets"
ON_TIME = "10/12/2026 09:00:00 a. m."
DOCUMENT_REQUIRED = "Sube tu documento de identidad antes de solicitar un curso intensivo"
ALREADY_PAID = "Ya registramos tu pago: solo Registro puede anular esta inscripción"


@pytest.fixture(autouse=True)
def report_clock(monkeypatch):
    """A report cannot be dated after «today»: the same frozen day as the cuts."""
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: migration_rules.bolivia_date(CLOCK["now"]))


def _course(client, **overrides):
    """Price 1650 and 33 h at 100 Bs: two paid enrollments cover the teacher's pay. Deadline 23/12/2026."""
    body = {"theory_hours": 33, "practice_hours": 0, "payment_plantilla": PLANTILLA}
    return _create(client, **{**body, **overrides})


def _request(client, world, course, key="failing", status=200):
    token = _student_token(client, world[key], paid=False, document=False)  # each test chooses its document
    response = client.post(f"{PORTAL}/{course['id']}/enroll", headers=_as(token))
    assert response.status_code == status, response.text
    return token, response.json()


def _report(*documents, paid_at=ON_TIME, plantilla=PLANTILLA, **kw):
    """The plantilla's file of a cut: one paid cuota 1 per document (and one of a stranger when there is none)."""
    return (f"{plantilla}.xlsx", xlsx([row(plantilla=plantilla, document=d, code=f"V-{d}", paid_at=paid_at, **kw)
                                       for d in documents or ("NOBODY",)]))


def _cut(client, *documents, **kw):
    """A cut whose files were exported today."""
    today = migration_rules.bolivia_date(CLOCK["now"]).isoformat()
    return apply_cut(client, [_report(*documents, **kw)], report_date=today)["effects"]


def _effects(enrolled=0, annulled=0, late=0, not_open=0, unenrolled=0):
    return {"intensivo_inscritos": enrolled, "intensivo_anulados": annulled, "intensivo_fuera_de_plazo": late,
            "intensivo_no_abierto": not_open, "intensivo_sin_inscripcion": unenrolled}


def _intensive(effects):
    return {key: value for key, value in effects.items() if key.startswith("intensivo_")}


def _status(db_session, student):
    db_session.expire_all()
    return db_session.query(IntensiveEnrollment).filter_by(student_id=student.id).one().status


def _tickets(client, **params):
    return client.get(TICKETS, params={"source": "intensivo", **params}).json()["items"]


def _notices(db_session, student, *types):
    return [n for n in student_notifications(db_session, student)
            if n.notification_type.startswith("intensive") and (not types or n.notification_type in types)]


def _close(client, course, decision, **extra):
    return client.post(f"{ADMIN}/{course['id']}/close", json={"decision": decision, **extra})


def _submission(db_session, student):
    return db_session.query(StudentMigrationSubmission).filter_by(student_id=student.id).one()


# ── S12 · the document ───────────────────────────────────────────────────────

@pytest.mark.parametrize("document", [None, "rechazado", "vencido"])
def test_requesting_needs_a_document_in_review_or_approved(client, db_session, world, document):
    course = _course(client)
    submission = _submission(db_session, world["failing"])
    if document is None:
        db_session.delete(submission)
    elif document == "rechazado":
        submission.status = "rechazado"
    else:
        submission.expires_on = date(2026, 12, 9)
    db_session.flush()

    token, body = _request(client, world, course, status=409)

    assert body["detail"] == DOCUMENT_REQUIRED
    assert db_session.query(IntensiveEnrollment).count() == 0
    portuguese = client.post(f"{PORTAL}/{course['id']}/enroll", headers={**_as(token), "Accept-Language": "pt-BR"})
    assert portuguese.json()["detail"] == "Envie seu documento de identidade antes de solicitar um curso intensivo"


@pytest.mark.parametrize("key", ["failing", "failing2"])  # a national and a foreign student
def test_a_payment_before_the_document_is_approved_enrolls_on_approval(client, db_session, world, key):
    course = _course(client)
    _submission(db_session, world[key]).status = "en_revision"
    db_session.flush()
    token, body = _request(client, world, course, key)
    assert body["enrollment"]["payment"]["label"] == "Paga cuando tu documento esté aprobado"
    assert _intensive(_cut(client, world[key].document_number)) == _effects()
    assert _status(db_session, world[key]) == "por_pagar"

    approved = client.post(f"/api/admin/migration-documents/submissions/{_submission(db_session, world[key]).id}/approve",
                           json={})

    assert approved.status_code == 200, approved.text
    assert _status(db_session, world[key]) == "pendiente"
    [notice] = _notices(db_session, world[key])
    assert (notice.notification_type, notice.title, notice.message) == (
        "intensive_enrollment_paid", "Quedaste inscrito en el curso intensivo",
        "Validamos tu pago: quedaste inscrito en el curso intensivo de Inglés Técnico I (LIN 0130).")


def test_a_rejected_document_keeps_the_request_waiting(client, db_session, world):
    course = _course(client)
    _submission(db_session, world["failing"]).status = "en_revision"
    db_session.flush()
    _request(client, world, course)
    _cut(client, "IC-FAIL")

    rejected = client.post(f"/api/admin/migration-documents/submissions/{_submission(db_session, world['failing']).id}/reject",
                           json={"reason": "No se lee nada"})

    assert rejected.status_code == 200, rejected.text
    assert _status(db_session, world["failing"]) == "por_pagar"


def test_a_payment_imported_before_the_request_enrolls_at_once(client, db_session, world):
    course = _course(client)
    _cut(client, "IC-FAIL")

    _token, body = _request(client, world, course)

    assert (body["enrollment"]["status"], body["paid_enrolled"], body["missing_enrolled"]) == ("pendiente", 1, 1)


def test_repeated_cuts_change_nothing_more(client, db_session, world):
    course = _course(client)
    _request(client, world, course)

    assert _intensive(_cut(client, "IC-FAIL")) == _effects(enrolled=1)
    events = db_session.query(IntensiveEnrollmentEvent).count()
    notices = len(_notices(db_session, world["failing"]))
    again = apply_cut(client, [_report("IC-FAIL", "IC-OTHER")])

    assert _intensive(again["effects"]) == _effects()
    assert db_session.query(IntensiveEnrollmentEvent).count() == events
    assert len(_notices(db_session, world["failing"])) == notices


def test_the_preview_counts_without_enrolling_or_notifying(client, db_session, world):
    course = _course(client)
    _request(client, world, course)

    shown = preview(client, [_report("IC-FAIL")]).json()

    assert _intensive(shown["effects"]) == _effects(enrolled=1)
    assert _status(db_session, world["failing"]) == "por_pagar"
    assert _notices(db_session, world["failing"]) == []


# ── S11/S12 · the payment deadline ───────────────────────────────────────────

@pytest.mark.parametrize("paid_at,status,late", [
    ("23/12/2026 11:59:59 p. m.", "pendiente", 0),   # the last second of the deadline in Bolivia
    ("24/12/2026 12:00:00 a. m.", "por_pagar", 1),   # midnight: late
])
def test_the_payment_date_decides_at_midnight_in_bolivia(client, db_session, world, paid_at, status, late):
    course = _course(client)
    _request(client, world, course)

    effects = _cut(client, "IC-FAIL", paid_at=paid_at)

    assert _intensive(effects) == _effects(enrolled=1 - late, late=late)
    assert _status(db_session, world["failing"]) == status
    assert [t["kind"] for t in _tickets(client)] == ["pago_fuera_de_plazo"] * late


@pytest.mark.parametrize("utc,annulled", [
    (datetime(2026, 12, 24, 3, 59, 59), 0),  # still the 23rd in Bolivia
    (datetime(2026, 12, 24, 4), 1),
])
def test_the_first_cut_after_the_deadline_annuls_the_unpaid_requests(client, db_session, world, utc, annulled):
    course = _course(client)
    token, _body = _request(client, world, course)
    CLOCK["now"] = utc

    other = _cut(client, plantilla="OTRA")  # a cut without the course plantilla says nothing about it
    assert _status(db_session, world["failing"]) == "por_pagar"
    effects = _cut(client)

    assert _intensive(other) == _effects()
    assert _intensive(effects) == _effects(annulled=annulled)
    assert _status(db_session, world["failing"]) == ("anulada" if annulled else "por_pagar")
    assert [(n.title, n.message) for n in _notices(db_session, world["failing"])] == [(
        "Tu solicitud al curso intensivo fue anulada",
        "Tu solicitud al curso intensivo de Inglés Técnico I (LIN 0130) fue anulada porque no registramos tu "
        "pago hasta el 23/12/2026.")] * annulled
    assert _tickets(client) == []


def test_a_late_payment_annuls_the_request_and_opens_one_ticket_only(client, db_session, world):
    course = _course(client)
    _request(client, world, course)
    CLOCK["now"] = datetime(2026, 12, 26, 15)

    effects = _cut(client, "IC-FAIL", paid_at="24/12/2026 09:00:00 a. m.")

    assert _intensive(effects) == _effects(annulled=1, late=1)
    [ticket] = _tickets(client)
    assert (ticket["kind"], ticket["status"], ticket["term_code"]) == ("pago_fuera_de_plazo", "abierto", "VER/2027")
    detail = client.get(f"{TICKETS}/{ticket['id']}").json()
    assert detail["expected"] == [{"concept": "intensivo", "label": "Inglés Técnico I (LIN 0130)", "amount": 1650.0,
                                   "cuotas": 1}]
    assert detail["assigned"] == [{"concept": "intensivo", "plantilla": PLANTILLA, "amount": 150.0, "cuotas": 1}]
    resolved = resolve_ticket(client, ticket['id'], {"reason": "Devuelto por Finanzas", "payment": "not_usable"})
    assert resolved.status_code == 200, resolved.text

    assert _intensive(_cut(client, "IC-FAIL", "IC-X", paid_at="24/12/2026 09:00:00 a. m.")) == _effects()
    assert [t["status"] for t in _tickets(client)] == ["resuelto"]


def test_money_reaching_the_report_after_the_annulment_is_ticketed(client, db_session, world):
    course = _course(client)
    _request(client, world, course)
    CLOCK["now"] = datetime(2026, 12, 26, 15)
    _cut(client)

    effects = _cut(client, "IC-FAIL", paid_at="25/12/2026 09:00:00 a. m.")

    assert _intensive(effects) == _effects(late=1)
    assert _status(db_session, world["failing"]) == "anulada"


def test_moving_the_deadline_enrolls_a_payment_already_imported(client, db_session, world):
    course = _course(client)
    _request(client, world, course)
    _cut(client, "IC-FAIL", paid_at="24/12/2026 09:00:00 a. m.")

    moved = client.put(f"{ADMIN}/{course['id']}", json={"payment_ends_on": "2026-12-24"})

    assert moved.status_code == 200, moved.text
    assert (moved.json()["paid_enrolled"], _status(db_session, world["failing"])) == (1, "pendiente")


# ── S8/S9 · coverage ─────────────────────────────────────────────────────────

def test_a_course_reaches_its_minimum_once_when_the_paid_enrollments_cover_the_teacher(client, db_session, world):
    course = _course(client)
    first, _ = _request(client, world, course)
    _request(client, world, course, "failing2")
    _cut(client, "IC-FAIL")

    def seen():
        row_ = client.get(PORTAL, headers=_as(first)).json()["enrollments"][0]
        return row_["required_enrolled"], row_["paid_enrolled"], row_["missing_enrolled"], row_["is_covered"]

    assert seen() == (2, 1, 1, False)
    assert _notices(db_session, world["failing"], "intensive_course_covered") == []

    _cut(client, "IC-FAIL", "IC-FAIL2")

    assert seen() == (2, 2, 0, True)
    for key in ("failing", "failing2"):
        [notice] = _notices(db_session, world[key], "intensive_course_covered")
        assert notice.title == "Mínimo alcanzado"
    db_session.expire_all()
    covered_at = db_session.get(IntensiveCourse, course["id"]).covered_at
    assert covered_at is not None

    # Falling below later does not undo the confirmation, but the shortfall is visible.
    db_session.query(IntensiveEnrollment).filter_by(student_id=world["failing2"].id).update({"status": "anulada"})
    db_session.flush()
    body = client.get(f"{ADMIN}/{course['id']}").json()
    assert (body["is_covered"], body["missing_enrolled"]) == (True, 1)
    _cut(client, "IC-FAIL")
    assert len(_notices(db_session, world["failing"], "intensive_course_covered")) == 1


def test_cheaper_hours_or_rates_can_cover_a_course_and_tell_the_waiting_students(client, db_session, world):
    course = _course(client, theory_hours=99)  # six paid enrollments
    second = _course(client, term_code="INV/2027", theory_hours=99, payment_plantilla="INVIERNO")
    _request(client, world, course)
    _cut(client, "IC-FAIL")
    _request(client, world, second, "failing2")
    _cut(client, "IC-FAIL2", plantilla="INVIERNO")

    assert client.put(f"{ADMIN}/{course['id']}", json={"theory_hours": 16}).json()["is_covered"] is True
    assert client.get(f"{ADMIN}/{second['id']}").json()["is_covered"] is False
    _settings(client, theory=10)
    assert client.get(f"{ADMIN}/{second['id']}").json()["is_covered"] is True
    assert len(_notices(db_session, world["failing2"], "intensive_course_covered")) == 1


# ── S7 · the price ───────────────────────────────────────────────────────────

def test_the_price_changes_only_while_nobody_has_paid(client, db_session, world):
    course = _course(client)
    _request(client, world, course)
    changed = client.put(f"{ADMIN}/{course['id']}", json={"price": 1700})
    assert (changed.status_code, changed.json()["price"]) == (200, 1700.0)
    _cut(client, "IC-FAIL")

    refused = client.put(f"{ADMIN}/{course['id']}", json={"price": 1800})

    assert (refused.status_code, refused.json()["detail"]) == (
        409, "No se puede cambiar el precio: ya hay estudiantes que pagaron")
    assert client.get(f"{ADMIN}/{course['id']}").json()["price"] == 1700.0
    assert client.put(f"{ADMIN}/{course['id']}", json={"price": 1700, "theory_hours": 34}).status_code == 200


def test_a_late_payment_also_locks_the_price(client, db_session, world):
    course = _course(client)
    _request(client, world, course)
    _cut(client, "IC-FAIL", paid_at="24/12/2026 09:00:00 a. m.")

    assert client.put(f"{ADMIN}/{course['id']}", json={"price": 1800}).status_code == 409


# ── S12 · cancel and annul ───────────────────────────────────────────────────

def test_after_paying_the_student_cannot_cancel(client, db_session, world):
    course = _course(client)
    token, _body = _request(client, world, course)
    _submission(db_session, world["failing"]).status = "en_revision"
    db_session.flush()
    _cut(client, "IC-FAIL")

    for status in ("por_pagar", "pendiente"):
        refused = client.post(f"{PORTAL}/{course['id']}/cancel", headers=_as(token))
        assert (refused.status_code, refused.json()["detail"]) == (409, ALREADY_PAID)
        assert _status(db_session, world["failing"]) == status
        _submission(db_session, world["failing"]).status = "aprobado"
        db_session.flush()
        _cut(client, "IC-FAIL", "IC-Z")
    assert _tickets(client) == []


def test_registro_annuls_an_unpaid_request_with_a_reason(client, db_session, world):
    course = _course(client)
    _token, body = _request(client, world, course)
    url = f"{ADMIN}/enrollments/{body['enrollment']['id']}/annul"
    assert client.post(url, json={"reason": "  no "}).status_code == 422
    assert _status(db_session, world["failing"]) == "por_pagar"

    done = client.post(url, json={"reason": "Solicitud duplicada"})

    assert done.status_code == 200, done.text
    assert (done.json()["status"], done.json()["observation"]["message"]) == ("anulada", "Solicitud duplicada")
    assert [n.message for n in _notices(db_session, world["failing"])] == [
        "Registro anuló tu solicitud al curso intensivo de Inglés Técnico I (LIN 0130). Motivo: Solicitud duplicada"]
    again = client.post(url, json={"reason": "Solicitud duplicada"})
    assert (again.status_code, again.json()["detail"]) == (409, "La inscripción fue anulada")
    assert client.post(f"{ADMIN}/enrollments/999/annul", json={"reason": "Solicitud duplicada"}).status_code == 404


# ── S10 · no maximum ─────────────────────────────────────────────────────────

def test_staff_are_warned_when_the_enrolled_exceed_the_smallest_classroom(client, db_session, world):
    rooms = [Classroom(code=code, name=code, campus="Cobija", capacity=capacity, classroom_type="classroom",
                       resources=[]) for code, capacity in (("A-1", 40), ("A-2", 1))]
    db_session.add_all(rooms)
    db_session.flush()
    course = _course(client, classes_start_on="2027-01-04", classes_end_on="2027-02-12", blocks=[
        {"weekday": day, "start_time": "08:00", "end_time": "10:00", "classroom_id": room.id}
        for day, room in enumerate(rooms, start=1)])
    assert (course["room_capacity"], course["over_room_capacity"]) == (1, False)
    _request(client, world, course)
    _request(client, world, course, "failing2")
    _cut(client, "IC-FAIL")
    assert client.get(f"{ADMIN}/{course['id']}").json()["over_room_capacity"] is False  # one paid, one seat
    _cut(client, "IC-FAIL", "IC-FAIL2")

    body = client.get(ADMIN).json()[0]

    assert (body["paid_enrolled"], body["room_capacity"], body["over_room_capacity"]) == (2, 1, True)
    assert _course(client, term_code="INV/2027", payment_plantilla="INVIERNO")["room_capacity"] is None


# ── S13 · closing ────────────────────────────────────────────────────────────

def test_closing_waits_for_the_deadline_unless_a_covered_course_is_confirmed_early(client, db_session, world):
    course = _course(client)
    _request(client, world, course)
    _cut(client, "IC-FAIL")
    waiting = ("El plazo de pago vence el 23/12/2026: cierra después, o antes solo para confirmar un curso que ya "
               "cubre su costo")
    set_today(date(2026, 12, 23))  # the last day of the deadline

    for decision, extra in (("confirm", {}), ("not_open", {}), ("confirm", {"early": True})):
        refused = _close(client, course, decision, **extra)
        assert (refused.status_code, refused.json()["detail"]) == (409, waiting)
    _request(client, world, course, "failing2", status=409)  # enrollment ended on the 20th
    set_today(TODAY)
    _request(client, world, course, "failing2")
    _cut(client, "IC-FAIL", "IC-FAIL2")
    assert _close(client, course, "not_open", early=True).status_code == 409
    assert _close(client, course, "confirm").status_code == 409

    early = _close(client, course, "confirm", early=True)

    assert early.status_code == 200, early.text
    assert (early.json()["status"], early.json()["final_enrolled"]) == ("closed", 2)
    # S54: the minimum was reached by the payments; «confirmado» is Registro's word.
    [reached] = _notices(db_session, world["failing"], "intensive_course_covered")
    [confirmed] = _notices(db_session, world["failing"], "intensive_course_confirmed")
    assert (reached.title, confirmed.title) == ("Mínimo alcanzado", "Curso confirmado")


def test_closing_needs_a_decision(client, db_session, world):
    course = _course(client)
    set_today(date(2026, 12, 24))

    for body in (None, {}, {"decision": None}):
        refused = client.post(f"{ADMIN}/{course['id']}/close", json=body)
        assert (refused.status_code, refused.json()["detail"]) == (
            422, "Elige si confirmas el curso o si no se abre")
    assert client.post(f"{ADMIN}/{course['id']}/close", json={"decision": "cancel"}).status_code == 422
    assert client.get(f"{ADMIN}/{course['id']}").json()["status"] == "open"


def test_confirming_below_the_number_keeps_timely_payments_payable(client, db_session, world):
    course = _course(client)
    _request(client, world, course)
    _request(client, world, course, "failing2")
    set_today(date(2026, 12, 24))
    closed = _close(client, course, "confirm")
    assert closed.status_code == 200, closed.text
    assert (closed.json()["is_covered"], closed.json()["missing_enrolled"]) == (True, 2)
    for key in ("failing", "failing2"):
        assert len(_notices(db_session, world[key], "intensive_course_confirmed")) == 1

    CLOCK["now"] = datetime(2026, 12, 26, 15)
    effects = _cut(client, "IC-FAIL")  # paid within the deadline, reported later

    assert _intensive(effects) == _effects(enrolled=1, annulled=1)
    assert (_status(db_session, world["failing"]), _status(db_session, world["failing2"])) == ("pendiente", "anulada")


def test_not_opening_tickets_the_paid_requests_and_tells_every_student(client, db_session, world):
    course = _course(client, theory_hours=99)
    _request(client, world, course)
    _request(client, world, course, "failing2")
    _submission(db_session, world["failing"]).status = "en_revision"  # paid, document still pending
    db_session.flush()
    _cut(client, "IC-FAIL")
    set_today(date(2026, 12, 24))

    closed = _close(client, course, "not_open")

    assert closed.status_code == 200, closed.text
    assert (_status(db_session, world["failing"]), _status(db_session, world["failing2"])) == ("anulada", "anulada")
    [ticket] = _tickets(client)
    assert (ticket["kind"], ticket["student"]["document_number"]) == ("curso_no_abierto", "IC-FAIL")
    assert client.get(f"{TICKETS}/{ticket['id']}").json()["assigned"][0]["amount"] == 150.0
    assert [n.message for n in _notices(db_session, world["failing"])] == [
        "El curso intensivo de Inglés Técnico I (LIN 0130) no se abrirá. Registro revisará tu pago con Finanzas."]
    assert [n.message for n in _notices(db_session, world["failing2"])] == [
        "El curso intensivo de Inglés Técnico I (LIN 0130) fue cancelado. "
        "Motivo: El curso no se abrió por falta de inscritos"]

    CLOCK["now"] = datetime(2026, 12, 26, 15)  # money of the other student shows up afterwards
    assert _intensive(_cut(client, "IC-FAIL", "IC-FAIL2")) == _effects(not_open=1)
    assert sorted(t["student"]["document_number"] for t in _tickets(client)) == ["IC-FAIL", "IC-FAIL2"]
    assert _intensive(_cut(client, "IC-FAIL", "IC-FAIL2", "IC-Z")) == _effects()


def test_a_course_without_plantilla_explains_why_it_cannot_be_confirmed(client, db_session, world):
    course = _course(client, payment_plantilla=None)
    _request(client, world, course)
    set_today(date(2026, 12, 24))

    refused = _close(client, course, "confirm")

    assert (refused.status_code, refused.json()["detail"]) == (409, (
        "El curso no tiene plantilla de pago: 1 solicitud(es) nunca podrían pagarse. Indica la plantilla antes de "
        "confirmar"))
    assert client.get(f"{ADMIN}/{course['id']}").json()["status"] == "open"
    assert _close(client, course, "not_open").status_code == 200
    assert _tickets(client) == []


# ── S6 and S21 ───────────────────────────────────────────────────────────────

def test_intensive_cuotas_never_count_for_re_enrollment(client, db_session, world):
    _course(client)
    _cut(client, "IC-FAIL")

    assert db_session.query(PaymentPortalInstallment).count() == 1
    assert reenrollment_payments.cuotas_by_document(db_session, ["IC-FAIL"]) == {}


def test_advancing_reads_the_same_for_one_or_three_requests(client, db_session, world):
    from tests.test_query_budgets import count_queries

    def reads(term, plantilla, *keys):
        course = _course(client, term_code=term, theory_hours=990, payment_plantilla=plantilla)
        for key in keys:
            document = world[key].document_number
            db_session.add(IntensiveEnrollment(course_id=course["id"], student_id=world[key].id))
            db_session.add(PaymentPortalInstallment(
                codigo_cuota=f"{plantilla}-{document}", plantilla=plantilla,
                documento_normalizado=normalize_document(document), documento_original=document, monto=1650,
                estado_reportado="PAGADO", ever_paid=True, numero_cuota=1, fecha_pago=NOON, first_seen_at=NOON,
                updated_at=NOON))
        db_session.flush()
        enrollments = db_session.query(IntensiveEnrollment).filter_by(course_id=course["id"]).all()
        with count_queries(db_session) as statements:
            moved = intensive_progress.advance_many(db_session, enrollments, NOON)
        assert moved == len(keys)
        return [s for s in statements if s.lstrip().upper().startswith("SELECT")]

    one = reads("VER/2027", "UNO", "failing")
    three = reads("INV/2027", "DOS", "failing", "retired", "recovered")

    assert len(three) == len(one), three


NOON = datetime(2026, 12, 10, 16)


# ── Enrollment-changes C18: a paid request whose document approval lapsed ────

def _lapse(db_session, student, day=date(2026, 12, 9)):
    """The approved document expired on ``day``."""
    _submission(db_session, student).expires_on = day
    db_session.flush()


def _paid_and_lapsed(client, db_session, world):
    """A request made with a valid document, whose payment arrives after it expired."""
    course = _course(client)
    _submission(db_session, world["failing2"]).expires_on = date(2026, 12, 10)
    db_session.flush()
    token, _body = _request(client, world, course, "failing2")
    set_today(date(2026, 12, 11))
    _cut(client, world["failing2"].document_number)
    return course, token


def _lapsed_job(db_session):
    return notification_scheduler.run_scheduled(db_session, today=reenrollment.bolivia_today())["lapsed_documents"]


def _kinds(client):
    return [(t["kind"], t["status"], t["resolved_via"]) for t in _tickets(client)]


def test_a_lapsed_document_on_a_paid_course_request_is_ticketed_once_and_approval_enrolls(
        client, db_session, world):
    course, token = _paid_and_lapsed(client, db_session, world)
    student = world["failing2"]

    assert _status(db_session, student) == "por_pagar"
    assert _kinds(client) == [("documento_vencido", "abierto", None)]
    [notice] = _notices(db_session, student, "intensive_document_lapsed")
    assert "venció el 10/12/2026" in notice.message and "Sube tu documento de nuevo" in notice.message
    [own] = client.get(PORTAL, headers=_as(token)).json()["enrollments"]
    assert own["enrollment"]["payment"]["label"] == "Tu pago está seguro: sube tu documento de nuevo"
    assert _lapsed_job(db_session) == 0
    set_today(date(2026, 12, 24))  # past the payment deadline: no second ticket while the course is open
    assert _intensive(_cut(client, student.document_number)) == _effects()
    assert _kinds(client) == [("documento_vencido", "abierto", None)]

    submission = _submission(db_session, student)
    submission.status, submission.expires_on = "en_revision", None
    db_session.flush()
    approved = client.post(f"/api/admin/migration-documents/submissions/{submission.id}/approve", json={})

    assert approved.status_code == 200, approved.text
    assert _status(db_session, student) == "pendiente"
    assert _kinds(client) == [("documento_vencido", "resuelto", "documento")]


def test_closing_the_course_turns_the_lapsed_document_into_the_money_ticket(client, db_session, world):
    course, _token = _paid_and_lapsed(client, db_session, world)
    set_today(date(2026, 12, 24))

    closed = _close(client, course, "confirm")

    assert closed.status_code == 200, closed.text
    assert _kinds(client) == [("documento_vencido", "resuelto", "eleccion"), ("pago_sin_inscripcion", "abierto", None)]
    set_today(date(2026, 12, 25))
    assert _lapsed_job(db_session) == 0


def test_annulling_a_course_request_closes_its_lapsed_document_ticket(client, db_session, world):
    _paid_and_lapsed(client, db_session, world)
    enrollment = db_session.query(IntensiveEnrollment).one()

    annulled = client.post(f"{ADMIN}/enrollments/{enrollment.id}/annul", json={"reason": "Pidió anular"})

    assert annulled.status_code == 200, annulled.text
    assert _kinds(client) == [("documento_vencido", "resuelto", "eleccion"), ("pago_sin_inscripcion", "abierto", None)]


def test_the_daily_job_finds_a_lapsed_document_on_a_paid_course_request(client, db_session, world):
    course = _course(client)
    _submission(db_session, world["failing2"]).status = "en_revision"
    db_session.flush()
    _request(client, world, course, "failing2")
    _cut(client, world["failing2"].document_number)
    submission = _submission(db_session, world["failing2"])
    submission.status, submission.expires_on = "aprobado", date(2026, 12, 10)  # approved without moving anything
    db_session.flush()
    set_today(date(2026, 12, 11))

    assert (_lapsed_job(db_session), _lapsed_job(db_session)) == (1, 0)


def test_a_cut_that_opens_a_course_lapsed_document_ticket_counts_it_in_its_preview(client, db_session, world):
    course = _course(client)
    student = world["failing2"]
    _submission(db_session, student).expires_on = date(2026, 12, 10)
    db_session.flush()
    _request(client, world, course, "failing2")
    set_today(date(2026, 12, 11))
    files = [_report(student.document_number)]

    shown = preview(client, files, report_date="2026-12-11").json()["effects"]
    done = _cut(client, student.document_number)
    again = _cut(client, student.document_number)

    assert [effects["documento_vencido_abiertos"] for effects in (shown, done, again)] == [1, 1, 0]


def test_a_course_payment_closed_as_usable_still_tells_registro_about_the_lapsed_document(client, db_session, world):
    course = _course(client)
    student = world["failing2"]
    _submission(db_session, student).status = "en_revision"
    db_session.flush()
    _request(client, world, course, "failing2")
    set_today(date(2026, 12, 24))
    _cut(client, student.document_number, paid_at="24/12/2026 09:00:00 a. m.")
    [late] = _tickets(client)
    submission = _submission(db_session, student)
    submission.status, submission.expires_on = "aprobado", date(2026, 12, 23)
    db_session.flush()

    closed = resolve_ticket(client, late["id"], {"reason": "Visto con Finanzas", "payment": "usable"})

    assert closed.status_code == 200, closed.text
    enrollment = db_session.query(IntensiveEnrollment).one()
    restored = client.post(f"{ADMIN}/enrollments/{enrollment.id}/reopen")

    assert restored.status_code == 200, restored.text
    assert _status(db_session, student) == "por_pagar"
    assert _kinds(client)[-1] == ("documento_vencido", "abierto", None)
