"""Intensive courses: class dates and weekly blocks, current offer, coverage, enrollment tickets and the payment
status taken from the imported report (intensive-tickets S1-S5; enrollment-order S8-S13)."""
from __future__ import annotations

from datetime import date, datetime, timedelta

import pytest

from app.models.academic_management import Classroom
from app.models.activity_log import ActivityLog
from app.models.intensive_courses import IntensiveCourse, IntensiveCourseBlock, IntensiveEnrollment
from app.models.intensive_courses import IntensiveEnrollmentEvent
from app.models.migration_documents import StudentMigrationSubmission
from app.models.payment_portal import PaymentPortalImport, PaymentPortalInstallment
from app.models.user import User
from app.services import intensive_courses, reenrollment
from app.services.auth_service import auth_service
from tests.payments_support import row, upload, xlsx
from tests.test_intensive_courses_api import (  # noqa: F401 - fixtures
    ADMIN, CLOCK, PORTAL, TODAY, _create, _payload, _settings, catalog, configured, frozen_today, set_today, world,
)
from tests.test_reenrollment_api import _student_token
from tests.test_student_accounts import _as

STUDENT_API = "/api/student-portal"
PLANTILLA = "CURSO INV 2027"
DECISION_REQUIRED = "Elige si confirmas el curso o si no se abre"
CANCEL_REASON = "El curso no se abrió por falta de inscritos"
PAY_URL = "https://pagos.upds.edu.bo/"
PT = {"Accept-Language": "pt-BR"}
BLOCKS = [
    {"weekday": 3, "start_time": "10:00", "end_time": "12:00"},
    {"weekday": 1, "start_time": "08:00", "end_time": "10:00"},
]
CLASSES = {"classes_start_on": "2027-01-04", "classes_end_on": "2027-02-12"}


def _course(client, **overrides):
    """A one-subject course for 40 theory hours: 4000 Bs of teacher pay, three paid enrollments at 1650."""
    body = {"theory_hours": 40, "practice_hours": 0, "payment_plantilla": PLANTILLA}
    return _create(client, **{**body, **overrides})


def _enroll(client, token, course):
    response = client.post(f"{PORTAL}/{course['id']}/enroll", headers=_as(token))
    assert response.status_code == 200, response.text
    return response.json()


def _join(client, token, course, document="IC-FAIL"):
    """Request the course and pay it: an enrollment with its ticket."""
    _enroll(client, token, course)
    _pay(client, document)


def _tickets(client, course_id):
    response = client.get(f"{ADMIN}/{course_id}/enrollments")
    assert response.status_code == 200, response.text
    return response.json()["items"]


def _ticket(client, course, student_document):
    return next(t for t in _tickets(client, course["id"]) if t["student"]["document_number"] == student_document)


def _pay(client, document, plantilla=PLANTILLA, code=None):
    content = xlsx([row(plantilla=plantilla, document=document, code=code or f"PAY-{document}-{plantilla}")])
    assert upload(client, content).status_code == 200


def _close(client, course, decision="confirm"):
    """Close once the payment deadline has passed, then put the clock back."""
    today = CLOCK["today"]
    set_today(date.fromisoformat(course["payment_ends_on"]) + timedelta(days=1))
    response = client.post(f"{ADMIN}/{course['id']}/close", json={"decision": decision})
    set_today(today)
    assert response.status_code == 200, response.text
    return response.json()


def _complete(client, ticket_id):
    return client.post(f"{ADMIN}/enrollments/{ticket_id}/complete")


def _db_state(db_session):
    db_session.expire_all()
    courses = [(c.id, c.status, c.price, c.payment_ends_on, c.classes_start_on, c.classes_end_on, c.payment_plantilla,
                c.cancel_reason) for c in db_session.query(IntensiveCourse).order_by(IntensiveCourse.id)]
    blocks = [(b.course_id, b.weekday, b.start_time, b.end_time, b.classroom_id)
              for b in db_session.query(IntensiveCourseBlock).order_by(IntensiveCourseBlock.id)]
    enrollments = [(e.id, e.status, e.observation_reason, e.assigned_to_id)
                   for e in db_session.query(IntensiveEnrollment).order_by(IntensiveEnrollment.id)]
    events = db_session.query(IntensiveEnrollmentEvent).count()
    return courses, blocks, enrollments, events


def _classroom(db_session, code="AULA-1", name="Aula Uno"):
    room = Classroom(code=code, name=name, campus="Cobija", capacity=30, classroom_type="classroom", resources=[])
    db_session.add(room)
    db_session.flush()
    return room


def _staff(db_session, ci="IT-STAFF", name="Registro Dos", role="admin", active=True):
    user = User(ci=ci, full_name=name, role=role, is_active=active,
                password_hash=auth_service.hash_password("testpass123"))
    db_session.add(user)
    db_session.flush()
    return user


# ── S1 · class dates and weekly blocks ───────────────────────────────────────

def test_a_course_stores_class_dates_blocks_and_plantilla(client, db_session, configured):
    room = _classroom(db_session)

    course = _create(client, **CLASSES, blocks=[{**BLOCKS[0], "classroom_id": room.id}, BLOCKS[1]],
                     payment_plantilla="  CURSO INV 2027 ")

    assert (course["classes_start_on"], course["classes_end_on"]) == ("2027-01-04", "2027-02-12")
    # Blocks come back in week order with HH:MM times and the classroom of the catalog.
    assert [(b["weekday"], b["start_time"], b["end_time"], b["classroom"]) for b in course["blocks"]] == [
        (1, "08:00", "10:00", None),
        (3, "10:00", "12:00", {"id": room.id, "code": "AULA-1", "name": "Aula Uno"}),
    ]
    assert all(isinstance(b["id"], int) for b in course["blocks"])
    assert (course["payment_plantilla"], course["payment_warning"]) == ("CURSO INV 2027", None)
    assert (course["status"], course["cancel_reason"]) == ("open", None)
    assert client.get(f"{ADMIN}/{course['id']}").json()["blocks"] == course["blocks"]
    assert client.get(ADMIN).json()[0]["blocks"] == course["blocks"]


def test_a_course_without_class_data_has_empty_defaults(client, configured):
    course = _create(client)

    assert (course["classes_start_on"], course["classes_end_on"], course["blocks"]) == (None, None, [])
    assert (course["payment_plantilla"], course["payment_warning"]) == (
        None, "El curso no tiene plantilla de pago: nadie puede pagarlo ni quedar inscrito")
    assert course["cancel_reason"] is None


