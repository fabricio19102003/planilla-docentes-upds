"""The staff board and settings (student-support H4, H5, H8, H11, H13) and who may call every endpoint."""
from __future__ import annotations


import pytest
from sqlalchemy import event

from app.config import settings
from app.models.activity_log import ActivityLog
from app.models.push_notifications import StudentNotification
from app.models.student_portal import StudentAccount
from app.models.support import SupportAnswer, SupportCategory, SupportTicket
from app.services import student_accounts
from tests.support_helpers import (
    PNG, PUBLIC, STAFF, STUDENT, categories, session, shown, staff, staff_user, student,
)


@pytest.fixture(autouse=True)
def attachments(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "CHAT_ATTACHMENTS_DIR", str(tmp_path / "files"))


@pytest.fixture
def world(client, db_session):
    cats = categories(db_session)
    ana = student(db_session)
    return cats, ana, session(db_session, ana)


def _portal(client, world, subject="Consulta", **extra):
    cats, _ana, me = world
    response = client.post(f"{STUDENT}/tickets", headers=me, files=extra.get("files", []),
                           data={"category_id": cats["academic"].id, "subject": subject, "body": "Hola"})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _public(client, db_session, document="7485000"):
    response = client.post(f"{PUBLIC}/tickets", json={
        "document_number": document, "name": "Quien escribe", "contact": "correo@example.test", "body": "No entro"})
    assert response.status_code == 201, response.text
    return db_session.query(SupportTicket).order_by(SupportTicket.id.desc()).first().id


def _answer(client, ticket_id, resolve=False, **headers):
    data = {"body": "Respuesta", "resolve": "true" if resolve else "false"}
    if resolve:
        shown_on_screen = client.get(f"{STAFF}/tickets/{ticket_id}").json()["messages"][-1]["id"]
        data["last_message_id"] = str(shown_on_screen)
    return client.post(f"{STAFF}/tickets/{ticket_id}/messages", headers=headers.get("headers", {}), data=data)


# ── Transitions (H5): who acts x status x action ─────────────────────────────

def _into(client, world, status):
    """A ticket in ``status``, taken by the test admin unless new."""
    ticket_id = _portal(client, world)
    if status == "en_atencion":
        client.post(f"{STAFF}/tickets/{ticket_id}/status", json={"status": "en_atencion"})
    elif status != "nuevo":
        _answer(client, ticket_id, resolve=status == "resuelto")
    return ticket_id


ACTIONS = {
    "answer": lambda client, tid, me: _answer(client, tid),
    "resolve": lambda client, tid, me: _answer(client, tid, resolve=True),
    "to_new": lambda client, tid, me: client.post(f"{STAFF}/tickets/{tid}/status", json={"status": "nuevo"}),
    "to_attention": lambda client, tid, me: client.post(
        f"{STAFF}/tickets/{tid}/status", json={"status": "en_atencion"}),
    "take": lambda client, tid, me: client.put(f"{STAFF}/tickets/{tid}/assignee", json={"user_id": None}),
    "student": lambda client, tid, me: client.post(
        f"{STUDENT}/tickets/{tid}/messages", headers=me, data={"body": "Sigo"}),
}
TABLE = [
    (status, action, expected_status, taken)
    for status, row in {
        "nuevo": {"answer": ("esperando", True), "resolve": ("resuelto", True), "to_new": ("nuevo", False),
                  "to_attention": ("en_atencion", True), "take": ("nuevo", False), "student": ("nuevo", False)},
        "en_atencion": {"answer": ("esperando", True), "resolve": ("resuelto", True), "to_new": ("nuevo", False),
                        "to_attention": ("en_atencion", True), "take": ("nuevo", False),
                        "student": ("en_atencion", True)},
        "esperando": {"answer": ("esperando", True), "resolve": ("resuelto", True), "to_new": ("nuevo", False),
                      "to_attention": ("en_atencion", True), "take": ("esperando", False),
                      "student": ("en_atencion", True)},
        "resuelto": {"answer": ("esperando", True), "resolve": ("resuelto", True), "to_new": ("nuevo", False),
                     "to_attention": ("en_atencion", True), "take": ("resuelto", False),
                     "student": ("en_atencion", True)},
    }.items()
    for action, (expected_status, taken) in row.items()
]


