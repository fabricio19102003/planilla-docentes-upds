"""The corrections of the verification of student support (odd/tasks/student-support.md, T4 and L4)."""
from __future__ import annotations

from datetime import datetime, timedelta
from urllib.parse import quote

import pytest

from app.config import settings
from app.models.support import SupportAttachment, SupportMessage, SupportTicket
from app.services import notification_copy, student_i18n, support_copy, support_rules
from app.services.chat_service import sanitize_filename
from tests.support_helpers import PDF, PUBLIC, STAFF, STUDENT, categories, session, shown, student

UNREAD = "El estudiante acaba de responder: léelo antes de cerrar"


@pytest.fixture(autouse=True)
def attachments(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "CHAT_ATTACHMENTS_DIR", str(tmp_path / "files"))


@pytest.fixture
def world(client, db_session):
    cats = categories(db_session)
    ana = student(db_session)
    return cats, ana, session(db_session, ana)


def _portal(client, world, subject="Mi beca", **extra):
    cats, _ana, me = world
    response = client.post(f"{STUDENT}/tickets", headers=me, files=extra.get("files", []),
                           data={"category_id": cats["academic"].id, "subject": subject, "body": "Hola"})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _public(client, db_session, document="7485000"):
    response = client.post(f"{PUBLIC}/tickets", json={"document_number": document, "name": "Quien", "body": "No entro"})
    assert response.status_code == 201, response.text
    return response.json()["code"], db_session.query(SupportTicket).order_by(SupportTicket.id.desc()).first().id


def _resolve(client, ticket_id, last):
    return client.post(f"{STAFF}/tickets/{ticket_id}/messages",
                       data={"body": "Listo", "resolve": "true", "last_message_id": str(last)})


# ── Attachment names ─────────────────────────────────────────────────────────

@pytest.mark.parametrize("name,content_type,expected", [
    ("nota.html", "application/pdf", "nota.pdf"),
    ("constancia.pdf.hta", "application/pdf", "constancia.pdf"),
    ("foto.JPEG", "image/jpeg", "foto.JPEG"),
    ("foto.jpg", "image/jpeg", "foto.jpg"),
    ("carnet.png", "image/png", "carnet.png"),
    ("sin extension", "application/pdf", "sin extension.pdf"),
    ("notas v1.2 final", "application/pdf", "notas v1.2 final.pdf"),
    (".html", "application/pdf", "html.pdf"),
    ("x" * 200 + ".exe", "image/webp", "x" * 95 + ".webp"),
])
def test_the_name_takes_the_extension_of_the_detected_type(name, content_type, expected):
    cleaned = sanitize_filename(name, content_type)
    assert cleaned == expected
    assert sanitize_filename(cleaned, content_type) == cleaned


def test_a_file_already_stored_is_served_and_listed_with_a_safe_name(client, db_session, world):
    _cats, _ana, me = world
    ticket_id = _portal(client, world, files=[("files", ("nota.pdf", PDF, "application/pdf"))])
    row = db_session.query(SupportAttachment).one()
    row.original_filename = "nota.html"
    db_session.flush()
    for url, headers in ((f"{STUDENT}/tickets/{ticket_id}", me), (f"{STAFF}/tickets/{ticket_id}", {})):
        [listed] = client.get(url, headers=headers or None).json()["messages"][0]["attachments"]
        assert listed["name"] == "nota.pdf"
    for url, headers in ((f"{STUDENT}/attachments/{row.id}", me), (f"{STAFF}/attachments/{row.id}", None)):
        disposition = client.get(url, headers=headers).headers["content-disposition"]
        assert 'filename="nota.pdf"' in disposition and "html" not in disposition


# ── A confirmation of identity (H11) ─────────────────────────────────────────

def _confirm(client, ticket_id, action="confirm-identity"):
    return client.post(f"{STAFF}/tickets/{ticket_id}/{action}")