@pytest.mark.parametrize("override,detail", [
    ({"classes_start_on": "2027-02-12", "classes_end_on": "2027-01-04"}, None),
    ({"classes_start_on": "2026-11-30", "classes_end_on": "2027-01-04"},
     "Las clases no pueden empezar antes de la inscripción"),
    ({"classes_start_on": "2027-01-04"}, "Indica la fecha de inicio y la de fin de clases, o ninguna"),
    ({"classes_end_on": "2027-01-04"}, "Indica la fecha de inicio y la de fin de clases, o ninguna"),
    ({"blocks": BLOCKS}, "Indica las fechas de clases antes de definir el horario"),
    ({**CLASSES, "blocks": [{"weekday": 0, "start_time": "08:00", "end_time": "10:00"}]}, None),
    ({**CLASSES, "blocks": [{"weekday": 7, "start_time": "08:00", "end_time": "10:00"}]}, None),
    ({**CLASSES, "blocks": [{"weekday": 1, "start_time": "10:00", "end_time": "10:00"}]}, None),
    ({**CLASSES, "blocks": [{"weekday": 1, "start_time": "11:00", "end_time": "10:00"}]}, None),
    ({**CLASSES, "blocks": [{"weekday": 1, "start_time": "8am", "end_time": "10:00"}]}, None),
    ({**CLASSES, "blocks": [{"weekday": 1, "start_time": "08:00", "end_time": "10:00", "classroom_id": 99999}]},
     "El aula 99999 no existe"),
    ({**CLASSES, "blocks": [{"weekday": 1, "start_time": "08:00", "end_time": "10:00"},
                            {"weekday": 1, "start_time": "09:00", "end_time": "11:00"}]},
     "Los bloques del lunes se superponen: 08:00-10:00 y 09:00-11:00"),
    ({**CLASSES, "blocks": [{"weekday": 2, "start_time": "08:00", "end_time": "12:00"},
                            {"weekday": 2, "start_time": "09:00", "end_time": "10:00"}]},
     "Los bloques del martes se superponen: 08:00-12:00 y 09:00-10:00"),
    ({**CLASSES, "blocks": [{"weekday": 1, "start_time": "08:00", "end_time": "10:00"},
                            {"weekday": 1, "start_time": "08:00", "end_time": "10:00"}]},
     "Los bloques del lunes se superponen: 08:00-10:00 y 08:00-10:00"),
    ({**CLASSES, "blocks": [{"weekday": 6, "start_time": "08:00", "end_time": "10:00"},
                            {"weekday": 6, "start_time": "08:00", "end_time": "10:00"}]},
     "Los bloques del sábado se superponen: 08:00-10:00 y 08:00-10:00"),
    ({"payment_plantilla": "x" * 81}, None),
])
def test_invalid_class_data_is_rejected_and_nothing_is_created(client, db_session, configured, override, detail):
    response = client.post(ADMIN, json=_payload(**override))

    assert response.status_code == 422, response.text
    if detail:
        assert response.json()["detail"] == detail
    assert _db_state(db_session) == ([], [], [], 0)


def test_a_block_cannot_use_an_inactive_classroom(client, db_session, configured):
    room = _classroom(db_session)
    room.active = False
    db_session.flush()

    response = client.post(ADMIN, json=_payload(**CLASSES, blocks=[{**BLOCKS[0], "classroom_id": room.id}]))

    assert (response.status_code, response.json()["detail"]) == (422, "El aula AULA-1 no está activa")
    assert _db_state(db_session) == ([], [], [], 0)


def test_touching_blocks_and_the_same_hours_on_other_days_are_allowed(client, configured):
    course = _create(client, **CLASSES, blocks=[
        {"weekday": 1, "start_time": "08:00", "end_time": "10:00"},
        {"weekday": 1, "start_time": "10:00", "end_time": "12:00"},
        {"weekday": 6, "start_time": "08:00", "end_time": "10:00"},
    ])

    assert [(b["weekday"], b["start_time"]) for b in course["blocks"]] == [(1, "08:00"), (1, "10:00"), (6, "08:00")]


def test_updating_replaces_the_blocks_and_validates_against_the_stored_dates(client, db_session, configured):
    room = _classroom(db_session)
    course = _create(client, **CLASSES, blocks=BLOCKS)

    updated = client.put(f"{ADMIN}/{course['id']}", json={
        "blocks": [{"weekday": 5, "start_time": "14:00", "end_time": "16:00", "classroom_id": room.id}],
        "classes_end_on": "2027-02-20", "payment_plantilla": "OTRA"})

    assert updated.status_code == 200, updated.text
    body = updated.json()
    assert [(b["weekday"], b["classroom"]["code"]) for b in body["blocks"]] == [(5, "AULA-1")]
    assert (body["classes_start_on"], body["classes_end_on"], body["payment_plantilla"]) == (
        "2027-01-04", "2027-02-20", "OTRA")
    assert db_session.query(IntensiveCourseBlock).count() == 1  # the old rows are gone, not orphaned
    log = db_session.query(ActivityLog).filter(ActivityLog.action == "update_intensive_course").one()
    assert log.details["course_id"] == course["id"] and "blocks" in log.details["changes"]

    # Omitting the blocks keeps them; an empty list clears them; null dates clear the dates.
    assert client.put(f"{ADMIN}/{course['id']}", json={"theory_hours": 4}).json()["blocks"] == body["blocks"]
    cleared = client.put(f"{ADMIN}/{course['id']}", json={"blocks": [], "classes_start_on": None,
                                                           "classes_end_on": None, "payment_plantilla": None}).json()
    assert (cleared["blocks"], cleared["classes_start_on"], cleared["classes_end_on"], cleared["payment_plantilla"]) == (
        [], None, None, None)

    before = _db_state(db_session)
    for change, expected in (
        ({"classes_start_on": "2027-01-04"}, "Indica la fecha de inicio y la de fin de clases, o ninguna"),
        ({"classes_start_on": "2027-03-01", "classes_end_on": "2027-02-01"}, None),
        ({"blocks": BLOCKS}, "Indica las fechas de clases antes de definir el horario"),
        ({"price": 0}, None),
    ):
        refused = client.put(f"{ADMIN}/{course['id']}", json=change)
        assert refused.status_code == 422, (change, refused.text)
        if expected:
            assert refused.json()["detail"] == expected
    assert _db_state(db_session) == before


def test_the_class_dates_follow_the_enrollment_start_when_it_changes(client, db_session, configured):
    course = _create(client, **CLASSES)
    before = _db_state(db_session)

    refused = client.put(f"{ADMIN}/{course['id']}", json={"enrollment_starts_on": "2027-01-10",
                                                           "enrollment_ends_on": "2027-01-20"})

    assert (refused.status_code, refused.json()["detail"]) == (
        422, "Las clases no pueden empezar antes de la inscripción")
    assert _db_state(db_session) == before


def test_a_closed_course_still_accepts_the_class_schedule_and_the_plantilla_only(client, db_session, configured):
    course = _course(client, payment_plantilla=None)
    _close(client, course)

    allowed = client.put(f"{ADMIN}/{course['id']}", json={**CLASSES, "blocks": BLOCKS, "payment_plantilla": PLANTILLA})

    assert allowed.status_code == 200, allowed.text
    assert (allowed.json()["status"], allowed.json()["payment_plantilla"], len(allowed.json()["blocks"])) == (
        "closed", PLANTILLA, 2)
    before = _db_state(db_session)
    refused = client.put(f"{ADMIN}/{course['id']}", json={"price": 9, "payment_plantilla": "OTRA"})
    assert (refused.status_code, refused.json()["detail"]) == (409, "El curso intensivo está cerrado")
    assert _db_state(db_session) == before


# ── S2 · only current courses ────────────────────────────────────────────────