@pytest.mark.parametrize("status,action,expected,taken", TABLE)
def test_who_acts_on_each_status(client, db_session, world, status, action, expected, taken):
    ticket_id = _into(client, world, status)
    assert db_session.get(SupportTicket, ticket_id).status == status
    response = ACTIONS[action](client, ticket_id, world[2])
    assert response.status_code == 200, response.text
    ticket = db_session.get(SupportTicket, ticket_id)
    assert (ticket.status, ticket.assigned_to_id is not None) == (expected, taken)
    assert (ticket.waiting_since is not None) == (expected == "esperando")
    assert (ticket.resolved_at is not None) == (expected == "resuelto")


@pytest.mark.parametrize("target", ["esperando", "resuelto", "otra"])
def test_a_status_the_student_must_read_is_not_a_drop(client, db_session, world, target):
    ticket_id = _portal(client, world)
    assert client.post(f"{STAFF}/tickets/{ticket_id}/status", json={"status": target}).status_code == 422
    assert db_session.get(SupportTicket, ticket_id).status == "nuevo"


def test_taking_takes_a_new_one_and_keeps_the_conflict_check(client, db_session, world):
    ticket_id = _portal(client, world)
    me, other = staff_user(db_session, "TEST_ADMIN_9999"), staff_user(db_session, "OTRA")
    other_headers = staff(db_session, "OTRA")
    taken = client.put(f"{STAFF}/tickets/{ticket_id}/assignee", json={"user_id": me.id, "expected_user_id": None})
    assert taken.status_code == 200 and taken.json()["status"] == "en_atencion"
    assert taken.json()["assignee"] == {"id": me.id, "full_name": me.full_name}
    refused = client.put(f"{STAFF}/tickets/{ticket_id}/assignee", headers=other_headers,
                         json={"user_id": other.id, "expected_user_id": None})
    assert refused.status_code == 409 and me.full_name in refused.json()["detail"]
    moved = client.put(f"{STAFF}/tickets/{ticket_id}/assignee", headers=other_headers,
                       json={"user_id": other.id, "expected_user_id": me.id})
    assert moved.status_code == 200 and moved.json()["assignee"]["id"] == other.id
    assert [e["kind"] for e in moved.json()["events"]].count("assigned") == 2
    docente = staff_user(db_session, "DOC", "docente")
    assert client.put(f"{STAFF}/tickets/{ticket_id}/assignee", json={"user_id": docente.id}).status_code == 422
    # Who answers takes it.
    assert _answer(client, ticket_id).json()["assignee"]["id"] == me.id


# ── Payload shapes of the contract ───────────────────────────────────────────

ROW = {"id", "category", "subject", "status", "source", "created_at", "updated_at", "assignee", "student", "public",
       "last_message_id"}
DETAIL = ROW | {"can_reply", "can_reopen", "messages", "identity_confirmed", "events", "notes"}


def test_the_shapes_of_the_board_and_the_ticket(client, db_session, world):
    cats, ana, _me = world
    portal_id = _portal(client, world, files=[("files", ("a.png", PNG, "image/png"))])
    public_id = _public(client, db_session)
    listed = client.get(f"{STAFF}/tickets").json()
    assert set(listed) == {"items", "total", "page", "page_size"} and listed["total"] == 2
    rows = {row["id"]: row for row in listed["items"]}
    assert set(rows[portal_id]) == set(rows[public_id]) == ROW
    assert rows[portal_id]["student"] == {"id": ana.id, "full_name": ana.full_name, "document_number": "7485000"}
    assert rows[portal_id]["public"] is None and rows[public_id]["student"] is None
    assert rows[public_id]["public"] == {"document_number": "7485000", "name": "Quien escribe"}
    assert rows[portal_id]["category"] == {"id": cats["academic"].id, "key": "academic", "name": "Consultas académicas"}
    assert client.get(f"{STAFF}/new-count").json() == {"count": 2}

    noted = client.post(f"{STAFF}/tickets/{portal_id}/notes", json={"message": "Revisar"}).json()
    [note] = noted["notes"]
    assert set(note) == {"id", "message", "actor_name", "created_at"} and note["actor_name"] == "Test Admin"
    detail = _answer(client, portal_id).json()
    assert set(detail) == DETAIL and detail["identity_confirmed"] is None
    assert set(detail["events"][0]) == {"id", "kind", "actor_name", "message", "created_at"}
    assert [m["author_name"] for m in detail["messages"]] == [ana.full_name, "Test Admin"]
    assert set(detail["messages"][0]) == {"id", "from", "body", "created_at", "attachments", "author_name"}
    assert detail["student"] == {"id": ana.id, "full_name": ana.full_name, "document_number": "7485000",
                                 "phone": "70000001", "account_state": "active"}
    file_id = detail["messages"][0]["attachments"][0]["id"]
    served = client.get(f"{STAFF}/attachments/{file_id}")
    assert served.content == PNG and served.headers["cache-control"] == "private, no-store"
    public = client.get(f"{STAFF}/tickets/{public_id}").json()
    assert set(public) == DETAIL
    assert public["public"] == {"document_number": "7485000", "name": "Quien escribe",
                                "contact": "correo@example.test"}
    assert public["student"]["phone"] == "70000001"


