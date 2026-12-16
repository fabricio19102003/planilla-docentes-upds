"""Phase 0 dependencies (S9): PyJWT replaces python-jose without changing a token or invalidating a session.

The fixed token strings below were produced by python-jose 3.3.0 before the switch (HS256 sessions and the ES256
exam ticket), so a green run proves tokens issued by the old code are still accepted and the new code writes the
same format.
"""
from __future__ import annotations

import base64
import json
from datetime import datetime, timedelta

import jwt
import pytest
from fastapi import HTTPException

from app.config import settings
from app.models.academic_records import Student
from app.models.student_portal import StudentAccount
from app.models.user import User
from app.services import student_accounts
from app.services import auth_service as auth_service_module
from app.services.auth_service import auth_service

SECRET = "phase0-fixed-test-secret-for-jose-compat-0123456789abcdef0123456789abcdef"
# Both expire on 2100-01-01T00:00:00Z.
JOSE_STAFF_TOKEN = (
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI0MjQyNDIiLCJyb2xlIjoiYWRtaW4iLCJleHAiOjQxMDI0NDQ4MDB9"
    ".N0WG9opZjA8xJ6foe2hrHMdGiLQTIyM_laN54v6ob3Y"
)
JOSE_STUDENT_TOKEN = (
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI0MjQyNDMiLCJzY29wZSI6InN0dWRlbnQiLCJ2ZXIiOjIsImV4cCI6NDEw"
    "MjQ0NDgwMH0.TU8zaVwVprBgSnFqpXBJoOS60_9WUBK3Ok8ieeUb0GY"
)
JOSE_EXAMS_TICKET = (
    "eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzaXBhZCIsImF1ZCI6ImV4YW1lbmVzLXVwZHMiLCJpYXQiOjE3MDAwMDAwMDAs"
    "ImV4cCI6NDEwMjQ0NDgwMCwianRpIjoiMDAwMDAwMDAtMDAwMC00MDAwLTgwMDAtMDAwMDAwMDAwMDAxIiwia2luZCI6InN0YWZmIiwic3Vi"
    "IjoidXNlcjo0MjQyNDIiLCJzaXBhZF91c2VyX2lkIjo0MjQyNDIsImNpIjoiOTAwMDAwMSIsIm5hbWUiOiJEb2NlbnRlIFBydWViYSIsImVt"
    "YWlsIjpudWxsLCJyb2xlIjoiZG9jZW50ZSIsImxhbmciOiJlcyJ9.PP6JSMCmJS5X-iQfzzA_KTM7JeeUklPLY-63HjMwc-Bd3BxuUtNx449A"
    "ro_GpyFCxJ3Y1PqvygKsxOl5hBsSmg"
)
EXAMS_PUBLIC_KEY = """-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEEg5HB0UxQGs4geja7FIhHoukvLYa
OLLHSEmml6/eLJ0wLUUdsGBqt0aWly0Nxgs4XZHGV7b2KLhbkRUPlaMJ8w==
-----END PUBLIC KEY-----
"""
INVALID_TOKEN = "Token inválido o expirado"


def _segments(token: str) -> tuple[dict, dict]:
    def decode(part: str) -> dict:
        return json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))

    header, payload, _ = token.split(".")
    return decode(header), decode(payload)


@pytest.fixture(autouse=True)
def fixed_secret(monkeypatch):
    monkeypatch.setattr(settings, "JWT_SECRET", SECRET)
    monkeypatch.setattr(settings, "JWT_ALGORITHM", "HS256")


@pytest.fixture
def frozen_clock(monkeypatch):
    class Frozen(datetime):
        @classmethod
        def utcnow(cls):
            return datetime(2099, 12, 31, 23, 59, 59)

    monkeypatch.setattr(auth_service_module, "datetime", Frozen)


# ── Staff sessions ───────────────────────────────────────────────────────────


def test_a_staff_token_issued_before_the_switch_still_opens_the_session(client, db_session):
    db_session.add(User(id=424242, ci="TOK-ADMIN", full_name="Token Admin", password_hash="x", role="admin", is_active=True))
    db_session.flush()

    response = client.get("/api/auth/me", headers={"Authorization": f"Bearer {JOSE_STAFF_TOKEN}"})

    assert response.status_code == 200, response.text
    assert response.json()["ci"] == "TOK-ADMIN"


def test_new_staff_tokens_are_byte_identical_to_the_old_format(frozen_clock):
    token = auth_service.create_access_token({"sub": "424242", "role": "admin"}, expires_delta=timedelta(seconds=1))

    assert token == JOSE_STAFF_TOKEN
    header, claims = _segments(token)
    assert header == {"alg": "HS256", "typ": "JWT"}
    assert claims == {"sub": "424242", "role": "admin", "exp": 4102444800}


