"""Exams SSO (S1-S2): SIPAD issues short-lived ES256 tickets that the exam system verifies with the public key."""
from __future__ import annotations

from urllib.parse import urlsplit

import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec

from app.config import Settings, settings
from app.models.academic_records import Student
from app.models.activity_log import ActivityLog
from app.models.student_portal import StudentAccount
from app.models.user import User
from app.services import exams_sso_service
from app.services.auth_service import auth_service

STAFF_URL = "/api/integrations/exams/handoff"
STUDENT_URL = "/api/student-portal/exams/handoff"
EXAMS_BASE_URL = "https://examenes.example.edu"
NOT_CONFIGURED = "La integración con el sistema de exámenes no está configurada."


@pytest.fixture(scope="module")
def key_pair():
    key = ec.generate_private_key(ec.SECP256R1())
    private_pem = key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
    ).decode()
    public_pem = key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    ).decode()
    return private_pem, public_pem


@pytest.fixture
def configured(monkeypatch, key_pair):
    monkeypatch.setattr(settings, "EXAMS_SSO_PRIVATE_KEY", key_pair[0])
    monkeypatch.setattr(settings, "EXAMS_BASE_URL", EXAMS_BASE_URL + "/")
    return key_pair[1]


def _decode(ticket, public_pem):
    return jwt.decode(ticket, public_pem, algorithms=["ES256"], audience="examenes-upds", issuer="sipad")


def _ticket_from(url):
    parts = urlsplit(url)
    assert f"{parts.scheme}://{parts.netloc}" == EXAMS_BASE_URL
    assert parts.path == "/sso" and parts.query == ""
    assert parts.fragment.startswith("ticket=")
    return parts.fragment[len("ticket="):]


def _staff(db_session, role="admin", **overrides) -> User:
    values = dict(
        ci=f"SSO-{role}-{len(overrides)}", full_name="Ana Docente", email="ana@upds.edu.bo",
        password_hash=auth_service.hash_password("Testpass123"), role=role, is_active=True,
    )
    values.update(overrides)
    user = User(**values)
    db_session.add(user)
    db_session.flush()
    return user


def _staff_headers(user):
    token = auth_service.create_access_token(data={"sub": str(user.id), "role": user.role})
    return {"Authorization": f"Bearer {token}"}


def _student(db_session, **overrides) -> Student:
    values = dict(
        document_number="SSO-9876543", document_type="CI", first_names="Lucía", last_names="Pérez Rojas",
        academic_email="lucia.perez@alumnos.upds.edu.bo", is_foreign=False,
    )
    values.update(overrides)
    student = Student(**values)
    db_session.add(student)
    db_session.flush()
    return student


def _student_headers(client, db_session, student, **account_overrides):
    values = dict(
        student_id=student.id, password_hash=auth_service.hash_password("Clave2026x"),
        must_change_password=False, is_active=True,
    )
    values.update(account_overrides)
    db_session.add(StudentAccount(**values))
    db_session.flush()
    login = client.post(
        "/api/student-portal/auth/login", json={"document_number": student.document_number, "password": "Clave2026x"}
    )
    assert login.status_code == 200, login.text
    return {"Authorization": f"Bearer {login.json()['access_token']}"}


# ── S1: the ticket ───────────────────────────────────────────────────────────


def test_staff_ticket_carries_the_exact_s1_claims(db_session, configured):
    user = _staff(db_session, "docente", ci="SSO-4455667")

    ticket = exams_sso_service.build_staff_ticket(user)

    header = jwt.get_unverified_header(ticket)
    assert header["alg"] == "ES256"
    claims = _decode(ticket, configured)
    assert set(claims) == {
        "iss", "aud", "iat", "exp", "jti", "kind", "sub", "sipad_user_id", "ci", "name", "email", "role",
    }
    assert (claims["iss"], claims["aud"], claims["kind"]) == ("sipad", "examenes-upds", "staff")
    assert claims["exp"] - claims["iat"] == 60
    assert claims["sub"] == f"user:{user.id}"
    assert claims["sipad_user_id"] == user.id and isinstance(claims["sipad_user_id"], int)
    assert (claims["ci"], claims["name"], claims["email"], claims["role"]) == (
        "SSO-4455667", "Ana Docente", "ana@upds.edu.bo", "docente",
    )
    assert isinstance(claims["jti"], str) and len(claims["jti"]) == 36


