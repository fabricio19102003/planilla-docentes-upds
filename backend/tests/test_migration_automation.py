"""Consent, limits, validity, tickets, reopening and recorded verifications of migratory documents (ai-migratory-review)."""
from __future__ import annotations

from datetime import date, datetime, timedelta

import pytest
import sqlalchemy as sa
from sqlalchemy.exc import IntegrityError

from app.models.activity_log import ActivityLog
from app.models.migration_documents import (
    StudentMigrationSubmission, StudentMigrationTicket, StudentMigrationVerification,
)
from app.models.push_notifications import StudentNotification
from app.models.student_portal import ReenrollmentRequest
from app.services import migration_verifications
from app.services.migration_rules import ExtractedDocument
from tests.test_migration_documents import ADMIN as DOCS, _foreign
from tests.test_reenrollment_api import _group, _ready, _student_token, _window
from tests.test_student_accounts import _as
from tests.test_student_migration_submissions import (  # noqa: F401 - fixtures
    PDF, PNG, PORTAL, TODAY, _approve, _upload, foreign, isolated,
)

SETTINGS = f"{DOCS}/settings"
QUEUE = f"{DOCS}/review-queue"
CONSTANCIA = "constancia_tramite"
PT = {"Accept-Language": "pt-BR"}


def _new(client, token, alternative="visto_fronterizo"):
    response = _upload(client, token, alternative=alternative)
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _row(db_session, submission_id):
    db_session.expire_all()
    return db_session.get(StudentMigrationSubmission, submission_id)


def _reject(client, submission_id, reason="Foto borrosa"):
    return client.post(f"{DOCS}/submissions/{submission_id}/reject", json={"reason": reason})


def _reopen(client, submission_id, reason="Revisar de nuevo"):
    return client.post(f"{DOCS}/submissions/{submission_id}/reopen", json={"reason": reason})


def _queue(client, **params):
    response = client.get(QUEUE, params=params)
    assert response.status_code == 200, response.text
    return response.json()


def _logs(db_session, action):
    return db_session.query(ActivityLog).filter(ActivityLog.action == action).all()


def _notices(db_session):
    return db_session.query(StudentNotification).order_by(StudentNotification.id).all()


def _extracted(student, **changes):
    values = {"document_type": "visto_fronterizo", "holder_name": student.full_name,
              "expires_on": TODAY + timedelta(days=200), "legible": True, "blurry": False, "damaged": False}
    return ExtractedDocument(**{**values, **changes})


def _record(db_session, submission_id, extracted, mode="activa"):
    row = migration_verifications.record_result(
        db_session, submission_id, extracted, mode=mode, provider="fake", model="fake-1", today=TODAY)
    db_session.flush()
    return row


# ── S2, S8: settings ─────────────────────────────────────────────────────────

def test_the_settings_start_at_their_defaults(client):
    assert client.get(SETTINGS).json() == {"proof_validity_days": 90, "daily_upload_limit": 5}


@pytest.mark.parametrize("days,limit", [(1, 1), (365, 20)])
def test_the_settings_are_saved_within_their_ranges_and_logged(client, db_session, days, limit):
    body = {"proof_validity_days": days, "daily_upload_limit": limit}

    response = client.put(SETTINGS, json=body)

    assert (response.status_code, response.json()) == (200, body)
    assert client.get(SETTINGS).json() == body
    (entry,) = _logs(db_session, "update_migration_review_settings")
    assert entry.details == {"before": {"proof_validity_days": 90, "daily_upload_limit": 5}, "after": body}
    assert entry.user_id is not None


