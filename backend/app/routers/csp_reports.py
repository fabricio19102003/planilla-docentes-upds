"""Sink for the browser's Content-Security-Policy violation reports.

Public on purpose (the browser sends no session) and therefore tiny: it keeps nothing, reads at most 8 KB and logs
one line per report with only the directive, the blocked origin (scheme and host) and the document path. Query
strings, fragments, user info, samples and the user agent are never logged, and tokens inside the path are masked.
It always answers 204, so a bad report is never an error page for the person who triggered it.
"""
from __future__ import annotations

import json
import logging
import re
from typing import Any
from urllib.parse import urlsplit

from fastapi import APIRouter, Request, Response

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/csp-reports", tags=["csp-reports"])

MAX_BODY_BYTES = 8 * 1024
MAX_REPORTS_PER_REQUEST = 10
ACCEPTED_CONTENT_TYPES = {"application/csp-report", "application/reports+json"}

_DIRECTIVE = re.compile(r"[a-z][a-z-]{0,39}")
_KEYWORD = re.compile(r"[a-z][a-z-]{0,23}")
# A route word: lowercase letters only, at most 15 per word (a longer run is an identifier or a token); hyphens join words.
_ROUTE_WORD = re.compile(r"[a-z]{1,15}(?:-[a-z]{1,15}){0,3}")
_UNKNOWN = "unknown"


def _text(value: Any) -> str:
    return value if isinstance(value, str) else ""


def _directive(value: Any) -> str:
    """``script-src-elem 'self'`` -> ``script-src-elem``; anything that is not a plain directive name -> unknown."""
    words = _text(value).strip().lower().split(None, 1)
    return words[0] if words and _DIRECTIVE.fullmatch(words[0]) else _UNKNOWN


def _blocked_origin(value: Any) -> str:
    """``https://cdn.example/x.js?a=1`` -> ``https://cdn.example``; ``inline``/``eval`` stay; ``data:``/``blob:`` -> scheme."""
    raw = _text(value).strip()
    if _KEYWORD.fullmatch(raw):
        return raw
    try:
        parts = urlsplit(raw)
        host, port = parts.hostname, parts.port
    except ValueError:
        return _UNKNOWN
    if parts.scheme and re.fullmatch(r"[a-z][a-z0-9+.-]{0,15}", parts.scheme):
        if host and re.fullmatch(r"[a-z0-9.\-\[\]:]{1,253}", host):
            return f"{parts.scheme}://{host}" + (f":{port}" if port else "")
        if not parts.netloc and not raw[len(parts.scheme) + 1 :].startswith("//"):
            return parts.scheme
    return _UNKNOWN


def _document_path(value: Any) -> str:
    """The path of the page, never its query or fragment; a segment that is not a short route word (a digit, a symbol, a capital, 16 or more letters in a row) -> ``:id``."""
    try:
        path = urlsplit(_text(value).strip()).path
    except ValueError:
        return "/"
    segments = [segment for segment in path.split("/") if segment]
    masked = [segment if _ROUTE_WORD.fullmatch(segment) else ":id" for segment in segments[:12]]
    return "/" + "/".join(masked)


def _reports(payload: Any) -> list[tuple[Any, Any, Any]]:
    """(directive, blocked, document) of each CSP violation in either report format; everything else is skipped."""
    found: list[tuple[Any, Any, Any]] = []
    if isinstance(payload, dict):
        legacy = payload.get("csp-report")
        if isinstance(legacy, dict):
            directive = legacy.get("effective-directive") or legacy.get("violated-directive")
            found.append((directive, legacy.get("blocked-uri"), legacy.get("document-uri")))
    elif isinstance(payload, list):
        for entry in payload:
            body = entry.get("body") if isinstance(entry, dict) else None
            if isinstance(entry, dict) and entry.get("type") == "csp-violation" and isinstance(body, dict):
                directive = body.get("effectiveDirective") or body.get("violatedDirective")
                found.append((directive, body.get("blockedURL"), body.get("documentURL")))
    return found[:MAX_REPORTS_PER_REQUEST]


async def _read_capped(request: Request) -> bytes | None:
    """The body, or None when it is over the limit (the rest of the stream is never read)."""
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > MAX_BODY_BYTES:
        return None
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_BODY_BYTES:
            return None
    return bytes(body)


@router.post("", status_code=204, include_in_schema=False)
async def receive_csp_report(request: Request) -> Response:
    content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if content_type in ACCEPTED_CONTENT_TYPES:
        raw = await _read_capped(request)
        if raw:
            try:
                payload = json.loads(raw)
            except ValueError:
                payload = None
            for directive, blocked, document in _reports(payload):
                logger.warning(
                    "CSP violation directive=%s blocked=%s document=%s",
                    _directive(directive),
                    _blocked_origin(blocked),
                    _document_path(document),
                )
    return Response(status_code=204)
