"""Student-facing API messages: neutral Spanish («tú») and Brazilian Portuguese on request (student-portal-polish S4, S5)."""
from __future__ import annotations

import re
from types import SimpleNamespace

import pytest

from app.services import (
    intensive_courses, intensive_payments, intensive_progress, intensive_tickets, migration_documents, migration_rules, migration_submissions,
    reenrollment, reenrollment_payments,
    reenrollment_plans, student_accounts, student_schedule,
)
from app.services import student_i18n
from app.services.reenrollment_clashes import Block, Clash, clash_message
from tests.payments_support import NEW_PLANTILLA, row, upload, xlsx
from tests.test_reenrollment_api import ADMIN, PORTAL, _as_sent
from tests.test_reenrollment_student_gates import _send, _unpaid_world, frozen_today  # noqa: F401  (autouse)
from tests.test_student_accounts import _as

PT = {"Accept-Language": "pt-BR"}
ES = {"Accept-Language": "es"}

VOSEO = re.compile(
    r"\b(tenés|podés|querés|necesitás|sos|vos|acercate|recargá|subí|elegí|volvé|esperá|intentá|reintentá|configurá"
    r"|importá|asigná|indicá|usá|dejá|aprobá|rechazá|cargá|avisá|revisá|completá|confirmá|verificá|contactá)\b",
    re.IGNORECASE,
)


# ── Accept-Language ──────────────────────────────────────────────────────────

@pytest.mark.parametrize("header,expected", [
    ("pt-BR", "pt-BR"), ("pt", "pt-BR"), ("PT-br", "pt-BR"), ("pt-BR,pt;q=0.9,en;q=0.8", "pt-BR"),
    ("pt-PT", "pt-BR"), ("es", "es"), ("es-BO", "es"), ("en-US", "es"), ("", "es"), ("*", "es"), (None, "es"),
    ("es,pt;q=0.5", "es"),
])
def test_language_from_reads_the_first_language_of_accept_language(header, expected):
    headers = {} if header is None else {"accept-language": header}
    assert student_i18n.language_from(SimpleNamespace(headers=headers)) == expected


# ── Translation ──────────────────────────────────────────────────────────────

def test_exact_and_parameterized_messages_translate_and_keep_data_values():
    assert student_i18n.translate("Documento o contraseña incorrectos", "pt-BR") == "Documento ou senha incorretos"
    assert student_i18n.translate(f"Cuota 1 de {NEW_PLANTILLA} sin pagar", "pt-BR") == (
        f"Parcela 1 de {NEW_PLANTILLA} não paga")
    assert student_i18n.translate("2 cuota(s) vencida(s) en MED (SIN) BECA (2026/2)", "pt-BR") == (
        "2 parcela(s) vencida(s) em MED (SIN) BECA (2026/2)")
    assert student_i18n.translate("Sin cuotas del período 2027/1 en el reporte de pagos", "pt-BR") == (
        "Sem parcelas do período 2027/1 no relatório de pagamentos")
    assert student_i18n.translate("El grupo N-01 todavía no está habilitado para la rematrícula", "pt-BR") == (
        "A turma N-01 ainda não está habilitada para a rematrícula")


def test_the_already_requested_intensive_message_does_not_promise_an_enrollment():
    assert intensive_courses.ALREADY_ENROLLED == "Ya enviaste una solicitud para este curso."
    assert student_i18n.translate(intensive_courses.ALREADY_ENROLLED, "pt-BR") == (
        "Você já enviou uma solicitação para este curso.")
    assert student_i18n.translate(intensive_courses.ALREADY_ENROLLED, "es") == intensive_courses.ALREADY_ENROLLED


def test_a_nested_reason_is_translated_and_the_plantilla_stays_as_stored():
    message = reenrollment.NOT_AL_DIA.format(reason=f"Cuota 1 de {NEW_PLANTILLA} sin pagar")
    assert student_i18n.translate(message, "pt-BR") == (
        f"Para reenviar sua solicitação, você precisa estar em dia no portal de pagamentos: "
        f"Parcela 1 de {NEW_PLANTILLA} não paga")