def test_staff_ticket_without_email_carries_null(db_session, configured):
    user = _staff(db_session, "admin", email=None)

    assert _decode(exams_sso_service.build_staff_ticket(user), configured)["email"] is None


def test_student_ticket_carries_the_exact_s1_claims(db_session, configured):
    student = _student(db_session)

    ticket = exams_sso_service.build_student_ticket(student)

    assert jwt.get_unverified_header(ticket)["alg"] == "ES256"
    claims = _decode(ticket, configured)
    assert set(claims) == {
        "iss", "aud", "iat", "exp", "jti", "kind", "sub", "sipad_student_id", "document_number", "name", "email",
    }
    assert (claims["iss"], claims["aud"], claims["kind"]) == ("sipad", "examenes-upds", "student")
    assert claims["exp"] - claims["iat"] == 60
    assert claims["sub"] == f"student:{student.id}"
    assert claims["sipad_student_id"] == student.id and isinstance(claims["sipad_student_id"], int)
    assert claims["document_number"] == "SSO-9876543"
    assert claims["name"] == "Lucía Pérez Rojas"
    assert claims["email"] == "lucia.perez@alumnos.upds.edu.bo"


def test_student_ticket_without_academic_email_carries_null(db_session, configured):
    student = _student(db_session, academic_email=None, personal_email="personal@example.com")

    assert _decode(exams_sso_service.build_student_ticket(student), configured)["email"] is None


def test_each_ticket_has_its_own_jti(db_session, configured):
    user = _staff(db_session)

    first = _decode(exams_sso_service.build_staff_ticket(user), configured)
    second = _decode(exams_sso_service.build_staff_ticket(user), configured)

    assert first["jti"] != second["jti"]


def test_ticket_expires_after_sixty_seconds(db_session, configured):
    user = _staff(db_session)
    claims = _decode(exams_sso_service.build_staff_ticket(user), configured)

    with pytest.raises(jwt.ExpiredSignatureError):
        jwt.decode(
            exams_sso_service.build_staff_ticket(user, now=claims["iat"] - 120), configured,
            algorithms=["ES256"], audience="examenes-upds", issuer="sipad",
        )


def test_ticket_is_rejected_by_a_different_public_key(db_session, configured):
    other = ec.generate_private_key(ec.SECP256R1()).public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    ).decode()

    with pytest.raises(jwt.InvalidTokenError):
        _decode(exams_sso_service.build_staff_ticket(_staff(db_session)), other)


def test_sipad_session_tokens_are_never_a_ticket(db_session, configured):
    token = _staff_headers(_staff(db_session))["Authorization"].split()[1]

    with pytest.raises(jwt.InvalidTokenError):
        _decode(token, configured)


def test_private_key_may_come_with_escaped_newlines(db_session, monkeypatch, key_pair):
    monkeypatch.setattr(settings, "EXAMS_SSO_PRIVATE_KEY", key_pair[0].strip().replace("\n", "\\n"))
    monkeypatch.setattr(settings, "EXAMS_BASE_URL", EXAMS_BASE_URL)

    ticket = exams_sso_service.build_staff_ticket(_staff(db_session))

    assert _decode(ticket, key_pair[1])["kind"] == "staff"


# ── settings ─────────────────────────────────────────────────────────────────


