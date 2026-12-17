"""CSP violation sink (phase2 S2): public, tiny, never stores anything and logs only the directive, the blocked origin
and the document path without query, whatever the browser sends."""
from __future__ import annotations

import json
import logging

import pytest
from fastapi.testclient import TestClient

from app.main import app

URL = "/api/csp-reports"
LOGGER = "app.routers.csp_reports"
MAX_BYTES = 8 * 1024

LEGACY = {
    "csp-report": {
        "document-uri": "https://sipad.example.edu/portal/schedule?token=SECRET-TOKEN&ci=12345678#frag",
        "referrer": "https://sipad.example.edu/login?next=/portal",
        "violated-directive": "script-src-elem",
        "effective-directive": "script-src-elem",
        "original-policy": "default-src 'self'; script-src 'self'",
        "blocked-uri": "https://cdn.evil.example:8443/x.js?email=ana@example.edu",
        "status-code": 200,
        "source-file": "https://sipad.example.edu/assets/index.js?user=ana",
        "line-number": 3,
        "script-sample": "var secret = 'ana@example.edu'",
    }
}


def reporting_api(body: dict) -> list[dict]:
    return [{"type": "csp-violation", "age": 5, "url": "https://sipad.example.edu/x?q=1", "user_agent": "UA", "body": body}]


@pytest.fixture
def sink():
    # A bare client: no database override and no Authorization header, exactly what a browser sends.
    with TestClient(app) as bare:
        yield bare


@pytest.fixture
def lines(caplog, monkeypatch):
    # Alembic's fileConfig (run by the migration tests in the same process) disables loggers that already exist.
    monkeypatch.setattr(logging.getLogger(LOGGER), "disabled", False)
    caplog.set_level(logging.DEBUG, logger=LOGGER)
    return lambda: [record for record in caplog.records if record.name == LOGGER]


def post(sink, payload, content_type="application/csp-report"):
    body = payload if isinstance(payload, (bytes, str)) else json.dumps(payload)
    return sink.post(URL, content=body, headers={"Content-Type": content_type})


def test_legacy_report_answers_204_without_body_and_logs_one_redacted_line(sink, lines):
    response = post(sink, LEGACY)

    assert response.status_code == 204
    assert response.content == b""
    records = lines()
    assert len(records) == 1
    message = records[0].getMessage()
    assert "script-src-elem" in message
    assert "https://cdn.evil.example:8443" in message
    assert "/portal/schedule" in message
    for leaked in ("SECRET-TOKEN", "12345678", "ana@example.edu", "email=", "token=", "?", "#frag", "/x.js", "/assets/index.js", "secret", "next=", "UA"):
        assert leaked not in message, leaked


def test_reporting_api_batch_logs_one_line_per_report(sink, lines):
    reports = [
        {"type": "csp-violation", "url": "https://sipad.example.edu/", "body": {
            "documentURL": "https://sipad.example.edu/estudiante/horario?x=1",
            "blockedURL": "https://fonts.example.test/geist.woff2?v=2",
            "effectiveDirective": "font-src-elem",
            "sample": "private",
        }},
        {"type": "deprecation", "body": {"id": "x"}},
        {"type": "csp-violation", "body": {"documentURL": "https://sipad.example.edu/login", "blockedURL": "inline", "effectiveDirective": "script-src-elem"}},
    ]
    response = post(sink, reports, "application/reports+json")

    assert response.status_code == 204
    messages = [record.getMessage() for record in lines()]
    assert len(messages) == 2
    assert "font-src-elem" in messages[0] and "https://fonts.example.test" in messages[0] and "/estudiante/horario" in messages[0]
    assert "script-src-elem" in messages[1] and "inline" in messages[1] and "/login" in messages[1]
    assert not any(leak in message for message in messages for leak in ("geist.woff2", "x=1", "?", "private"))