def test_students_are_offered_open_courses_whose_enrollment_has_not_ended(client, db_session, world):
    def course(term, **values):  # each course has its own plantilla
        return _course(client, term_code=term, payment_plantilla=f"CURSO {term}", **values)

    current = course("VER/2027")
    upcoming = course("INV/2027", enrollment_starts_on="2026-12-15", enrollment_ends_on="2026-12-30")
    last_day = course("INV/2028", enrollment_starts_on="2026-12-01", enrollment_ends_on="2026-12-10")
    course("VER/2028", enrollment_starts_on="2026-11-01", enrollment_ends_on="2026-12-09")  # ended
    closed = course("VER/2029")
    _close(client, closed)
    token = _student_token(client, world["failing"])

    offered = client.get(PORTAL, headers=_as(token)).json()["courses"]

    assert sorted(c["term_code"] for c in offered) == ["INV/2027", "INV/2028", "VER/2027"]
    by_term = {c["term_code"]: c for c in offered}
    assert by_term["INV/2027"]["is_enrollment_open"] is False and by_term["INV/2027"]["id"] == upcoming["id"]
    assert (by_term["INV/2028"]["id"], by_term["INV/2028"]["is_enrollment_open"]) == (last_day["id"], True)
    assert by_term["VER/2027"]["id"] == current["id"]
    assert "payment_plantilla" not in by_term["VER/2027"]


def test_an_enrolled_course_stays_until_its_classes_end(client, db_session, world, monkeypatch):
    course = _course(client, **CLASSES)
    token = _student_token(client, world["failing"])
    _join(client, token, course)
    _close(client, course)

    def shown(today):
        monkeypatch.setattr(intensive_courses, "bolivia_today", lambda: today)
        return [e["id"] for e in client.get(PORTAL, headers=_as(token)).json()["enrollments"]]

    assert shown(date(2027, 1, 30)) == [course["id"]]   # the enrollment window ended long ago
    assert shown(date(2027, 2, 12)) == [course["id"]]   # last day of classes
    assert shown(date(2027, 2, 13)) == []


def test_an_enrolled_course_without_class_dates_stays_listed(client, world):
    course = _course(client)
    token = _student_token(client, world["failing"])
    _enroll(client, token, course)

    assert [e["id"] for e in client.get(PORTAL, headers=_as(token)).json()["enrollments"]] == [course["id"]]


def test_the_student_payload_carries_schedule_coverage_and_status(client, db_session, world):
    room = _classroom(db_session)
    course = _course(client, **CLASSES, blocks=[{**BLOCKS[1], "classroom_id": room.id}])
    token = _student_token(client, world["failing"])

    offered = client.get(PORTAL, headers=_as(token)).json()["courses"][0]

    assert (offered["classes_start_on"], offered["classes_end_on"]) == ("2027-01-04", "2027-02-12")
    assert offered["blocks"] == [{"id": offered["blocks"][0]["id"], "weekday": 1, "start_time": "08:00",
                                  "end_time": "10:00", "classroom": {"id": room.id, "code": "AULA-1",
                                                                     "name": "Aula Uno"}}]
    assert (offered["required_enrolled"], offered["missing_enrolled"], offered["is_covered"]) == (3, 3, False)
    assert (offered["status"], offered["cancel_reason"]) == ("open", None)


# ── S8/S13 · coverage and closing ───────────────────────────────────────────

def test_not_opening_a_course_annuls_every_request_with_the_reason_and_an_event(client, db_session, world):
    course = _course(client)
    tokens = {key: _student_token(client, world[key]) for key in ("failing", "failing2")}
    _join(client, tokens["failing"], course, "IC-FAIL")
    _enroll(client, tokens["failing2"], course)
    observed = _ticket(client, course, "IC-FAIL")
    assert client.post(f"{ADMIN}/enrollments/{observed['id']}/observe",
                       json={"reason": "otro", "message": "Falta un papel"}).status_code == 200

    cancelled = _close(client, course, "not_open")

    assert (cancelled["status"], cancelled["cancel_reason"], cancelled["paid_enrolled"], cancelled["final_enrolled"]
            ) == ("cancelled", CANCEL_REASON, 0, 1)
    db_session.expire_all()
    stored = db_session.get(IntensiveCourse, course["id"])
    assert (stored.status, stored.cancel_reason) == ("cancelled", CANCEL_REASON)
    assert stored.closed_by is not None and stored.closed_at is not None
    tickets = client.get(f"{ADMIN}/{course['id']}/enrollments").json()["items"]
    assert [(t["status"], t["observation"]["reason"], t["observation"]["message"]) for t in tickets] == [
        ("anulada", "curso_cancelado", CANCEL_REASON)] * 2
    detail = client.get(f"{ADMIN}/enrollments/{tickets[0]['id']}").json()
    last = detail["events"][-1]
    assert (last["kind"], last["message"], last["actor_name"]) == ("cancelled", CANCEL_REASON, "Test Admin")
    assert last["details"] == {"reason": "course_cancelled"}
    log = db_session.query(ActivityLog).filter(ActivityLog.action == "close_intensive_course").one()
    assert log.details["decision"] == "not_open"

    # Students see the course and why, never as offered; it cannot be taken, closed or edited any more.
    seen = client.get(PORTAL, headers=_as(tokens["failing"])).json()
    assert seen["courses"] == []
    row_ = seen["enrollments"][0]
    assert (row_["status"], row_["cancel_reason"], row_["enrollment"]["status"]) == ("cancelled", CANCEL_REASON, "anulada")
    assert row_["enrollment"]["observation"] == {
        "reason": "curso_cancelado", "label": "Cancelación del curso", "message": CANCEL_REASON}
    portuguese = client.get(PORTAL, headers={**_as(tokens["failing"]), **PT}).json()["enrollments"][0]
    assert portuguese["cancel_reason"] == "O curso não foi aberto por falta de inscritos"
    assert portuguese["enrollment"]["observation"] == {
        "reason": "curso_cancelado", "label": "Cancelamento do curso",
        "message": "O curso não foi aberto por falta de inscritos"}
    before = _db_state(db_session)
    for response in (client.post(f"{ADMIN}/{course['id']}/close", json={"decision": "confirm"}),
                     client.put(f"{ADMIN}/{course['id']}", json={"price": 9}),
                     client.post(f"{PORTAL}/{course['id']}/enroll", headers=_as(tokens["failing"])),
                     client.post(f"{PORTAL}/{course['id']}/cancel", headers=_as(tokens["failing"]))):
        assert (response.status_code, response.json()["detail"]) == (409, "El curso intensivo fue cancelado")
    assert _db_state(db_session) == before
    assert client.post(f"{PORTAL}/{course['id']}/enroll", headers={**_as(tokens["failing"]), **PT}).json()[
        "detail"] == "O curso intensivo foi cancelado"


def test_not_opening_a_course_without_students_is_allowed(client, world):
    course = _course(client)

    body = _close(client, course, "not_open")

    assert (body["status"], body["cancel_reason"]) == ("cancelled", CANCEL_REASON)


# ── S4 · enrollment tickets ──────────────────────────────────────────────────

