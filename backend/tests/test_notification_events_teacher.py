"""Teacher notification events: billing published, new contract version and a message from Registro (push-notifications S1)."""
from __future__ import annotations

from datetime import date
from types import SimpleNamespace

import pytest
from sqlalchemy.exc import IntegrityError

from app.models.contract import ContractDocument
from app.models.notification import Notification
from app.models.user import User
from app.services import chat_service
from app.services import contract_ledger_service as ledger
from tests.notification_support import bearer, make_teacher, teacher_notifications
from tests.routers.test_billing_publication_email import (
    _seed_approved_planilla, _seed_approved_practice_planilla, _seed_docente,
)
from tests.routers.test_chat import _upload, chat_dir  # noqa: F401 - fixture
from tests.test_contract_ledger import _source, contract_sources  # noqa: F401 - fixture


@pytest.fixture
def silent_email(monkeypatch):
    import app.routers.billing_publication as billing_publication_router

    class NoEmail:
        def send_billing_published(self, publication, docente_users):
            return SimpleNamespace(eligible=0, sent=0, failed=0, skipped=0)

    monkeypatch.setattr(billing_publication_router, "EmailService", NoEmail)


# ── (1) billing published, theory and practice ───────────────────────────────

def test_publishing_the_billing_notifies_each_docente_with_their_net_amount_and_a_link(
    client, db_session, silent_email,
):
    _seed_approved_planilla(db_session)
    docente = _seed_docente(db_session, ci="EMAIL-DOC-1", email="docente@example.com")
    absent = _seed_docente(db_session, ci="EMAIL-DOC-ABSENT", email="absent@example.com")

    response = client.post("/api/billing/publish", json={"month": 5, "year": 2026})

    assert response.status_code == 200, response.text
    [notice] = teacher_notifications(db_session, docente)
    assert (notice.notification_type, notice.title, notice.url) == (
        "billing_published", "Facturación Mayo 2026 publicada", "/portal/planilla")
    assert notice.message == (
        "El monto a facturar para Mayo 2026 ya está disponible: Bs 560.00. Revisa tu portal para ver el detalle.")
    assert (notice.reference_month, notice.reference_year, notice.is_read) == (5, 2026, False)
    assert teacher_notifications(db_session, absent) == []


def test_publishing_the_practice_billing_notifies_with_the_practice_amount(client, db_session, silent_email):
    _seed_approved_practice_planilla(db_session)
    docente = _seed_docente(db_session, ci="PRACTICE-DOC-1", email="practice@example.com")

    response = client.post("/api/billing/practice/publish", json={"month": 5, "year": 2026})

    assert response.status_code == 200, response.text
    [notice] = teacher_notifications(db_session, docente)
    assert (notice.notification_type, notice.title, notice.url) == (
        "practice_billing_published", "Facturación de prácticas Mayo 2026 publicada", "/portal/planilla")
    assert notice.message == (
        "El monto a facturar por prácticas para Mayo 2026 ya está disponible: Bs 400.00. "
        "Revisa tu portal para ver el detalle.")


def test_a_refused_second_publication_creates_no_notification(client, db_session, silent_email):
    _seed_approved_planilla(db_session)
    docente = _seed_docente(db_session, ci="EMAIL-DOC-1", email="docente@example.com")
    assert client.post("/api/billing/publish", json={"month": 5, "year": 2026}).status_code == 200

    again = client.post("/api/billing/publish", json={"month": 5, "year": 2026})

    assert again.status_code == 409
    assert len(teacher_notifications(db_session, docente)) == 1


# ── (2) a new contract version ───────────────────────────────────────────────

def _issue(db_session):
    return ledger.issue_contract(db_session, teacher_ci="CONTRACT-1", academic_period="I/2026", department="Pando")


def _contract_user(db_session) -> User:
    user = User(ci="USER-CONTRACT-1", full_name="Docente Contrato", password_hash="x", role="docente",
                teacher_ci="CONTRACT-1", is_active=True)
    db_session.add(user)
    db_session.commit()
    return user


def test_issuing_a_new_contract_notifies_the_teacher_once_and_a_new_version_notifies_again(
    db_session, contract_sources,
):
    _teacher, theory, _practice, state = contract_sources
    user = _contract_user(db_session)

    first = _issue(db_session)

    [notice] = teacher_notifications(db_session, user)
    assert (notice.notification_type, notice.title, notice.url, notice.is_read) == (
        "contract_issued", "Se emitió tu contrato", "/portal", False)
    assert notice.message == "Se emitió la versión 1 de tu contrato del período I/2026. Consulta con Administración."

    state["theory"] = [_source(theory, activity="theory", hours=2, effective_from=date(2026, 3, 16))]
    second = _issue(db_session)

    assert second.id != first.id
    assert [n.message for n in teacher_notifications(db_session, user)] == [
        "Se emitió la versión 1 de tu contrato del período I/2026. Consulta con Administración.",
        "Se emitió la versión 2 de tu contrato del período I/2026. Consulta con Administración.",
    ]


