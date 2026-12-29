"""«No puedo entrar»: tickets without a session (student-support H9, H10, H12)."""
from __future__ import annotations

import json
import logging
import re
from datetime import datetime, timedelta
from pathlib import Path

import pytest
from sqlalchemy import event

from app.models.support import SupportAnswer, SupportMessage, SupportTicket
from app.services import support_rules
from tests.support_helpers import PUBLIC, STAFF, bearer, categories, student

NGINX = Path(__file__).parents[2] / "deploy" / "nginx" / "app-nginx.conf"


@pytest.fixture
def anonymous(client, db_session):
    cats = categories(db_session)
    client.headers.pop("Authorization")
    return cats


def _form(**changes):
    return {"document_number": "7485000", "name": "Quien escribe", "contact": "70011122",
            "body": "No puedo entrar", "website": "", **changes}


def _send(client, **changes):
    return client.post(f"{PUBLIC}/tickets", json=_form(**changes))


def _raw(client, path, payload):
    return client.post(f"{PUBLIC}/{path}", content=json.dumps(payload), headers={"Content-Type": "application/json"})


def _statements(db_session, call):
    seen = []
    listener = lambda *args: seen.append(re.sub(r"\s+", " ", args[2]).strip())
    engine = db_session.get_bind()
    event.listen(engine, "before_cursor_execute", listener)
    try:
        response = call()
    finally:
        event.remove(engine, "before_cursor_execute", listener)
    return response, seen


def test_the_answers_of_the_access_category(client, db_session, anonymous):
    db_session.add_all([
        SupportAnswer(category_id=anonymous["access"].id, question="¿Clave?", answer="Así",
                      question_pt="Senha?", answer_pt="Assim"),
        SupportAnswer(category_id=anonymous["payments"].id, question="Otra", answer="Otra"),
        SupportAnswer(category_id=anonymous["access"].id, question="No", answer="No", is_active=False),
    ])
    anonymous["access"].name = "Renombrada"  # taken by key, never by name
    db_session.flush()
    answers = client.get(f"{PUBLIC}/answers")
    assert [(a["question"], a["answer"]) for a in answers.json()] == [("¿Clave?", "Así")]
    assert set(answers.json()[0]) == {"id", "question", "answer"}
    assert client.get(f"{PUBLIC}/answers", headers={"Accept-Language": "pt-BR"}).json()[0]["answer"] == "Assim"


def test_a_known_and_an_unknown_document_look_the_same(client, db_session, anonymous):
    student(db_session)
    known, known_work = _statements(db_session, lambda: _send(client))
    unknown, unknown_work = _statements(db_session, lambda: _send(client, document_number="1111111"))
    assert known.status_code == unknown.status_code == 201
    assert set(known.json()) == set(unknown.json()) == {"code"}
    assert len(known.json()["code"]) == len(unknown.json()["code"])
    assert dict(known.headers) == dict(unknown.headers)
    # The test session opens and closes savepoints around each request's transaction.
    queries = [[s for s in work if "SAVEPOINT" not in s] for work in (known_work, unknown_work)]
    assert queries[0] == queries[1] and len(queries[0]) >= 5
    assert not any(" students" in statement for statement in known_work)
    tickets = db_session.query(SupportTicket).all()
    assert len(tickets) == 2
    assert all(t.source == "public" and t.student_id is None and t.category.key == "access" for t in tickets)


def test_the_code_is_stored_hashed_and_reads_back_only_the_conversation(client, db_session, anonymous, admin_token):
    student(db_session, names="NOMBREOCULTO")
    code = _send(client).json()["code"]
    ticket = db_session.query(SupportTicket).one()
    assert ticket.code_hash == support_rules.code_hash(code)
    assert code not in str({c.name: getattr(ticket, c.name) for c in ticket.__table__.columns})

    looked = client.post(f"{PUBLIC}/lookup", json={"code": code.lower().replace("-", " ")})
    assert looked.status_code == 200 and looked.headers["cache-control"] == "no-store"
    view = looked.json()
    assert set(view) == {"status", "created_at", "can_reply", "messages"}
    assert [(m["from"], m["body"]) for m in view["messages"]] == [("student", "No puedo entrar")]
    assert set(view["messages"][0]) == {"from", "body", "created_at"}

    client.post(f"{STAFF}/tickets/{ticket.id}/notes", headers=bearer(admin_token), json={"message": "NOTA"})
    client.post(f"{STAFF}/tickets/{ticket.id}/messages", headers=bearer(admin_token), data={"body": "Llámanos"})
    replied = client.post(f"{PUBLIC}/reply", json={"code": code, "body": "Gracias <img src=x>"})
    assert replied.status_code == 200
    assert [m["from"] for m in replied.json()["messages"]] == ["student", "staff", "student"]
    assert replied.json()["status"] == "en_atencion"
    assert replied.json()["messages"][-1]["body"] == "Gracias <img src=x>"  # plain text, never interpreted
    for secret in ("NOMBREOCULTO", "Test Admin", "NOTA", "70011122", "7485000", "Quien escribe"):
        assert secret not in replied.text


