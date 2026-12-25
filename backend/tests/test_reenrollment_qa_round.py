"""Re-enrollment QA round, server side (reenrollment-qa-round S1-S4, S7): group lists for the staff, the 10-subject
cap, the receipt only once Registro completed the request, and the QR that verifies it publicly."""
from __future__ import annotations

import base64
import hashlib
import hmac
import re
from datetime import datetime
from io import BytesIO
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfReader

from app.config import settings
from app.main import app
from app.models.activity_log import ActivityLog
from app.models.payment_portal import PaymentPortalInstallment
from app.models.student_portal import ReenrollmentRequest, ReenrollmentRequestEvent
from app.services import reenrollment, reenrollment_receipt_pdf as receipt_pdf, reenrollment_verification as verification
from tests.test_reenrollment_api import ADMIN, PORTAL, TODAY, _assign, _group, _ready, _student_token, _window
from tests.test_reenrollment_eligibility import II_2025, I_2026, _load
from tests.test_student_accounts import _as

# These tests start from a request Finance has in order: the plantillas are not what they check.
pytestmark = pytest.mark.usefixtures("finance_in_order")

PUBLIC = "/api/public/reenrollment-receipts"
PT = {"Accept-Language": "pt-BR"}
TOO_MANY = "Puedes registrar como máximo 10 materias por rematrícula. Quita {n} para continuar."
TOO_MANY_PT = "Você pode registrar no máximo 10 disciplinas por rematrícula. Remova {n} para continuar."
NOT_DONE = "Podrás descargar tu comprobante cuando Registro realice tu rematrícula."
NOT_DONE_PT = "Você poderá baixar seu comprovante quando o Registro realizar sua rematrícula."
INVALID = "Comprobante no válido o ya no vigente"
SCAN_ES = "Escanea para verificar este comprobante"
SCAN_PT = "Escaneie para verificar este comprovante"
CODE = re.compile(r"^[0-9A-F]{4}-[0-9A-F]{4}$")


@pytest.fixture(autouse=True)
def frozen_today(monkeypatch):
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: TODAY)


