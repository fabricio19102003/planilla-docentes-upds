"""Scheduled notifications: window opened and the 3-days / last-day reminders, once each (push-notifications S3, S4)."""
from __future__ import annotations

from datetime import date, timedelta

import pytest

from app.config import settings
from app.models.push_notifications import NotificationMarker
from app.models.student_portal import ReenrollmentWindow
from app.services import notification_scheduler
from tests.notification_support import (
    STUDENT_PUSH, all_student_notifications, make_account, outbox, student_notifications, subscription_body,
)
from tests.test_intensive_courses_api import PORTAL, world as intensive_world  # noqa: F401 - fixture
from tests.test_intensive_courses_api import catalog, configured, frozen_today as intensive_today  # noqa: F401
from tests.test_intensive_tickets import _close, _course, _enroll
from tests.test_reenrollment_api import _student_token
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_reenrollment_tickets import _send, world as reenrollment_world  # noqa: F401 - fixture
from tests.test_reenrollment_tickets import frozen_today as reenrollment_today  # noqa: F401
from tests.test_student_accounts import _as

# These tests start from a request Finance has in order: the plantillas are not what they check.
pytestmark = pytest.mark.usefixtures("finance_in_order")

ENDS = date(2026, 12, 20)  # the window of the tickets world runs 2026-12-01 .. 2026-12-20
HISTORY = [("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026)]


def _window(db_session) -> ReenrollmentWindow:
    return db_session.query(ReenrollmentWindow).one()


def _kinds(notifications):
    return [n.notification_type for n in notifications]


# ── S3 · the window opens ────────────────────────────────────────────────────

def test_an_open_window_notifies_every_active_account_once(client, db_session, reenrollment_world):
    world = reenrollment_world
    extra = _load(db_session, "SCH-3", HISTORY)
    make_account(db_session, extra)
    inactive = _load(db_session, "SCH-4", HISTORY)
    make_account(db_session, inactive, active=False)
    _student_token(client, world["good"], paid=False)
    _student_token(client, world["other"], paid=False)
    _load(db_session, "SCH-5", HISTORY)  # has no account at all
    db_session.commit()

    first = notification_scheduler.run_scheduled(db_session, today=date(2026, 12, 10))
    second = notification_scheduler.run_scheduled(db_session, today=date(2026, 12, 11))

    assert first["window_opened"] == 3 and second["window_opened"] == 0
    for student in (world["good"], world["other"], extra):
        [notice] = student_notifications(db_session, student)
        assert notice.notification_type == "reenrollment_window_opened"
        assert notice.title == "Se abrió la rematrícula"
        assert notice.message == "La rematrícula de I/2027 está abierta del 01/12/2026 al 20/12/2026. Elige tu grupo y tus materias a tiempo."
        assert (notice.url, notice.is_read) == ("/estudiante/rematricula", False)
    assert len(all_student_notifications(db_session)) == 3
    assert student_notifications(db_session, inactive) == []
    markers = db_session.query(NotificationMarker).all()
    assert [(m.kind, m.subject_id) for m in markers] == [("window_opened", _window(db_session).id)]


def test_a_window_that_has_not_opened_yet_or_already_closed_notifies_nobody(client, db_session, reenrollment_world):
    _student_token(client, reenrollment_world["good"], paid=False)

    before = notification_scheduler.run_scheduled(db_session, today=date(2026, 11, 30))
    after = notification_scheduler.run_scheduled(db_session, today=date(2026, 12, 21))

    assert before["window_opened"] == 0 and after["window_opened"] == 0
    assert all_student_notifications(db_session) == []
    assert db_session.query(NotificationMarker).count() == 0


def test_a_window_updated_so_that_it_is_already_open_notifies_on_the_next_run(client, db_session, reenrollment_world):
    _student_token(client, reenrollment_world["good"], paid=False)
    window = _window(db_session)
    window.starts_on, window.ends_on = date(2026, 12, 25), date(2026, 12, 30)
    db_session.commit()
    assert notification_scheduler.run_scheduled(db_session, today=date(2026, 12, 10))["window_opened"] == 0

    updated = client.put(f"/api/admin/reenrollment/windows/{window.id}",
                         json={"starts_on": "2026-12-05", "ends_on": "2026-12-30"})
    assert updated.status_code == 200
    first = notification_scheduler.run_scheduled(db_session, today=date(2026, 12, 10))
    again = notification_scheduler.run_scheduled(db_session, today=date(2026, 12, 10))

    assert (first["window_opened"], again["window_opened"]) == (1, 0)
    assert _kinds(student_notifications(db_session, reenrollment_world["good"])) == ["reenrollment_window_opened"]


def test_the_window_notice_queues_a_push_for_students_with_a_subscription(client, db_session, reenrollment_world, monkeypatch):
    monkeypatch.setattr(settings, "VAPID_PUBLIC_KEY", "BPublicVapidKey", raising=False)
    monkeypatch.setattr(settings, "VAPID_PRIVATE_KEY", "privateVapidKey", raising=False)
    monkeypatch.setattr(settings, "VAPID_SUBJECT", "mailto:soporte@upds.example", raising=False)
    subscribed = _student_token(client, reenrollment_world["good"], paid=False)
    _student_token(client, reenrollment_world["other"], paid=False)
    assert client.post(f"{STUDENT_PUSH}/subscriptions", json=subscription_body(), headers=_as(subscribed)).status_code == 204

    notification_scheduler.run_scheduled(db_session, today=date(2026, 12, 10))

    [row] = outbox(db_session)
    [notice] = student_notifications(db_session, reenrollment_world["good"])
    assert (row.student_notification_id, row.notification_id, row.status) == (notice.id, None, "pending")


# ── S4 · re-enrollment reminders ─────────────────────────────────────────────

def test_students_without_a_request_get_the_reminder_three_days_before_and_on_the_last_day(
    client, db_session, reenrollment_world,
):
    world = reenrollment_world
    _send(client, world, "good")  # sent a request: no reminder
    _student_token(client, world["other"], paid=False)
    no_request = _load(db_session, "SCH-C", HISTORY)
    make_account(db_session, no_request)
    db_session.commit()
    notification_scheduler.run_scheduled(db_session, today=date(2026, 12, 10))  # the opened notice only

    early = notification_scheduler.run_scheduled(db_session, today=ENDS - timedelta(days=4))
    three = notification_scheduler.run_scheduled(db_session, today=ENDS - timedelta(days=3))
    repeat = notification_scheduler.run_scheduled(db_session, today=ENDS - timedelta(days=3))
    middle = notification_scheduler.run_scheduled(db_session, today=ENDS - timedelta(days=2))
    last = notification_scheduler.run_scheduled(db_session, today=ENDS)
    last_again = notification_scheduler.run_scheduled(db_session, today=ENDS)

    assert early["window_reminders"] == 0
    assert (three["window_reminders"], repeat["window_reminders"]) == (2, 0)
    assert middle["window_reminders"] == 0
    assert (last["window_reminders"], last_again["window_reminders"]) == (2, 0)
    assert _kinds(student_notifications(db_session, world["good"])) == [
        "reenrollment_request_sent", "reenrollment_window_opened"]
    reminders = student_notifications(db_session, world["other"])
    assert _kinds(reminders) == ["reenrollment_window_opened", "reenrollment_reminder_3d", "reenrollment_reminder_last"]
    assert reminders[1].title == "La rematrícula cierra en 3 días"
    assert reminders[1].message == "La rematrícula de I/2027 cierra el 20/12/2026 y todavía no elegiste tu grupo y tus materias."
    assert reminders[2].title == "Hoy es el último día de rematrícula"
    assert reminders[2].message == "La rematrícula de I/2027 cierra hoy y todavía no elegiste tu grupo y tus materias."
    assert {n.url for n in reminders} == {"/estudiante/rematricula"}
    assert _kinds(student_notifications(db_session, no_request)).count("reenrollment_reminder_3d") == 1
    markers = {(m.kind, m.subject_id) for m in db_session.query(NotificationMarker).all()}
    assert markers == {("window_opened", _window(db_session).id), ("window_reminder_3d", _window(db_session).id),
                       ("window_reminder_last", _window(db_session).id)}


def test_an_annulled_request_counts_as_not_sent_for_the_reminder(client, db_session, reenrollment_world):
    _request_id, token = _send(client, reenrollment_world, "good", paid=False)  # only an unpaid choice is cancelled
    cancelled = client.post("/api/student-portal/reenrollment/request/cancel", headers=_as(token))
    assert cancelled.status_code == 200, cancelled.text

    notification_scheduler.run_scheduled(db_session, today=ENDS)

    assert "reenrollment_reminder_last" in _kinds(student_notifications(db_session, reenrollment_world["good"]))


def test_a_restart_on_the_same_day_never_repeats_a_reminder(client, db_session, reenrollment_world):
    _student_token(client, reenrollment_world["other"], paid=False)
    assert notification_scheduler.run_scheduled(db_session, today=ENDS)["window_reminders"] == 1
    db_session.expire_all()  # a new process starts with a new session and finds the stored markers

    assert notification_scheduler.run_scheduled(db_session, today=ENDS)["window_reminders"] == 0
    assert _kinds(student_notifications(db_session, reenrollment_world["other"])).count("reenrollment_reminder_last") == 1


def test_a_window_opening_on_its_last_day_sends_the_opened_notice_and_the_last_day_reminder(client, db_session, reenrollment_world):
    _student_token(client, reenrollment_world["other"], paid=False)
    window = _window(db_session)
    window.starts_on = window.ends_on = ENDS
    db_session.commit()

    result = notification_scheduler.run_scheduled(db_session, today=ENDS)

    assert (result["window_opened"], result["window_reminders"]) == (1, 1)
    assert _kinds(student_notifications(db_session, reenrollment_world["other"])) == [
        "reenrollment_window_opened", "reenrollment_reminder_last"]


def test_a_window_opening_three_days_before_its_end_also_sends_the_3_day_reminder(client, db_session, reenrollment_world):
    _student_token(client, reenrollment_world["other"], paid=False)
    window = _window(db_session)
    window.starts_on = ENDS - timedelta(days=3)
    db_session.commit()

    result = notification_scheduler.run_scheduled(db_session, today=ENDS - timedelta(days=3))

    assert (result["window_opened"], result["window_reminders"]) == (1, 1)
    assert _kinds(student_notifications(db_session, reenrollment_world["other"])) == [
        "reenrollment_window_opened", "reenrollment_reminder_3d"]


# ── S4 · intensive reminders ─────────────────────────────────────────────────

def test_intensive_reminders_go_to_the_students_the_portal_offers_the_course_to(
    client, db_session, intensive_world, intensive_today,
):
    world = intensive_world
    course = _course(client)
    tokens = {key: _student_token(client, world[key], paid=False) for key in ("failing", "failing2", "retired", "recovered")}
    _enroll(client, tokens["failing"], course)  # already enrolled: not offered, no reminder
    offered = {c["id"] for c in client.get(PORTAL, headers=_as(tokens["failing2"])).json()["courses"]}
    assert course["id"] in offered
    assert course["id"] not in {c["id"] for c in client.get(PORTAL, headers=_as(tokens["recovered"])).json()["courses"]}
    ends = date.fromisoformat(course["enrollment_ends_on"])

    early = notification_scheduler.run_scheduled(db_session, today=ends - timedelta(days=4))
    three = notification_scheduler.run_scheduled(db_session, today=ends - timedelta(days=3))
    repeat = notification_scheduler.run_scheduled(db_session, today=ends - timedelta(days=3))
    last = notification_scheduler.run_scheduled(db_session, today=ends)
    last_again = notification_scheduler.run_scheduled(db_session, today=ends)

    assert early["intensive_reminders"] == 0
    assert (three["intensive_reminders"], repeat["intensive_reminders"]) == (1, 0)  # only failing2 is offered it
    assert (last["intensive_reminders"], last_again["intensive_reminders"]) == (1, 0)
    mine = [n for n in student_notifications(db_session, world["failing2"]) if n.notification_type.startswith("intensive")]
    assert _kinds(mine) == ["intensive_reminder_3d", "intensive_reminder_last"]
    assert (mine[0].title, mine[0].url) == ("La inscripción al curso intensivo cierra en 3 días", "/estudiante/intensivos")
    assert mine[0].message == "Inscríbete en el curso intensivo de Inglés Técnico I (LIN 0130) hasta el 20/12/2026."
    assert mine[1].title == "Hoy es el último día para inscribirte al curso intensivo"
    assert mine[1].message == "Hoy cierra la inscripción al curso intensivo de Inglés Técnico I (LIN 0130)."
    for key in ("failing", "retired", "recovered"):
        assert [n for n in student_notifications(db_session, world[key]) if n.notification_type.startswith("intensive")] == []
    markers = {(m.kind, m.subject_id) for m in db_session.query(NotificationMarker).all()
               if m.kind.startswith("intensive")}
    assert markers == {("intensive_reminder_3d", course["id"]), ("intensive_reminder_last", course["id"])}


@pytest.mark.parametrize("decision", ["confirm", "not_open"])
def test_a_closed_or_cancelled_course_gets_no_intensive_reminder(client, db_session, intensive_world, intensive_today, decision):
    course = _course(client)
    _student_token(client, intensive_world["failing"], paid=False)
    _close(client, course, decision)

    result = notification_scheduler.run_scheduled(db_session, today=date.fromisoformat(course["enrollment_ends_on"]))

    assert result["intensive_reminders"] == 0
    assert [n for n in all_student_notifications(db_session) if n.notification_type.startswith("intensive")] == []


def test_a_failure_with_the_lapsed_documents_never_stops_the_notices(client, db_session, reenrollment_world, monkeypatch, caplog):
    world = reenrollment_world
    _student_token(client, world["good"], paid=False)
    db_session.commit()

    def fail(*_args, **_kwargs):
        raise RuntimeError("broken")

    monkeypatch.setattr(notification_scheduler.student_documents, "lapse_candidates", fail)
    counts = notification_scheduler.run_scheduled(db_session, today=date(2026, 12, 10))
    assert counts["window_opened"] == 1
    assert counts["lapsed_documents"] == 0
    assert "lapsed documents" in caplog.text