def test_a_batch_logs_at_most_ten_reports(sink, lines):
    body = {"documentURL": "https://sipad.example.edu/", "blockedURL": "inline", "effectiveDirective": "script-src-elem"}
    response = post(sink, [{"type": "csp-violation", "body": body} for _ in range(50)], "application/reports+json")

    assert response.status_code == 204
    assert len(lines()) == 10


@pytest.mark.parametrize("content_type", ["application/csp-report; charset=utf-8", "Application/CSP-Report", "application/reports+json; charset=utf-8"])
def test_content_type_parameters_and_case_are_accepted(sink, lines, content_type):
    payload = LEGACY if "csp-report" in content_type.lower() else reporting_api(
        {"documentURL": "https://sipad.example.edu/login", "blockedURL": "eval", "effectiveDirective": "script-src"}
    )
    assert post(sink, payload, content_type).status_code == 204
    assert len(lines()) == 1


@pytest.mark.parametrize("content_type", ["application/json", "text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", ""])
def test_other_content_types_are_ignored_with_204(sink, lines, content_type):
    response = post(sink, LEGACY, content_type)

    assert response.status_code == 204
    assert lines() == []


def test_the_limit_is_8_kb_exactly(sink, lines):
    raw = json.dumps(LEGACY).encode()
    at_limit = raw + b" " * (MAX_BYTES - len(raw))
    over_limit = at_limit + b" "
    assert len(at_limit) == MAX_BYTES

    assert post(sink, at_limit).status_code == 204
    assert len(lines()) == 1
    assert post(sink, over_limit).status_code == 204
    assert len(lines()) == 1  # the oversized one was dropped without a trace


def test_a_large_body_is_dropped_without_being_parsed_or_logged(sink, lines):
    huge = {"csp-report": {**LEGACY["csp-report"], "script-sample": "A" * 200_000}}
    response = post(sink, huge)

    assert response.status_code == 204
    assert lines() == []


def test_a_chunked_body_without_length_is_capped_while_streaming(sink, lines):
    def chunks():
        yield json.dumps(LEGACY).encode()
        for _ in range(64):
            yield b" " * 1024

    response = sink.post(URL, content=chunks(), headers={"Content-Type": "application/csp-report"})

    assert response.status_code == 204
    assert lines() == []


@pytest.mark.parametrize(
    "payload",
    [b"", b"not json", b"\xff\xfe\x00", b"[]", b"{}", b"null", b"42", b'"text"', b'{"csp-report": []}', b'{"csp-report": {"blocked-uri": 5}}', b'[{"type": "csp-violation", "body": 7}]'],
)
def test_malformed_or_empty_reports_answer_204_and_log_nothing_unsafe(sink, lines, payload):
    response = post(sink, payload)

    assert response.status_code == 204
    assert response.content == b""
    for record in lines():
        assert "Traceback" not in record.getMessage()


def test_no_session_is_needed_and_none_is_used(sink, lines):
    assert "authorization" not in {key.lower() for key in sink.headers}
    response = sink.post(URL, content=json.dumps(LEGACY), headers={"Content-Type": "application/csp-report", "Authorization": "Bearer not-a-token"})

    assert response.status_code == 204
    assert "not-a-token" not in "".join(record.getMessage() for record in lines())


@pytest.mark.parametrize(
    ("blocked", "expected", "forbidden"),
    [
        ("inline", "inline", ""),
        ("eval", "eval", ""),
        ("data:image/png;base64,QUJDREVGRw==", "data", "QUJD"),
        ("blob:https://sipad.example.edu/3c1f-uuid", "blob", "3c1f"),
        ("https://user:pass@cdn.example.test:444/a/b?x=1#y", "https://cdn.example.test:444", "pass"),
        ("http://127.0.0.1:9/sso#ticket=abc", "http://127.0.0.1:9", "ticket"),
        ("wss://live.example.test/socket", "wss://live.example.test", "socket"),
        ("", "unknown", ""),
        ("some thing with spaces & secrets=1", "unknown", "secrets"),
    ],
)
def test_the_blocked_uri_is_reduced_to_scheme_and_host(sink, lines, blocked, expected, forbidden):
    report = {"csp-report": {"document-uri": "https://sipad.example.edu/login", "violated-directive": "img-src", "blocked-uri": blocked}}
    assert post(sink, report).status_code == 204

    message = lines()[0].getMessage()
    assert f"blocked={expected}" in message
    if forbidden:
        assert forbidden not in message