def test_a_confirmation_is_spent_by_the_reset(client, db_session, world):
    _code, ticket_id = _public(client, db_session)
    assert _confirm(client, ticket_id).status_code == 200
    reset = _confirm(client, ticket_id, "reset-access")
    assert reset.status_code == 200 and reset.json()["identity_confirmed"] is None
    assert _confirm(client, ticket_id, "reset-access").status_code == 409
    assert [e["kind"] for e in reset.json()["events"]].count("access_reset") == 1
    # A new call allows a new reset.
    assert _confirm(client, ticket_id).status_code == 200
    assert _confirm(client, ticket_id, "reset-access").status_code == 200


@pytest.mark.parametrize("age,expected", [(timedelta(hours=23, minutes=59), 200), (timedelta(hours=24), 409)])
def test_a_confirmation_lasts_24_hours(client, db_session, world, age, expected):
    _code, ticket_id = _public(client, db_session)
    _confirm(client, ticket_id)
    db_session.get(SupportTicket, ticket_id).identity_confirmed_at = datetime.utcnow() - age
    db_session.flush()
    detail = client.get(f"{STAFF}/tickets/{ticket_id}").json()
    assert (detail["identity_confirmed"] is None) == (expected == 409)
    assert _confirm(client, ticket_id, "reset-access").status_code == expected


def test_a_resolved_ticket_takes_no_confirmation(client, db_session, world):
    code, ticket_id = _public(client, db_session)
    _confirm(client, ticket_id)
    assert _resolve(client, ticket_id, shown(db_session, ticket_id)).status_code == 200
    for action in ("confirm-identity", "reset-access"):
        refused = _confirm(client, ticket_id, action)
        assert refused.status_code == 409 and "resuelta" in refused.json()["detail"]
    assert client.get(f"{STAFF}/tickets/{ticket_id}").json()["identity_confirmed"] is None
    # Reopened by the person: whoever answers calls again.
    assert client.post(f"{PUBLIC}/reply", json={"code": code, "body": "Sigo"}).status_code == 200
    assert _confirm(client, ticket_id, "reset-access").status_code == 409


# ── Resolving what was not read ──────────────────────────────────────────────

def test_resolving_is_refused_when_the_student_wrote_after_what_was_shown(client, db_session, world):
    _cats, _ana, me = world
    ticket_id = _portal(client, world)
    seen = shown(db_session, ticket_id)
    client.post(f"{STUDENT}/tickets/{ticket_id}/messages", headers=me, data={"body": "Otra cosa"})
    refused = _resolve(client, ticket_id, seen)
    assert (refused.status_code, refused.json()["detail"]) == (409, UNREAD)
    ticket = db_session.get(SupportTicket, ticket_id)
    assert ticket.status == "nuevo" and ticket.assigned_to_id is None
    assert db_session.query(SupportMessage).filter_by(ticket_id=ticket_id).count() == 2
    # Without saying what was shown nothing was shown.
    unsent = client.post(f"{STAFF}/tickets/{ticket_id}/messages", data={"body": "Listo", "resolve": "true"})
    assert unsent.status_code == 409
    # Answering without resolving is not refused, and after reading it resolves.
    assert client.post(f"{STAFF}/tickets/{ticket_id}/messages", data={"body": "Voy"}).status_code == 200
    assert _resolve(client, ticket_id, shown(db_session, ticket_id)).status_code == 200


# ── Resolving several public ones ────────────────────────────────────────────

def _bulk(client, tickets, body="Cerramos las consultas repetidas. Pasa por Registro."):
    return client.post(f"{STAFF}/tickets/resolve", json={"body": body, "tickets": tickets})


