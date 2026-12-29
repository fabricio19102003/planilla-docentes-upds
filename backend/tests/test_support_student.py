"""Tickets of a student with a session (student-support H1-H3, H5-H7, H12, H13)."""
from __future__ import annotations

from datetime import datetime, timedelta

import pytest
from sqlalchemy import event

from app.config import settings
from app.models.activity_log import ActivityLog
from app.models.push_notifications import PushOutbox, StudentNotification
from app.models.support import SupportAnswer, SupportTicket
from app.services import notification_scheduler, push_notifications, student_i18n, support_closing
from tests.notification_support import account_of
from tests.support_helpers import PDF, PNG, STAFF, STUDENT, categories, session, student


@pytest.fixture(autouse=True)
def attachments(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "CHAT_ATTACHMENTS_DIR", str(tmp_path / "files"))
    return tmp_path / "files"


@pytest.fixture
def world(client, db_session):
    cats = categories(db_session)
    ana = student(db_session)
    return cats, ana, session(db_session, ana)


def _open(client, headers, category, subject="No veo mis notas", body="Ayuda", files=None):
    return client.post(f"{STUDENT}/tickets", headers=headers, files=files or [],
                       data={"category_id": category.id, "subject": subject, "body": body})


def _answer(client, ticket_id, body="Te respondo", resolve=False):
    return client.post(f"{STAFF}/tickets/{ticket_id}/messages",
                       data={"body": body, "resolve": "true" if resolve else "false",
                             "last_message_id": "1000000"})


def _reply(client, headers, ticket_id, body="Sigo igual"):
    return client.post(f"{STUDENT}/tickets/{ticket_id}/messages", headers=headers, data={"body": body})


def _unread_notices(db):
    return db.query(StudentNotification).filter_by(is_read=False).all()


def test_the_categories_show_their_active_answers_in_the_language(client, db_session, world):
    cats, _ana, me = world
    db_session.add_all([
        SupportAnswer(category_id=cats["access"].id, question="¿Clave?", answer="Así",
                      question_pt="Senha?", answer_pt="Assim", sort_order=2),
        SupportAnswer(category_id=cats["access"].id, question="¿Primero?", answer="Uno", sort_order=1),
        SupportAnswer(category_id=cats["access"].id, question="No", answer="No", is_active=False),
    ])
    cats["payments"].is_active = False
    db_session.flush()

    spanish = client.get(f"{STUDENT}/categories", headers=me).json()
    assert [c["key"] for c in spanish] == ["access", "documents", "academic"]
    assert set(spanish[0]) == {"id", "key", "name", "answers"}
    assert set(spanish[0]["answers"][0]) == {"id", "question", "answer"}
    assert spanish[0]["name"] == "Acceso y contraseña"
    assert [a["question"] for a in spanish[0]["answers"]] == ["¿Primero?", "¿Clave?"]
    portuguese = client.get(f"{STUDENT}/categories", headers={**me, "Accept-Language": "pt-BR"}).json()
    assert portuguese[0]["name"] != "Acceso y contraseña"
    assert [(a["question"], a["answer"]) for a in portuguese[0]["answers"]] == [
        ("¿Primero?", "Uno"), ("Senha?", "Assim")]  # without Portuguese text the Spanish one is shown


def test_a_student_opens_reads_and_answers_a_ticket_with_files(client, db_session, world, attachments):
    cats, _ana, me = world
    created = _open(client, me, cats["academic"], files=[("files", ("foto.png", PNG, "image/png"))])
    assert created.status_code == 201, created.text
    ticket = created.json()
    assert set(ticket) == {"id", "category", "subject", "status", "updated_at", "unread", "created_at", "can_reply",
                           "can_reopen", "messages"}
    assert ticket["status"] == "nuevo" and ticket["unread"] is False and ticket["can_reply"] is True
    assert ticket["can_reopen"] is False
    assert ticket["category"] == {"id": cats["academic"].id, "key": "academic", "name": "Consultas académicas"}
    [message] = ticket["messages"]
    assert set(message) == {"id", "from", "body", "created_at", "attachments"}
    assert message["from"] == "student" and message["body"] == "Ayuda"
    [file] = message["attachments"]
    assert file == {"id": file["id"], "name": "foto.png", "content_type": "image/png", "size_bytes": len(PNG)}
    served = client.get(f"{STUDENT}/attachments/{file['id']}", headers=me)
    assert served.content == PNG and served.headers["cache-control"] == "private, no-store"
    assert served.headers["x-content-type-options"] == "nosniff"

    more = client.post(f"{STUDENT}/tickets/{ticket['id']}/messages", headers=me, data={"body": ""},
                       files=[("files", ("nota.pdf", PDF, "application/pdf"))])
    assert more.status_code == 200 and len(more.json()["messages"]) == 2
    listed = client.get(f"{STUDENT}/tickets", headers=me).json()
    assert set(listed) == {"items", "open_limit_reached"} and listed["open_limit_reached"] is False
    [row] = listed["items"]
    assert set(row) == {"id", "category", "subject", "status", "updated_at", "unread"}
    assert (row["id"], row["subject"]) == (ticket["id"], "No veo mis notas")
    assert len(list(attachments.iterdir())) == 2


