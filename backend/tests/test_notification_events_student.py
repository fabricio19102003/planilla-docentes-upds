"""Student notification events: re-enrollment, group change, migration document and intensive course (push-notifications S2)."""
from __future__ import annotations

import pytest

from app.config import settings
from app.models.student_portal import StudentAccount
from tests.notification_support import (
    STUDENT_PUSH, all_student_notifications, outbox, student_notifications, subscription_body,
)
from tests.test_intensive_tickets import (  # noqa: F401 - fixtures
    ADMIN as INTENSIVE_ADMIN, PORTAL as INTENSIVE_PORTAL, PT, _close, _complete, _course, _enroll, _join, _ticket,
    catalog, configured, frozen_today as intensive_today, world as intensive_world,
)
from tests.test_reenrollment_main_group_change import (  # noqa: F401 - fixtures
    ADMIN, REASON, _change, _complete as _complete_request, _send, frozen_today as reenrollment_today,
    world as reenrollment_world,
)
from tests.test_reenrollment_api import _student_token
from tests.test_student_accounts import _as
from tests.test_student_migration_submissions import (  # noqa: F401 - fixtures
    DOCS, _approve, _upload, foreign, isolated as migration_isolated,
)

OBSERVATION = {"reason": "pago_pendiente", "message": "Falta el pago de la primera cuota en caja."}
STUDENT = "/api/student-portal"


# These tests start from a request Finance has in order: the plantillas are not what they check.
pytestmark = pytest.mark.usefixtures("finance_in_order")


def _after_sending(notifications):
    """Without the notice that the request was sent, which every request of these tests gets first."""
    return [n for n in notifications if n.notification_type != "reenrollment_request_sent"]


def _types(notifications):
    return [n.notification_type for n in notifications]


# ── (4) observed ─────────────────────────────────────────────────────────────

def test_observing_a_request_notifies_the_student_with_the_reason(client, db_session, reenrollment_world):
    world = reenrollment_world
    request_id = _send(client, world)

    observed = client.post(f"{ADMIN}/requests/{request_id}/observe", json=OBSERVATION)

    assert observed.status_code == 200, observed.text
    [notice] = _after_sending(student_notifications(db_session, world["failing"]))
    assert (notice.notification_type, notice.title, notice.url, notice.is_read) == (
        "reenrollment_observed", "Tu rematrícula tiene una observación", "/estudiante/rematricula", False)
    assert notice.message == (
        "Registro observó tu solicitud de rematrícula de I/2027. Motivo: Falta el pago de la primera cuota en caja.")
    assert _after_sending(student_notifications(db_session, world["other"])) == []


def test_a_refused_or_reopening_transition_creates_no_student_notification(client, db_session, reenrollment_world):
    world = reenrollment_world
    request_id = _send(client, world)
    client.post(f"{ADMIN}/requests/{request_id}/observe", json=OBSERVATION)

    repeated = client.post(f"{ADMIN}/requests/{request_id}/observe", json=OBSERVATION)
    invalid = client.post(f"{ADMIN}/requests/{request_id}/observe", json={"reason": "otro", "message": "x"})
    reopened = client.post(f"{ADMIN}/requests/{request_id}/reopen")

    assert (repeated.status_code, invalid.status_code, reopened.status_code) == (409, 422, 200)
    assert _types(_after_sending(student_notifications(db_session, world["failing"]))) == ["reenrollment_observed"]


# ── (5) realizada ────────────────────────────────────────────────────────────

def test_completing_a_request_notifies_the_student_and_links_the_receipt_page(client, db_session, reenrollment_world):
    world = reenrollment_world
    request_id = _send(client, world)

    _complete_request(client, request_id)

    [notice] = _after_sending(student_notifications(db_session, world["failing"]))
    assert (notice.notification_type, notice.title, notice.url) == (
        "reenrollment_completed", "Tu rematrícula fue realizada", "/estudiante/rematricula")
    assert notice.message == "Registro realizó tu rematrícula de I/2027. Ya puedes descargar tu comprobante."
    assert client.post(f"{ADMIN}/requests/{request_id}/complete").status_code == 409
    assert len(_after_sending(student_notifications(db_session, world["failing"]))) == 1


# ── (6) main group changed ───────────────────────────────────────────────────

