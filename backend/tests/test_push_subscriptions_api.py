"""Web Push subscriptions and the in-app history for both portals (push-notifications S5-S7, API contract)."""
from __future__ import annotations

import pytest

from app.config import settings
from app.models.push_notifications import PushSubscription, StudentNotification
from app.services import push_notifications
from tests.notification_support import (
    ENDPOINT, KEYS, STUDENT_PUSH, TEACHER_PUSH, account_of, bearer, make_teacher, subscription_body,
    subscriptions, teacher_notifications,
)
from tests.test_reenrollment_api import _student_token
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as

STUDENT_API = "/api/student-portal"
TEACHER_API = "/api/portal"
PT = {"Accept-Language": "pt-BR"}


@pytest.fixture
def teacher(db_session):
    return make_teacher(db_session)


@pytest.fixture
def student(client, db_session):
    row = _load(db_session, "PUSH-1", [("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026)])
    return row, _student_token(client, row, paid=False)


@pytest.fixture
def vapid(monkeypatch):
    monkeypatch.setattr(settings, "VAPID_PUBLIC_KEY", "BPublicVapidKey", raising=False)
    monkeypatch.setattr(settings, "VAPID_PRIVATE_KEY", "privateVapidKey", raising=False)
    monkeypatch.setattr(settings, "VAPID_SUBJECT", "mailto:soporte@upds.example", raising=False)


# ── Public key ───────────────────────────────────────────────────────────────

def test_the_public_key_is_null_until_vapid_is_configured(client, teacher, student):
    _row, token = student
    teacher_response = client.get(f"{TEACHER_PUSH}/public-key", headers=bearer(teacher))
    student_response = client.get(f"{STUDENT_PUSH}/public-key", headers=_as(token))

    assert (teacher_response.status_code, teacher_response.json()) == (200, {"public_key": None})
    assert (student_response.status_code, student_response.json()) == (200, {"public_key": None})


def test_the_public_key_is_served_when_vapid_is_configured(client, teacher, student, vapid):
    _row, token = student

    assert client.get(f"{TEACHER_PUSH}/public-key", headers=bearer(teacher)).json() == {"public_key": "BPublicVapidKey"}
    assert client.get(f"{STUDENT_PUSH}/public-key", headers=_as(token)).json() == {"public_key": "BPublicVapidKey"}


def test_the_private_key_alone_never_enables_the_public_key(client, teacher, monkeypatch):
    monkeypatch.setattr(settings, "VAPID_PUBLIC_KEY", "BPublicVapidKey", raising=False)
    monkeypatch.setattr(settings, "VAPID_PRIVATE_KEY", None, raising=False)
    monkeypatch.setattr(settings, "VAPID_SUBJECT", "mailto:soporte@upds.example", raising=False)

    assert client.get(f"{TEACHER_PUSH}/public-key", headers=bearer(teacher)).json() == {"public_key": None}


# ── Subscriptions per audience ───────────────────────────────────────────────

def test_a_teacher_subscribes_and_resubscribing_the_endpoint_updates_the_keys(client, db_session, teacher):
    first = client.post(f"{TEACHER_PUSH}/subscriptions", json=subscription_body(), headers=bearer(teacher))
    second = client.post(f"{TEACHER_PUSH}/subscriptions", json=subscription_body(auth="rotated"), headers=bearer(teacher))

    assert (first.status_code, first.content) == (204, b"")
    assert (second.status_code, second.content) == (204, b"")
    [row] = subscriptions(db_session)
    assert (row.audience, row.user_id, row.student_account_id) == ("teacher", teacher.id, None)
    assert (row.endpoint, row.p256dh, row.auth) == (ENDPOINT, KEYS["p256dh"], "rotated")


def test_a_student_subscribes_with_the_language_of_the_request(client, db_session, student):
    row, token = student
    account = account_of(db_session, row)

    spanish = client.post(f"{STUDENT_PUSH}/subscriptions", json=subscription_body(), headers=_as(token))
    assert (spanish.status_code, spanish.content) == (204, b"")
    [stored] = subscriptions(db_session)
    assert (stored.audience, stored.student_account_id, stored.user_id, stored.language) == ("student", account.id, None, "es")

    portuguese = client.post(
        f"{STUDENT_PUSH}/subscriptions", json=subscription_body(), headers={**_as(token), **PT})
    assert portuguese.status_code == 204
    [stored] = subscriptions(db_session)
    assert stored.language == "pt-BR"


def test_a_browser_holds_one_teacher_and_one_student_subscription_at_the_same_time(
    client, db_session, teacher, student,
):
    _row, token = student
    assert client.post(f"{TEACHER_PUSH}/subscriptions", json=subscription_body(), headers=bearer(teacher)).status_code == 204
    assert client.post(f"{STUDENT_PUSH}/subscriptions", json=subscription_body(), headers=_as(token)).status_code == 204

    assert sorted((row.audience, row.endpoint) for row in subscriptions(db_session)) == [
        ("student", ENDPOINT), ("teacher", ENDPOINT)]


def test_a_student_session_on_the_same_browser_never_reassigns_or_deletes_the_teacher_row(
    client, db_session, teacher, student,
):
    row, token = student
    client.post(f"{TEACHER_PUSH}/subscriptions", json=subscription_body(), headers=bearer(teacher))
    teacher_row = subscriptions(db_session)[0]
    client.post(f"{STUDENT_PUSH}/subscriptions", json=subscription_body(auth="student-auth"), headers=_as(token))
    client.post(f"{STUDENT_PUSH}/subscriptions", json=subscription_body(auth="student-auth-2"), headers=_as(token))

    assert sorted((r.audience, r.user_id, r.student_account_id, r.auth) for r in subscriptions(db_session)) == [
        ("student", None, account_of(db_session, row).id, "student-auth-2"),
        ("teacher", teacher.id, None, teacher_row.auth),
    ]

    gone = client.request("DELETE", f"{STUDENT_PUSH}/subscriptions", json={"endpoint": ENDPOINT}, headers=_as(token))

    assert gone.status_code == 204
    [kept] = subscriptions(db_session)
    assert (kept.id, kept.audience, kept.user_id, kept.auth) == (teacher_row.id, "teacher", teacher.id, teacher_row.auth)


def test_another_teacher_on_the_same_device_takes_over_the_endpoint(client, db_session, teacher):
    other = make_teacher(db_session, "NT-DOC-2")
    client.post(f"{TEACHER_PUSH}/subscriptions", json=subscription_body(), headers=bearer(teacher))

    response = client.post(f"{TEACHER_PUSH}/subscriptions", json=subscription_body(), headers=bearer(other))

    assert response.status_code == 204
    [row] = subscriptions(db_session)
    assert row.user_id == other.id


@pytest.mark.parametrize("body", [
    {"endpoint": "", "keys": KEYS},
    {"endpoint": "http://push.example.test/insecure", "keys": KEYS},
    {"endpoint": ENDPOINT},
    {"endpoint": ENDPOINT, "keys": {"p256dh": KEYS["p256dh"]}},
    {"endpoint": ENDPOINT, "keys": {"p256dh": "", "auth": "x"}},
    {"endpoint": "https://push.example.test/" + "a" * 1100, "keys": KEYS},
])
def test_an_invalid_subscription_is_refused_and_stores_nothing(client, db_session, teacher, body):
    response = client.post(f"{TEACHER_PUSH}/subscriptions", json=body, headers=bearer(teacher))

    assert response.status_code == 422
    assert subscriptions(db_session) == []


def test_unsubscribing_deletes_only_the_callers_subscription_of_that_audience(client, db_session, teacher, student):
    _row, token = student
    other = make_teacher(db_session, "NT-DOC-2")
    client.post(f"{TEACHER_PUSH}/subscriptions", json=subscription_body(), headers=bearer(teacher))
    client.post(f"{STUDENT_PUSH}/subscriptions", json=subscription_body(), headers=_as(token))
    client.post(f"{TEACHER_PUSH}/subscriptions", json=subscription_body("https://push.example.test/send/other"),
                headers=bearer(other))

    deleted = client.request("DELETE", f"{TEACHER_PUSH}/subscriptions", json={"endpoint": ENDPOINT},
                             headers=bearer(teacher))

    assert (deleted.status_code, deleted.content) == (204, b"")
    assert sorted((row.audience, row.endpoint) for row in subscriptions(db_session)) == [
        ("student", ENDPOINT), ("teacher", "https://push.example.test/send/other")]


def test_unsubscribing_an_unknown_endpoint_or_one_of_someone_else_changes_nothing(client, db_session, teacher):
    other = make_teacher(db_session, "NT-DOC-2")
    client.post(f"{TEACHER_PUSH}/subscriptions", json=subscription_body(), headers=bearer(other))

    unknown = client.request("DELETE", f"{TEACHER_PUSH}/subscriptions",
                             json={"endpoint": "https://push.example.test/send/none"}, headers=bearer(teacher))
    foreign = client.request("DELETE", f"{TEACHER_PUSH}/subscriptions", json={"endpoint": ENDPOINT},
                             headers=bearer(teacher))

    assert (unknown.status_code, foreign.status_code) == (204, 204)
    [row] = subscriptions(db_session)
    assert row.user_id == other.id


def test_a_student_unsubscribes(client, db_session, student):
    _row, token = student
    client.post(f"{STUDENT_PUSH}/subscriptions", json=subscription_body(), headers=_as(token))

    response = client.request("DELETE", f"{STUDENT_PUSH}/subscriptions", json={"endpoint": ENDPOINT},
                              headers=_as(token))

    assert (response.status_code, response.content) == (204, b"")
    assert subscriptions(db_session) == []


# ── Audiences never mix ──────────────────────────────────────────────────────

def test_the_teacher_endpoints_refuse_students_admins_and_anonymous_calls(client, db_session, student):
    _row, token = student
    calls = [
        ("GET", f"{TEACHER_PUSH}/public-key", None),
        ("POST", f"{TEACHER_PUSH}/subscriptions", subscription_body()),
        ("DELETE", f"{TEACHER_PUSH}/subscriptions", {"endpoint": ENDPOINT}),
    ]
    for method, path, body in calls:
        assert client.request(method, path, json=body, headers=_as(token)).status_code == 401
        assert client.request(method, path, json=body).status_code == 403  # the fixture's admin token
        anonymous = client.request(method, path, json=body, headers={"Authorization": ""})
        assert anonymous.status_code == 401
    assert subscriptions(db_session) == []


def test_the_student_endpoints_refuse_teachers_admins_and_anonymous_calls(client, db_session, teacher):
    calls = [
        ("GET", f"{STUDENT_PUSH}/public-key", None),
        ("POST", f"{STUDENT_PUSH}/subscriptions", subscription_body()),
        ("DELETE", f"{STUDENT_PUSH}/subscriptions", {"endpoint": ENDPOINT}),
        ("GET", f"{STUDENT_API}/notifications", None),
        ("GET", f"{STUDENT_API}/notifications/unread-count", None),
        ("POST", f"{STUDENT_API}/notifications/1/read", None),
        ("POST", f"{STUDENT_API}/notifications/read-all", None),
    ]
    for method, path, body in calls:
        assert client.request(method, path, json=body, headers=bearer(teacher)).status_code == 401
        assert client.request(method, path, json=body).status_code == 401  # the fixture's staff token
        assert client.request(method, path, json=body, headers={"Authorization": ""}).status_code == 401
    assert subscriptions(db_session) == []


# ── Student history ──────────────────────────────────────────────────────────

def _notify(db_session, row, title="Tu rematrícula tiene una observación", **extra):
    account = account_of(db_session, row)
    values = {
        "message": "Registro observó tu solicitud de rematrícula de I/2027. Motivo: Falta un documento",
        "notification_type": "reenrollment_observed", "url": "/estudiante/rematricula", **extra,
    }
    notification = push_notifications.notify_student(db_session, row.id, title=title, **values)
    db_session.commit()
    assert notification is not None and notification.student_account_id == account.id
    return notification


def test_the_student_history_lists_only_their_own_newest_first_with_the_contract_shape(client, db_session, student):
    row, token = student
    other = _load(db_session, "PUSH-2", [("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026)])
    other_token = _student_token(client, other, paid=False)
    first = _notify(db_session, row, title="Primero")
    second = _notify(db_session, row, title="Segundo", notification_type="reenrollment_completed", url=None)
    _notify(db_session, other, title="De otra persona")

    response = client.get(f"{STUDENT_API}/notifications", headers=_as(token))

    assert response.status_code == 200
    items = response.json()
    assert [item["id"] for item in items] == [second.id, first.id]
    assert set(items[0]) == {"id", "title", "message", "notification_type", "url", "is_read", "created_at"}
    assert (items[0]["title"], items[0]["url"], items[0]["is_read"], items[0]["notification_type"]) == (
        "Segundo", None, False, "reenrollment_completed")
    assert items[1]["url"] == "/estudiante/rematricula"
    assert [item["title"] for item in client.get(f"{STUDENT_API}/notifications", headers=_as(other_token)).json()] == [
        "De otra persona"]


def test_the_student_history_honours_the_limit(client, db_session, student):
    row, token = student
    for number in range(3):
        _notify(db_session, row, title=f"Aviso {number}")

    limited = client.get(f"{STUDENT_API}/notifications", params={"limit": 2}, headers=_as(token))

    assert [item["title"] for item in limited.json()] == ["Aviso 2", "Aviso 1"]
    for refused in (0, 101, -1):
        assert client.get(f"{STUDENT_API}/notifications", params={"limit": refused}, headers=_as(token)).status_code == 422
    assert len(client.get(f"{STUDENT_API}/notifications", params={"limit": 100}, headers=_as(token)).json()) == 3
    assert len(client.get(f"{STUDENT_API}/notifications", params={"limit": 1}, headers=_as(token)).json()) == 1
    assert len(client.get(f"{STUDENT_API}/notifications", headers=_as(token)).json()) == 3


def test_the_unread_count_follows_mark_as_read_and_read_all(client, db_session, student):
    row, token = student
    other = _load(db_session, "PUSH-2", [("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026)])
    other_token = _student_token(client, other, paid=False)
    first, second = _notify(db_session, row), _notify(db_session, row)
    foreign = _notify(db_session, other)
    count = lambda who: client.get(f"{STUDENT_API}/notifications/unread-count", headers=_as(who)).json()  # noqa: E731
    assert count(token) == {"count": 2}

    read = client.post(f"{STUDENT_API}/notifications/{first.id}/read", headers=_as(token))
    assert (read.status_code, read.json()) == (200, {"success": True})
    assert count(token) == {"count": 1}

    # Somebody else's notification and an unknown id are not found and change nothing.
    for missing in (foreign.id, 99999):
        refused = client.post(f"{STUDENT_API}/notifications/{missing}/read", headers=_as(token))
        assert (refused.status_code, refused.json()["detail"]) == (404, "Notificación no encontrada")
    assert count(other_token) == {"count": 1}

    all_read = client.post(f"{STUDENT_API}/notifications/read-all", headers=_as(token))
    assert (all_read.status_code, all_read.json()) == (200, {"success": True})
    assert count(token) == {"count": 0}
    assert count(other_token) == {"count": 1}  # read-all never touches another student
    assert [item["is_read"] for item in client.get(f"{STUDENT_API}/notifications", headers=_as(token)).json()] == [
        True, True]
    db_session.expire_all()
    assert db_session.get(StudentNotification, second.id).is_read is True


def test_the_student_history_follows_the_language_of_the_portal(client, db_session, student):
    row, token = student
    _notify(db_session, row)

    portuguese = client.get(f"{STUDENT_API}/notifications", headers={**_as(token), **PT}).json()[0]

    assert portuguese["title"] == "Sua rematrícula tem uma observação"
    assert portuguese["message"] == (
        "O Registro fez uma observação na sua solicitação de rematrícula de I/2027. Motivo: Falta un documento")
    assert client.get(f"{STUDENT_API}/notifications", headers=_as(token)).json()[0]["title"] == (
        "Tu rematrícula tiene una observación")


# ── Teacher history ──────────────────────────────────────────────────────────

def test_the_teacher_history_items_carry_their_url(client, db_session, teacher):
    with_url = push_notifications.notify_teacher(
        db_session, teacher.teacher_ci, title="Nuevo mensaje de Registro", message="Hola",
        notification_type="chat_message", url="/portal/chat")
    without = push_notifications.notify_teacher(
        db_session, teacher.teacher_ci, title="Aviso", message="Sin enlace", notification_type="other", url=None)
    db_session.commit()

    response = client.get(f"{TEACHER_API}/notifications", headers=bearer(teacher))

    assert response.status_code == 200
    items = {item["id"]: item for item in response.json()}
    assert items[with_url.id]["url"] == "/portal/chat"
    assert items[without.id]["url"] is None
    assert {"id", "title", "message", "notification_type", "is_read", "reference_month", "reference_year",
            "created_at", "url"} == set(items[with_url.id])
    assert [n.id for n in teacher_notifications(db_session, teacher)] == [with_url.id, without.id]


def test_a_teacher_without_an_active_user_gets_no_notification(db_session):
    inactive = make_teacher(db_session, "NT-DOC-OFF", active=False)

    created = push_notifications.notify_teacher(
        db_session, inactive.teacher_ci, title="Aviso", message="Hola", notification_type="other", url=None)
    unknown = push_notifications.notify_teacher(
        db_session, "NO-SUCH-CI", title="Aviso", message="Hola", notification_type="other", url=None)

    assert (created, unknown) == (None, None)
    assert teacher_notifications(db_session, inactive) == []
    assert db_session.query(PushSubscription).count() == 0