def test_a_paid_request_is_a_pending_ticket_with_its_history(client, db_session, world):
    course = _course(client)
    token = _student_token(client, world["failing"])

    requested = _enroll(client, token, course)

    assert requested["enrollment"]["status"] == "por_pagar"
    assert _tickets(client, course["id"]) == []  # not a ticket until it is paid
    _pay(client, "IC-FAIL")
    ticket = _ticket(client, course, "IC-FAIL")
    assert (ticket["status"], ticket["observation"], ticket["assignee"], ticket["handled_at"]) == (
        "pendiente", None, None, None)
    assert ticket["course"] == {"id": course["id"], "term_code": "VER/2027",
                                "subject": {"id": course["subject"]["id"], "code": "LIN 0130",
                                            "name": "Inglés Técnico I"}}
    assert ticket["student"] == {"id": world["failing"].id, "full_name": "Est IC-FAIL", "document_number": "IC-FAIL"}
    assert ticket["enrolled_at"]
    detail = client.get(f"{ADMIN}/enrollments/{ticket['id']}").json()
    assert [(e["kind"], e["actor_name"], e["actor_user_id"]) for e in detail["events"]] == [
        ("submitted", "Est IC-FAIL", None), ("enrolled", "UPDS Cobija", None)]
    seen = client.get(PORTAL, headers=_as(token)).json()["enrollments"][0]
    assert seen["enrollment"]["id"] == ticket["id"]
    assert (seen["enrollment"]["status"], seen["enrollment"]["observation"], seen["enrollment"]["can_cancel"]) == (
        "pendiente", None, False)
    assert seen["enrolled_at"] == seen["enrollment"]["enrolled_at"]


def test_a_student_cancelling_annuls_only_their_own_request(client, db_session, world):
    course = _course(client)
    first, second = (_student_token(client, world[key]) for key in ("failing", "failing2"))
    _enroll(client, first, course)
    _enroll(client, second, course)

    cancelled = client.post(f"{PORTAL}/{course['id']}/cancel", headers=_as(second))

    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["enrollment"]["status"] == "anulada"
    ticket = next(t for t in client.get(f"{ADMIN}/{course['id']}/enrollments").json()["items"])
    assert (ticket["student"]["document_number"], ticket["status"]) == ("IC-FAIL2", "anulada")
    events = client.get(f"{ADMIN}/enrollments/{ticket['id']}").json()["events"]
    assert [(e["kind"], e["actor_name"]) for e in events] == [("submitted", "Est IC-FAIL2"),
                                                              ("cancelled", "Est IC-FAIL2")]
    detail = client.get(f"{ADMIN}/{course['id']}").json()
    assert detail["requested"] == 1
    assert [s["document_number"] for s in detail["students"]] == ["IC-FAIL"]
    # Self-cancelled requests are not shown to the student; the course is offered again.
    seen = client.get(PORTAL, headers=_as(second)).json()
    assert seen["enrollments"] == [] and [c["id"] for c in seen["courses"]] == [course["id"]]
    # A cancelled student cannot cancel twice.
    again = client.post(f"{PORTAL}/{course['id']}/cancel", headers=_as(second))
    assert (again.status_code, again.json()["detail"]) == (409, "No estás inscrito en este curso intensivo")


def test_only_paid_enrollments_count_to_open_the_course(client, db_session, world):
    course = _course(client)
    first, second = (_student_token(client, world[key]) for key in ("failing", "failing2"))
    _join(client, first, course, "IC-FAIL")
    _enroll(client, second, course)
    observed = _ticket(client, course, "IC-FAIL")
    client.post(f"{ADMIN}/enrollments/{observed['id']}/observe", json={"reason": "otro", "message": "Revisar datos"})

    def figures():
        body = client.get(f"{ADMIN}/{course['id']}").json()
        return body["paid_enrolled"], body["requested"], body["missing_enrolled"]

    assert figures() == (1, 1, 2)  # an observed ticket stays paid
    client.post(f"{PORTAL}/{course['id']}/cancel", headers=_as(second))
    assert figures() == (1, 0, 2)
    closed = _close(client, course)
    assert (closed["paid_enrolled"], db_session.get(IntensiveCourse, course["id"]).final_enrolled) == (1, 1)


def test_requesting_again_after_cancelling_reactivates_the_same_request(client, db_session, world):
    course = _course(client)
    token = _student_token(client, world["failing"])
    first = _enroll(client, token, course)["enrollment"]
    client.post(f"{PORTAL}/{course['id']}/cancel", headers=_as(token))

    again = _enroll(client, token, course)

    assert again["enrollment"]["id"] == first["id"] and again["enrollment"]["status"] == "por_pagar"
    assert db_session.query(IntensiveEnrollment).count() == 1  # (course, student) stays unique
    detail = client.get(f"{ADMIN}/enrollments/{first['id']}").json()
    assert (detail["status"], detail["observation"], detail["handled_at"]) == ("por_pagar", None, None)
    assert [e["kind"] for e in detail["events"]] == ["submitted", "cancelled", "submitted"]
    assert client.post(f"{PORTAL}/{course['id']}/enroll", headers=_as(token)).json()["detail"] == (
        "Ya enviaste una solicitud para este curso.")


def test_realizar_needs_a_closed_course_and_a_paid_enrollment(client, db_session, world):
    course = _course(client)
    token = _student_token(client, world["failing"], paid=False)
    _join(client, token, course)
    ticket = _ticket(client, course, "IC-FAIL")
    before = _db_state(db_session)

    open_ = _complete(client, ticket["id"])
    assert (open_.status_code, open_.json()["detail"]) == (
        409, "No se puede realizar: cierra primero la inscripción al curso")

    assert _db_state(db_session) == before
    assert db_session.query(ActivityLog).filter(ActivityLog.action == "complete_intensive_enrollment").count() == 0


def test_realizar_is_refused_when_the_student_has_not_paid_or_there_is_no_control(client, db_session, world):
    unpaid_course = _course(client, term_code="VER/2027")
    no_plantilla = _course(client, term_code="INV/2027", payment_plantilla=None)
    # Enrollments that predate payment control: pendiente without any payment in the report.
    for course in (unpaid_course, no_plantilla):
        db_session.add(IntensiveEnrollment(
            course_id=course["id"], student_id=world["failing"].id, status="pendiente"))
    db_session.flush()
    _close(client, unpaid_course)
    _close(client, no_plantilla)

    unpaid = _complete(client, _ticket(client, unpaid_course, "IC-FAIL")["id"])
    assert (unpaid.status_code, unpaid.json()["detail"]) == (409, "No se puede realizar: el estudiante aún no pagó el curso")
    without_plantilla = _complete(client, _ticket(client, no_plantilla, "IC-FAIL")["id"])
    assert (without_plantilla.status_code, without_plantilla.json()["detail"]) == (409, (
        "No se puede realizar: el curso no tiene control de pagos "
        "(indica la plantilla y sube el reporte del portal de pagos)"))
    db_session.expire_all()
    assert {e.status for e in db_session.query(IntensiveEnrollment)} == {"pendiente"}
    assert db_session.query(IntensiveEnrollmentEvent).filter_by(kind="completed").count() == 0


def test_an_unpaid_request_cannot_be_handled_as_a_ticket(client, db_session, world):
    course = _course(client)
    requested = _enroll(client, _student_token(client, world["failing"]), course)["enrollment"]
    before = _db_state(db_session)

    for path, body in (("complete", None), ("reopen", None),
                       ("observe", {"reason": "otro", "message": "Mensaje válido"})):
        refused = client.post(f"{ADMIN}/enrollments/{requested['id']}/{path}", json=body)
        assert (refused.status_code, refused.json()["detail"]) == (
            409, "La solicitud todavía no está pagada: no es una inscripción"), path
    assert _db_state(db_session) == before