def test_changing_the_main_group_notifies_the_student_with_the_reason(client, db_session, reenrollment_world):
    world = reenrollment_world
    request_id = _send(client, world)

    changed = _change(client, request_id, world["groups"]["free"])

    assert changed.status_code == 200, changed.text
    [notice] = _after_sending(student_notifications(db_session, world["failing"]))
    assert (notice.notification_type, notice.title, notice.url) == (
        "reenrollment_group_changed", "Cambió tu grupo principal", "/estudiante/rematricula")
    assert notice.message == (
        f"Registro cambió tu grupo principal de N-01 a M-03 en la rematrícula de I/2027. Motivo: {REASON}")
    assert _after_sending(student_notifications(db_session, world["other"])) == []


def test_a_refused_group_change_creates_no_notification(client, db_session, reenrollment_world):
    world = reenrollment_world
    request_id = _send(client, world)

    same_group = _change(client, request_id, world["groups"]["old"])
    no_reason = _change(client, request_id, world["groups"]["free"], reason="")

    assert (same_group.status_code, no_reason.status_code) == (422, 422)
    assert _after_sending(all_student_notifications(db_session)) == []


# ── (7) migration documents ──────────────────────────────────────────────────

def test_approving_a_migration_document_notifies_the_student(client, db_session, foreign):
    student, token = foreign
    submission_id = _upload(client, token).json()["id"]

    approved = _approve(client, submission_id)

    assert approved.status_code == 200, approved.text
    [notice] = student_notifications(db_session, student)
    assert (notice.notification_type, notice.title, notice.url) == (
        "migration_document_approved", "Tu documento migratorio fue aprobado", "/estudiante/rematricula")
    assert notice.message == "Registro aprobó tu documento migratorio."
    assert _approve(client, submission_id).status_code == 409  # already reviewed
    assert len(student_notifications(db_session, student)) == 1


def test_rejecting_a_migration_document_notifies_the_student_with_the_reason(client, db_session, foreign):
    student, token = foreign
    submission_id = _upload(client, token).json()["id"]
    for reason in ("", "abc"):
        invalid = client.post(f"{DOCS}/submissions/{submission_id}/reject", json={"reason": reason})
        assert invalid.status_code == 422
    assert all_student_notifications(db_session) == []

    rejected = client.post(f"{DOCS}/submissions/{submission_id}/reject", json={"reason": "  La foto está cortada  "})

    assert rejected.status_code == 200, rejected.text
    [notice] = student_notifications(db_session, student)
    assert (notice.notification_type, notice.title, notice.url) == (
        "migration_document_rejected", "Tu documento migratorio fue rechazado", "/estudiante/rematricula")
    assert notice.message == "Registro rechazó tu documento migratorio. Motivo: La foto está cortada"
    assert client.post(f"{DOCS}/submissions/{submission_id}/reject", json={"reason": "Otra razón"}).status_code == 409
    assert len(student_notifications(db_session, student)) == 1


# ── (8) intensive course: realizada and the closing ──────────────────────────

def test_completing_an_intensive_enrollment_notifies_the_student(client, db_session, intensive_world):
    world = intensive_world
    course = _course(client)
    _join(client, _student_token(client, world["failing"]), course)
    _enroll(client, _student_token(client, world["failing2"]), course)
    _close(client, course)
    # Closing confirmed the course for both; the completed notice is the extra one for the ticket handled.
    assert _types(student_notifications(db_session, world["failing"])) == [
        "intensive_enrollment_paid", "intensive_course_confirmed"]

    done = _complete(client, _ticket(client, course, "IC-FAIL")["id"])

    assert done.status_code == 200, done.text
    notice = student_notifications(db_session, world["failing"])[-1]
    assert (notice.notification_type, notice.title, notice.url) == (
        "intensive_enrollment_completed", "Tu inscripción al curso intensivo fue realizada", "/estudiante/intensivos")
    assert notice.message == "Registro realizó tu inscripción al curso intensivo de Inglés Técnico I (LIN 0130)."
    assert _types(student_notifications(db_session, world["failing2"])) == ["intensive_course_confirmed"]