@pytest.mark.parametrize("data,files,status", [
    ({"subject": "  ", "body": "x"}, [], 422),
    ({"subject": "a" * 121, "body": "x"}, [], 422),
    ({"subject": "s", "body": " "}, [], 422),
    ({"subject": "s", "body": "x" * 4001}, [], 422),
    ({"subject": "s", "body": "x"}, [("files", ("a.png", b"<svg/>", "image/png"))], 415),
    ({"subject": "s", "body": "x"}, [("files", (f"{i}.png", PNG, "image/png")) for i in range(4)], 422),
])
def test_a_refused_ticket_stores_nothing(client, db_session, world, attachments, data, files, status):
    cats, _ana, me = world
    response = client.post(f"{STUDENT}/tickets", headers=me, files=files,
                           data={"category_id": cats["academic"].id, **data})
    assert response.status_code == status, response.text
    assert db_session.query(SupportTicket).count() == 0
    assert not attachments.exists() or not list(attachments.iterdir())


def test_an_inactive_or_unknown_category_is_refused(client, db_session, world):
    cats, _ana, me = world
    cats["academic"].is_active = False
    db_session.flush()
    assert _open(client, me, cats["academic"]).status_code == 422
    assert client.post(f"{STUDENT}/tickets", headers=me,
                       data={"category_id": 999999, "subject": "s", "body": "b"}).status_code == 422
    assert db_session.query(SupportTicket).count() == 0


def test_up_to_five_tickets_not_resolved(client, db_session, world):
    cats, _ana, me = world
    ids = [_open(client, me, cats["academic"]).json()["id"] for _ in range(5)]
    assert client.get(f"{STUDENT}/tickets", headers=me).json()["open_limit_reached"] is True
    refused = _open(client, me, cats["academic"])
    assert refused.status_code == 409 and "5" in refused.json()["detail"]
    portuguese = _open(client, {**me, "Accept-Language": "pt-BR"}, cats["academic"])
    assert portuguese.json()["detail"] != refused.json()["detail"]
    assert db_session.query(SupportTicket).count() == 5
    assert _answer(client, ids[0], resolve=True).status_code == 200
    assert _open(client, me, cats["academic"]).status_code == 201
    # Reopening the resolved one would make a sixth.
    assert _reply(client, me, ids[0]).status_code == 409
    assert db_session.get(SupportTicket, ids[0]).status == "resuelto"


def test_answers_move_the_ticket_and_notify_once_while_unread(client, db_session, world):
    cats, _ana, me = world
    ticket_id = _open(client, me, cats["academic"]).json()["id"]
    assert _answer(client, ticket_id, body="Primera").json()["status"] == "esperando"
    assert _answer(client, ticket_id, body="Segunda").status_code == 200
    [notice] = _unread_notices(db_session)
    assert (notice.notification_type, notice.url) == ("support_answered", f"/estudiante/ayuda?ticket={ticket_id}")
    assert db_session.query(StudentNotification).count() == 1
    assert client.get(f"{STUDENT}/unread-count", headers=me).json() == {"count": 1}
    seen = client.get(f"{STUDENT}/tickets/{ticket_id}", headers=me).json()
    assert seen["unread"] is True and [m["from"] for m in seen["messages"]] == ["student", "staff", "staff"]
    assert "Persona" not in str(seen) and "Test Admin" not in str(seen)

    assert client.post(f"{STUDENT}/tickets/{ticket_id}/read", headers=me).json() == {"count": 0}
    assert client.get(f"{STUDENT}/tickets", headers=me).json()["items"][0]["unread"] is False
    assert _unread_notices(db_session) == []

    assert _reply(client, me, ticket_id).json()["status"] == "en_atencion"  # who answered took it
    assert _answer(client, ticket_id, resolve=True).json()["status"] == "resuelto"
    [closing] = _unread_notices(db_session)
    assert closing.notification_type == "support_closed"