@pytest.mark.parametrize("days,limit,detail", [
    (0, 5, "Los días de vigencia deben ser un número entre 1 y 365"),
    (366, 5, "Los días de vigencia deben ser un número entre 1 y 365"),
    (90, 0, "El límite diario de envíos debe ser un número entre 1 y 20"),
    (90, 21, "El límite diario de envíos debe ser un número entre 1 y 20"),
])
def test_a_setting_out_of_range_is_refused_and_nothing_changes(client, db_session, days, limit, detail):
    response = client.put(SETTINGS, json={"proof_validity_days": days, "daily_upload_limit": limit})

    assert (response.status_code, response.json()["detail"]) == (422, detail)
    assert client.get(SETTINGS).json() == {"proof_validity_days": 90, "daily_upload_limit": 5}
    assert _logs(db_session, "update_migration_review_settings") == []


@pytest.mark.parametrize("value", [True, "60", 45.0, 45.5, None])
def test_the_settings_only_accept_whole_numbers(client, db_session, value):
    for body in ({"proof_validity_days": value, "daily_upload_limit": 5},
                 {"proof_validity_days": 90, "daily_upload_limit": value}):
        assert client.put(SETTINGS, json=body).status_code == 422
    assert client.get(SETTINGS).json() == {"proof_validity_days": 90, "daily_upload_limit": 5}
    assert _logs(db_session, "update_migration_review_settings") == []


def test_the_settings_and_the_reopening_are_admin_only(client, db_session):
    token = _student_token(client, _foreign(db_session, "ACC-9"))
    authorization = client.headers.pop("Authorization")
    try:
        for headers in ({}, _as(token)):
            assert client.get(SETTINGS, headers=headers).status_code == 401
            assert client.put(SETTINGS, headers=headers, json={}).status_code == 401
            assert client.post(f"{DOCS}/submissions/1/reopen", headers=headers,
                               json={"reason": "Revisar de nuevo"}).status_code == 401
    finally:
        client.headers["Authorization"] = authorization


# ── S2: validity of a proof approved by Registro ─────────────────────────────

def test_a_proof_without_expiry_expires_after_the_configured_days_from_its_issue(client, db_session, foreign):
    _student, token = foreign
    client.put(SETTINGS, json={"proof_validity_days": 30, "daily_upload_limit": 5})
    submission_id = _new(client, token, CONSTANCIA)
    issued = TODAY - timedelta(days=30)  # it expires today, still valid

    response = _approve(client, submission_id, issued_on=issued.isoformat())

    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["issued_on"], body["expires_on"], body["decision_source"]) == (
        issued.isoformat(), TODAY.isoformat(), "registro")
    (entry,) = _logs(db_session, "approve_migration_submission")
    assert (entry.details["issued_on"], entry.details["decision_source"]) == (issued.isoformat(), "registro")


def test_without_an_issue_date_the_proof_counts_from_the_upload_date_in_bolivia(client, db_session, foreign):
    _student, token = foreign
    submission_id = _new(client, token, CONSTANCIA)
    # 12 September 02:00 UTC is still 11 September in Bolivia; 90 days later is TODAY.
    _row(db_session, submission_id).created_at = datetime(2026, 9, 12, 2, 0)
    db_session.flush()

    response = _approve(client, submission_id)

    assert response.status_code == 200, response.text
    assert (response.json()["expires_on"], response.json()["issued_on"]) == (TODAY.isoformat(), None)


@pytest.mark.parametrize("body,created_at", [
    ({"issued_on": (TODAY - timedelta(days=91)).isoformat()}, None),
    ({}, datetime(2026, 9, 11, 2, 0)),  # 10 September in Bolivia: expired yesterday
])
def test_a_computed_expiry_in_the_past_asks_for_an_explicit_date(client, db_session, foreign, body, created_at):
    _student, token = foreign
    submission_id = _new(client, token, CONSTANCIA)
    if created_at:
        _row(db_session, submission_id).created_at = created_at
        db_session.flush()

    response = _approve(client, submission_id, **body)

    assert (response.status_code, response.json()["detail"]) == (
        422, "La constancia ya venció según la vigencia configurada; indica la fecha de vencimiento")
    assert _row(db_session, submission_id).status == "en_revision"
    explicit = _approve(client, submission_id, expires_on=TODAY.isoformat(), **body)
    assert (explicit.status_code, explicit.json()["expires_on"]) == (200, TODAY.isoformat())


