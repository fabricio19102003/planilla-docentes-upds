"""Exams SSO: builds the short-lived ES256 ticket the exam system trusts instead of its own passwords."""
from __future__ import annotations

import logging
import time
import uuid
from typing import Optional

from fastapi import HTTPException, status
from jose import jwt

from app.config import settings
from app.models.academic_records import Student
from app.models.user import User

logger = logging.getLogger(__name__)

ISSUER = "sipad"
AUDIENCE = "examenes-upds"
ALGORITHM = "ES256"
TICKET_SECONDS = 60
NOT_CONFIGURED = "La integración con el sistema de exámenes no está configurada."


def _not_configured() -> HTTPException:
    return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=NOT_CONFIGURED)


def _private_key() -> Optional[str]:
    key = settings.EXAMS_SSO_PRIVATE_KEY
    if not key or not key.strip():
        return None
    # Single-line env files carry the PEM with literal "\n" sequences.
    return key.strip().replace("\\n", "\n")


def _base_url() -> Optional[str]:
    base = (settings.EXAMS_BASE_URL or "").strip().rstrip("/")
    return base or None


def is_configured() -> bool:
    return _private_key() is not None and _base_url() is not None


def _sign(claims: dict, now: Optional[int]) -> str:
    key = _private_key()
    if key is None:
        raise _not_configured()
    issued_at = int(time.time()) if now is None else int(now)
    payload = {
        "iss": ISSUER,
        "aud": AUDIENCE,
        "iat": issued_at,
        "exp": issued_at + TICKET_SECONDS,
        "jti": str(uuid.uuid4()),
        **claims,
    }
    try:
        return jwt.encode(payload, key, algorithm=ALGORITHM)
    except Exception:
        # Never include the exception text: it may echo parts of the key.
        logger.error("Exams SSO private key is not a usable ES256 (P-256) PEM key")
        raise _not_configured() from None


def build_staff_ticket(user: User, now: Optional[int] = None) -> str:
    return _sign(
        {
            "kind": "staff",
            "sub": f"user:{user.id}",
            "sipad_user_id": user.id,
            "ci": user.ci,
            "name": user.full_name,
            "email": user.email or None,
            "role": user.role,
        },
        now,
    )


def build_student_ticket(student: Student, now: Optional[int] = None) -> str:
    return _sign(
        {
            "kind": "student",
            "sub": f"student:{student.id}",
            "sipad_student_id": student.id,
            "document_number": student.document_number,
            "name": student.full_name,
            "email": student.academic_email or None,
        },
        now,
    )


def handoff_url(ticket: str) -> str:
    """The exam system address that receives the ticket in the fragment, so it never reaches server logs."""
    base = _base_url()
    if base is None:
        raise _not_configured()
    return f"{base}/sso#ticket={ticket}"


def staff_handoff(user: User) -> dict[str, str]:
    if not is_configured():
        raise _not_configured()
    return {"url": handoff_url(build_staff_ticket(user))}


def student_handoff(student: Student) -> dict[str, str]:
    if not is_configured():
        raise _not_configured()
    return {"url": handoff_url(build_student_ticket(student))}