def test_realizar_works_on_a_closed_paid_course_and_records_who_and_when(client, db_session, world):
    course = _course(client)
    token = _student_token(client, world["failing"], paid=False)
    _join(client, token, course)
    _close(client, course)
    ticket = _ticket(client, course, "IC-FAIL")

    done = _complete(client, ticket["id"])

    assert done.status_code == 200, done.text
    body = done.json()
    assert (body["status"], body["observation"], body["payment"]["status"]) == ("realizada", None, "pagado")
    assert body["handled_at"] is not None
    # Whoever completes it takes it (enrollment-changes C22).
    assert [e["kind"] for e in body["events"]] == ["submitted", "enrolled", "completed", "assigned"]
    assert (body["events"][-2]["actor_name"], body["events"][-2]["actor_user_id"] is not None) == ("Test Admin", True)
    db_session.expire_all()
    stored = db_session.get(IntensiveEnrollment, ticket["id"])
    assert stored.handled_by is not None and stored.handled_at is not None
    log = db_session.query(ActivityLog).filter(ActivityLog.action == "complete_intensive_enrollment").one()
    assert log.category == "intensive_courses" and log.details["enrollment_id"] == ticket["id"]
    again = _complete(client, ticket["id"])
    assert (again.status_code, again.json()["detail"]) == (409, "La inscripción ya está en ese estado")
    assert client.get(PORTAL, headers=_as(token)).json()["enrollments"][0]["enrollment"]["status"] == "realizada"


def test_a_trimmed_case_insensitive_plantilla_marks_the_enrollment_paid_and_realizar_works(client, world):
    course = _course(client, payment_plantilla="Curso Invierno Anatomía")
    token = _student_token(client, world["failing"], paid=False)
    _enroll(client, token, course)
    _pay(client, "IC-FAIL", plantilla="  curso invierno ANATOMÍA ")
    _close(client, course)
    ticket = _ticket(client, course, "IC-FAIL")

    assert ticket["payment"]["status"] == "pagado"
    done = _complete(client, ticket["id"])
    assert done.status_code == 200, done.text
    assert done.json()["status"] == "realizada"


def test_observing_and_reopening_a_ticket(client, db_session, world):
    course = _course(client)
    token = _student_token(client, world["failing"])
    _join(client, token, course)
    ticket = _ticket(client, course, "IC-FAIL")

    observed = client.post(f"{ADMIN}/enrollments/{ticket['id']}/observe",
                           json={"reason": "pago_pendiente", "message": "  Falta el comprobante  "})

    assert observed.status_code == 200, observed.text
    assert observed.json()["status"] == "observada"
    assert observed.json()["observation"] == {"reason": "pago_pendiente", "label": "Pago pendiente",
                                              "message": "Falta el comprobante"}
    assert [e["kind"] for e in observed.json()["events"][-2:]] == ["observed", "assigned"]
    assert observed.json()["events"][-2]["details"] == {"reason": "pago_pendiente", "label": "Pago pendiente"}
    seen = client.get(PORTAL, headers=_as(token)).json()["enrollments"][0]["enrollment"]
    assert (seen["status"], seen["observation"]["message"], seen["observation"]["reason"]) == (
        "observada", "Falta el comprobante", "pago_pendiente")
    assert client.get(PORTAL, headers={**_as(token), **PT}).json()["enrollments"][0]["enrollment"][
        "observation"]["label"] == "Pagamento pendente"
    same = client.post(f"{ADMIN}/enrollments/{ticket['id']}/observe", json={"reason": "otro", "message": "Otro mensaje"})
    assert (same.status_code, same.json()["detail"]) == (409, "La inscripción ya está en ese estado")

    reopened = client.post(f"{ADMIN}/enrollments/{ticket['id']}/reopen")
    assert reopened.status_code == 200, reopened.text
    assert (reopened.json()["status"], reopened.json()["observation"]) == ("pendiente", None)
    assert [e["kind"] for e in reopened.json()["events"]] == ["submitted", "enrolled", "observed", "assigned", "reopened"]
    already = client.post(f"{ADMIN}/enrollments/{ticket['id']}/reopen")
    assert (already.status_code, already.json()["detail"]) == (409, "La inscripción ya está pendiente")
    assert db_session.query(ActivityLog).filter(ActivityLog.action.in_(
        ["observe_intensive_enrollment", "reopen_intensive_enrollment"])).count() == 2


@pytest.mark.parametrize("body", [
    {"reason": "otro", "message": "cort"}, {"reason": "otro", "message": "x" * 1001},
    {"reason": "pago", "message": "Mensaje válido"}, {"message": "Mensaje válido"}, {"reason": "otro"},
    {"reason": "curso_cancelado", "message": "Mensaje válido"},
])
def test_invalid_observations_change_nothing(client, db_session, world, body):
    course = _course(client)
    _join(client, _student_token(client, world["failing"]), course)
    ticket = _ticket(client, course, "IC-FAIL")
    before = _db_state(db_session)

    assert client.post(f"{ADMIN}/enrollments/{ticket['id']}/observe", json=body).status_code == 422
    assert _db_state(db_session) == before


def test_an_annulled_ticket_cannot_be_handled(client, db_session, world):
    course = _course(client)
    token = _student_token(client, world["failing"])
    requested = _enroll(client, token, course)["enrollment"]
    client.post(f"{PORTAL}/{course['id']}/cancel", headers=_as(token))
    before = _db_state(db_session)
    ticket = requested

    for path, body in (("complete", None), ("reopen", None),
                       ("observe", {"reason": "otro", "message": "Mensaje válido"})):
        refused = client.post(f"{ADMIN}/enrollments/{ticket['id']}/{path}", json=body)
        detail = refused.json()["detail"]
        assert refused.status_code == 409, path
        assert detail.startswith("Se reabre solo con un pago" if path == "reopen" else "La inscripción fue anulada")
    assert _db_state(db_session) == before


def test_assigning_noting_and_unassigning_a_ticket(client, db_session, world):
    course = _course(client)
    _join(client, _student_token(client, world["failing"]), course)
    ticket = _ticket(client, course, "IC-FAIL")
    other = _staff(db_session)
    url = f"{ADMIN}/enrollments/{ticket['id']}"

    assigned = client.put(f"{url}/assignee", json={"user_id": other.id})
    assert assigned.status_code == 200, assigned.text
    assert assigned.json()["assignee"] == {"id": other.id, "full_name": "Registro Dos"}
    assert client.put(f"{url}/assignee", json={"user_id": other.id}).status_code == 200  # unchanged: no new event
    note = client.post(f"{url}/notes", json={"message": "  Llamar al estudiante  "})
    assert note.status_code == 201, note.text
    assert (note.json()["kind"], note.json()["message"], note.json()["actor_name"]) == (
        "note", "Llamar al estudiante", "Test Admin")
    freed = client.put(f"{url}/assignee", json={"user_id": None})
    assert freed.json()["assignee"] is None

    events = client.get(url).json()["events"]
    assert [e["kind"] for e in events] == ["submitted", "enrolled", "assigned", "note", "unassigned"]
    assert events[2]["details"] == {"previous_id": None, "previous_name": None, "assignee_id": other.id,
                                    "assignee_name": "Registro Dos"}
    # Internal notes never reach the student.
    seen = client.get(PORTAL, headers=_as(_student_token(client, world["failing"]))).json()["enrollments"][0]
    assert "events" not in seen["enrollment"]