def test_clash_message_translates_the_weekday_and_keeps_subjects_and_groups():
    clash = Clash(first=Block("FUN 0300", "Fisiología", "N-01", "monday", _t(8), _t(10)),
                  second=Block("LIN 0130", "Inglés Técnico I", "M-01", "monday", _t(9), _t(11)), weekday="monday",
                  start_time=_t(9), end_time=_t(10))
    spanish = clash_message(clash)
    assert student_i18n.translate(spanish, "pt-BR") == (
        "Conflito de horário: Fisiología (N-01) e Inglés Técnico I (M-01) na segunda-feira das 09:00 às 10:00")


def _t(hour):
    from datetime import time
    return time(hour, 0)


def test_unknown_text_and_spanish_requests_return_the_original():
    assert student_i18n.translate("Texto que no está en el catálogo", "pt-BR") == "Texto que no está en el catálogo"
    assert student_i18n.translate("Documento o contraseña incorrectos", "es") == "Documento o contraseña incorrectos"


def test_localize_translates_only_prose_fields_of_a_payload():
    payload = {"payment": {"status": "no_al_dia", "reasons": [f"Cuota 1 de {NEW_PLANTILLA} sin pagar"],
                           "manual_review": [{"plantilla": "Otro"}]},
               "request": {"observation_label": "Pago pendiente", "observation_message": "Pago pendiente"},
               "eligibility": {"recursado": [{"name": "Otro"}]}}
    translated = student_i18n.localize(payload, "pt-BR")
    assert translated["payment"]["reasons"] == [f"Parcela 1 de {NEW_PLANTILLA} não paga"]
    assert translated["request"] == {"observation_label": "Pagamento pendente", "observation_message": "Pago pendiente"}
    assert translated["payment"]["manual_review"] == [{"plantilla": "Otro"}]
    assert translated["eligibility"] == {"recursado": [{"name": "Otro"}]}
    assert student_i18n.localize(payload, "es") is payload


# ── Catalog completeness and neutral Spanish ─────────────────────────────────

def _student_messages() -> list[str]:
    """Every message of the student paths: constants and formatted samples of the templates."""
    clash = Clash(first=Block("A 1", "Fisiología", "N-01", "monday", _t(8), _t(10)),
                  second=Block("B 2", "Inglés", "M-01", "friday", _t(9), _t(11)), weekday="friday",
                  start_time=_t(9), end_time=_t(10))
    constants = [
        student_accounts.LOGIN_FAILED, student_accounts.ACCOUNT_DISABLED, student_accounts.INVALID_SESSION,
        student_accounts.MUST_CHANGE_PASSWORD, student_accounts.WRONG_CURRENT_PASSWORD,
        student_accounts.SAME_PASSWORD, "Token inválido o expirado", "Not authenticated",
        reenrollment.NO_PAYMENT_CONTROL, reenrollment.NOT_AL_DIA.format(reason="Cuota 1 de X sin pagar"),
        reenrollment.NO_MIGRATION, reenrollment.NOT_OPEN, reenrollment.ALREADY_DONE, reenrollment.NO_HISTORY,
        reenrollment.GROUP_NOT_YOURS, reenrollment.ALREADY_SENDING, reenrollment.CANCEL_REFUSED,
        reenrollment.NO_REQUEST_YET, reenrollment.REQUEST_LOCKED, reenrollment.CHOICE_EMPTY,
        reenrollment.SUBJECT_NOT_OFFERED.format(code="MRF 0100"),
        reenrollment_plans.DUE_SEMESTER.format(plan="Beca Fundador"), reenrollment_plans.DUE_REPROBADAS,
        reenrollment_plans.REVIEW_REASON.format(counted=3, total=6, percent=50),
        reenrollment.GROUP_FULL.format(code="M-01"), reenrollment.GROUP_NOT_READY.format(code="M-01"),
        reenrollment_payments.NO_PERIOD, reenrollment_payments.NO_IMPORT,
        reenrollment_payments.NO_QUOTAS.format(year=2026, period=2),
        reenrollment_payments.FIRST_UNPAID.format(plantilla="MED X"),
        reenrollment_payments.OVERDUE.format(count=2, plantilla="MED X", year=2026, number=1),
        migration_documents.SUBMISSION_PENDING,
        migration_submissions.NOT_FOREIGN, migration_submissions.BAD_ALTERNATIVE, migration_submissions.BAD_FILE,
        migration_submissions.EMPTY_FILE, migration_submissions.TOO_LARGE, migration_submissions.PENDING_EXISTS,
        migration_submissions.NOT_FOUND, *migration_submissions.ALTERNATIVE_LABELS.values(),
        migration_submissions.CONSENT_REQUIRED, migration_submissions.UPLOAD_LIMIT.format(limit=5),
        *(message for _label, message in migration_rules.REASONS.values()),
        student_schedule.NO_REQUEST, student_schedule.NOT_DONE,
        student_schedule.NOT_PUBLISHED.format(term_code="I/2027"),
        intensive_courses.NOT_FOUND, intensive_courses.NOT_OPEN, intensive_courses.CLOSED,
        intensive_courses.NOT_ELIGIBLE.format(code="MRF 0100"), intensive_courses.ALREADY_ENROLLED,
        intensive_courses.DOCUMENT_REQUIRED, intensive_courses.ALREADY_PAID, intensive_courses.NOT_ENROLLED,
        intensive_courses.CANCELLED,
        intensive_courses.CANCEL_REASON, *intensive_tickets.OBSERVATION_LABELS.values(),
        intensive_courses.UNCLASSIFIED_ENROLL.format(code="LIN 0130"),
        intensive_courses.LIMIT_TRONCAL_HELD.format(held="MRF 0100 Anatomía Humana I", term="VER/2027"),
        intensive_courses.LIMIT_COMPLEMENTARIA_HELD.format(held="LIN 0130 Inglés Técnico I", term="VER/2027"),
        intensive_courses.LIMIT_COMPLEMENTARIAS_HELD.format(held="LIN 0130 Inglés Técnico I, PSI 0135 Salud", term="INV/2027"),
        intensive_courses.LIMIT_COMPLEMENTARIAS_FULL.format(held="LIN 0130 Inglés Técnico I, PSI 0135 Salud", term="INV/2027"),
        intensive_payments.PAID, intensive_payments.NO_CONTROL, intensive_payments.WAIT_DOCUMENT,
        intensive_payments.LATE, intensive_payments.DUE.format(amount=1650, date="23/12/2026"),
        intensive_progress.DEADLINE_MESSAGE.format(date="23/12/2026"),
        clash_message(clash),
        *reenrollment.OBSERVATION_LABELS.values(),
    ]
    return constants