def test_the_idempotent_return_of_an_unchanged_contract_creates_no_notification(db_session, contract_sources):
    user = _contract_user(db_session)
    first = _issue(db_session)

    replay = _issue(db_session)

    assert replay.id == first.id
    assert db_session.query(ContractDocument).count() == 1
    assert len(teacher_notifications(db_session, user)) == 1


def test_a_concurrent_issuer_replay_after_an_integrity_error_creates_no_notification(
    db_session, contract_sources, monkeypatch,
):
    _teacher, theory, _practice, state = contract_sources
    user = _contract_user(db_session)
    v1 = _issue(db_session)
    state["theory"] = [_source(theory, activity="theory", hours=2, effective_from=date(2026, 3, 16))]
    v2 = _issue(db_session)
    assert len(teacher_notifications(db_session, user)) == 2

    # Another process already stored v2 while this one still saw only v1 (stale history): its insert collides.
    monkeypatch.setattr(ledger, "_load_history", lambda *_args, **_kwargs: [v1])
    replay = _issue(db_session)

    assert replay.id == v2.id
    assert db_session.query(ContractDocument).count() == 2
    assert len(teacher_notifications(db_session, user)) == 2


def test_a_teacher_without_an_account_is_not_notified_and_the_contract_is_still_issued(db_session, contract_sources):
    document = _issue(db_session)

    assert document.id is not None
    assert db_session.query(Notification).count() == 0


def test_a_rolled_back_issue_leaves_no_notification(db_session, contract_sources, monkeypatch):
    user = _contract_user(db_session)
    real_commit = db_session.commit

    def failing_commit():
        db_session.commit = real_commit
        raise IntegrityError("insert", {}, Exception("duplicate"))

    monkeypatch.setattr(db_session, "commit", failing_commit)

    with pytest.raises(ledger.ContractIssuanceError):
        _issue(db_session)

    assert teacher_notifications(db_session, user) == []
    assert db_session.query(ContractDocument).count() == 0


# ── (3) a message from Registro in the chat ──────────────────────────────────

def _conversation(db_session, user):
    conversation = chat_service.get_or_create_conversation(db_session, user.teacher_ci)
    db_session.commit()
    return conversation


def test_a_staff_reply_notifies_the_teacher_and_a_teacher_message_does_not(client, db_session, chat_dir):
    user = make_teacher(db_session, "CHAT-1")
    conversation = _conversation(db_session, user)

    sent = client.post(f"/api/chat/conversations/{conversation.id}/messages", data={"body": "  Pasa por oficina  "})
    assert sent.status_code == 201, sent.text

    [notice] = teacher_notifications(db_session, user)
    assert (notice.notification_type, notice.title, notice.url, notice.is_read) == (
        "chat_message", "Nuevo mensaje de Registro", "/portal/chat", False)
    assert notice.message == "Pasa por oficina"

    reply = client.post("/api/chat/me/messages", data={"body": "Gracias"}, headers=bearer(user))
    assert reply.status_code == 201, reply.text
    assert len(teacher_notifications(db_session, user)) == 1
    assert db_session.query(Notification).count() == 1


def test_a_long_reply_is_cut_and_an_attachment_only_reply_says_so(client, db_session, chat_dir):
    user = make_teacher(db_session, "CHAT-2")
    conversation = _conversation(db_session, user)
    path = f"/api/chat/conversations/{conversation.id}/messages"

    assert client.post(path, data={"body": "x" * 500}).status_code == 201
    png = _upload("foto.png", b"\x89PNG\r\n\x1a\n" + b"0" * 32, "image/png")
    assert client.post(path, data={"body": ""}, files=[png]).status_code == 201

    long_notice, attachment_notice = teacher_notifications(db_session, user)
    assert long_notice.message == "x" * 139 + "…"
    assert attachment_notice.message == "Registro te envió un archivo adjunto."


def test_a_rejected_staff_message_creates_no_notification(client, db_session, chat_dir):
    user = make_teacher(db_session, "CHAT-3")
    conversation = _conversation(db_session, user)

    empty = client.post(f"/api/chat/conversations/{conversation.id}/messages", data={"body": "   "})

    assert empty.status_code == 422
    assert teacher_notifications(db_session, user) == []


def test_the_notification_of_a_staff_reply_is_visible_in_the_teacher_portal(client, db_session, chat_dir):
    user = make_teacher(db_session, "CHAT-4")
    conversation = _conversation(db_session, user)
    client.post(f"/api/chat/conversations/{conversation.id}/messages", data={"body": "Hola"})

    items = client.get("/api/portal/notifications", headers=bearer(user)).json()

    assert [(i["title"], i["url"], i["is_read"]) for i in items] == [("Nuevo mensaje de Registro", "/portal/chat", False)]
    assert client.get("/api/portal/notifications/unread-count", headers=bearer(user)).json() == {"count": 1}