@pytest.mark.parametrize("code", ["", "AAAAA-AAAAA-AAAAA-AAAAA", "x" * 200, "'; DROP TABLE support_tickets;--"])
def test_a_wrong_code_answers_one_text(client, db_session, anonymous, code):
    _send(client)
    for path, payload in (("lookup", {"code": code}), ("reply", {"code": code, "body": "hola"})):
        response = client.post(f"{PUBLIC}/{path}", json=payload)
        assert response.status_code == 404
        assert response.json() == {"detail": "No encontramos una consulta con ese código."}
    assert db_session.query(SupportMessage).count() == 1


def test_the_honeypot_looks_like_success_and_stores_nothing(client, db_session, anonymous):
    response = _send(client, website="http://spam.example")
    assert response.status_code == 201 and set(response.json()) == {"code"}
    assert db_session.query(SupportTicket).count() == 0


@pytest.mark.parametrize("changes", [
    {"document_number": ""}, {"document_number": "-. "}, {"document_number": "1" * 31}, {"name": " "},
    {"name": "n" * 121}, {"contact": "c" * 121}, {"body": "  "}, {"body": "b" * 4001}, {"body": 5},
])
def test_invalid_input_is_refused(client, db_session, anonymous, changes):
    response = _raw(client, "tickets", _form(**changes))
    assert response.status_code == 422, response.text
    assert db_session.query(SupportTicket).count() == 0


def test_control_characters_and_surrogates_never_reach_the_database(client, db_session, anonymous):
    assert _raw(client, "tickets", _form(body="a\x00b\x1b\ud800c", name="n\x00m")).status_code == 201
    assert db_session.query(SupportMessage).one().body == "abc"
    assert db_session.query(SupportTicket).one().public_name == "nm"
    # A refusal never fails on what it would echo back.
    assert _raw(client, "tickets", _form(name="\ud800" * 3)).status_code == 422
    assert _raw(client, "tickets", _form(body=["\ud800"])).status_code == 422
    assert _raw(client, "lookup", {"code": "\ud800"}).status_code == 404


def test_a_large_body_is_refused_before_it_is_read_whole(client, db_session, anonymous):
    json_type = {"Content-Type": "application/json"}
    for path in ("tickets", "lookup", "reply"):
        response = client.post(f"{PUBLIC}/{path}", content=b"x" * 40_000, headers=json_type)
        assert response.status_code == 413, path
    chunked = client.post(f"{PUBLIC}/lookup", content=iter([b"x" * 1000] * 40), headers=json_type)
    assert chunked.status_code == 413
    assert db_session.query(SupportTicket).count() == 0


def test_three_not_resolved_per_document_however_it_is_spelled(client, db_session, anonymous, admin_token):
    student(db_session)
    for typed in ("7485000", "748-50.00", " 7485000 "):
        assert _send(client, document_number=typed).status_code == 201
    refused = _send(client, document_number="7 485 000")
    unknown_full = [_send(client, document_number="2222222") for _ in range(4)][-1]
    assert refused.status_code == unknown_full.status_code == 429
    assert refused.json() == unknown_full.json() and "3" in refused.json()["detail"]
    portuguese = client.post(f"{PUBLIC}/tickets", json=_form(), headers={"Accept-Language": "pt-BR"})
    assert portuguese.status_code == 429 and portuguese.json() != refused.json()
    assert db_session.query(SupportTicket).count() == 6

    first = db_session.query(SupportTicket).order_by(SupportTicket.id).first()
    client.post(f"{STAFF}/tickets/{first.id}/messages", headers=bearer(admin_token),
                data={"body": "Listo", "resolve": "true", "last_message_id": "1000000"})
    assert _send(client).status_code == 201


def test_filling_the_document_of_somebody_blocks_it_one_day_at_most(client, db_session, anonymous):
    for _ in range(3):
        assert _send(client).status_code == 201
    refused = _send(client)
    assert refused.status_code == 429 and "Registro" in refused.json()["detail"]
    db_session.query(SupportTicket).update({"created_at": datetime.utcnow() - timedelta(hours=24, minutes=1)})
    db_session.flush()
    assert _send(client).status_code == 201