def test_the_board_filters_and_takes_the_same_queries_for_any_size(client, db_session, world):
    cats, _ana, me = world
    first = _portal(client, world, "Sobre mis notas")

    def queries():
        db_session.expire_all()
        seen = []
        listener = lambda *args: seen.append(args[2])
        engine = db_session.get_bind()
        event.listen(engine, "before_cursor_execute", listener)
        try:
            assert client.get(f"{STAFF}/tickets").status_code == 200
        finally:
            event.remove(engine, "before_cursor_execute", listener)
        return len([s for s in seen if s.lstrip().upper().startswith("SELECT")])

    one = queries()
    public = _public(client, db_session)
    other = _portal(client, world, "Otra")
    client.put(f"{STAFF}/tickets/{other}/assignee", json={"user_id": staff_user(db_session, "TEST_ADMIN_9999").id})
    assert queries() == one

    def ids(**params):
        return {row["id"] for row in client.get(f"{STAFF}/tickets", params=params).json()["items"]}

    assert ids(status="nuevo") == {first, public}
    assert ids(assignee="me") == {other} and ids(assignee="none") == {first, public}
    assert ids(source="public") == {public} and ids(source="portal") == {first, other}
    assert ids(category_id=cats["access"].id) == {public}
    assert ids(search="notas") == {first} and ids(search="escribe") == {public}
    assert ids(search="ana prueba") == {first, other} and ids(search="%") == set()
    page = client.get(f"{STAFF}/tickets", params={"page": 2, "page_size": 2}).json()
    assert (page["total"], page["page"], page["page_size"], len(page["items"])) == (3, 2, 2, 1)
    assert client.get(f"{STAFF}/tickets", params={"page_size": 500}).status_code == 422
    assert client.get(f"{STAFF}/tickets", params={"status": "x"}).status_code == 422


def test_staff_files_on_a_public_ticket_are_refused(client, db_session, world):
    public = _public(client, db_session)
    response = client.post(f"{STAFF}/tickets/{public}/messages", data={"body": "x"},
                           files=[("files", ("a.png", PNG, "image/png"))])
    assert response.status_code == 422
    assert db_session.get(SupportTicket, public).status == "nuevo"
    assert db_session.query(StudentNotification).count() == 0


# ── Identity and access (H11) ────────────────────────────────────────────────

@pytest.mark.parametrize("account,state", [
    (None, "never_entered"), ({"must_change_password": True}, "pending"),
    ({"must_change_password": False}, "active"), ({"is_active": False}, "disabled"),
])
def test_the_state_of_the_account(client, db_session, world, admin_token, account, state):
    who = student(db_session, "555000")
    if account is not None:
        student_accounts.issue_temporary_password(db_session, who, staff_user(db_session, "X"))
        for name, value in account.items():
            setattr(student_accounts.get_account(db_session, who), name, value)
        db_session.flush()
    public = _public(client, db_session, "555-000")
    assert client.get(f"{STAFF}/tickets/{public}").json()["student"]["account_state"] == state


def test_the_access_is_reset_only_after_confirming_the_identity(client, db_session, world):
    _cats, ana, _me = world
    public = _public(client, db_session)
    before = student_accounts.get_account(db_session, ana).token_version
    refused = client.post(f"{STAFF}/tickets/{public}/reset-access")
    assert refused.status_code == 409
    assert student_accounts.get_account(db_session, ana).token_version == before

    confirmed = client.post(f"{STAFF}/tickets/{public}/confirm-identity")
    assert confirmed.status_code == 200
    assert confirmed.json()["identity_confirmed"]["by"] == "Test Admin"
    assert set(confirmed.json()["identity_confirmed"]) == {"by", "at"}
    assert "identity_confirmed" in [e["kind"] for e in confirmed.json()["events"]]
    reset = client.post(f"{STAFF}/tickets/{public}/reset-access")
    assert reset.status_code == 200 and reset.json()["student"]["account_state"] == "pending"
    account = student_accounts.get_account(db_session, ana)
    assert account.birth_date_access and account.token_version == before + 1
    actions = {r.action for r in db_session.query(ActivityLog).filter_by(category="support")}
    assert {"confirm_support_identity", "reset_support_access"} <= actions


