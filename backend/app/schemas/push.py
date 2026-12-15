"""Request bodies of the Web Push subscription routes of both portals (API contract of push-notifications)."""
from __future__ import annotations

from pydantic import BaseModel, Field, field_validator

ENDPOINT_MAX = 1024


def _https(value: str) -> str:
    if not value.startswith("https://"):
        raise ValueError("El endpoint de la suscripción debe usar https")
    return value


class PushKeys(BaseModel):
    p256dh: str = Field(..., min_length=1, max_length=255)
    auth: str = Field(..., min_length=1, max_length=255)


class PushSubscriptionPayload(BaseModel):
    endpoint: str = Field(..., min_length=1, max_length=ENDPOINT_MAX)
    keys: PushKeys

    _endpoint_https = field_validator("endpoint")(_https)


class PushEndpointPayload(BaseModel):
    endpoint: str = Field(..., min_length=1, max_length=ENDPOINT_MAX)


class PublicKeyResponse(BaseModel):
    public_key: str | None = None