def test_a_refused_intensive_completion_creates_no_notification(client, db_session, intensive_world):
    world = intensive_world
    course = _course(client)
    requested = _enroll(client, _student_token(client, world["failing"]), course)["enrollment"]

    unpaid = _complete(client, requested["id"])

    assert unpaid.status_code == 409
    assert all_student_notifications(db_session) == []


def test_closing_a_course_as_confirmed_notifies_the_students_with_an_active_request(client, db_session,
                                                                                    intensive_world):
    world = intensive_world
    course = _course(client)
    tokens = {key: _student_token(client, world[key]) for key in ("failing", "failing2")}
    for token in tokens.values():
        _enroll(client, token, course)
    left = client.post(f"{INTENSIVE_PORTAL}/{course['id']}/cancel", headers=_as(tokens["failing2"]))
    assert left.status_code == 200
    assert all_student_notifications(db_session) == []  # a student's own cancellation never notifies

    _close(client, course)

    [notice] = student_notifications(db_session, world["failing"])
    assert (notice.notification_type, notice.title, notice.url) == (
        "intensive_course_confirmed", "Curso confirmado", "/estudiante/intensivos")
    assert notice.message == (
        "El curso intensivo de Inglés Técnico I (LIN 0130) fue confirmado. "
        "Revisa el pago y el horario en la sección de intensivos.")
    assert student_notifications(db_session, world["failing2"]) == []
    assert client.post(f"{INTENSIVE_ADMIN}/{course['id']}/close", json={"decision": "confirm"}).status_code == 409
    assert len(all_student_notifications(db_session)) == 1


def test_cancelling_the_course_notifies_the_students_with_the_reason_in_their_language(client, db_session, intensive_world):
    world = intensive_world
    course = _course(client)
    tokens = {key: _student_token(client, world[key]) for key in ("failing", "failing2")}
    for token in tokens.values():
        _enroll(client, token, course)

    _close(client, course, "not_open")

    for key in ("failing", "failing2"):
        [notice] = student_notifications(db_session, world[key])
        assert (notice.notification_type, notice.title, notice.url) == (
            "intensive_course_cancelled", "Tu curso intensivo fue cancelado", "/estudiante/intensivos")
        assert notice.message == (
            "El curso intensivo de Inglés Técnico I (LIN 0130) fue cancelado. "
            "Motivo: El curso no se abrió por falta de inscritos")
    portuguese = client.get(f"{STUDENT}/notifications", headers={**_as(tokens["failing"]), **PT}).json()[0]
    assert portuguese["title"] == "Seu curso intensivo foi cancelado"
    assert portuguese["message"] == (
        "O curso intensivo de Inglés Técnico I (LIN 0130) foi cancelado. "
        "Motivo: O curso não foi aberto por falta de inscritos")


def test_closing_a_course_without_students_notifies_nobody(client, db_session, intensive_world):
    course = _course(client)

    _close(client, course)

    assert all_student_notifications(db_session) == []


# ── The recipient and the push queue ─────────────────────────────────────────

def test_a_student_without_an_active_account_gets_nothing_and_a_subscribed_one_gets_a_queued_push(
    client, db_session, reenrollment_world, monkeypatch,
):
    monkeypatch.setattr(settings, "VAPID_PUBLIC_KEY", "BPublicVapidKey", raising=False)
    monkeypatch.setattr(settings, "VAPID_PRIVATE_KEY", "privateVapidKey", raising=False)
    monkeypatch.setattr(settings, "VAPID_SUBJECT", "mailto:soporte@upds.example", raising=False)
    world = reenrollment_world
    request_id = _send(client, world)
    assert client.post(f"{STUDENT_PUSH}/subscriptions", json=subscription_body(),
                       headers=_as(world["tokens"]["failing"])).status_code == 204
    other_request = _send(client, world, who="other")

    client.post(f"{ADMIN}/requests/{request_id}/observe", json=OBSERVATION)
    other_account = db_session.query(StudentAccount).filter_by(student_id=world["other"].id).one()
    other_account.is_active = False
    db_session.commit()
    client.post(f"{ADMIN}/requests/{other_request}/observe", json=OBSERVATION)

    [row] = outbox(db_session)
    [notice] = _after_sending(student_notifications(db_session, world["failing"]))
    assert (row.student_notification_id, row.notification_id, row.status) == (notice.id, None, "pending")
    assert _after_sending(student_notifications(db_session, world["other"])) == []