def test_an_explicit_expiry_wins_over_the_issue_date(client, foreign):
    _student, token = foreign
    submission_id = _new(client, token, CONSTANCIA)
    expires = (TODAY + timedelta(days=400)).isoformat()

    response = _approve(client, submission_id, issued_on=TODAY.isoformat(), expires_on=expires)

    assert (response.json()["expires_on"], response.json()["issued_on"]) == (expires, TODAY.isoformat())


def test_a_future_issue_date_is_refused(client, db_session, foreign):
    _student, token = foreign
    submission_id = _new(client, token, CONSTANCIA)

    response = _approve(client, submission_id, issued_on=(TODAY + timedelta(days=1)).isoformat())

    assert (response.status_code, response.json()["detail"]) == (422, "La fecha de emisión no puede ser futura")
    assert _row(db_session, submission_id).status == "en_revision"


def test_other_alternatives_keep_no_expiry_and_approved_ones_do_not_change(client, db_session, foreign):
    _student, token = foreign
    other = _new(client, token)
    assert _approve(client, other, issued_on=TODAY.isoformat()).json()["expires_on"] is None
    proof = _new(client, token, CONSTANCIA)
    expires = _approve(client, proof, issued_on=TODAY.isoformat()).json()["expires_on"]

    client.put(SETTINGS, json={"proof_validity_days": 1, "daily_upload_limit": 5})

    assert expires == (TODAY + timedelta(days=90)).isoformat()
    assert _row(db_session, proof).expires_on.isoformat() == expires


def test_a_rejection_by_registro_records_its_source(client, db_session, foreign):
    _student, token = foreign
    submission_id = _new(client, token)

    assert _reject(client, submission_id).json()["decision_source"] == "registro"


# ── S9: consent ──────────────────────────────────────────────────────────────

@pytest.mark.parametrize("version", [None, "", "2025-01", "2026-12", "2026-12.2 "])
def test_an_upload_without_the_current_consent_stores_nothing(client, db_session, foreign, tmp_path, version):
    _student, token = foreign
    data = {"alternative": "visto_fronterizo"}
    if version is not None:
        data["consent_version"] = version

    response = client.post(PORTAL, headers=_as(token), data=data, files={"file": ("a.png", PNG, "image/png")})

    assert (response.status_code, response.json()["detail"]) == (
        422, "Para enviar tu documento tienes que aceptar el uso de tus datos; recarga la página e inténtalo de nuevo")
    assert db_session.query(StudentMigrationSubmission).count() == 0
    assert not list((tmp_path / "uploads").rglob("*.*"))


def test_the_accepted_consent_and_its_time_are_saved(client, db_session, foreign):
    _student, token = foreign
    before = datetime.utcnow()
    listing = client.get(PORTAL, headers=_as(token)).json()
    assert listing["consent_version"] == "2026-12.2"

    row = _row(db_session, _new(client, token))

    assert row.consent_version == "2026-12.2"
    assert before <= row.consented_at <= datetime.utcnow()
    assert before <= row.created_at <= datetime.utcnow()


# ── S8: daily upload limit ───────────────────────────────────────────────────

def _old_upload(db_session, student, hours, minutes=0):
    db_session.add(StudentMigrationSubmission(
        student_id=student.id, alternative="visto_fronterizo", file_path="x/x.png", original_name="x.png",
        content_type="image/png", size_bytes=1, status="rechazado",
        created_at=datetime.utcnow() - timedelta(hours=hours, minutes=minutes)))
    db_session.flush()