def test_a_confirmation_does_not_pass_to_another_student(client, db_session, world):
    _cats, ana, _me = world
    public = _public(client, db_session)
    client.post(f"{STAFF}/tickets/{public}/confirm-identity")
    ana.document_number = "0000001"
    other = student(db_session, "7485000", names="Otra")
    db_session.flush()
    detail = client.get(f"{STAFF}/tickets/{public}").json()
    assert detail["student"]["id"] == other.id and detail["identity_confirmed"] is None
    assert client.post(f"{STAFF}/tickets/{public}/reset-access").status_code == 409
    assert db_session.query(StudentAccount).filter_by(student_id=other.id).count() == 0


@pytest.mark.parametrize("case", ["portal", "unknown_document", "no_phone"])
def test_there_is_nothing_to_confirm(client, db_session, world, case):
    _cats, ana, _me = world
    if case == "portal":
        ticket_id = _portal(client, world)
    elif case == "unknown_document":
        ticket_id = _public(client, db_session, "1234567")
    else:
        ana.phone = "  "
        db_session.flush()
        ticket_id = _public(client, db_session)
    for action in ("confirm-identity", "reset-access"):
        assert client.post(f"{STAFF}/tickets/{ticket_id}/{action}").status_code == 409
    assert db_session.get(SupportTicket, ticket_id).identity_confirmed_at is None


# ── Categories and answers (H8) ──────────────────────────────────────────────

def test_the_shapes_and_edits_of_categories_and_answers(client, db_session, world):
    cats, _ana, me = world
    body = {"name": "Becas", "name_pt": None, "sort_order": 9, "is_active": True}
    created = client.post(f"{STAFF}/categories", json=body)
    assert created.status_code == 201, created.text
    category = created.json()
    assert category == {"id": category["id"], "key": None, **body}
    edited = client.put(f"{STAFF}/categories/{category['id']}", json={**body, "name": "Bolsas", "is_active": False})
    assert edited.json()["name"] == "Bolsas" and edited.json()["is_active"] is False
    listed = client.get(f"{STAFF}/categories").json()
    assert [c["key"] for c in listed] == ["access", "documents", "academic", "payments", None]

    answer = {"category_id": category["id"], "question": "¿P?", "answer": "R", "question_pt": None,
              "answer_pt": None, "sort_order": 1, "is_active": True}
    made = client.post(f"{STAFF}/answers", json=answer)
    assert made.status_code == 201
    assert made.json() == {"id": made.json()["id"], **answer}
    changed = client.put(f"{STAFF}/answers/{made.json()['id']}", json={**answer, "answer": "Otra"})
    assert changed.json()["answer"] == "Otra"
    assert [a["id"] for a in client.get(f"{STAFF}/answers").json()] == [made.json()["id"]]
    deleted = client.delete(f"{STAFF}/answers/{made.json()['id']}")
    assert deleted.status_code == 204 and db_session.query(SupportAnswer).count() == 0
    assert client.post(f"{STAFF}/answers", json={**answer, "category_id": 999999}).status_code == 422
    actions = {r.action for r in db_session.query(ActivityLog).filter_by(category="support")}
    assert {"create_support_category", "update_support_category", "create_support_answer",
            "update_support_answer", "delete_support_answer"} <= actions


def test_the_key_of_a_category_is_fixed_unique_and_never_edited(client, db_session, world):
    cats, _ana, _me = world
    body = {"name": "Nueva", "name_pt": None, "sort_order": 9, "is_active": True}
    assert client.post(f"{STAFF}/categories", json={**body, "key": "access"}).status_code == 422
    assert client.put(f"{STAFF}/categories/{cats['payments'].id}", json={**body, "key": "x"}).status_code == 422
    db_session.expire_all()
    assert cats["payments"].key == "payments" and db_session.query(SupportCategory).count() == 4
    with pytest.raises(Exception, match="UNIQUE|unique"):
        with db_session.begin_nested():
            db_session.add(SupportCategory(key="access", name="Doble", sort_order=1))
            db_session.flush()