def test_taking_a_request_somebody_else_took_meanwhile_is_refused(client, db_session, world):
    course = _course(client)
    _join(client, _student_token(client, world["failing"]), course)
    url = f"{ADMIN}/enrollments/{_ticket(client, course, 'IC-FAIL')['id']}"
    other, third = _staff(db_session), _staff(db_session, ci="IT-STAFF-3", name="Registro Tres")
    take = {"user_id": third.id, "expected_user_id": None}  # the board showed it free
    client.put(f"{url}/assignee", json={"user_id": other.id})
    events = len(client.get(url).json()["events"])

    refused = client.put(f"{url}/assignee", json=take)

    assert (refused.status_code, refused.json()["detail"]) == (
        409, "Registro Dos ya la tomó: revisa quién la tiene antes de cambiarla")
    assert client.get(url).json()["assignee"]["id"] == other.id and len(client.get(url).json()["events"]) == events
    # Taking over from whoever the screen showed, or choosing somebody on the sheet, is on purpose.
    assert client.put(f"{url}/assignee", json={**take, "expected_user_id": other.id}).status_code == 200
    assert client.put(f"{url}/assignee", json={"user_id": other.id}).json()["assignee"]["id"] == other.id


def test_invalid_assignees_and_notes_are_refused(client, db_session, world):
    course = _course(client)
    _join(client, _student_token(client, world["failing"]), course)
    ticket = _ticket(client, course, "IC-FAIL")
    url = f"{ADMIN}/enrollments/{ticket['id']}"
    docente = _staff(db_session, ci="IT-DOC", name="Docente", role="docente")
    inactive = _staff(db_session, ci="IT-OFF", name="Inactivo", active=False)
    before = _db_state(db_session)

    for user_id in (docente.id, inactive.id, 99999):
        refused = client.put(f"{url}/assignee", json={"user_id": user_id})
        assert (refused.status_code, refused.json()["detail"]) == (
            422, "Solo se puede asignar a personal de Registro activo")
    for message in ("", "   ", "x" * 2001):
        assert client.post(f"{url}/notes", json={"message": message}).status_code == 422
    assert _db_state(db_session) == before


def test_the_staff_list_names_the_active_registro_users(client, db_session, configured):
    _staff(db_session)
    _staff(db_session, ci="IT-OFF", name="Inactivo", active=False)

    names = [s["full_name"] for s in client.get(f"{ADMIN}/staff").json()]

    assert "Registro Dos" in names and "Inactivo" not in names


def test_unknown_tickets_are_not_found(client, configured):
    for method, path, body in (("get", "", None), ("post", "/complete", None), ("post", "/reopen", None),
                               ("post", "/observe", {"reason": "otro", "message": "Mensaje válido"}),
                               ("put", "/assignee", {"user_id": None}), ("post", "/notes", {"message": "Hola"})):
        response = getattr(client, method)(f"{ADMIN}/enrollments/999{path}", **({"json": body} if body else {}))
        assert (response.status_code, response.json()["detail"]) == (404, "Inscripción no encontrada"), path
    assert client.get(f"{ADMIN}/999/enrollments").status_code == 404


def test_the_ticket_list_filters_and_paginates(client, db_session, world):
    first = _course(client, term_code="VER/2027")
    second = _course(client, term_code="INV/2027", subject_code="CBC 0200", teacher_ci="T-200",
                     payment_plantilla="SEGUNDO CURSO")
    tokens = {key: _student_token(client, world[key], paid=False) for key in ("failing", "failing2", "retired")}
    _join(client, tokens["failing"], first, "IC-FAIL")
    _join(client, tokens["failing2"], first, "IC-FAIL2")
    _enroll(client, tokens["retired"], second)
    observed = _ticket(client, first, "IC-FAIL2")
    client.post(f"{ADMIN}/enrollments/{observed['id']}/observe", json={"reason": "otro", "message": "Mensaje válido"})
    staff = _staff(db_session)
    client.put(f"{ADMIN}/enrollments/{_ticket(client, first, 'IC-FAIL')['id']}/assignee", json={"user_id": staff.id})
    # A ticket whose payment is not in the report (it predates payment control).
    db_session.add(IntensiveEnrollment(course_id=second["id"], student_id=world["recovered"].id, status="pendiente"))
    db_session.flush()
    _pay(client, "IC-RETIRED", plantilla="SEGUNDO CURSO")

    def ids(**params):
        response = client.get(f"{ADMIN}/enrollments", params=params)
        assert response.status_code == 200, response.text
        return [r["student"]["document_number"] for r in response.json()["items"]]

    assert ids() == ["IC-FAIL", "IC-FAIL2", "IC-RETIRED", "IC-RECOVERED"]
    assert ids(term_code="INV/2027") == ["IC-RETIRED", "IC-RECOVERED"]
    assert ids(course_id=first["id"]) == ["IC-FAIL", "IC-FAIL2"]
    assert ids(status="observada") == ["IC-FAIL2"]
    assert ids(status="pendiente") == ["IC-FAIL", "IC-RETIRED", "IC-RECOVERED"]
    assert ids(status="por_pagar") == []
    assert ids(status="realizada") == []
    assert ids(search="fail2") == ["IC-FAIL2"]
    assert ids(search="ic-ret") == ["IC-RETIRED"]
    assert ids(assignee="none") == ["IC-RETIRED", "IC-RECOVERED"]  # IC-FAIL2 was observed: who did it has it
    assert ids(assignee=str(staff.id)) == ["IC-FAIL"]
    assert ids(assignee="me") == ["IC-FAIL2"]
    assert ids(payment="pagado") == ["IC-FAIL", "IC-FAIL2", "IC-RETIRED"]
    assert ids(payment="pendiente") == ["IC-RECOVERED"]
    assert ids(payment="sin_control", term_code="VER/2027") == []

    page = client.get(f"{ADMIN}/enrollments", params={"page_size": 2, "page": 2}).json()
    assert (page["total"], page["page"], page["page_size"]) == (4, 2, 2)
    assert [r["student"]["document_number"] for r in page["items"]] == ["IC-RETIRED", "IC-RECOVERED"]
    filtered = client.get(f"{ADMIN}/enrollments", params={"payment": "pagado", "page_size": 1, "page": 2}).json()
    assert (filtered["total"], [r["student"]["document_number"] for r in filtered["items"]]) == (3, ["IC-FAIL2"])
    for bad in ({"status": "otra"}, {"payment": "otra"}, {"page": 0}, {"page_size": 0}, {"page_size": 101},
                {"assignee": "x"}):
        assert client.get(f"{ADMIN}/enrollments", params=bad).status_code == 422, bad
    # Per-course list: the same rows, without pages.
    listed = client.get(f"{ADMIN}/{first['id']}/enrollments").json()
    assert (listed["total"], len(listed["items"])) == (2, 2)