@pytest.mark.parametrize(
    ("document", "expected_path"),
    [
        ("https://sipad.example.edu/portal/schedule?week=3&ci=1234#top", "/portal/schedule"),
        ("https://sipad.example.edu/", "/"),
        ("https://sipad.example.edu", "/"),
        ("https://sipad.example.edu/verificar/rematricula/MTIz.c2lnbmF0dXJl", "/verificar/rematricula/:id"),
        ("https://sipad.example.edu/estudiante/12345678/horario", "/estudiante/:id/horario"),
        ("https://sipad.example.edu/estudiante/abcdefghijklmnopqrstuvwx/horario", "/estudiante/:id/horario"),
        ("https://sipad.example.edu/estudiante/abcdefghijklmnop/horario", "/estudiante/:id/horario"),
        ("https://sipad.example.edu/estudiante/abcdefghijklmno/horario", "/estudiante/abcdefghijklmno/horario"),
        ("https://sipad.example.edu/portal/a1b2/x", "/portal/:id/x"),
        ("https://sipad.example.edu/portal/ab_cd/x", "/portal/:id/x"),
        ("https://sipad.example.edu/Portal/x", "/:id/x"),
        ("https://sipad.example.edu/admin/academic-management/plans", "/admin/academic-management/plans"),
        ("not a url", "/"),
        ("", "/"),
    ],
)
def test_the_document_is_reduced_to_its_path_and_tokens_in_it_are_masked(sink, lines, document, expected_path):
    report = {"csp-report": {"document-uri": document, "violated-directive": "script-src", "blocked-uri": "inline"}}
    assert post(sink, report).status_code == 204

    message = lines()[0].getMessage()
    assert f"document={expected_path}" in message
    assert "sipad.example.edu" not in message
    for leaked in ("MTIz", "12345678", "week=", "ci=", "#"):
        assert leaked not in message


def test_the_directive_is_a_plain_directive_name_or_unknown(sink, lines):
    for directive, expected in (
        ("script-src-elem 'self'", "script-src-elem"),
        ("img-src", "img-src"),
        ("Script-Src", "script-src"),
        ("x" * 80, "unknown"),
        ("script-src; evil=1 <b>", "unknown"),
        ("", "unknown"),
    ):
        report = {"csp-report": {"document-uri": "https://sipad.example.edu/", "violated-directive": directive, "blocked-uri": "inline"}}
        assert post(sink, report).status_code == 204
        assert f"directive={expected} " in lines()[-1].getMessage() + " ", directive


def test_the_sink_does_not_store_anything_and_exposes_no_read_route(sink):
    assert post(sink, LEGACY).status_code == 204
    assert sink.get(URL).status_code == 405


def test_other_routes_are_unchanged_by_the_sink(sink):
    response = sink.get("/health")

    assert response.status_code == 200
    assert response.json()["status"] == "ok"


@pytest.mark.parametrize("url,expected", [
    ("https://h/academic-management", "/academic-management"),
    ("https://h/admin/teachers/7654321", "/admin/teachers/:id"),
    ("https://h/students/juanaperezmamani", "/students/:id"),
    ("https://h/students/JuanaPerez", "/students/:id"),
    ("https://h/jos%C3%A9", "/:id"),
    ("https://h/x/juan.perez@upds.edu.bo", "/x/:id"),
    ("https://h/p?ci=7654321#f", "/p"),
])
def test_document_path_masks_identifiers(url, expected):
    from app.routers.csp_reports import _document_path

    assert _document_path(url) == expected