@pytest.fixture
def world(client, db_session):
    # big: 7 regular + 4 recursado (failed in II/2025) + 1 pendiente (CBC 0200 retirada) = 12 offered subjects.
    big = _load(db_session, "QA-BIG", [
        ("Inglés Técnico I LIN-0130", "Reprobado", 40, II_2025),
        ("Anatomía Humana I MRF-0100", "Reprobado", 40, II_2025),
        ("Embriología Humana I MRF-0110", "Reprobado", 40, II_2025),
        ("Histología y Biología Celular I MRF-0120", "Reprobado", 40, II_2025),
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
        ("Caso Básico Clínico II CBC-0200", "Retirado", 0, I_2026),
    ])
    small = _load(db_session, "QA-SMALL", [
        ("Inglés Técnico I LIN-0130", "Reprobado", 40, I_2026),
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    third = _load(db_session, "QA-THIRD", [
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    m1 = _group(db_session, 3, "M-01", capacity=30)
    n1 = _group(db_session, 3, "N-01", shift="N", capacity=1)
    retakes = _group(db_session, 1, "M-01")
    unready = _group(db_session, 2, "X-01")  # no capacity and no published block: not ready, still the window's
    other_term = _group(db_session, 3, "M-09", period="II/2026")
    _ready(db_session, m1, n1, retakes)
    window = _window(client)
    return {"big": big, "small": small, "third": third, "m1": m1, "n1": n1, "retakes": retakes, "unready": unready,
            "other_term": other_term, "window": window,
            "tokens": {name: _student_token(client, student) for name, student in
                       (("big", big), ("small", small), ("third", third))}}


def _view(client, token, headers=None):
    return client.get(f"{PORTAL}/reenrollment", headers={**_as(token), **(headers or {})})


def _quote(client, token, body, headers=None):
    return client.post(f"{PORTAL}/reenrollment/quote", headers={**_as(token), **(headers or {})}, json=body)


def _submit(client, token, main, headers=None, **lists):
    return client.post(f"{PORTAL}/reenrollment/request", headers={**_as(token), **(headers or {})},
                       json={"main_group_id": main.id, **lists})


def _codes(items):
    return [item["code"] for item in items]


def _offered(client, token):
    eligibility = _view(client, token).json()["eligibility"]
    return _codes(eligibility["regular"]), _codes(eligibility["recursado"]), _codes(eligibility["pending"])


def _public():
    """A client with no credentials at all."""
    return TestClient(app)


def _own_pdf(client, token, lang=None, headers=None):
    suffix = f"?lang={lang}" if lang else ""
    return client.get(f"{PORTAL}/reenrollment/receipt.pdf{suffix}", headers={**_as(token), **(headers or {})})


def _text(pdf: bytes) -> str:
    return " ".join("\n".join(page.extract_text() for page in PdfReader(BytesIO(pdf)).pages).split())


def b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _links(pdf: bytes) -> list[str]:
    """The verification URIs among the link annotations of the PDF (the payment portal link is not one)."""
    uris = []
    for page in PdfReader(BytesIO(pdf)).pages:
        for annotation in page.get("/Annots") or []:
            action = annotation.get_object().get("/A")
            if action is not None and "/URI" in action.get_object():
                uris.append(str(action.get_object()["/URI"]))
    uris = [uri for uri in uris if "/verificar/rematricula/" in uri]
    return uris


def _send_small(client, world):
    sent = _submit(client, world["tokens"]["small"], world["m1"])
    assert sent.status_code == 200, sent.text
    return sent.json()["id"]


def _complete(client, world, request_id):
    """Registro gives every subject of the request a group and completes it."""
    for item in client.get(f"{ADMIN}/requests/{request_id}").json()["items"]:
        if item["group"] is None:
            _assign(client, request_id, item["subject_code"], world["retakes"])
    done = client.post(f"{ADMIN}/requests/{request_id}/complete")
    assert done.status_code == 200, done.text
    return done.json()


def _token_of(pdf: bytes) -> str:
    (url,) = _links(pdf)
    return url.rsplit("/", 1)[1]


@pytest.fixture
def done(client, world):
    """The small student's request completed, and the verification token its receipt carries."""
    request_id = _send_small(client, world)
    _complete(client, world, request_id)
    pdf = _own_pdf(client, world["tokens"]["small"])
    assert pdf.status_code == 200, pdf.text
    return {"request_id": request_id, "pdf": pdf.content, "token": _token_of(pdf.content)}


# ── S1 · The window's groups for the filter ──────────────────────────────────

def test_the_window_groups_list_every_group_of_the_term_by_semester_and_code(client, world):
    response = client.get(f"{ADMIN}/windows/{world['window']['id']}/groups")

    assert response.status_code == 200, response.text
    assert response.json() == [
        {"id": world["retakes"].id, "code": "M-01", "semester": 1, "shift": "M"},
        {"id": world["unready"].id, "code": "X-01", "semester": 2, "shift": "M"},
        {"id": world["m1"].id, "code": "M-01", "semester": 3, "shift": "M"},
        {"id": world["n1"].id, "code": "N-01", "semester": 3, "shift": "N"},
    ]


def test_the_window_groups_of_a_missing_window_are_404(client, world):
    response = client.get(f"{ADMIN}/windows/99999/groups")

    assert (response.status_code, response.json()["detail"]) == (404, "Ventana de rematrícula no encontrada")


@pytest.mark.parametrize("path", ["/windows/1/groups", "/requests/1/groups"])
def test_the_group_lists_are_admin_only(client, db_session, world, path):
    from app.models.user import User
    from app.services.auth_service import auth_service

    authorization = client.headers.pop("Authorization")
    try:
        assert client.get(f"{ADMIN}{path}").status_code == 401
        assert client.get(f"{ADMIN}{path}", headers=_as(world["tokens"]["small"])).status_code == 401
        docente = User(ci="QA-DOCENTE", full_name="Docente", role="docente", is_active=True,
                       password_hash=auth_service.hash_password("testpass123"))
        db_session.add(docente)
        db_session.flush()
        client.headers["Authorization"] = "Bearer " + auth_service.create_access_token(
            {"sub": str(docente.id), "role": "docente"})
        assert client.get(f"{ADMIN}{path}").status_code == 403
    finally:
        client.headers["Authorization"] = authorization


# ── S7 · The groups of the request's semester with their places ──────────────

def test_the_request_groups_show_capacity_taken_free_and_full_excluding_the_request_itself(client, world):
    tokens = world["tokens"]
    big_id = _submit(client, tokens["big"], world["n1"], regular=[], recursado=["LIN 0130"]).json()["id"]
    small_id = _submit(client, tokens["small"], world["m1"]).json()["id"]
    _submit(client, tokens["third"], world["m1"])

    seen_by_small = client.get(f"{ADMIN}/requests/{small_id}/groups")
    seen_by_big = client.get(f"{ADMIN}/requests/{big_id}/groups")

    assert seen_by_small.status_code == 200, seen_by_small.text
    assert seen_by_small.json() == {
        "target_semester": 3, "main_group_id": world["m1"].id, "groups": [
            {"id": world["m1"].id, "code": "M-01", "shift": "M", "semester": 3, "capacity": 30, "taken": 1,
             "free": 29, "is_full": False},
            {"id": world["n1"].id, "code": "N-01", "shift": "N", "semester": 3, "capacity": 1, "taken": 1,
             "free": 0, "is_full": True},
        ]}
    assert seen_by_big.json() == {
        "target_semester": 3, "main_group_id": world["n1"].id, "groups": [
            {"id": world["m1"].id, "code": "M-01", "shift": "M", "semester": 3, "capacity": 30, "taken": 2,
             "free": 28, "is_full": False},
            {"id": world["n1"].id, "code": "N-01", "shift": "N", "semester": 3, "capacity": 1, "taken": 0,
             "free": 1, "is_full": False},
        ]}


def test_the_groups_of_a_missing_request_are_404(client, world):
    response = client.get(f"{ADMIN}/requests/99999/groups")

    assert (response.status_code, response.json()["detail"]) == (404, "Solicitud de rematrícula no encontrada")


# ── S2 · At most 10 subjects ─────────────────────────────────────────────────

def test_the_view_offers_the_limit_and_the_big_student_is_offered_more_than_ten(client, world):
    regular, recursado, pending = _offered(client, world["tokens"]["big"])

    assert (len(regular), len(recursado), len(pending)) == (7, 4, 1)
    assert _view(client, world["tokens"]["big"]).json()["eligibility"]["max_subjects"] == 10
    assert _view(client, world["tokens"]["small"]).json()["eligibility"]["max_subjects"] == 10


def _ten(client, world):
    """6 regular + 3 recursado chosen + the pendiente = 10."""
    regular, recursado, _pending = _offered(client, world["tokens"]["big"])
    return {"regular": regular[:6], "recursado": recursado[:3]}


def test_a_choice_of_exactly_ten_subjects_with_the_pendiente_is_accepted_by_quote_and_submit(client, db_session, world):
    token, body = world["tokens"]["big"], _ten(client, world)

    quote = _quote(client, token, body)
    sent = _submit(client, token, world["m1"], **body)

    assert quote.status_code == 200, quote.text
    assert sent.status_code == 200, sent.text
    stored = db_session.query(ReenrollmentRequest).one()
    assert len(stored.snapshot["regular"]) + len(stored.snapshot["recursado"]) + len(stored.snapshot["pending"]) == 10


def _eleven(client, world):
    """7 regular + 3 recursado + the pendiente = 11: one too many."""
    regular, recursado, _pending = _offered(client, world["tokens"]["big"])
    return {"regular": regular, "recursado": recursado[:3]}


def _nothing_stored(db_session):
    return (db_session.query(ReenrollmentRequest).count(), db_session.query(ReenrollmentRequestEvent).count(),
            db_session.query(ActivityLog).filter_by(action="submit_reenrollment_request").count())


def test_eleven_subjects_are_refused_by_submit_with_the_exact_message_and_nothing_is_stored(client, db_session, world):
    body = _eleven(client, world)

    refused = _submit(client, world["tokens"]["big"], world["m1"], **body)

    assert (refused.status_code, refused.json()["detail"]) == (422, TOO_MANY.format(n=1))
    assert _nothing_stored(db_session) == (0, 0, 0)


def test_eleven_subjects_are_refused_by_quote_with_the_exact_message(client, world):
    refused = _quote(client, world["tokens"]["big"], _eleven(client, world))

    assert (refused.status_code, refused.json()["detail"]) == (422, TOO_MANY.format(n=1))


def test_the_message_says_how_many_subjects_to_remove(client, db_session, world):
    regular, recursado, _pending = _offered(client, world["tokens"]["big"])
    everything = {"regular": regular, "recursado": recursado}  # 7 + 4 + 1 = 12

    submit = _submit(client, world["tokens"]["big"], world["m1"], **everything)
    quote = _quote(client, world["tokens"]["big"], everything)

    assert submit.json()["detail"] == quote.json()["detail"] == TOO_MANY.format(n=2)
    assert _nothing_stored(db_session) == (0, 0, 0)


def test_the_pendientes_count_toward_the_limit(client, db_session, world):
    regular, recursado, _pending = _offered(client, world["tokens"]["big"])

    # 6 + 4 = 10 chosen, which would be the limit without the pendiente.
    refused = _submit(client, world["tokens"]["big"], world["m1"], regular=regular[:6], recursado=recursado)

    assert (refused.status_code, refused.json()["detail"]) == (422, TOO_MANY.format(n=1))
    assert _nothing_stored(db_session) == (0, 0, 0)


def test_the_limit_message_speaks_portuguese_on_request(client, world):
    body = _eleven(client, world)

    submit = _submit(client, world["tokens"]["big"], world["m1"], headers=PT, **body)
    quote = _quote(client, world["tokens"]["big"], body, headers=PT)

    assert submit.json()["detail"] == quote.json()["detail"] == TOO_MANY_PT.format(n=1)


def test_a_resubmission_over_the_limit_leaves_the_stored_request_untouched(client, db_session, world):
    db_session.query(PaymentPortalInstallment).delete()  # only an unpaid choice is cancelled by the student
    db_session.commit()
    token = world["tokens"]["big"]
    assert _submit(client, token, world["m1"], **_ten(client, world)).status_code == 200
    cancelled = client.post(f"{PORTAL}/reenrollment/request/cancel", headers=_as(token))
    assert cancelled.status_code == 200, cancelled.text
    before = db_session.query(ReenrollmentRequest).one()
    snapshot, status = dict(before.snapshot), before.status

    refused = _submit(client, token, world["m1"], **_eleven(client, world))

    assert refused.status_code == 422
    db_session.expire_all()
    after = db_session.query(ReenrollmentRequest).one()
    assert (after.status, after.snapshot) == (status, snapshot)


def test_the_default_choice_never_exceeds_ten_keeping_pendientes_then_regular_then_recursado_in_curriculum_order(
        client, db_session, world):
    token = world["tokens"]["big"]
    regular, recursado, pending = _offered(client, token)

    sent = _submit(client, token, world["m1"])  # no lists: the default choice

    assert sent.status_code == 200, sent.text
    stored = db_session.query(ReenrollmentRequest).one()
    assert _codes(stored.snapshot["regular"]) == regular  # all 7, in curriculum order
    assert _codes(stored.snapshot["recursado"]) == recursado[:2]  # then the first two recursadas
    assert _codes(stored.snapshot["pending"]) == pending  # the pendiente always stays
    assert sorted(item.subject_code for item in stored.items) == sorted(recursado[:2] + pending)
    assert recursado[:2] == ["MRF 0100", "MRF 0110"]


def test_the_view_plans_and_the_empty_quote_are_computed_for_the_capped_default(client, world):
    token = world["tokens"]["big"]

    plans = _view(client, token).json()["plans"]
    quoted = _quote(client, token, {})

    assert quoted.status_code == 200, quoted.text
    assert plans["semester"]["counted_subjects"] == 9  # 7 regular + 2 recursadas, not 11
    assert plans["reprobadas"]["subjects"] == 2
    assert quoted.json()["plans"] == plans


def test_the_default_choice_of_a_student_under_the_limit_is_everything_offered(client, db_session, world):
    token = world["tokens"]["small"]
    regular, recursado, _pending = _offered(client, token)

    sent = _submit(client, token, world["m1"])

    assert sent.status_code == 200, sent.text
    stored = db_session.query(ReenrollmentRequest).one()
    assert (_codes(stored.snapshot["regular"]), _codes(stored.snapshot["recursado"])) == (regular, recursado)
    assert _view(client, token).json()["plans"]["semester"]["counted_subjects"] == len(regular) + len(recursado)


# ── S3 · The receipt only once Registro completed the request ────────────────

def test_the_view_says_when_the_receipt_is_available(client, world):
    token = world["tokens"]["small"]
    assert _view(client, token).json()["request"] is None
    request_id = _send_small(client, world)
    assert _view(client, token).json()["request"]["receipt_available"] is False

    _complete(client, world, request_id)

    assert _view(client, token).json()["request"]["receipt_available"] is True


def _observe(client, request_id):
    response = client.post(f"{ADMIN}/requests/{request_id}/observe",
                           json={"reason": "otro", "message": "Revisa los datos de tu solicitud."})
    assert response.status_code == 200, response.text


@pytest.mark.parametrize("state", ["pendiente", "observada", "anulada"])
def test_the_student_receipt_is_refused_with_409_until_the_request_is_realizada(client, db_session, world, state):
    token = world["tokens"]["small"]
    request_id = _send_small(client, world)
    if state == "observada":
        _observe(client, request_id)
    elif state == "anulada":
        assert client.post(f"{ADMIN}/requests/{request_id}/annul",
                           json={"reason": "Datos duplicados"}).status_code == 200
    before = db_session.query(ActivityLog).filter_by(action="download_reenrollment_receipt").count()

    response = _own_pdf(client, token)
    in_portuguese = _own_pdf(client, token, headers=PT)

    assert (response.status_code, response.json()["detail"]) == (409, NOT_DONE)
    assert (in_portuguese.status_code, in_portuguese.json()["detail"]) == (409, NOT_DONE_PT)
    assert response.headers["content-type"] == "application/json"
    assert db_session.query(ActivityLog).filter_by(action="download_reenrollment_receipt").count() == before


def test_the_student_receipt_is_a_pdf_once_the_request_is_realizada(client, db_session, world, done):
    response = _own_pdf(client, world["tokens"]["small"])

    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/pdf"
    assert response.content.startswith(b"%PDF")
    assert "Estado: Realizada" in _text(response.content)
    assert db_session.query(ActivityLog).filter_by(action="download_reenrollment_receipt").count() == 2


def test_the_student_receipt_is_refused_again_when_registro_reopens_the_request(client, world, done):
    reopened = client.post(f"{ADMIN}/requests/{done['request_id']}/reopen")
    assert reopened.status_code == 200, reopened.text

    response = _own_pdf(client, world["tokens"]["small"])

    assert (response.status_code, response.json()["detail"]) == (409, NOT_DONE)


def test_the_student_without_a_request_still_gets_404(client, world):
    response = _own_pdf(client, world["tokens"]["third"])

    assert (response.status_code, response.json()["detail"]) == (404, "Todavía no enviaste tu solicitud de rematrícula")


def test_the_quote_receipt_route_is_gone(client, world):
    body = {"regular": [], "recursado": []}

    path = f"{PORTAL}/reenrollment/quote/receipt.pdf"
    assert client.post(path, headers=_as(world["tokens"]["small"]), json=body).status_code in (404, 405)
    assert client.get(path, headers=_as(world["tokens"]["small"])).status_code in (404, 405)
    assert not hasattr(receipt_pdf, "quote_receipt_pdf")


@pytest.mark.parametrize("state", ["pendiente", "observada", "anulada"])
def test_the_staff_receipt_still_downloads_in_any_status(client, world, state):
    token = world["tokens"]["small"]
    request_id = _send_small(client, world)
    if state == "observada":
        _observe(client, request_id)
    elif state == "anulada":
        assert client.post(f"{ADMIN}/requests/{request_id}/annul",
                           json={"reason": "Datos duplicados"}).status_code == 200

    response = client.get(f"{ADMIN}/requests/{request_id}/receipt.pdf")

    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/pdf"
    text = _text(response.content)
    assert SCAN_ES not in text and not _links(response.content)  # only a completed receipt verifies


# ── S4 · The token ───────────────────────────────────────────────────────────

def _request(db_session, request_id):
    db_session.expire_all()
    return db_session.get(ReenrollmentRequest, request_id)


def test_the_token_is_the_request_id_and_a_domain_separated_hmac_of_it_and_the_completion_moment(
        db_session, client, world, done):
    request = _request(db_session, done["request_id"])
    expected_mac = hmac.new(
        settings.JWT_SECRET.encode("utf-8"),
        b"sipad-reenrollment-receipt-v1|" + str(request.id).encode("ascii") + b"|" + request.handled_at.isoformat().encode("ascii"),
        hashlib.sha256).digest()

    assert verification.token_for(request) == f"{b64(str(request.id).encode('ascii'))}.{b64(expected_mac)}"
    assert done["token"] == verification.token_for(request)
    assert verification.verification_code(request) == f"{expected_mac.hex()[:4]}-{expected_mac.hex()[4:8]}".upper()


def test_a_token_only_verifies_a_realizada_request_with_the_signed_completion_moment(db_session, client, world, done):
    request = _request(db_session, done["request_id"])
    token = verification.token_for(request)
    assert verification.verified_request(db_session, token).id == request.id

    request.handled_at = datetime(2030, 1, 1, 0, 0, 0)  # reopened and completed again, as far as the token knows
    db_session.flush()
    assert verification.verified_request(db_session, token) is None
    request.handled_at, request.status = datetime(2030, 1, 1), "observada"
    assert verification.verified_request(db_session, token) is None


@pytest.mark.parametrize("token", [
    "", ".", "abc", "a.b", "..", "MTIz.", ".AAAA", "MTIz.AAAA", "MTIz.AAAA.AAAA", "ñ.ñ", "MTIz\n.AAAA", " ", "0" * 5000,
    "-1." + "A" * 43, "%00.%00",
])
def test_a_malformed_token_never_verifies(db_session, token):
    assert verification.verified_request(db_session, token) is None


# ── S4 · The public endpoint ─────────────────────────────────────────────────

def test_the_public_endpoint_returns_the_stored_receipt_without_credentials(client, db_session, world, done):
    request = _request(db_session, done["request_id"])

    response = _public().get(f"{PUBLIC}/{done['token']}")

    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"
    body = response.json()
    assert set(body) >= {"valid", "term", "student", "target_semester", "main_group", "completed_at", "subjects",
                         "plans", "verification_code", "status"}
    assert body["valid"] is True and body["status"] == "realizada"
    assert body["term"] == "I/2027" and body["target_semester"] == 3
    assert body["student"] == {"full_name": world["small"].full_name, "document_number": "QA-SMALL"}
    assert body["main_group"] == {"code": "M-01", "shift": "M"}
    assert body["completed_at"].startswith(request.handled_at.isoformat()[:19])
    assert [(s["code"], s["name"]) for s in body["subjects"]["recursado"]] == [("LIN 0130", "Inglés Técnico I")]
    assert len(body["subjects"]["regular"]) == 7 and body["subjects"]["pendiente"] == []
    assert set(body["subjects"]["regular"][0]) == {"code", "name"}
    assert body["plans"] == request.snapshot["plans"] and body["plans"]["reprobadas"]["subjects"] == 1
    assert CODE.match(body["verification_code"]) and body["verification_code"] == verification.verification_code(request)
    assert "Authorization" not in response.request.headers


def test_the_public_page_shows_the_same_subjects_the_pdf_prints(client, world, done):
    body = _public().get(f"{PUBLIC}/{done['token']}").json()
    text = _text(done["pdf"])

    for kind in ("regular", "recursado", "pendiente"):
        for subject in body["subjects"][kind]:
            assert f"{subject['code']} {subject['name']}" in text
    assert body["verification_code"] in text


def _invalid(response):
    assert response.status_code == 404
    assert response.json() == {"detail": INVALID}
    assert response.headers["cache-control"] == "no-store"
    return response.headers["content-type"], response.content


def test_a_tampered_unknown_or_malformed_token_gets_the_same_404(client, world, done):
    identifier, mac = done["token"].split(".")
    flipped = mac[:-1] + ("A" if mac[-1] != "A" else "B")
    other_id = b64(str(done["request_id"] + 1).encode("ascii"))
    unknown = b64(b"99999") + "." + mac
    responses = [_invalid(_public().get(f"{PUBLIC}/{token}")) for token in (
        f"{identifier}.{flipped}", f"{other_id}.{mac}", unknown, "garbage", "a.b", identifier, f"{identifier}.",
        f"{identifier}.{mac}.{mac}", "%E2%82%AC", "0" * 600)]

    assert len(set(responses)) == 1


def test_a_token_signed_with_another_secret_is_refused(client, monkeypatch, done):
    monkeypatch.setattr(settings, "JWT_SECRET", "another-secret-" + "x" * 50)

    _invalid(_public().get(f"{PUBLIC}/{done['token']}"))


def test_reopening_invalidates_the_token_and_completing_again_issues_a_new_one(client, world, done):
    reopened = client.post(f"{ADMIN}/requests/{done['request_id']}/reopen")
    assert reopened.status_code == 200, reopened.text
    _invalid(_public().get(f"{PUBLIC}/{done['token']}"))

    again = client.post(f"{ADMIN}/requests/{done['request_id']}/complete")
    assert again.status_code == 200, again.text
    _invalid(_public().get(f"{PUBLIC}/{done['token']}"))  # the completion moment changed: the old QR stays dead
    fresh = _token_of(_own_pdf(client, world["tokens"]["small"]).content)
    assert fresh != done["token"]
    assert _public().get(f"{PUBLIC}/{fresh}").status_code == 200


def test_an_observed_request_does_not_verify(client, world, done):
    _observe(client, done["request_id"])

    _invalid(_public().get(f"{PUBLIC}/{done['token']}"))


def test_the_public_endpoint_is_get_only_and_needs_no_session(client, world, done):
    anonymous = _public()

    assert anonymous.get(f"{PUBLIC}/{done['token']}").status_code == 200
    assert anonymous.post(f"{PUBLIC}/{done['token']}").status_code == 405


# ── S4 · The QR on the PDF ───────────────────────────────────────────────────

def test_the_completed_student_receipt_carries_the_qr_the_code_and_the_scan_line(client, db_session, world, done):
    request = _request(db_session, done["request_id"])
    code = verification.verification_code(request)

    text = _text(done["pdf"])

    assert code in text and SCAN_ES in text
    assert len(PdfReader(BytesIO(done["pdf"])).pages) == 1
    assert _links(done["pdf"]) == [f"http://testserver/verificar/rematricula/{done['token']}"]


def test_the_qr_encodes_the_same_url_the_pdf_links_to(client, world, monkeypatch):
    seen = []
    real = receipt_pdf.qr.QrCodeWidget
    monkeypatch.setattr(receipt_pdf.qr, "QrCodeWidget", lambda value, *a, **k: seen.append(value) or real(value, *a, **k))
    request_id = _send_small(client, world)
    _complete(client, world, request_id)

    pdf = _own_pdf(client, world["tokens"]["small"]).content

    assert seen == _links(pdf) and len(seen) == 1
    assert seen[0].startswith("http://testserver/verificar/rematricula/")


def test_the_receipt_in_portuguese_says_so(client, db_session, world, done):
    text = _text(_own_pdf(client, world["tokens"]["small"], lang="pt-BR").content)

    assert SCAN_PT in text and SCAN_ES not in text
    assert verification.verification_code(_request(db_session, done["request_id"])) in text


def test_the_staff_receipt_of_a_completed_request_carries_the_same_qr_and_code(client, db_session, world, done):
    staff = client.get(f"{ADMIN}/requests/{done['request_id']}/receipt.pdf").content

    assert _links(staff) == _links(done["pdf"])
    assert SCAN_ES in _text(staff)
    assert verification.verification_code(_request(db_session, done["request_id"])) in _text(staff)
    assert len(PdfReader(BytesIO(staff)).pages) == 1


def test_the_qr_base_follows_the_forwarded_proto_and_the_host(client, world, done):
    headers = {"X-Forwarded-Proto": "https", "Host": "sipad.upds.edu.bo"}

    pdf = _own_pdf(client, world["tokens"]["small"], headers=headers).content

    assert _links(pdf) == [f"https://sipad.upds.edu.bo/verificar/rematricula/{done['token']}"]


def test_the_public_app_url_setting_overrides_the_request(client, world, done, monkeypatch):
    monkeypatch.setattr(settings, "PUBLIC_APP_URL", "https://app.example.org/")

    pdf = _own_pdf(client, world["tokens"]["small"], headers={"X-Forwarded-Proto": "https", "Host": "evil.test"}).content

    assert _links(pdf) == [f"https://app.example.org/verificar/rematricula/{done['token']}"]


def _fake_request(headers, base_url="http://testserver/"):
    return SimpleNamespace(headers={k.lower(): v for k, v in headers.items()}, base_url=base_url,
                           url=SimpleNamespace(scheme=base_url.split(":")[0]))


@pytest.mark.parametrize("headers,expected", [
    ({"x-forwarded-proto": "https", "host": "sipad.upds.edu.bo"}, "https://sipad.upds.edu.bo"),
    ({"x-forwarded-proto": "https, http", "host": "sipad.upds.edu.bo:8443"}, "https://sipad.upds.edu.bo:8443"),
    ({"x-forwarded-proto": "javascript", "host": "sipad.upds.edu.bo"}, "http://sipad.upds.edu.bo"),
    ({"host": "sipad.upds.edu.bo"}, "http://sipad.upds.edu.bo"),
    ({"x-forwarded-proto": "https", "host": "evil.test/x?y#"}, "https://localhost"),
    ({"x-forwarded-proto": "https", "host": "a b"}, "https://localhost"),
    ({"x-forwarded-proto": "https", "host": ""}, "https://localhost"),
    ({}, "http://localhost"),
])
def test_the_public_base_is_built_defensively_from_the_request(headers, expected):
    assert verification.public_base_url(_fake_request(headers)) == expected


def test_a_blank_public_app_url_means_unset():
    from app.config import Settings

    assert Settings(_env_file=None, DATABASE_URL="sqlite://", ASYNC_DATABASE_URL="sqlite://", PUBLIC_APP_URL="  ").PUBLIC_APP_URL is None
    assert Settings(_env_file=None, DATABASE_URL="sqlite://", ASYNC_DATABASE_URL="sqlite://").PUBLIC_APP_URL is None


# ── S4 · A hostile header never reaches the printed link ─────────────────────

SAFE_LINK = re.compile(r"https?://[A-Za-z0-9.\-\[\]:]+/verificar/rematricula/[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+")


@pytest.mark.parametrize("headers,hostile", [
    ({"Host": "evil.test/<x>"}, "evil.test"),
    ({"Host": 'evil.test" onload=x'}, "evil.test"),
    ({"Host": "a@evil.test"}, "evil.test"),
    ({"X-Forwarded-Proto": "javascript", "Host": "evil.test"}, "javascript"),
])
def test_a_hostile_header_never_reaches_the_link_of_the_pdf(client, world, done, headers, hostile):
    pdf = _own_pdf(client, world["tokens"]["small"], headers=headers).content

    (link,) = _links(pdf)
    assert SAFE_LINK.fullmatch(link), link
    assert hostile not in link and hostile not in _text(pdf)
    assert link.endswith(f"/verificar/rematricula/{done['token']}")


def test_a_valid_forwarded_proto_and_host_still_build_the_link(client, world, done):
    headers = {"X-Forwarded-Proto": "https", "Host": "sipad.example.edu.bo"}

    pdf = _own_pdf(client, world["tokens"]["small"], headers=headers).content

    assert _links(pdf) == [f"https://sipad.example.edu.bo/verificar/rematricula/{done['token']}"]


def test_a_public_app_url_that_is_not_an_origin_is_ignored(client, world, done, monkeypatch):
    monkeypatch.setattr(settings, "PUBLIC_APP_URL", "javascript://evil.test/")

    pdf = _own_pdf(client, world["tokens"]["small"], headers={"Host": "sipad.example.edu.bo"}).content

    assert _links(pdf) == [f"http://sipad.example.edu.bo/verificar/rematricula/{done['token']}"]


@pytest.mark.parametrize("headers,own_scheme,expected", [
    ({"x-forwarded-proto": "javascript", "host": "a.b"}, "javascript", "https://a.b"),
    ({"x-forwarded-proto": "javascript", "host": "a.b"}, "http", "http://a.b"),
    ({"host": "evil.test/<x>"}, "http", "http://localhost"),
    ({"host": 'evil.test" onload=x'}, "http", "http://localhost"),
    ({"host": "a@b.com"}, "javascript", "https://localhost"),
    ({}, "http", "http://localhost"),
])
def test_the_base_never_uses_the_raw_base_url_or_an_unsafe_scheme(headers, own_scheme, expected):
    request = _fake_request(headers, base_url="http://evil.test/<x>/")
    request.url.scheme = own_scheme

    assert verification.public_base_url(request) == expected


@pytest.mark.parametrize("headers,expected", [
    ({"host": "[::1]:8000"}, "http://[::1]:8000"),
    ({"x-forwarded-proto": "HTTPS", "host": "sipad.example.edu.bo"}, "https://sipad.example.edu.bo"),
])
def test_an_ipv6_host_and_an_uppercase_proto_are_accepted(headers, expected):
    assert verification.public_base_url(_fake_request(headers)) == expected


# ── S5 · The student sees the plans of a request sent before they were stored ─

def test_a_completed_request_without_stored_plans_shows_the_same_plans_the_pdf_prints(client, db_session, world, done):
    request = _request(db_session, done["request_id"])
    without = {key: value for key, value in request.snapshot.items() if key != "plans"}
    request.snapshot = without
    db_session.commit()

    view = _view(client, world["tokens"]["small"]).json()["request"]
    printed = receipt_pdf.request_content(_request(db_session, done["request_id"]))["plans"]

    semester = view["snapshot"]["plans"]["semester"]
    assert semester["cuotas"] > 0 and semester == printed["semester"]
    assert view["snapshot"]["plans"].get("reprobadas") == printed.get("reprobadas")
    assert format_semester_line(semester) in _text(_own_pdf(client, world["tokens"]["small"]).content)
    db_session.expire_all()
    assert "plans" not in _request(db_session, done["request_id"]).snapshot


def format_semester_line(plan):
    return f"{plan['cuotas']} cuotas × {receipt_pdf.format_bs(plan['cuota'])} = {receipt_pdf.format_bs(plan['total'])}"


def test_a_request_with_stored_plans_is_returned_as_stored(client, db_session, world, done):
    stored = _request(db_session, done["request_id"]).snapshot["plans"]

    assert _view(client, world["tokens"]["small"]).json()["request"]["snapshot"]["plans"] == stored
