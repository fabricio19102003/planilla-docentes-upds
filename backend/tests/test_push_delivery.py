"""Push delivery: the outbox worker sends best-effort on top of the stored notifications (push-notifications S5, S7, S8)."""
from __future__ import annotations

import json
import logging
from datetime import datetime, timedelta
from types import SimpleNamespace

import pytest
from pywebpush import WebPushException

from app.config import settings
from app.models.notification import Notification
from app.models.push_notifications import PushOutbox, PushSubscription
from app.services import push_delivery, push_notifications
from app.workers import notifications_runner
from tests.notification_support import (
    ENDPOINT, KEYS, STUDENT_PUSH, TEACHER_PUSH, account_of, bearer, make_teacher, outbox, subscription_body,
    subscriptions,
)
from tests.test_reenrollment_api import _student_token
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as

NOW = datetime(2026, 12, 10, 15, 0, 0)
PT = {"Accept-Language": "pt-BR"}


class FakeWebPush:
    """Stands in for ``pywebpush.webpush``: records every call and answers from a script."""

    def __init__(self):
        self.calls: list[dict] = []
        self.script: list[object] = []

    def __call__(self, subscription_info, data=None, vapid_private_key=None, vapid_claims=None, ttl=0, **kwargs):
        self.calls.append({"subscription_info": subscription_info, "data": json.loads(data), "ttl": ttl,
                           "vapid_private_key": vapid_private_key, "vapid_claims": vapid_claims, **kwargs})
        outcome = self.script.pop(0) if self.script else SimpleNamespace(status_code=201)
        if isinstance(outcome, Exception):
            raise outcome
        return outcome


def _gone(status: int) -> WebPushException:
    return WebPushException(f"Push failed: {status}", response=SimpleNamespace(status_code=status))


@pytest.fixture(autouse=True)
def frozen_clock(monkeypatch):
    """The outbox rows are staged at ``NOW``, the moment the tests ask the worker about."""
    monkeypatch.setattr(push_notifications, "utcnow", lambda: NOW)


@pytest.fixture
def vapid(monkeypatch):
    monkeypatch.setattr(settings, "VAPID_PUBLIC_KEY", "BPublicVapidKey", raising=False)
    monkeypatch.setattr(settings, "VAPID_PRIVATE_KEY", "privateVapidKey", raising=False)
    monkeypatch.setattr(settings, "VAPID_SUBJECT", "mailto:soporte@upds.example", raising=False)


@pytest.fixture
def fake(monkeypatch):
    transport = FakeWebPush()
    monkeypatch.setattr(push_delivery, "webpush", transport)
    return transport


@pytest.fixture
def teacher(client, db_session):
    user = make_teacher(db_session)
    assert client.post(f"{TEACHER_PUSH}/subscriptions", json=subscription_body(), headers=bearer(user)).status_code == 204
    return user


def _notify(db_session, teacher, title="Facturación Mayo 2026 publicada", created_at=None):
    notification = push_notifications.notify_teacher(
        db_session, teacher.teacher_ci, title=title, message="El monto a facturar es Bs 560.00",
        notification_type="billing_published", url="/portal/planilla")
    if created_at is not None:
        for row in outbox(db_session):
            row.created_at = created_at
    db_session.commit()
    return notification


# ── The stored notification fans out to the subscriptions as outbox rows ─────

def test_a_notification_queues_one_outbox_row_per_subscription_of_the_recipient(client, db_session, teacher, vapid):
    client.post(f"{TEACHER_PUSH}/subscriptions", json=subscription_body("https://push.example.test/phone"),
                headers=bearer(teacher))
    other = make_teacher(db_session, "NT-DOC-2")
    client.post(f"{TEACHER_PUSH}/subscriptions", json=subscription_body("https://push.example.test/other"),
                headers=bearer(other))

    notification = _notify(db_session, teacher)

    rows = outbox(db_session)
    assert len(rows) == 2
    assert {row.subscription_id for row in rows} == {
        sub.id for sub in subscriptions(db_session) if sub.user_id == teacher.id}
    assert {(row.notification_id, row.student_notification_id, row.status, row.attempts) for row in rows} == {
        (notification.id, None, "pending", 0)}


# ── Sending ──────────────────────────────────────────────────────────────────