# ── S5 · payment from the imported report ────────────────────────────────────

def test_payment_matches_the_plantilla_ignoring_case_and_spaces_and_the_document_normalized(client, db_session, world):
    course = _course(client, payment_plantilla="  Curso Inv 2027  ")
    token = _student_token(client, world["failing"], paid=False)
    requested = _enroll(client, token, course)["enrollment"]
    _pay(client, "other", plantilla="curso inv 2027")  # an import exists; not this student

    def payment():
        return client.get(f"{ADMIN}/enrollments/{requested['id']}").json()["payment"]["status"]

    assert payment() == "pendiente"
    _pay(client, " ic fail ", plantilla="  CURSO inv 2027 ", code="N-1")  # normalized document, other case and spaces
    assert payment() == "pagado"


def test_payment_ignores_other_plantillas_other_students_and_cuotas_never_paid(client, db_session, world):
    course = _course(client)
    token = _student_token(client, world["failing"], paid=False)
    requested = _enroll(client, token, course)["enrollment"]
    assert upload(client, xlsx([
        row(plantilla="OTRA PLANTILLA", document="IC-FAIL", code="A-1"),                      # paid, another plantilla
        row(plantilla=PLANTILLA, document="IC-FAIL2", code="A-2"),                            # paid, another student
        row(plantilla=PLANTILLA, document="IC-FAIL", code="A-3", estado="PENDIENTE"),         # same, never paid
        row(plantilla=PLANTILLA, document="IC-FAIL", code="A-4", estado="VENCIDO"),
    ])).status_code == 200

    seen = client.get(f"{ADMIN}/enrollments/{requested['id']}").json()
    assert (seen["status"], seen["payment"]["status"]) == ("por_pagar", "pendiente")


def test_a_cuota_that_was_paid_once_keeps_the_enrollment_paid(client, db_session, world):
    course = _course(client)
    _join(client, _student_token(client, world["failing"], paid=False), course)
    # The portal later reports the same cuota as annulled: ever_paid stays and so does the payment.
    cuota = db_session.query(PaymentPortalInstallment).filter_by(codigo_cuota=f"PAY-IC-FAIL-{PLANTILLA}").one()
    cuota.estado_reportado = "ANULADO"
    db_session.flush()

    assert _ticket(client, course, "IC-FAIL")["payment"]["status"] == "pagado"


def test_payment_has_no_control_without_a_plantilla_only(client, db_session, world):
    with_plantilla = _course(client, term_code="VER/2027")
    without = _course(client, term_code="INV/2027", payment_plantilla=None)
    token = _student_token(client, world["failing"], paid=False)
    first = _enroll(client, token, with_plantilla)["enrollment"]["id"]
    second = _enroll(client, token, without)["enrollment"]["id"]

    def staff(enrollment_id):
        return client.get(f"{ADMIN}/enrollments/{enrollment_id}").json()["payment"]

    # No report has ever been imported: the student is still asked to pay.
    assert db_session.query(PaymentPortalImport).count() == 0
    assert (staff(first)["status"], staff(first)["plantilla"]) == ("pendiente", PLANTILLA)
    assert (staff(second)["status"], staff(second)["plantilla"], staff(second)["label"]) == (
        "sin_control", None, "Sin control de pagos")
    _pay(client, "IC-FAIL")
    assert (staff(first)["status"], staff(second)["status"]) == ("pagado", "sin_control")
    seen = {e["id"]: e["enrollment"]["payment"] for e in client.get(PORTAL, headers=_as(token)).json()["enrollments"]}
    assert seen[without["id"]]["status"] == "sin_control" and "plantilla" not in seen[without["id"]]


def test_the_amount_is_the_course_price_and_the_student_is_told_until_when_to_pay(client, db_session, world):
    course = _course(client)
    token = _student_token(client, world["failing"], paid=False)
    _enroll(client, token, course)
    _settings(client, price=2000)  # later settings do not touch the course price

    def mine(headers):
        return client.get(PORTAL, headers=headers).json()["enrollments"][0]["enrollment"]["payment"]

    assert mine(_as(token)) == {"status": "pendiente", "amount": 1650.0, "url": PAY_URL,
                                "label": "Te falta pagar 1650 Bs hasta el 23/12/2026"}
    assert mine({**_as(token), **PT})["label"] == "Falta pagar 1650 Bs até 23/12/2026"


def test_the_labels_of_every_payment_state_are_translated_for_the_student(client, db_session, world):
    course = _course(client)
    other = _course(client, term_code="INV/2027", payment_plantilla=None)
    token = _student_token(client, world["failing"], paid=False, document=False)  # the world's document is enough
    _enroll(client, token, course)
    _enroll(client, token, other)

    def labels():
        body = client.get(PORTAL, headers={**_as(token), **PT}).json()
        return [e["enrollment"]["payment"]["label"] for e in body["enrollments"]]

    assert labels() == ["Falta pagar 1650 Bs até 23/12/2026", "Sem controle de pagamentos"]
    submission = db_session.query(StudentMigrationSubmission).filter_by(student_id=world["failing"].id).one()
    submission.status = "en_revision"
    db_session.flush()
    assert labels()[0] == "Pague quando seu documento for aprovado"
    assert upload(client, xlsx([row(plantilla=PLANTILLA, document="IC-FAIL", code="LATE-1",
                                    paid_at="24/12/2026 09:00:00 a. m.")])).status_code == 200
    assert labels()[0] == "Seu pagamento chegou fora do prazo; o Registro vai analisá-lo"
    cuota = db_session.query(PaymentPortalInstallment).filter_by(codigo_cuota="LATE-1").one()
    cuota.fecha_pago = datetime(2026, 12, 20, 12)
    db_session.flush()
    assert labels()[0] == "Pagamento registrado"


# ── Student schedule ─────────────────────────────────────────────────────────

def _realizada_course(client, world, key="failing", **overrides):
    """A closed course the student requested, paid and got a ticket for."""
    course = _course(client, **{**CLASSES, "blocks": BLOCKS, **overrides})
    token = _student_token(client, world[key], paid=False)
    _join(client, token, course, world[key].document_number)
    _close(client, course)
    return course, token


def _schedule(client, token):
    response = client.get(f"{STUDENT_API}/schedule", headers=_as(token))
    assert response.status_code == 200, response.text
    return response.json()


@pytest.fixture
def schedule_today(monkeypatch):
    def freeze(today):
        monkeypatch.setattr(intensive_courses, "bolivia_today", lambda: today)
        monkeypatch.setattr(reenrollment, "bolivia_today", lambda: today)
    return freeze