def test_the_access_category_cannot_be_deactivated(client, db_session, world):
    cats, _ana, _me = world
    body = {"name": "Acceso", "name_pt": "Acesso", "sort_order": 1, "is_active": False}
    refused = client.put(f"{STAFF}/categories/{cats['access'].id}", json=body)
    assert refused.status_code == 409 and "inicio de sesión" in refused.json()["detail"]
    db_session.expire_all()
    assert cats["access"].is_active is True and cats["access"].name == "Acceso y contraseña"
    assert client.put(f"{STAFF}/categories/{cats['access'].id}",
                      json={**body, "is_active": True}).status_code == 200


@pytest.mark.parametrize("path,body", [
    ("categories", {"name": " ", "name_pt": None, "sort_order": 1, "is_active": True}),
    ("categories", {"name": "n" * 81, "name_pt": None, "sort_order": 1, "is_active": True}),
    ("answers", {"category_id": 1, "question": "", "answer": "x", "sort_order": 1, "is_active": True}),
    ("answers", {"category_id": 1, "question": "x", "answer": "x" * 4001, "sort_order": 1, "is_active": True}),
])
def test_invalid_settings_are_refused(client, db_session, world, path, body):
    assert client.post(f"{STAFF}/{path}", json=body).status_code == 422
    assert db_session.query(SupportCategory).count() == 4 and db_session.query(SupportAnswer).count() == 0


# ── Permissions over every endpoint ──────────────────────────────────────────

def _routes(prefix):
    from app.main import app

    found = []
    for path, operations in app.openapi()["paths"].items():
        if path.startswith(prefix):
            for method in operations:
                url = path.replace("{ticket_id}", "1").replace("{attachment_id}", "1")
                found.append((method.upper(), url.replace("{category_id}", "1").replace("{answer_id}", "1")))
    return sorted(found)


@pytest.mark.parametrize("who,expected", [("none", 401), ("student", 401), ("public_code", 401), ("docente", 403)])
def test_only_staff_use_the_staff_endpoints(client, db_session, world, who, expected):
    _cats, _ana, me = world
    _portal(client, world, files=[("files", ("a.png", PNG, "image/png"))])
    code = client.post(f"{PUBLIC}/tickets", json={"document_number": "1", "name": "n", "body": "b"}).json()["code"]
    headers = {"none": {}, "student": me, "public_code": {"Authorization": f"Bearer {code}"},
               "docente": staff(db_session, "DOC", "docente")}[who]
    client.headers.pop("Authorization")
    routes = _routes(STAFF)
    assert len(routes) == 18
    for method, url in routes:
        response = client.request(method, url, headers=headers)
        assert response.status_code == expected, (method, url, response.status_code)


@pytest.mark.parametrize("who", ["none", "staff", "docente", "public_code", "must_change"])
def test_only_a_student_uses_the_student_endpoints(client, db_session, world, admin_token, who):
    _cats, ana, me = world
    _portal(client, world, files=[("files", ("a.png", PNG, "image/png"))])
    code = client.post(f"{PUBLIC}/tickets", json={"document_number": "1", "name": "n", "body": "b"}).json()["code"]
    if who == "must_change":
        student_accounts.get_account(db_session, ana).must_change_password = True
        db_session.flush()
    headers = {"none": {}, "staff": {"Authorization": f"Bearer {admin_token}"},
               "docente": staff(db_session, "DOC", "docente"),
               "public_code": {"Authorization": f"Bearer {code}"}, "must_change": me}[who]
    client.headers.pop("Authorization")
    routes = _routes(STUDENT)
    assert len(routes) == 8
    for method, url in routes:
        response = client.request(method, url, headers=headers)
        assert response.status_code == (403 if who == "must_change" else 401), (method, url, response.status_code)


def test_the_public_endpoints_are_only_the_four(client):
    assert _routes(PUBLIC) == [("GET", f"{PUBLIC}/answers"), ("POST", f"{PUBLIC}/lookup"),
                               ("POST", f"{PUBLIC}/reply"), ("POST", f"{PUBLIC}/tickets")]


def test_control_characters_in_the_search_are_dropped(client, db_session, world):
    ticket_id = _portal(client, world, "Sobre mis notas")
    seen = []
    engine = db_session.get_bind()
    listener = lambda *args: seen.append(str(args[3]))
    event.listen(engine, "before_cursor_execute", listener)
    try:
        response = client.get(f"{STAFF}/tickets", params={"search": "no\x00tas"})
    finally:
        event.remove(engine, "before_cursor_execute", listener)
    assert [row["id"] for row in response.json()["items"]] == [ticket_id]
    assert not any("\x00" in parameters or "\\x00" in parameters for parameters in seen)