def test_the_uploads_of_the_last_24_hours_are_limited(client, db_session, foreign, tmp_path):
    student, token = foreign
    client.put(SETTINGS, json={"proof_validity_days": 90, "daily_upload_limit": 2})
    _old_upload(db_session, student, hours=24, minutes=1)  # outside the window
    _old_upload(db_session, student, hours=23, minutes=59)
    assert _upload(client, token).status_code == 201  # one below the limit
    _reject(client, db_session.query(StudentMigrationSubmission.id).filter_by(status="en_revision").scalar())

    response = _upload(client, token)

    assert (response.status_code, response.json()["detail"]) == (
        429, "Alcanzaste el máximo de 2 envíos en 24 horas. Vuelve a intentarlo más tarde.")
    assert db_session.query(StudentMigrationSubmission).count() == 3
    assert len(list((tmp_path / "uploads").rglob("*.*"))) == 2  # front and back
    portuguese = client.post(PORTAL, headers={**_as(token), **PT},
                             data={"alternative": "visto_fronterizo", "consent_version": "2026-12.2"},
                             files={"file": ("a.pdf", PDF, "application/pdf"),
                                    "file_back": ("b.pdf", PDF, "application/pdf")})
    assert portuguese.json()["detail"] == "Você atingiu o máximo de 2 envios em 24 horas. Tente novamente mais tarde."


def test_another_students_uploads_do_not_count(client, db_session, foreign):
    _student, token = foreign
    client.put(SETTINGS, json={"proof_validity_days": 90, "daily_upload_limit": 1})
    _old_upload(db_session, _foreign(db_session, "FOR-3"), hours=1)

    assert _upload(client, token).status_code == 201


# ── S1: tickets and Registro's decision ──────────────────────────────────────

@pytest.mark.parametrize("decide", [_approve, _reject])
def test_a_decision_by_registro_resolves_the_open_ticket(client, db_session, foreign, decide):
    student, token = foreign
    submission_id = _new(client, token)
    _record(db_session, submission_id, _extracted(student, holder_name=None))

    assert decide(client, submission_id).status_code == 200

    db_session.expire_all()
    (ticket,) = db_session.query(StudentMigrationTicket).all()
    assert (ticket.status, ticket.resolved_by is not None, ticket.resolved_at is not None) == ("resuelto", True, True)


def test_the_database_keeps_at_most_one_open_ticket_per_submission(client, db_session, foreign):
    _student, token = foreign
    submission_id = _new(client, token)
    make = lambda status: StudentMigrationTicket(  # noqa: E731
        submission_id=submission_id, status=status, origin="verificacion", reasons=[], opened_at=datetime.utcnow())
    db_session.add_all([make("resuelto"), make("abierto")])
    db_session.flush()
    db_session.add(make("abierto"))
    with pytest.raises(IntegrityError):
        db_session.flush()
    db_session.rollback()


# ── S5, S6: recorded verifications ───────────────────────────────────────────

def test_a_shadow_result_is_stored_and_changes_nothing(client, db_session, foreign):
    student, token = foreign
    submission_id = _new(client, token)

    row = _record(db_session, submission_id, _extracted(student), mode="sombra")

    assert (row.mode, row.outcome, row.reasons, row.provider, row.model, row.rules_version) == (
        "sombra", "aprobar", [], "fake", "fake-1", "1")
    assert row.extracted["holder_name"] == student.full_name
    assert row.extracted["expires_on"] == (TODAY + timedelta(days=200)).isoformat()
    item = _row(db_session, submission_id)
    assert (item.status, item.decision_source, item.expires_on) == ("en_revision", None, None)
    assert db_session.query(StudentMigrationTicket).count() == 0 and _notices(db_session) == []
    (queued,) = _queue(client)["items"]
    assert (queued["verification"], queued["ticket"]) == (None, None)
    listing = client.get(PORTAL, headers=_as(token)).json()
    assert not {"verification", "ticket"} & set(listing["items"][0])