def test_every_student_message_has_a_portuguese_entry():
    for message in _student_messages():
        assert student_i18n.translate(message, "pt-BR") != message, message
        assert student_i18n.translate(message, "es") == message


def test_the_document_observation_does_not_call_a_cedula_migratory():
    label = reenrollment.OBSERVATION_LABELS["documentos_migracion"]
    assert label == "Documento de identidad"
    assert student_i18n.translate(label, "pt-BR") == "Documento de identidade"


def test_no_voseo_remains_in_the_student_messages():
    for message in _student_messages():
        assert not VOSEO.search(message), message


def test_neutral_spanish_wording_of_the_rewritten_messages():
    assert reenrollment.NOT_AL_DIA.startswith("Para reenviar tu solicitud tienes que estar al día")
    assert reenrollment.NO_MIGRATION == "Para reenviar tu solicitud tienes que tener aprobado un documento migratorio."
    assert reenrollment.NO_HISTORY == "No encontramos tu historial; acércate a Registro"
    assert student_accounts.MUST_CHANGE_PASSWORD == "Debes cambiar tu contraseña antes de continuar"
    assert migration_submissions.PENDING_EXISTS == "Ya tienes un documento en revisión"


# ── Through the API ──────────────────────────────────────────────────────────

def test_a_failing_student_request_is_answered_in_portuguese_on_request(client, db_session):
    student, main, token = _unpaid_world(client, db_session)
    assert upload(client, xlsx([row(document=student.document_number, code="U-1", estado="PENDIENTE")])).status_code == 200
    _as_sent(db_session, _send(client, token, main).json()["id"])  # resending still asks to be al día

    portuguese = client.post(f"{PORTAL}/reenrollment/request", headers={**_as(token), **PT},
                             json={"main_group_id": main.id})
    spanish = client.post(f"{PORTAL}/reenrollment/request", headers={**_as(token), **ES},
                          json={"main_group_id": main.id})
    plain = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token), json={"main_group_id": main.id})

    assert portuguese.status_code == spanish.status_code == plain.status_code == 409
    assert portuguese.json()["detail"] == (
        f"Para reenviar sua solicitação, você precisa estar em dia no portal de pagamentos: "
        f"Parcela 1 de {NEW_PLANTILLA} não paga")
    expected = f"Para reenviar tu solicitud tienes que estar al día en el portal de pagos: Cuota 1 de {NEW_PLANTILLA} sin pagar"
    assert spanish.json()["detail"] == plain.json()["detail"] == expected