def test_the_schedule_shows_the_blocks_of_a_realizada_course(client, db_session, world, schedule_today):
    room = _classroom(db_session)
    course, token = _realizada_course(client, world, blocks=[{**BLOCKS[0], "classroom_id": room.id}, BLOCKS[1]])
    assert _complete(client, _ticket(client, course, "IC-FAIL")["id"]).status_code == 200
    schedule_today(date(2027, 1, 2))  # classes have not started

    entries = _schedule(client, token)["entries"]

    assert [(e["source"], e["subject_code"], e["weekday"], e["start_time"], e["end_time"]) for e in entries] == [
        ("intensivo", "LIN 0130", "monday", "08:00", "10:00"),
        ("intensivo", "LIN 0130", "wednesday", "10:00", "12:00"),
    ]
    first, second = entries
    assert (first["subject_name"], first["term_code"], first["teacher_name"], first["group_code"]) == (
        "Inglés Técnico I", "VER/2027", "Docente Cien", None)
    assert first["classroom"] == {"code": None, "name": None}
    assert second["classroom"] == {"code": "AULA-1", "name": "Aula Uno"}
    assert (first["effective_from"], first["effective_to"], first["is_upcoming"]) == ("2027-01-04", "2027-02-12", True)
    schedule_today(date(2027, 1, 20))
    assert [e["is_upcoming"] for e in _schedule(client, token)["entries"]] == [False, False]


def test_the_schedule_hides_blocks_outside_the_class_dates_and_of_unfinished_tickets(client, db_session, world,
                                                                                   schedule_today):
    course, token = _realizada_course(client, world)
    ticket = _ticket(client, course, "IC-FAIL")
    schedule_today(date(2027, 1, 20))

    assert _schedule(client, token)["entries"] == []                       # still pendiente
    assert _complete(client, ticket["id"]).status_code == 200
    assert len(_schedule(client, token)["entries"]) == 2
    schedule_today(date(2027, 2, 12))
    assert len(_schedule(client, token)["entries"]) == 2                   # last day of classes
    schedule_today(date(2027, 2, 13))
    assert _schedule(client, token)["entries"] == []                       # classes are over
    schedule_today(date(2027, 1, 20))
    client.post(f"{ADMIN}/enrollments/{ticket['id']}/observe", json={"reason": "otro", "message": "Mensaje válido"})
    assert _schedule(client, token)["entries"] == []                       # observed again: not confirmed

    other = _student_token(client, world["failing2"], paid=False)
    assert _schedule(client, other)["entries"] == []                       # someone else's course


def test_a_course_without_blocks_keeps_the_published_schedule_fallback(client, db_session, world, schedule_today):
    course = _course(client)
    token = _student_token(client, world["failing"], paid=False)
    _enroll(client, token, course)
    schedule_today(date(2026, 12, 11))
    assert _schedule(client, token)["unscheduled"] == []  # requested, not enrolled
    _pay(client, "IC-FAIL")

    body = _schedule(client, token)

    assert body["entries"] == []
    assert body["unscheduled"] == [{"source": "intensivo", "subject_code": "LIN 0130",
                                    "subject_name": "Inglés Técnico I", "term_code": "VER/2027"}]


def test_annulled_enrollments_never_reach_the_schedule(client, db_session, world, schedule_today):
    course = _course(client)
    token = _student_token(client, world["failing"], paid=False)
    _enroll(client, token, course)
    client.post(f"{PORTAL}/{course['id']}/cancel", headers=_as(token))
    schedule_today(date(2026, 12, 11))

    body = _schedule(client, token)

    assert (body["entries"], body["unscheduled"]) == ([], [])


# ── Access ───────────────────────────────────────────────────────────────────

TICKET_ROUTES = [
    ("get", "/enrollments", None), ("get", "/1/enrollments", None), ("get", "/enrollments/1", None),
    ("post", "/enrollments/1/complete", None),
    ("post", "/enrollments/1/observe", {"reason": "otro", "message": "Mensaje válido"}),
    ("post", "/enrollments/1/reopen", None), ("put", "/enrollments/1/assignee", {"user_id": None}),
    ("post", "/enrollments/1/notes", {"message": "Hola"}), ("get", "/staff", None),
]


@pytest.mark.parametrize("method,path,body", TICKET_ROUTES)
def test_the_ticket_routes_are_admin_only(client, db_session, method, path, body):
    authorization = client.headers.pop("Authorization")
    try:
        kwargs = {"json": body} if body else {}
        assert getattr(client, method)(f"{ADMIN}{path}", **kwargs).status_code == 401
        docente = _staff(db_session, ci="IT-DOCENTE", name="Docente", role="docente")
        client.headers["Authorization"] = "Bearer " + auth_service.create_access_token(
            {"sub": str(docente.id), "role": "docente"})
        assert getattr(client, method)(f"{ADMIN}{path}", **kwargs).status_code == 403
    finally:
        client.headers["Authorization"] = authorization


def test_a_student_token_never_opens_the_ticket_routes(client, world):
    token = _student_token(client, world["failing"])
    for method, path, body in TICKET_ROUTES:
        kwargs = {"json": body} if body else {}
        assert getattr(client, method)(f"{ADMIN}{path}", headers=_as(token), **kwargs).status_code == 401, path


def test_the_close_route_stays_admin_only_with_a_decision(client, world, db_session):
    course = _course(client)
    token = _student_token(client, world["failing"])
    assert client.post(f"{ADMIN}/{course['id']}/close", headers=_as(token), json={"decision": "not_open"}).status_code == 401
    assert client.get(f"{ADMIN}/{course['id']}").json()["status"] == "open"


def test_the_student_routes_still_need_a_student_session(client, world):
    assert client.get(PORTAL).status_code == 401  # the staff token is not a student session
    assert client.post(f"{PORTAL}/1/enroll").status_code == 401
    assert client.post(f"{PORTAL}/1/cancel").status_code == 401


def test_the_two_new_tables_have_cascade_semantics(client, db_session, world):
    course = _course(client, **CLASSES, blocks=BLOCKS)
    _enroll(client, _student_token(client, world["failing"]), course)
    db_session.expire_all()
    stored = db_session.get(IntensiveCourse, course["id"])

    db_session.delete(stored)
    db_session.flush()

    assert db_session.query(IntensiveCourseBlock).count() == 0
    assert db_session.query(IntensiveEnrollment).count() == 0
    assert db_session.query(IntensiveEnrollmentEvent).count() == 0


def test_event_timestamps_are_stored_in_utc(client, db_session, world):
    course = _course(client)
    _enroll(client, _student_token(client, world["failing"]), course)

    event = db_session.query(IntensiveEnrollmentEvent).one()

    assert abs((datetime.utcnow() - event.created_at).total_seconds()) < 60


def test_a_paid_request_held_by_its_document_says_so_and_a_late_payment_does_not(client, db_session, world):
    course = _course(client)
    token = _student_token(client, world["failing"], paid=False, document=False)
    requested = _enroll(client, token, course)["enrollment"]["id"]
    submission = db_session.query(StudentMigrationSubmission).filter_by(student_id=world["failing"].id).one()
    submission.status = "en_revision"
    db_session.flush()

    def held():
        listed = client.get(f"{ADMIN}/enrollments", params={"status": "por_pagar"}).json()["items"]
        return next(item for item in listed if item["id"] == requested)["held_by_document"]

    assert held() is False  # not paid yet: it waits for the payment
    assert upload(client, xlsx([row(plantilla=PLANTILLA, document="IC-FAIL", code="HELD-1")])).status_code == 200
    assert held() is True
    cuota = db_session.query(PaymentPortalInstallment).filter_by(codigo_cuota="HELD-1").one()
    cuota.fecha_pago = datetime(2026, 12, 24, 13)
    db_session.flush()
    assert held() is False  # paid late: Registro looks at the payment, not the document