def test_the_worker_sends_the_payload_once_and_never_twice(client, db_session, teacher, vapid, fake):
    notification = _notify(db_session, teacher)

    first = push_delivery.process_outbox(db_session, now=NOW)
    second = push_delivery.process_outbox(db_session, now=NOW + timedelta(hours=1))

    assert (first.sent, first.retried, first.failed, first.removed) == (1, 0, 0, 0)
    assert (second.sent, second.retried) == (0, 0)
    [call] = fake.calls
    assert call["subscription_info"] == {"endpoint": ENDPOINT, "keys": {"p256dh": KEYS["p256dh"], "auth": KEYS["auth"]}}
    assert call["vapid_private_key"] == "privateVapidKey"
    assert call["vapid_claims"] == {"sub": "mailto:soporte@upds.example"}
    assert call["ttl"] == 86400
    assert call["data"] == {
        "title": "Facturación Mayo 2026 publicada", "body": "El monto a facturar es Bs 560.00",
        "url": "/portal/planilla", "tag": f"sipad-teacher-{notification.id}", "notification_id": notification.id,
        "audience": "teacher",
    }
    assert len(json.dumps(call["data"]).encode()) <= 3072
    [row] = outbox(db_session)
    assert (row.status, row.attempts, row.sent_at, row.last_error) == ("sent", 1, NOW, None)


def test_the_payload_stays_under_three_kilobytes_for_a_long_message(client, db_session, teacher, vapid, fake):
    push_notifications.notify_teacher(
        db_session, teacher.teacher_ci, title="T" * 300, message="M" * 6000, notification_type="chat_message",
        url="/portal/chat")
    db_session.commit()

    push_delivery.process_outbox(db_session, now=NOW)

    [call] = fake.calls
    assert len(json.dumps(call["data"], ensure_ascii=False).encode()) <= 3072
    assert call["data"]["url"] == "/portal/chat"