def test_a_missing_payment_control_and_a_missing_migration_document_translate(client, db_session):
    _student, main, token = _unpaid_world(client, db_session)
    _as_sent(db_session, _send(client, token, main).json()["id"])

    no_control = _send(client, token, main)
    assert no_control.json()["detail"] == "Registro todavía no cargó el control de pagos. Vuelve a intentar más tarde."
    in_portuguese = client.post(f"{PORTAL}/reenrollment/request", headers={**_as(token), **PT},
                                json={"main_group_id": main.id})
    assert (in_portuguese.status_code, in_portuguese.json()["detail"]) == (
        409, "O Registro ainda não carregou o controle de pagamentos. Tente novamente mais tarde.")

    _student.is_foreign = True
    db_session.flush()
    migration = client.post(f"{PORTAL}/reenrollment/request", headers={**_as(token), **PT},
                            json={"main_group_id": main.id})
    assert migration.json()["detail"] == (
        "Para reenviar sua solicitação, você precisa ter um documento migratório aprovado.")


def test_student_auth_errors_follow_the_language_and_keep_status_and_headers(client):
    failed = client.post(f"{PORTAL}/auth/login", headers=PT, json={"document_number": "NO-EXISTE", "password": "x"})
    assert (failed.status_code, failed.json()["detail"]) == (401, "Documento ou senha incorretos")
    spanish = client.post(f"{PORTAL}/auth/login", headers=ES, json={"document_number": "NO-EXISTE", "password": "x"})
    assert (spanish.status_code, spanish.json()["detail"]) == (401, "Documento o contraseña incorrectos")

    invalid = client.get(f"{PORTAL}/me", headers={**PT, "Authorization": "Bearer nope"})
    assert invalid.status_code == 401
    assert invalid.json()["detail"] == "Token inválido ou expirado"
    assert invalid.headers["www-authenticate"] == "Bearer"


def test_non_string_details_are_left_alone(client):
    response = client.post(f"{PORTAL}/auth/login", headers=PT, json={"document_number": ""})
    assert response.status_code == 422
    assert isinstance(response.json()["detail"], list)


def test_admin_endpoints_ignore_accept_language(client):
    spanish = client.get(f"{ADMIN}/requests/999999")
    portuguese = client.get(f"{ADMIN}/requests/999999", headers=PT)
    assert (spanish.status_code, portuguese.status_code) == (404, 404)
    assert portuguese.json()["detail"] == spanish.json()["detail"] == "Solicitud de rematrícula no encontrada"


def test_payment_reasons_of_the_student_payload_are_translated_with_plantilla_names_intact(client, db_session):
    student, _main, token = _unpaid_world(client, db_session)
    assert upload(client, xlsx([row(document=student.document_number, code="U-1", estado="PENDIENTE")])).status_code == 200

    in_portuguese = client.get(f"{PORTAL}/reenrollment", headers={**_as(token), **PT}).json()
    in_spanish = client.get(f"{PORTAL}/reenrollment", headers=_as(token)).json()

    assert in_spanish["payment"]["reasons"] == [f"Cuota 1 de {NEW_PLANTILLA} sin pagar"]
    assert in_portuguese["payment"]["reasons"] == [f"Parcela 1 de {NEW_PLANTILLA} não paga"]
    assert in_portuguese["payment"]["status"] == in_spanish["payment"]["status"] == "no_al_dia"


def test_the_admin_payment_status_stays_in_spanish(client, db_session):
    student, _main, _token = _unpaid_world(client, db_session)
    assert upload(client, xlsx([row(document=student.document_number, code="U-1", estado="PENDIENTE")])).status_code == 200
    body = client.get(f"{ADMIN}/requests", headers=PT)
    assert body.status_code == 200
    assert "Parcela" not in body.text