def test_several_public_ones_are_resolved_with_one_text_through_the_same_guards(client, db_session, world):
    code, first = _public(client, db_session, "1")
    _, second = _public(client, db_session, "2")
    other_code, unread = _public(client, db_session, "3")
    portal = _portal(client, world)
    rows = {row["id"]: row for row in client.get(f"{STAFF}/tickets").json()["items"]}
    assert rows[first]["last_message_id"] == shown(db_session, first)
    client.post(f"{PUBLIC}/reply", json={"code": other_code, "body": "Espera"})

    response = _bulk(client, [{"id": i, "last_message_id": rows[i]["last_message_id"]}
                              for i in (first, first, second, unread, portal)] + [{"id": 999999, "last_message_id": 1}])
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["resolved"] == [first, second]
    assert [(r["id"], r["detail"]) for r in result["refused"]] == [
        (unread, UNREAD), (portal, "Solo se resuelven en grupo las consultas sin sesión que siguen sin resolver."),
        (999999, support_copy.NOT_FOUND)]
    statuses = {t.id: (t.status, t.assigned_to_id is not None) for t in db_session.query(SupportTicket)}
    assert statuses[first] == statuses[second] == ("resuelto", True)
    assert statuses[unread] == statuses[portal] == ("nuevo", False)
    assert client.post(f"{PUBLIC}/lookup", json={"code": code}).json()["messages"][-1]["body"].startswith("Cerramos")
    # A resolved one is not resolved again.
    again = _bulk(client, [{"id": first, "last_message_id": shown(db_session, first)}]).json()
    assert again["resolved"] == [] and len(again["refused"]) == 1


@pytest.mark.parametrize("body,count", [("", 1), ("x" * 4001, 1), ("ok", 0), ("ok", 101)])
def test_the_limits_of_a_group(client, db_session, world, body, count):
    _, ticket_id = _public(client, db_session)
    response = _bulk(client, [{"id": ticket_id, "last_message_id": 10_000}] * count, body)
    assert response.status_code == 422
    assert db_session.get(SupportTicket, ticket_id).status == "nuevo"


@pytest.mark.parametrize("who,expected", [("none", 401), ("student", 401)])
def test_only_staff_resolve_a_group(client, db_session, world, who, expected):
    _, ticket_id = _public(client, db_session)
    client.headers.pop("Authorization")
    headers = world[2] if who == "student" else {}
    response = client.post(f"{STAFF}/tickets/resolve", headers=headers,
                           json={"body": "x", "tickets": [{"id": ticket_id, "last_message_id": 10_000}]})
    assert response.status_code == expected
    assert db_session.get(SupportTicket, ticket_id).status == "nuevo"


# ── Hidden text and malformed bodies ─────────────────────────────────────────

@pytest.mark.parametrize("name", ["ㅤ", "ᅟᅠ", "ﾠ", "⠀⠀", "͏", " ㅤ "])
def test_an_invisible_name_is_refused(client, db_session, world, name):
    response = client.post(f"{PUBLIC}/tickets", json={"document_number": "1", "name": name, "body": "No entro"})
    assert response.status_code == 422 and response.json()["detail"].startswith("Escribe tu nombre")
    assert db_session.query(SupportTicket).count() == 0
    assert support_rules.clean_text(f"A{name.strip()}na") == "Ana"


@pytest.mark.parametrize("language", ["es", "pt-BR"])
def test_very_nested_json_answers_in_the_language_of_the_person(client, db_session, world, language):
    payload = '{"code":' + "[" * 15_000 + "]" * 15_000 + "}"
    response = client.post(f"{PUBLIC}/lookup", content=payload,
                           headers={"Content-Type": "application/json", "Accept-Language": language})
    assert response.status_code == 422, response.text
    assert response.json()["detail"] == student_i18n.translate(support_copy.INVALID_FORM, language)


# ── One word for the student, and the subject in notices ─────────────────────

def test_notices_name_the_subject_and_every_student_text_says_consulta():
    for template in (notification_copy.SUPPORT_ANSWERED, notification_copy.SUPPORT_CLOSED):
        assert "{subject}" in template and "{number}" not in template
        said = template.format(subject="Mi beca «2027»")
        translated = student_i18n.translate(said, "pt-BR")
        assert translated != said and "Mi beca «2027»" in translated
    spanish = [value for name, value in vars(support_copy).items() if name.isupper()]
    spanish += [notification_copy.SUPPORT_ANSWERED_TITLE, notification_copy.SUPPORT_ANSWERED,
                notification_copy.SUPPORT_CLOSED_TITLE, notification_copy.SUPPORT_CLOSED]
    for text in spanish:
        assert "ticket" not in text.lower()
        assert "chamado" not in student_i18n.translate(text, "pt-BR").lower()
