"""Public verification of a completed re-enrollment receipt (reenrollment-qa-round S4).

The QR of the receipt carries a stateless token: ``base64url(request id) + "." + base64url(HMAC-SHA256)``. The HMAC key
is ``settings.JWT_SECRET`` and the message is the domain tag, the request id and the ``handled_at`` of the completion,
so nothing is stored. A token is valid only while the request is still ``realizada`` with that same ``handled_at``:
reopening and completing again changes ``handled_at`` and kills the old QR; rotating the secret kills them all.
The domain tag keeps a MAC computed for another purpose with the same secret (the JWTs) from ever being accepted here.
Verification answers the same ``None`` for a malformed, unknown, forged or stale token: it never says which.
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import re
from datetime import datetime
from typing import Any, Optional

from sqlalchemy.orm import Session

from app.config import settings
from app.models.student_portal import ReenrollmentRequest
from app.services import reenrollment, reenrollment_receipt_pdf

INVALID = "Comprobante no válido o ya no vigente"
DOMAIN = b"sipad-reenrollment-receipt-v1|"
VERIFY_PATH = "/verificar/rematricula"
MAX_TOKEN_LENGTH = 120  # a real token is about 50 characters
MAX_REQUEST_ID = 2_147_483_647
_BASE64URL = re.compile(r"^[A-Za-z0-9_-]+$")
_HOST = re.compile(r"^(?:[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?|\[[0-9A-Fa-f:.]+\])(?::[0-9]{1,5})?$")
_SCHEMES = ("http", "https")
_ORIGIN = re.compile(r"^(?P<scheme>https?)://(?P<host>(?:[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?|\[[0-9A-Fa-f:.]+\])(?::[0-9]{1,5})?)$",
                     re.IGNORECASE)
SUBJECT_KINDS = ("regular", "recursado", "pendiente")


def _encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _decode(part: str) -> Optional[bytes]:
    """The bytes of a canonical unpadded base64url string; ``None`` for anything else."""
    if not part or not _BASE64URL.fullmatch(part):
        return None
    try:
        raw = base64.urlsafe_b64decode(part + "=" * (-len(part) % 4))
    except (binascii.Error, ValueError):
        return None
    return raw if _encode(raw) == part else None  # one spelling per value


def _mac(request_id: int, handled_at: datetime) -> bytes:
    message = DOMAIN + str(request_id).encode("ascii") + b"|" + handled_at.isoformat().encode("ascii")
    return hmac.new(settings.JWT_SECRET.encode("utf-8"), message, hashlib.sha256).digest()


def token_for(request: ReenrollmentRequest) -> str:
    """The token of a completed request; it exists only for the completion it was made for."""
    if request.status != "realizada" or request.handled_at is None:
        raise ValueError("only a completed request has a verification token")
    return f"{_encode(str(request.id).encode('ascii'))}.{_encode(_mac(request.id, request.handled_at))}"


def verification_code(request: ReenrollmentRequest) -> str:
    """The first 32 bits of the MAC as ``A1B2-C3D4``: printed on the receipt, shown on the verification page."""
    digest = _mac(request.id, request.handled_at).hex()[:8].upper()
    return f"{digest[:4]}-{digest[4:]}"


def _parse(token: str) -> Optional[tuple[int, bytes]]:
    if not isinstance(token, str) or len(token) > MAX_TOKEN_LENGTH:
        return None
    parts = token.split(".")
    if len(parts) != 2:
        return None
    raw_id, mac = _decode(parts[0]), _decode(parts[1])
    if raw_id is None or mac is None or len(mac) != hashlib.sha256().digest_size:
        return None
    if not raw_id.isdigit() or not raw_id.isascii() or len(raw_id) > 10 or raw_id[:1] == b"0":
        return None
    request_id = int(raw_id)
    return (request_id, mac) if 0 < request_id <= MAX_REQUEST_ID else None


def verified_request(db: Session, token: str) -> Optional[ReenrollmentRequest]:
    """The request the token proves complete, or ``None`` (malformed, unknown, forged, reopened or no longer realizada)."""
    parsed = _parse(token)
    if parsed is None:
        return None
    request_id, mac = parsed
    request = db.get(ReenrollmentRequest, request_id)
    if request is None or request.status != "realizada" or request.handled_at is None:
        hmac.compare_digest(mac, _mac(request_id, datetime(2000, 1, 1)))  # same work as a real check
        return None
    return request if hmac.compare_digest(mac, _mac(request.id, request.handled_at)) else None


def public_payload(request: ReenrollmentRequest) -> dict[str, Any]:
    """The receipt a verified token shows, from the snapshot stored when the request was sent (as the PDF prints it)."""
    content = reenrollment_receipt_pdf.request_content(request)
    plans = content["plans"] or {}
    return {
        "valid": True, "status": request.status, "term": content["term"],
        "student": {"full_name": content["student"], "document_number": content["document"]},
        "target_semester": content["semester"],
        "main_group": {"code": request.main_group.code, "shift": request.main_group.shift},
        "completed_at": request.handled_at, "completed_label": reenrollment.bolivia_label(request.handled_at),
        "subjects": {kind: [{"code": code, "name": name} for code, name in content["subjects"][kind]]
                     for kind in SUBJECT_KINDS},
        "plans": {"semester": plans.get("semester"), "reprobadas": plans.get("reprobadas")},
        "verification_code": verification_code(request),
    }


def _origin(value: str) -> Optional[str]:
    """``value`` as ``scheme://host[:port]`` when it is exactly an http(s) origin (a trailing slash is allowed)."""
    match = _ORIGIN.fullmatch(value.strip().rstrip("/"))
    return f"{match['scheme'].lower()}://{match['host']}" if match else None


def public_base_url(request: Any) -> str:
    """The origin the QR points to, built only from values that were validated.

    ``PUBLIC_APP_URL`` wins when it is a well-formed http(s) origin (anything else is ignored). Otherwise the scheme is
    the first ``X-Forwarded-Proto`` value, else the request's own scheme, only when it is ``http`` or ``https`` (else
    ``https``), and the host is the ``Host`` header only when it is a plain ``hostname[:port]`` or ``[IPv6]:port`` (else
    ``localhost``). ``request.base_url`` is never used: Starlette builds it from the same raw ``Host`` header, so a
    hostile one would reach the PDF and the QR, and the scheme can be anything a proxy header says."""
    configured = _origin(settings.PUBLIC_APP_URL or "")
    if configured:
        return configured
    proto = (request.headers.get("x-forwarded-proto") or "").split(",")[0].strip().lower()
    own = (getattr(request.url, "scheme", "") or "").lower()
    scheme = proto if proto in _SCHEMES else own if own in _SCHEMES else "https"
    host = (request.headers.get("host") or "").strip()
    return f"{scheme}://{host if _HOST.fullmatch(host) else 'localhost'}"


def link_for(request: ReenrollmentRequest, base_url: str) -> Optional[dict[str, str]]:
    """What the receipt of a completed request prints (``url`` for the QR and ``code``); none for any other status."""
    if request.status != "realizada" or request.handled_at is None:
        return None
    return {"url": f"{base_url}{VERIFY_PATH}/{token_for(request)}", "code": verification_code(request)}