def test_settings_are_optional_and_blank_means_unset(monkeypatch):
    for name in ("EXAMS_SSO_PRIVATE_KEY", "EXAMS_BASE_URL"):
        monkeypatch.delenv(name, raising=False)
    base = dict(_env_file=None, DATABASE_URL="sqlite:///t.db", ASYNC_DATABASE_URL="sqlite+aiosqlite:///t.db")

    unset = Settings(**base)
    blank = Settings(**base, EXAMS_SSO_PRIVATE_KEY="  ", EXAMS_BASE_URL="")

    assert (unset.EXAMS_SSO_PRIVATE_KEY, unset.EXAMS_BASE_URL) == (None, None)
    assert (blank.EXAMS_SSO_PRIVATE_KEY, blank.EXAMS_BASE_URL) == (None, None)


# ── S2: staff handoff ────────────────────────────────────────────────────────


@pytest.mark.parametrize("role", ["admin", "docente"])
def test_staff_handoff_returns_the_exam_system_url_with_a_verifiable_ticket(
    client, db_session, configured, role
):
    user = _staff(db_session, role, ci=f"SSO-OK-{role}")

    response = client.post(STAFF_URL, headers=_staff_headers(user))

    assert response.status_code == 200, response.text
    assert set(response.json()) == {"url"}
    url = response.json()["url"]
    assert url.startswith(f"{EXAMS_BASE_URL}/sso#ticket=")
    claims = _decode(_ticket_from(url), configured)
    assert (claims["kind"], claims["role"], claims["ci"], claims["sipad_user_id"]) == (
        "staff", role, f"SSO-OK-{role}", user.id,
    )


def test_staff_handoff_is_written_to_the_activity_log_without_the_ticket(client, db_session, configured):
    user = _staff(db_session, "docente", ci="SSO-LOG-1")

    response = client.post(STAFF_URL, headers=_staff_headers(user))

    assert response.status_code == 200, response.text
    ticket = _ticket_from(response.json()["url"])
    entries = db_session.query(ActivityLog).filter(ActivityLog.action == "exams_sso_handoff").all()
    assert len(entries) == 1
    entry = entries[0]
    assert (entry.user_id, entry.user_ci, entry.user_role, entry.status) == (user.id, "SSO-LOG-1", "docente", "success")
    assert ticket not in f"{entry.description} {entry.details}"
    assert "ticket" not in str(entry.details).lower()


def test_two_staff_handoffs_give_different_tickets(client, db_session, configured):
    headers = _staff_headers(_staff(db_session))

    first = _ticket_from(client.post(STAFF_URL, headers=headers).json()["url"])
    second = _ticket_from(client.post(STAFF_URL, headers=headers).json()["url"])

    assert _decode(first, configured)["jti"] != _decode(second, configured)["jti"]


def test_staff_handoff_without_session_is_unauthorized(client, configured):
    client.headers.pop("Authorization")

    response = client.post(STAFF_URL)

    assert response.status_code == 401


def test_staff_handoff_refuses_a_student_token(client, db_session, configured):
    student = _student(db_session)
    headers = _student_headers(client, db_session, student)

    response = client.post(STAFF_URL, headers=headers)

    assert response.status_code == 401
    assert db_session.query(ActivityLog).filter(ActivityLog.action == "exams_sso_handoff").count() == 0


def test_staff_handoff_refuses_inactive_users(client, db_session, configured):
    user = _staff(db_session, "docente", ci="SSO-OFF", is_active=False)

    response = client.post(STAFF_URL, headers=_staff_headers(user))

    assert (response.status_code, response.json()["detail"]) == (401, "Usuario no encontrado o inactivo")


def test_staff_handoff_refuses_users_who_must_change_their_password(client, db_session, configured):
    user = _staff(db_session, "docente", ci="SSO-MUST", must_change_password=True)

    response = client.post(STAFF_URL, headers=_staff_headers(user))

    assert (response.status_code, response.json()["detail"]) == (403, "Debe cambiar su contraseña antes de continuar")
    assert db_session.query(ActivityLog).filter(ActivityLog.action == "exams_sso_handoff").count() == 0