def test_an_answer_nobody_has_goes_back_to_new(client, db_session, world):
    cats, _ana, me = world
    ticket_id = _open(client, me, cats["academic"]).json()["id"]
    _answer(client, ticket_id)
    freed = client.put(f"{STAFF}/tickets/{ticket_id}/assignee", json={"user_id": None})
    assert freed.status_code == 200 and freed.json()["status"] == "esperando"
    assert _reply(client, me, ticket_id).json()["status"] == "nuevo"


def test_a_resolved_ticket_reopens_during_thirty_days(client, db_session, world):
    cats, _ana, me = world
    ticket_id = _open(client, me, cats["academic"]).json()["id"]
    _answer(client, ticket_id, resolve=True)
    view = client.get(f"{STUDENT}/tickets/{ticket_id}", headers=me).json()
    assert view["can_reopen"] is True and view["can_reply"] is True
    assert _reply(client, me, ticket_id).json()["status"] == "en_atencion"

    _answer(client, ticket_id, resolve=True)
    db_session.get(SupportTicket, ticket_id).resolved_at = datetime.utcnow() - timedelta(days=31)
    db_session.flush()
    late = client.get(f"{STUDENT}/tickets/{ticket_id}", headers=me).json()
    assert late["can_reopen"] is False and late["can_reply"] is False
    assert _reply(client, me, ticket_id).status_code == 409
    assert len(client.get(f"{STUDENT}/tickets/{ticket_id}", headers=me).json()["messages"]) == len(late["messages"])


def test_the_job_closes_what_waits_seven_days_once(client, db_session, world):
    cats, _ana, me = world
    old, fresh, mine = (_open(client, me, cats["academic"]).json()["id"] for _ in range(3))
    _answer(client, old)
    _answer(client, fresh)
    client.post(f"{STUDENT}/tickets/{old}/read", headers=me)
    client.post(f"{STUDENT}/tickets/{fresh}/read", headers=me)
    db_session.get(SupportTicket, old).waiting_since = datetime.utcnow() - timedelta(days=7)
    db_session.get(SupportTicket, fresh).waiting_since = datetime.utcnow() - timedelta(days=6)
    db_session.get(SupportTicket, mine).updated_at = datetime.utcnow() - timedelta(days=40)
    db_session.flush()

    assert support_closing.close_waiting(db_session, datetime.utcnow()) == 1
    assert support_closing.close_waiting(db_session, datetime.utcnow()) == 0
    statuses = {t.id: t.status for t in db_session.query(SupportTicket)}
    assert statuses == {old: "resuelto", fresh: "esperando", mine: "nuevo"}
    closed = client.get(f"{STUDENT}/tickets/{old}", headers=me).json()
    assert closed["messages"][-1]["from"] == "system" and "reabr" in closed["messages"][-1]["body"]
    assert closed["can_reopen"] is True and closed["unread"] is True
    portuguese = client.get(f"{STUDENT}/tickets/{old}", headers={**me, "Accept-Language": "pt-BR"}).json()
    assert portuguese["messages"][-1]["body"] != closed["messages"][-1]["body"]
    [notice] = _unread_notices(db_session)
    assert notice.notification_type == "support_closed"


def test_the_daily_job_runs_it_and_its_failure_holds_nothing(client, db_session, world, monkeypatch):
    cats, _ana, me = world
    ticket_id = _open(client, me, cats["academic"]).json()["id"]
    _answer(client, ticket_id)
    db_session.get(SupportTicket, ticket_id).waiting_since = datetime.utcnow() - timedelta(days=8)
    db_session.commit()

    def broken(*_args):
        raise RuntimeError("synthetic")

    with monkeypatch.context() as patched:
        patched.setattr(support_closing, "close_waiting", broken)
        counts = notification_scheduler.run_scheduled(db_session)
    assert counts["support_closed"] == 0 and "window_opened" in counts and "intensive_reminders" in counts
    assert db_session.get(SupportTicket, ticket_id).status == "esperando"
    assert notification_scheduler.run_scheduled(db_session)["support_closed"] == 1
    assert db_session.get(SupportTicket, ticket_id).status == "resuelto"