def test_a_flood_of_unattended_questions_stops_new_ones(client, db_session, anonymous, monkeypatch):
    monkeypatch.setattr(support_rules, "PUBLIC_UNATTENDED_LIMIT", 2)
    code = _send(client, document_number="1").json()["code"]
    assert _send(client, document_number="2").status_code == 201
    refused = _send(client, document_number="3")
    assert refused.status_code == 429 and "Registro" in refused.json()["detail"]
    assert client.post(f"{PUBLIC}/lookup", json={"code": code}).status_code == 200  # who already asked goes on
    db_session.query(SupportTicket).filter_by(public_document="1").update({"status": "en_atencion"})
    db_session.flush()
    assert _send(client, document_number="3").status_code == 201


def test_ten_messages_without_an_answer_at_most(client, db_session, anonymous, admin_token):
    code = _send(client).json()["code"]
    say = lambda: client.post(f"{PUBLIC}/reply", json={"code": code, "body": "hola"}).status_code
    assert [say() for _ in range(9)] == [200] * 9
    assert say() == 429
    ticket = db_session.query(SupportTicket).one()
    assert db_session.query(SupportMessage).filter_by(ticket_id=ticket.id).count() == 10
    client.post(f"{STAFF}/tickets/{ticket.id}/messages", headers=bearer(admin_token), data={"body": "Te ayudo"})
    assert say() == 200


def test_a_reply_reopens_only_within_thirty_days_and_the_limit(client, db_session, anonymous, admin_token):
    code = _send(client).json()["code"]
    ticket = db_session.query(SupportTicket).one()
    client.post(f"{STAFF}/tickets/{ticket.id}/messages", headers=bearer(admin_token),
                data={"body": "Listo", "resolve": "true", "last_message_id": "1000000"})
    for _ in range(3):
        assert _send(client).status_code == 201
    assert client.post(f"{PUBLIC}/reply", json={"code": code, "body": "otra vez"}).status_code == 429
    ticket.resolved_at = datetime.utcnow() - timedelta(days=30)
    db_session.flush()
    assert client.post(f"{PUBLIC}/reply", json={"code": code, "body": "tarde"}).status_code == 409
    assert client.post(f"{PUBLIC}/lookup", json={"code": code}).json()["can_reply"] is False


def test_no_personal_data_in_the_logs(client, db_session, anonymous, caplog):
    with caplog.at_level(logging.DEBUG, logger="app"):
        code = _send(client, body="TEXTOPRIVADO").json()["code"]
        client.post(f"{PUBLIC}/lookup", json={"code": code})
    for secret in ("7485000", "TEXTOPRIVADO", "Quien escribe", "70011122", code):
        assert secret not in caplog.text


def _location(text: str, header: str) -> str:
    start = text.index(header + " {")
    depth = 0
    for position in range(start, len(text)):
        depth += {"{": 1, "}": -1}.get(text[position], 0)
        if depth == 0 and text[position] == "}":
            return text[start:position]
    raise AssertionError(header)


def test_nginx_limits_the_public_support_apart_from_the_logins():
    conf = NGINX.read_text()
    for zone in ("support_open", "support_code"):
        assert f"zone={zone}:10m rate=3r/m;" in conf
    public = _location(conf, "location ^~ /api/public/support/")
    assert "client_max_body_size 32k;" in public and "proxy_request_buffering on;" in public
    assert "limit_req zone=support_code burst=29 nodelay;" in public
    assert "limit_req zone=support_open burst=29 nodelay;" in _location(public, "location = /api/public/support/tickets")
    assert "zone=login" not in public


def test_nginx_drops_slow_public_bodies_and_says_where_to_go():
    """Two addresses with slow requests must not take the whole public support from everybody else."""
    conf = NGINX.read_text()
    public = _location(conf, "location ^~ /api/public/support/")
    assert "client_body_timeout 10s;" in public
    assert conf.count("client_body_timeout") == 1
    per_address = int(re.search(r"limit_conn conn_support (\d+);", public).group(1))
    total = int(re.search(r"limit_conn conn_support_all (\d+);", public).group(1))
    assert 2 * per_address < total
    assert "error_page 429 = @support_rate_limited;" in public
    said = _location(conf, "location @support_rate_limited")
    assert "$support_limit_detail" in said
    texts = conf[conf.index("map $http_accept_language $support_limit_detail"):]
    texts = texts[:texts.index("}")]
    assert texts.count("Registro") == 2 and '"~*^pt' in texts