def test_an_active_approval_is_automatic_logged_without_user_and_does_not_name_registro(client, db_session, foreign):
    student, token = foreign
    submission_id = _new(client, token)

    _record(db_session, submission_id, _extracted(student, issued_on=date(2026, 1, 2)))

    item = _row(db_session, submission_id)
    assert (item.status, item.decision_source, item.reviewed_by, item.reviewed_at is not None) == (
        "aprobado", "automatica", None, True)
    assert (item.issued_on, item.expires_on) == (date(2026, 1, 2), TODAY + timedelta(days=200))
    (entry,) = _logs(db_session, "auto_approve_migration_submission")
    assert (entry.user_id, entry.details["submission_id"], entry.details["outcome"]) == (None, submission_id, "aprobar")
    assert student.full_name not in str(entry.details)
    (notice,) = _notices(db_session)
    assert notice.notification_type == "migration_document_approved" and "Registro" not in notice.message
    portuguese = client.get("/api/student-portal/notifications", headers={**_as(token), **PT}).json()[0]
    assert portuguese["message"] == "Seu documento migratório foi aprovado."


def test_an_active_rejection_explains_the_reasons_in_the_students_language(client, db_session, foreign):
    student, token = foreign
    submission_id = _new(client, token)

    _record(db_session, submission_id, _extracted(student, blurry=True, damaged=True))

    reason = "La imagen se ve borrosa.\nEl documento se ve deteriorado."
    item = _row(db_session, submission_id)
    assert (item.status, item.decision_source, item.reviewed_by, item.rejection_reason, item.expires_on) == (
        "rechazado", "automatica", None, reason, None)
    assert len(_logs(db_session, "auto_reject_migration_submission")) == 1
    (notice,) = _notices(db_session)
    assert notice.message == f"Tu documento migratorio no fue aceptado. Motivo: {reason}"
    translated = "A imagem está desfocada.\nO documento está deteriorado."
    listing = client.get(PORTAL, headers={**_as(token), **PT}).json()
    assert listing["items"][0]["rejection_reason"] == translated
    portuguese = client.get("/api/student-portal/notifications", headers={**_as(token), **PT}).json()[0]
    assert portuguese["message"] == f"Seu documento migratório não foi aceito. Motivo: {translated}"


def test_a_doubtful_active_result_opens_a_ticket_that_the_queue_shows(client, db_session, foreign):
    student, token = foreign
    submission_id = _new(client, token)

    _record(db_session, submission_id, _extracted(student, holder_name=None, expires_on=None))

    assert _row(db_session, submission_id).status == "en_revision"
    assert _notices(db_session) == []
    body = _queue(client, status="con_ticket")
    assert body["counts"]["con_ticket"] == 1
    (item,) = body["items"]
    assert item["effective_status"] == "en_revision"
    reasons = [{"code": "falta_nombre", "label": "No se encontró el nombre del titular"},
               {"code": "falta_vencimiento", "label": "No se encontró la fecha de vencimiento"}]
    ticket = item["ticket"]
    assert (ticket["origin"], ticket["reasons"], ticket["note"]) == ("verificacion", reasons, None)
    assert ticket["id"] and ticket["opened_at"]
    verification = item["verification"]
    assert (verification["outcome"], verification["reasons"]) == ("ticket", reasons)
    assert verification["extracted"]["document_type"] == "visto_fronterizo" and verification["created_at"]


def test_the_queue_shows_the_latest_active_verification_only(client, db_session, foreign):
    student, token = foreign
    submission_id = _new(client, token)
    _record(db_session, submission_id, _extracted(student, holder_name=None))
    _record(db_session, submission_id, _extracted(student, expires_on=None))
    _record(db_session, submission_id, _extracted(student), mode="sombra")

    (item,) = _queue(client)["items"]

    assert [r["code"] for r in item["verification"]["reasons"]] == ["falta_vencimiento"]


def test_an_open_ticket_leaves_the_decision_to_registro(client, db_session, foreign):
    student, token = foreign
    submission_id = _new(client, token)
    _record(db_session, submission_id, _extracted(student, holder_name=None))

    _record(db_session, submission_id, _extracted(student))  # a retry that would approve

    assert _row(db_session, submission_id).status == "en_revision"
    assert db_session.query(StudentMigrationVerification).count() == 2
    assert db_session.query(StudentMigrationTicket).count() == 1