@pytest.mark.parametrize(
    ("private_key", "base_url"),
    [(None, EXAMS_BASE_URL), ("configured", None), (None, None), ("not a pem", EXAMS_BASE_URL)],
)
def test_staff_handoff_is_unavailable_when_not_configured(
    client, db_session, monkeypatch, key_pair, private_key, base_url
):
    monkeypatch.setattr(settings, "EXAMS_SSO_PRIVATE_KEY", key_pair[0] if private_key == "configured" else private_key)
    monkeypatch.setattr(settings, "EXAMS_BASE_URL", base_url)
    user = _staff(db_session)

    response = client.post(STAFF_URL, headers=_staff_headers(user))

    assert (response.status_code, response.json()["detail"]) == (503, NOT_CONFIGURED)
    assert db_session.query(ActivityLog).filter(ActivityLog.action == "exams_sso_handoff").count() == 0
    assert "PRIVATE KEY" not in response.text


# ── S2: student handoff ──────────────────────────────────────────────────────


def test_student_handoff_returns_the_exam_system_url_with_a_verifiable_ticket(client, db_session, configured):
    student = _student(db_session)
    headers = _student_headers(client, db_session, student)

    response = client.post(STUDENT_URL, headers=headers)

    assert response.status_code == 200, response.text
    assert set(response.json()) == {"url"}
    claims = _decode(_ticket_from(response.json()["url"]), configured)
    assert (claims["kind"], claims["sipad_student_id"], claims["document_number"]) == (
        "student", student.id, "SSO-9876543",
    )


def test_student_handoff_without_session_is_unauthorized(client, configured):
    client.headers.pop("Authorization")

    assert client.post(STUDENT_URL).status_code == 401


@pytest.mark.parametrize("role", ["admin", "docente"])
def test_student_handoff_refuses_staff_tokens(client, db_session, configured, role):
    user = _staff(db_session, role, ci=f"SSO-X-{role}")

    response = client.post(STUDENT_URL, headers=_staff_headers(user))

    assert (response.status_code, response.json()["detail"]) == (401, "Sesión inválida o expirada")


def test_student_handoff_refuses_disabled_accounts(client, db_session, configured):
    student = _student(db_session)
    headers = _student_headers(client, db_session, student)
    db_session.query(StudentAccount).filter_by(student_id=student.id).one().is_active = False
    db_session.flush()

    response = client.post(STUDENT_URL, headers=headers)

    assert (response.status_code, response.json()["detail"]) == (401, "Sesión inválida o expirada")


def test_student_handoff_refuses_students_who_must_change_their_password(client, db_session, configured):
    student = _student(db_session)
    headers = _student_headers(client, db_session, student, must_change_password=True)

    response = client.post(STUDENT_URL, headers=headers)

    assert (response.status_code, response.json()["detail"]) == (403, "Debes cambiar tu contraseña antes de continuar")


def test_student_handoff_is_unavailable_when_not_configured(client, db_session, monkeypatch):
    monkeypatch.setattr(settings, "EXAMS_SSO_PRIVATE_KEY", None)
    monkeypatch.setattr(settings, "EXAMS_BASE_URL", None)
    student = _student(db_session)
    headers = _student_headers(client, db_session, student)

    response = client.post(STUDENT_URL, headers=headers)

    assert (response.status_code, response.json()["detail"]) == (503, NOT_CONFIGURED)


# ── PRESERVE: the neighbouring routes behave as before ───────────────────────


def test_existing_staff_and_student_session_routes_still_work(client, db_session, configured):
    student = _student(db_session)
    headers = _student_headers(client, db_session, student)
    user = _staff(db_session, "docente", ci="SSO-KEEP")

    assert client.get("/api/auth/me", headers=_staff_headers(user)).status_code == 200
    me = client.get("/api/student-portal/me", headers=headers)
    assert me.status_code == 200 and me.json()["document_number"] == "SSO-9876543"