def test_a_new_staff_token_round_trips_through_the_login_endpoint(client, db_session):
    response = client.post("/api/auth/login", json={"ci": "TEST_ADMIN_9999", "password": "testpass123"})

    assert response.status_code == 200, response.text
    token = response.json()["access_token"]
    header, claims = _segments(token)
    assert header == {"alg": "HS256", "typ": "JWT"}
    assert set(claims) == {"sub", "role", "exp"}
    assert jwt.decode(token, SECRET, algorithms=["HS256"])["role"] == "admin"
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 200


@pytest.mark.parametrize(
    "token",
    [
        JOSE_STAFF_TOKEN[:-4] + "AAAA",  # tampered signature
        JOSE_STAFF_TOKEN.rsplit(".", 1)[0] + ".",  # signature stripped
        "not-a-token",
        jwt.encode({"sub": "424242", "role": "admin", "exp": 1}, SECRET, algorithm="HS256"),  # expired
        jwt.encode({"sub": "424242", "role": "admin", "exp": 4102444800}, "another-secret-" * 6, algorithm="HS256"),
    ],
    ids=["tampered", "unsigned", "garbage", "expired", "other-secret"],
)
def test_bad_tokens_are_still_a_401_with_the_same_message(client, token):
    response = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})

    assert response.status_code == 401
    assert response.json() == {"detail": INVALID_TOKEN}
    assert response.headers["www-authenticate"] == "Bearer"


def test_an_unsigned_none_algorithm_token_is_rejected():
    forged = jwt.encode({"sub": "424242", "role": "admin", "exp": 4102444800}, None, algorithm="none")

    with pytest.raises(HTTPException) as rejected:
        auth_service.decode_token(forged)

    assert rejected.value.status_code == 401 and rejected.value.detail == INVALID_TOKEN


# ── Student sessions ─────────────────────────────────────────────────────────


def test_a_student_token_issued_before_the_switch_still_opens_the_session(db_session):
    student = Student(
        id=424243, document_number="TOK-1", document_type="CI", first_names="Tok", last_names="En", is_foreign=False
    )
    db_session.add(student)
    db_session.flush()
    db_session.add(StudentAccount(id=424243, student_id=student.id, password_hash="x", must_change_password=False, token_version=2))
    db_session.flush()

    account = student_accounts.account_from_token(db_session, JOSE_STUDENT_TOKEN)

    assert (account.id, account.token_version) == (424243, 2)


def test_new_student_tokens_are_byte_identical_to_the_old_format(frozen_clock):
    token = auth_service.create_access_token({"sub": "424243", "scope": "student", "ver": 2}, expires_delta=timedelta(seconds=1))

    assert token == JOSE_STUDENT_TOKEN


def test_a_student_token_is_never_a_staff_session(client, db_session):
    response = client.get("/api/auth/me", headers={"Authorization": f"Bearer {JOSE_STUDENT_TOKEN}"})

    assert response.status_code == 401


# ── Exams SSO ticket ─────────────────────────────────────────────────────────


def test_a_ticket_signed_by_the_old_library_verifies_with_the_exam_system_options():
    claims = jwt.decode(
        JOSE_EXAMS_TICKET, EXAMS_PUBLIC_KEY, algorithms=["ES256"], audience="examenes-upds", issuer="sipad"
    )

    assert claims["kind"] == "staff" and claims["sub"] == "user:424242" and claims["email"] is None
    assert _segments(JOSE_EXAMS_TICKET)[0] == {"alg": "ES256", "typ": "JWT"}


def test_new_tickets_carry_the_same_header_and_claims_as_the_old_ones(db_session, monkeypatch):
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    from app.services import exams_sso_service

    key = ec.generate_private_key(ec.SECP256R1())
    monkeypatch.setattr(
        settings,
        "EXAMS_SSO_PRIVATE_KEY",
        key.private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
        ).decode(),
    )
    user = User(id=424242, ci="9000001", full_name="Docente Prueba", password_hash="x", role="docente", is_active=True)
    old_header, old_claims = _segments(JOSE_EXAMS_TICKET)

    ticket = exams_sso_service.build_staff_ticket(
        user, now=1700000000, hints=exams_sso_service.ContinuityHints(lang="es")
    )

    header, claims = _segments(ticket)
    assert header == old_header
    varying = {"jti", "exp"}
    assert {k: v for k, v in claims.items() if k not in varying} == {k: v for k, v in old_claims.items() if k not in varying}
    assert claims["exp"] == claims["iat"] + 60
    assert type(claims["exp"]) is int and type(claims["iat"]) is int