def test_another_student_and_public_tickets_are_invisible(client, db_session, world):
    cats, _ana, me = world
    ticket = _open(client, me, cats["academic"], files=[("files", ("a.png", PNG, "image/png"))]).json()
    client.post(f"{STAFF}/tickets/{ticket['id']}/notes", json={"message": "NOTA INTERNA"})
    file_id = ticket["messages"][0]["attachments"][0]["id"]
    assert "NOTA INTERNA" not in client.get(f"{STUDENT}/tickets/{ticket['id']}", headers=me).text
    assert client.post("/api/public/support/tickets", json={
        "document_number": "7485000", "name": "Ana", "body": "no entro"}).status_code == 201

    assert [t["id"] for t in client.get(f"{STUDENT}/tickets", headers=me).json()["items"]] == [ticket["id"]]
    public_id = db_session.query(SupportTicket).filter_by(source="public").one().id
    assert client.get(f"{STUDENT}/tickets/{public_id}", headers=me).status_code == 404

    other = session(db_session, student(db_session, "999000", names="Luz"))
    assert client.get(f"{STUDENT}/tickets", headers=other).json()["items"] == []
    for response in (client.get(f"{STUDENT}/tickets/{ticket['id']}", headers=other),
                     _reply(client, other, ticket["id"]),
                     client.post(f"{STUDENT}/tickets/{ticket['id']}/read", headers=other),
                     client.get(f"{STUDENT}/attachments/{file_id}", headers=other)):
        assert response.status_code == 404, response.text
    assert len(client.get(f"{STUDENT}/tickets/{ticket['id']}", headers=me).json()["messages"]) == 1


def test_the_student_list_takes_the_same_queries_for_any_size(client, db_session, world):
    cats, _ana, me = world

    def queries():
        db_session.expire_all()
        seen = []
        listener = lambda *args: seen.append(args[2])
        engine = db_session.get_bind()
        event.listen(engine, "before_cursor_execute", listener)
        try:
            assert client.get(f"{STUDENT}/tickets", headers=me).status_code == 200
        finally:
            event.remove(engine, "before_cursor_execute", listener)
        return len([s for s in seen if s.lstrip().upper().startswith("SELECT")])

    _open(client, me, cats["academic"])
    one = queries()
    for _ in range(4):
        _open(client, me, cats["payments"])
    assert queries() == one


def test_the_activity_log_keeps_no_conversation_text(client, db_session, world):
    cats, _ana, me = world
    ticket_id = _open(client, me, cats["academic"], subject="ASUNTO-SECRETO", body="CUERPO-SECRETO").json()["id"]
    _answer(client, ticket_id, body="RESPUESTA-SECRETA")
    client.post(f"{STAFF}/tickets/{ticket_id}/notes", json={"message": "NOTA-SECRETA"})
    client.post(f"{STAFF}/tickets/{ticket_id}/status", json={"status": "en_atencion"})
    client.put(f"{STAFF}/tickets/{ticket_id}/assignee", json={"user_id": None})
    rows = db_session.query(ActivityLog).filter_by(category="support").all()
    assert {r.action for r in rows} >= {"answer_support_ticket", "add_support_note", "move_support_ticket",
                                        "assign_support_ticket"}
    assert "SECRET" not in str([(r.description, r.details) for r in db_session.query(ActivityLog).all()])


def test_a_newer_answer_replaces_the_pending_push_and_both_are_in_portuguese(client, db_session, world, monkeypatch):
    cats, ana, me = world
    for name, value in (("VAPID_PUBLIC_KEY", "BPublicVapidKey"), ("VAPID_PRIVATE_KEY", "privateVapidKey"),
                        ("VAPID_SUBJECT", "mailto:soporte@upds.example")):
        monkeypatch.setattr(settings, name, value, raising=False)
    push_notifications.upsert_subscription(
        db_session, audience=push_notifications.STUDENT, owner_id=account_of(db_session, ana).id,
        endpoint="https://push.example.test/send/abc", p256dh="key", auth="auth")
    ticket_id = _open(client, me, cats["academic"]).json()["id"]
    for resolve in (False, True):
        assert _answer(client, ticket_id, resolve=resolve).status_code == 200
        [notice] = _unread_notices(db_session)
        [queued] = db_session.query(PushOutbox).all()
        assert queued.student_notification_id == notice.id
        for text in (notice.title, notice.message):
            assert student_i18n.translate(text, "pt-BR") != text