def test_a_result_for_a_decided_submission_is_only_stored(client, db_session, foreign):
    student, token = foreign
    submission_id = _new(client, token)
    _reject(client, submission_id)
    notices = len(_notices(db_session))

    row = _record(db_session, submission_id, _extracted(student))

    assert row.id and row.outcome == "aprobar"
    item = _row(db_session, submission_id)
    assert (item.status, item.decision_source) == ("rechazado", "registro")
    assert len(_notices(db_session)) == notices and _logs(db_session, "auto_approve_migration_submission") == []


def test_the_verification_uses_the_configured_validity_and_the_students_name(client, db_session, foreign):
    student, token = foreign
    client.put(SETTINGS, json={"proof_validity_days": 10, "daily_upload_limit": 5})
    submission_id = _new(client, token, CONSTANCIA)

    _record(db_session, submission_id, _extracted(
        student, document_type=CONSTANCIA, issued_on=TODAY - timedelta(days=3), expires_on=None))

    item = _row(db_session, submission_id)
    assert (item.status, item.expires_on) == ("aprobado", TODAY + timedelta(days=7))


def test_a_verification_of_an_unknown_submission_is_refused(db_session, foreign):
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as error:
        _record(db_session, 999999, _extracted(foreign[0]))
    assert error.value.status_code == 404


# ── S7: reopening ────────────────────────────────────────────────────────────

@pytest.mark.parametrize("decide,previous", [(_approve, "aprobado"), (_reject, "rechazado")])
def test_reopening_returns_the_document_to_review_with_a_ticket(client, db_session, foreign, decide, previous):
    _student, token = foreign
    submission_id = _new(client, token, CONSTANCIA)
    body = {"issued_on": TODAY.isoformat()} if decide is _approve else {}
    assert (decide(client, submission_id, **body) if decide is _approve else decide(client, submission_id)).status_code == 200

    response = _reopen(client, submission_id, "  Error al revisar  ")

    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["status"], body["expires_on"], body["issued_on"], body["decision_source"], body["reviewed_at"],
            body["rejection_reason"]) == ("en_revision", None, None, None, None, None)
    assert _row(db_session, submission_id).reviewed_by is None
    (item,) = _queue(client, status="con_ticket")["items"]
    assert (item["ticket"]["origin"], item["ticket"]["reasons"], item["ticket"]["note"]) == (
        "reapertura", [], "Error al revisar")
    ticket = db_session.query(StudentMigrationTicket).one()
    assert ticket.opened_by is not None
    (entry,) = _logs(db_session, "reopen_migration_submission")
    assert entry.details["before"]["status"] == previous and entry.details["before"]["decision_source"] == "registro"
    assert entry.details["reason"] == "Error al revisar" and entry.user_id is not None
    notice = _notices(db_session)[-1]
    assert notice.message == "Tu documento migratorio está nuevamente en revisión. Te avisaremos cuando haya una respuesta."
    portuguese = client.get("/api/student-portal/notifications", headers={**_as(token), **PT}).json()[0]
    assert portuguese["title"] == "Seu documento migratório voltou para análise"
    listing = client.get(PORTAL, headers=_as(token)).json()
    assert "Error al revisar" not in str(listing)


def test_an_automatic_decision_can_be_reopened_and_the_system_does_not_override_it(client, db_session, foreign):
    student, token = foreign
    submission_id = _new(client, token)
    _record(db_session, submission_id, _extracted(student))
    assert _reopen(client, submission_id).status_code == 200

    _record(db_session, submission_id, _extracted(student))

    assert _row(db_session, submission_id).status == "en_revision"


@pytest.mark.parametrize("reason,status", [("abcd", 422), ("x" * 501, 422), ("abcde", 200), ("x" * 500, 200)])
def test_the_reopening_reason_is_between_5_and_500_characters(client, db_session, foreign, reason, status):
    _student, token = foreign
    submission_id = _new(client, token)
    _approve(client, submission_id)

    assert _reopen(client, submission_id, reason).status_code == status
    assert _row(db_session, submission_id).status == ("en_revision" if status == 200 else "aprobado")