def test_a_student_payload_follows_the_language_of_the_subscription(client, db_session, vapid, fake):
    student = _load(db_session, "PUSH-D1", [("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026)])
    token = _student_token(client, student, paid=False)
    assert client.post(f"{STUDENT_PUSH}/subscriptions", json=subscription_body(),
                       headers={**_as(token), **PT}).status_code == 204
    notification = push_notifications.notify_student(
        db_session, student.id, title="Tu rematrícula fue realizada",
        message="Registro realizó tu rematrícula de I/2027. Ya puedes descargar tu comprobante.",
        notification_type="reenrollment_completed", url="/estudiante/rematricula")
    db_session.commit()

    push_delivery.process_outbox(db_session, now=NOW)

    [call] = fake.calls
    assert call["data"] == {
        "title": "Sua rematrícula foi realizada",
        "body": "O Registro realizou sua rematrícula de I/2027. Agora você já pode baixar seu comprovante.",
        "url": "/estudiante/rematricula", "tag": f"sipad-student-{notification.id}",
        "notification_id": notification.id, "audience": "student",
    }
    assert account_of(db_session, student).id == notification.student_account_id


@pytest.mark.parametrize("status", [404, 410])
def test_an_expired_endpoint_deletes_the_subscription_and_keeps_the_notification(
    client, db_session, teacher, vapid, fake, status,
):
    notification = _notify(db_session, teacher)
    fake.script = [_gone(status)]

    result = push_delivery.process_outbox(db_session, now=NOW)

    assert (result.sent, result.retried, result.failed, result.removed) == (0, 0, 0, 1)
    assert subscriptions(db_session) == []
    assert outbox(db_session) == []
    assert db_session.get(Notification, notification.id) is not None
    assert len(fake.calls) == 1


def test_a_gone_endpoint_deletes_the_teacher_and_the_student_rows_that_share_it(client, db_session, teacher, vapid, fake):
    student = _load(db_session, "PUSH-D2", [("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026)])
    token = _student_token(client, student, paid=False)
    assert client.post(f"{STUDENT_PUSH}/subscriptions", json=subscription_body(), headers=_as(token)).status_code == 204
    push_notifications.notify_student(
        db_session, student.id, title="Aviso", message="Hola", notification_type="x", url=None)
    notification = _notify(db_session, teacher)
    assert len(outbox(db_session)) == 2
    fake.script = [_gone(410)]

    result = push_delivery.process_outbox(db_session, now=NOW)

    assert (result.sent, result.removed) == (0, 2)
    assert (subscriptions(db_session), outbox(db_session)) == ([], [])
    assert db_session.get(Notification, notification.id) is not None
    assert len(fake.calls) == 1


def test_an_expired_endpoint_drops_the_other_pending_rows_of_that_subscription(client, db_session, teacher, vapid, fake):
    _notify(db_session, teacher, "Primero")
    _notify(db_session, teacher, "Segundo")
    fake.script = [_gone(410)]

    push_delivery.process_outbox(db_session, now=NOW)

    assert (subscriptions(db_session), outbox(db_session)) == ([], [])
    assert len(fake.calls) == 1
    assert db_session.query(Notification).count() == 2


def test_other_errors_retry_with_backoff_and_a_success_never_sends_twice(client, db_session, teacher, vapid, fake):
    _notify(db_session, teacher)
    fake.script = [_gone(500), ConnectionError("network down")]

    first = push_delivery.process_outbox(db_session, now=NOW)
    [row] = outbox(db_session)
    assert (first.sent, first.retried, first.failed) == (0, 1, 0)
    assert (row.status, row.attempts, row.next_attempt_at) == ("pending", 1, NOW + timedelta(seconds=60))
    assert "500" in row.last_error

    early = push_delivery.process_outbox(db_session, now=NOW + timedelta(seconds=59))
    assert (early.sent, early.retried) == (0, 0) and len(fake.calls) == 1

    second = push_delivery.process_outbox(db_session, now=NOW + timedelta(seconds=60))
    [row] = outbox(db_session)
    assert (second.retried, row.attempts, row.next_attempt_at) == (1, 2, NOW + timedelta(seconds=60 + 120))
    assert "network down" in row.last_error

    third = push_delivery.process_outbox(db_session, now=NOW + timedelta(seconds=180))
    [row] = outbox(db_session)
    assert (third.sent, row.status, row.attempts, row.last_error) == (1, "sent", 3, None)
    push_delivery.process_outbox(db_session, now=NOW + timedelta(days=1))
    assert len(fake.calls) == 3
    assert len(subscriptions(db_session)) == 1


def test_the_backoff_is_capped_and_the_row_fails_after_the_last_attempt(client, db_session, teacher, vapid, fake):
    _notify(db_session, teacher)
    fake.script = [_gone(500)] * push_delivery.MAX_ATTEMPTS
    moment = NOW
    for attempt in range(1, push_delivery.MAX_ATTEMPTS + 1):
        result = push_delivery.process_outbox(db_session, now=moment)
        [row] = outbox(db_session)
        if attempt < push_delivery.MAX_ATTEMPTS:
            assert (result.retried, row.status, row.attempts) == (1, "pending", attempt)
            assert row.next_attempt_at - moment <= timedelta(hours=1)
            moment = row.next_attempt_at
    assert (result.failed, row.status, row.attempts) == (1, "failed", push_delivery.MAX_ATTEMPTS)

    push_delivery.process_outbox(db_session, now=moment + timedelta(days=1))

    assert len(fake.calls) == push_delivery.MAX_ATTEMPTS
    assert len(subscriptions(db_session)) == 1  # a failing push never removes the subscription
    assert db_session.query(Notification).count() == 1


def test_an_old_row_expires_instead_of_pushing_stale_news(client, db_session, teacher, vapid, fake):
    _notify(db_session, teacher, created_at=NOW - timedelta(hours=25))

    result = push_delivery.process_outbox(db_session, now=NOW)

    assert fake.calls == []
    assert (result.sent, result.expired) == (0, 1)
    assert [row.status for row in outbox(db_session)] == ["expired"]


def test_a_row_whose_notification_was_deleted_is_dropped(client, db_session, teacher, vapid, fake):
    notification = _notify(db_session, teacher)
    db_session.query(Notification).filter(Notification.id == notification.id).delete()
    db_session.commit()

    result = push_delivery.process_outbox(db_session, now=NOW)

    assert fake.calls == []
    assert (result.sent, result.removed) == (0, 0)
    assert outbox(db_session) == []


def test_a_subscription_that_changes_hands_loses_the_pushes_written_for_the_previous_owner(
    client, db_session, teacher, vapid, fake,
):
    _notify(db_session, teacher)
    other = make_teacher(db_session, "NT-DOC-2")

    taken = client.post(f"{TEACHER_PUSH}/subscriptions", json=subscription_body(), headers=bearer(other))

    assert taken.status_code == 204
    assert outbox(db_session) == []
    push_delivery.process_outbox(db_session, now=NOW)
    assert fake.calls == []


def test_unsubscribing_drops_the_pending_rows_of_that_subscription(client, db_session, teacher, vapid, fake):
    _notify(db_session, teacher)
    assert len(outbox(db_session)) == 1

    deleted = client.request("DELETE", f"{TEACHER_PUSH}/subscriptions", json={"endpoint": ENDPOINT},
                             headers=bearer(teacher))

    assert deleted.status_code == 204
    assert outbox(db_session) == []
    push_delivery.process_outbox(db_session, now=NOW)
    assert fake.calls == []


# ── Missing VAPID settings ───────────────────────────────────────────────────

def test_without_vapid_the_notification_is_stored_but_nothing_is_queued_or_sent(client, db_session, teacher, fake):
    notification = _notify(db_session, teacher)

    result = push_delivery.process_outbox(db_session, now=NOW)

    assert db_session.get(Notification, notification.id).title == "Facturación Mayo 2026 publicada"
    assert outbox(db_session) == []
    assert (result.sent, result.retried, result.failed) == (0, 0, 0)
    assert fake.calls == []
    assert push_notifications.push_enabled() is False


def test_removing_vapid_later_stops_the_worker_and_keeps_the_queue(client, db_session, teacher, vapid, fake, monkeypatch):
    _notify(db_session, teacher)
    monkeypatch.setattr(settings, "VAPID_PRIVATE_KEY", None, raising=False)

    result = push_delivery.process_outbox(db_session, now=NOW)

    assert (result.sent, result.retried, result.failed) == (0, 0, 0)
    assert fake.calls == []
    assert [(row.status, row.attempts) for row in outbox(db_session)] == [("pending", 0)]


@pytest.mark.parametrize("subject", [None, "", "soporte@upds.example"])
def test_the_subject_must_be_a_mailto_or_https_url(monkeypatch, subject):
    monkeypatch.setattr(settings, "VAPID_PUBLIC_KEY", "BPublicVapidKey", raising=False)
    monkeypatch.setattr(settings, "VAPID_PRIVATE_KEY", "privateVapidKey", raising=False)
    monkeypatch.setattr(settings, "VAPID_SUBJECT", subject, raising=False)

    assert push_notifications.push_enabled() is False


# ── Worker process ───────────────────────────────────────────────────────────

class _Borrowed:
    """The test session handed to the worker loop, which closes the session it opens every cycle."""

    def __init__(self, db):
        self._db = db

    def __getattr__(self, name):
        return getattr(self._db, name)

    def close(self):
        return None


def test_the_worker_logs_once_that_push_is_disabled_and_keeps_running(db_session, caplog, monkeypatch):
    monkeypatch.setattr(settings, "VAPID_PUBLIC_KEY", None, raising=False)
    monkeypatch.setattr(settings, "VAPID_PRIVATE_KEY", None, raising=False)
    monkeypatch.setattr(settings, "VAPID_SUBJECT", None, raising=False)
    sleeps: list[float] = []
    # Alembic's fileConfig (run by the migration tests) disables loggers that already exist; this test is about the log.
    monkeypatch.setattr(notifications_runner.logger, "disabled", False)

    with caplog.at_level(logging.INFO):
        notifications_runner.run(sessions=lambda: _Borrowed(db_session), sleep=sleeps.append, max_cycles=3)

    disabled = [r for r in caplog.records if "VAPID" in r.getMessage()]
    assert len(disabled) == 1 and disabled[0].levelno == logging.WARNING
    assert len(sleeps) == 3


def test_a_worker_cycle_runs_the_scheduler_and_then_the_outbox(client, db_session, teacher, vapid, fake, monkeypatch):
    _notify(db_session, teacher)
    ran: list[object] = []
    monkeypatch.setattr(notifications_runner.notification_scheduler, "run_scheduled",
                        lambda db, today=None: ran.append(today) or {})

    notifications_runner.run_cycle(db_session, now=NOW)

    assert len(ran) == 1
    assert [row.status for row in outbox(db_session)] == ["sent"]
    assert db_session.query(PushSubscription).count() == 1
    assert isinstance(outbox(db_session)[0], PushOutbox)