def test_only_a_decided_document_without_another_in_review_is_reopened(client, db_session, foreign):
    _student, token = foreign
    first = _new(client, token)
    in_review = _reopen(client, first)
    assert (in_review.status_code, in_review.json()["detail"]) == (
        409, "Solo se puede reabrir un documento aprobado o rechazado")
    _reject(client, first)
    _new(client, token)

    response = _reopen(client, first)

    assert (response.status_code, response.json()["detail"]) == (409, "El estudiante ya tiene otro documento en revisión")
    assert _row(db_session, first).status == "rechazado"
    assert db_session.query(StudentMigrationTicket).count() == 0
    assert _logs(db_session, "reopen_migration_submission") == []
    assert _reopen(client, 999999).status_code == 404


def test_a_concurrent_upload_during_the_reopening_is_a_conflict(client, db_session, foreign, monkeypatch):
    from app.services import migration_submissions

    _student, token = foreign
    first = _new(client, token)
    _reject(client, first)
    _new(client, token)
    # The upload committed between the check and the write: only the partial unique index sees it.
    monkeypatch.setattr(migration_submissions, "_in_review", lambda db, student_id: False)

    response = _reopen(client, first)

    assert (response.status_code, response.json()["detail"]) == (409, "El estudiante ya tiene otro documento en revisión")


def test_reopening_never_touches_the_re_enrollment_request(client, db_session, foreign):
    student, token = foreign
    submission_id = _new(client, token)
    _approve(client, submission_id)
    group = _group(db_session, 3, "M-01")
    _ready(db_session, group)
    window = _window(client)
    request = ReenrollmentRequest(student_id=student.id, window_id=window["id"], target_semester=3,
                                  main_group_id=group.id, status="pendiente", snapshot={}, submitted_at=datetime.utcnow())
    db_session.add(request)
    db_session.flush()

    assert _reopen(client, submission_id).status_code == 200

    db_session.expire_all()
    assert (request.status, request.main_group_id) == ("pendiente", group.id)


# ── Review queue ─────────────────────────────────────────────────────────────

def test_the_queue_reports_the_validity_and_the_decision_data(client, db_session, foreign):
    _student, token = foreign
    client.put(SETTINGS, json={"proof_validity_days": 45, "daily_upload_limit": 5})
    submission_id = _new(client, token, CONSTANCIA)
    _approve(client, submission_id, issued_on=TODAY.isoformat())

    body = _queue(client, status="aprobado")

    assert body["proof_validity_days"] == 45
    assert body["counts"]["con_ticket"] == 0
    (item,) = body["items"]
    assert (item["issued_on"], item["decision_source"], item["ticket"], item["verification"]) == (
        TODAY.isoformat(), "registro", None, None)
    assert _queue(client, status="con_ticket")["items"] == []


def test_the_queue_with_tickets_and_verifications_reads_a_constant_number_of_queries(client, db_session):
    def add(n):
        student = _foreign(db_session, f"N1-{n}")
        item = StudentMigrationSubmission(
            student_id=student.id, alternative="visto_fronterizo", file_path="x/x.png", original_name="x.png",
            content_type="image/png", size_bytes=1, status="en_revision")
        db_session.add(item)
        db_session.flush()
        _record(db_session, item.id, _extracted(student, holder_name=None))

    def run():
        db_session.expire_all()
        statements = []
        engine = db_session.get_bind()

        def count(_conn, _cursor, statement, *_args):
            statements.append(statement)

        sa.event.listen(engine, "before_cursor_execute", count)
        try:
            assert _queue(client, status="con_ticket", page_size=100)["items"][0]["ticket"]
        finally:
            sa.event.remove(engine, "before_cursor_execute", count)
        return len(statements)

    add(1)
    small = run()
    for n in range(2, 7):
        add(n)

    assert run() == small
