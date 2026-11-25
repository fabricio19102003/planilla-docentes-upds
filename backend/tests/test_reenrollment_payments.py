"""Payment control from the payment-portal report (reenrollment-launch-readiness S3)."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

import pytest

from app.models.activity_log import ActivityLog
from app.models.payment_portal import PaymentPortalImport, PaymentPortalInstallment
from app.models.student_portal import ReenrollmentRequest, ReenrollmentWindow
from app.services import reenrollment
from app.services import reenrollment_payments as payments
from tests.payments_support import NEW_PLANTILLA, PREVIOUS_PLANTILLA, configure, row, upload, xlsx
from tests.test_reenrollment_api import ADMIN, PORTAL, TODAY, _group, _ready, _student_token, _window
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as

IMPORT = f"{ADMIN}/payments/import"
NEW, OLD = NEW_PLANTILLA, PREVIOUS_PLANTILLA
NO_CONFIG = "Configurá la plantilla de pago de la ventana antes de completar rematrículas"


@pytest.fixture(autouse=True)
def frozen_today(monkeypatch):
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: TODAY)


@dataclass
class Cuota:
    plantilla: str
    estado_reportado: str
    ever_paid: bool
    codigo_cuota: str = "C"


# ── The status rule ──────────────────────────────────────────────────────────

def _status(cuotas, new=NEW, previous=(OLD,)):
    return payments.payment_status(new, list(previous), cuotas)


def test_al_dia_needs_a_paid_cuota_of_the_new_plantilla_and_no_overdue_one_before():
    result = _status([Cuota(NEW, "PAGADO", True), Cuota(NEW, "PENDIENTE", False), Cuota(OLD, "PAGADO", True)])

    assert result == {"status": "al_dia", "reasons": [], "manual_review": []}


def test_a_new_plantilla_without_a_paid_cuota_gives_the_cuota_1_reason():
    assert _status([Cuota(NEW, "PENDIENTE", False)])["reasons"] == [f"Cuota 1 de {NEW} sin pagar"]
    assert _status([])["reasons"] == [f"Cuota 1 de {NEW} sin pagar"]
    assert _status([Cuota(NEW, "PENDIENTE", False)])["status"] == "no_al_dia"


def test_overdue_cuotas_of_each_previous_plantilla_are_counted_after_the_cuota_1_reason():
    cuotas = [Cuota("OLD A", "VENCIDO", False), Cuota("OLD A", "VENCIDO", False), Cuota("OLD B", "VENCIDO", False),
              Cuota("OLD B", "PAGADO", True), Cuota(NEW, "PENDIENTE", False)]

    result = _status(cuotas, previous=("OLD A", "OLD B"))

    assert result["reasons"] == [f"Cuota 1 de {NEW} sin pagar", "2 cuota(s) vencida(s) en OLD A",
                                 "1 cuota(s) vencida(s) en OLD B"]


def test_an_overdue_cuota_that_was_ever_paid_is_not_a_debt_and_a_paid_one_stays_paid():
    cuotas = [Cuota(OLD, "VENCIDO", True), Cuota(NEW, "ANULADO", True)]  # last reported state never reverts a payment

    assert _status(cuotas)["status"] == "al_dia"


def test_a_vencido_cuota_of_the_new_plantilla_is_not_a_previous_debt():
    assert _status([Cuota(NEW, "PAGADO", True), Cuota(NEW, "VENCIDO", False)])["status"] == "al_dia"


def test_annulled_cuotas_that_never_paid_go_to_manual_review_and_neither_pay_nor_block():
    cuotas = [Cuota(OLD, "ANULADO", False, "A-1"), Cuota(NEW, "ANULADO", False, "A-2"), Cuota(NEW, "PAGADO", True)]
    blocked = _status([Cuota(OLD, "ANULADO", False, "A-1"), Cuota(NEW, "ANULADO", False, "A-2")])

    assert _status(cuotas) == {"status": "al_dia", "reasons": [], "manual_review": [
        {"plantilla": OLD, "codigo_cuota": "A-1"}, {"plantilla": NEW, "codigo_cuota": "A-2"}]}
    assert blocked["reasons"] == [f"Cuota 1 de {NEW} sin pagar"]
    assert len(blocked["manual_review"]) == 2


def test_plantillas_match_ignoring_case_and_edge_spaces_and_other_plantillas_are_ignored():
    cuotas = [Cuota(f"  {NEW.lower()} ", "PAGADO", True), Cuota(OLD.upper(), "VENCIDO", False),
              Cuota("OTRA", "VENCIDO", False)]

    assert _status(cuotas)["reasons"] == [f"1 cuota(s) vencida(s) en {OLD}"]


def test_a_window_without_a_new_plantilla_is_not_configured():
    assert payments.payment_status(None, [], [Cuota(NEW, "PAGADO", True)])["status"] == "sin_configurar"


def test_documents_are_normalized_to_uppercase_letters_and_digits():
    assert payments.normalize_document(" 12.345-6 lp ") == "123456LP"
    assert payments.normalize_document("áb-1") == "ÁB1"


# ── API ──────────────────────────────────────────────────────────────────────

@pytest.fixture
def world(client, db_session):
    good = _load(db_session, "PAY-1234", [
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    other = _load(db_session, "PAY-5678", [
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    main = _group(db_session, 3, "M-01", capacity=30)
    _ready(db_session, main)
    return {"good": good, "other": other, "main": main}


def _submit(client, student, group):
    token = _student_token(client, student)
    sent = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token),
                       json={"main_group_id": group.id, "items": []})
    assert sent.status_code == 200, sent.text
    return token, sent.json()["id"]


def _complete(client, request_id):
    return client.post(f"{ADMIN}/requests/{request_id}/complete")


def test_the_admin_sets_the_payment_plantillas_of_a_window_and_it_is_logged(client, db_session, world):
    window = _window(client)

    response = client.put(f"{ADMIN}/windows/{window['id']}/payment-config", json={
        "new_plantilla": f"  {NEW} ", "previous_plantillas": [f" {OLD}", "OTRA", OLD.lower(), ""],
    })

    assert response.status_code == 200, response.text
    assert response.json()["payment_config"] == {"new_plantilla": NEW, "previous_plantillas": [OLD, "OTRA"]}
    listed = next(w for w in client.get(f"{ADMIN}/windows").json() if w["id"] == window["id"])
    assert listed["payment_config"] == {"new_plantilla": NEW, "previous_plantillas": [OLD, "OTRA"]}
    stored = db_session.get(ReenrollmentWindow, window["id"])
    assert (stored.new_plantilla, stored.previous_plantillas) == (NEW, [OLD, "OTRA"])
    assert "update_reenrollment_payment_config" in [log.action for log in db_session.query(ActivityLog)]


def test_a_window_starts_without_payment_config_and_clearing_the_new_plantilla_is_allowed(client, world):
    window = _window(client)
    listed = next(w for w in client.get(f"{ADMIN}/windows").json() if w["id"] == window["id"])
    assert listed["payment_config"] == {"new_plantilla": None, "previous_plantillas": []}
    assert configure(client, window["id"]).status_code == 200

    cleared = configure(client, window["id"], new=None, previous=[])

    assert cleared.json()["payment_config"] == {"new_plantilla": None, "previous_plantillas": []}


def test_the_new_plantilla_cannot_also_be_a_previous_one_and_the_window_must_exist(client, db_session, world):
    window = _window(client)

    clash = configure(client, window["id"], new=NEW, previous=[NEW.lower()])
    missing = configure(client, 9999)

    assert clash.status_code == 422
    assert db_session.get(ReenrollmentWindow, window["id"]).new_plantilla is None
    assert (missing.status_code, missing.json()["detail"]) == (404, "Ventana de rematrícula no encontrada")


def test_a_valid_report_is_imported_with_its_counts_and_logged(client, db_session, world):
    window = _window(client)
    configure(client, window["id"])
    content = xlsx([
        row(code="N-1", document="pay-1234"),
        row(code="N-2", document="PAY-1234", estado="PENDIENTE"),
        row(plantilla=OLD, code="O-1", document="PAY-1234", estado="VENCIDO"),
        row(plantilla=OLD, code="O-2", document="PAY-5678", estado="PAGADO"),
        row(code="X-1", document="NO-SUCH-1", estado="PENDIENTE"),
        row(code="X-2", document="NO-SUCH-1", estado="PENDIENTE"),
    ])

    response = upload(client, content)

    assert response.status_code == 200, response.text
    body = response.json()
    assert {k: body[k] for k in ("filas_leidas", "nuevas", "actualizadas", "pagadas_nuevas", "alertas",
                                 "documentos_no_reconocidos")} == {
        "filas_leidas": 6, "nuevas": 6, "actualizadas": 0, "pagadas_nuevas": 2, "alertas": [],
        "documentos_no_reconocidos": ["NO-SUCH-1"],
    }
    assert body["imported_at"]
    stored = {c.codigo_cuota: c for c in db_session.query(PaymentPortalInstallment)}
    assert {code: (c.estado_reportado, c.ever_paid) for code, c in stored.items()} == {
        "N-1": ("PAGADO", True), "N-2": ("PENDIENTE", False), "O-1": ("VENCIDO", False), "O-2": ("PAGADO", True),
        "X-1": ("PENDIENTE", False), "X-2": ("PENDIENTE", False),
    }
    assert (stored["N-1"].documento_normalizado, stored["N-1"].documento_original) == ("PAY1234", "pay-1234")
    assert stored["N-1"].fecha_pago == datetime(2026, 10, 23, 19, 15, 42)
    receipt = db_session.query(PaymentPortalImport).one()
    assert receipt.file_name == "reporte.xlsx"
    assert receipt.counts == {"filas_leidas": 6, "nuevas": 6, "actualizadas": 0, "pagadas_nuevas": 2, "alertas": 0,
                              "documentos_no_reconocidos": 1}
    log = db_session.query(ActivityLog).filter_by(action="import_reenrollment_payments").one()
    assert log.details["nuevas"] == 6


def test_importing_the_same_report_again_changes_nothing(client, db_session, world):
    content = xlsx([row(code="N-1"), row(code="O-1", plantilla=OLD, estado="VENCIDO")])
    first = upload(client, content).json()

    again = upload(client, content)

    assert (first["nuevas"], first["pagadas_nuevas"]) == (2, 1)
    assert {k: again.json()[k] for k in ("filas_leidas", "nuevas", "actualizadas", "pagadas_nuevas", "alertas")} == {
        "filas_leidas": 2, "nuevas": 0, "actualizadas": 0, "pagadas_nuevas": 0, "alertas": []}
    assert db_session.query(PaymentPortalInstallment).count() == 2
    assert db_session.query(PaymentPortalImport).count() == 2


def test_a_cuota_moving_to_a_new_state_is_updated_and_a_late_payment_is_counted(client, db_session, world):
    upload(client, xlsx([row(code="O-1", plantilla=OLD, estado="VENCIDO"), row(code="N-1", estado="PENDIENTE")]))

    response = upload(client, xlsx([row(code="O-1", plantilla=OLD, estado="PAGADO"), row(code="N-1", estado="PAGADO")]))

    body = response.json()
    assert (body["nuevas"], body["actualizadas"], body["pagadas_nuevas"], body["alertas"]) == (0, 2, 2, [])
    db_session.expire_all()
    stored = {c.codigo_cuota: c for c in db_session.query(PaymentPortalInstallment)}
    assert [(c.estado_reportado, c.ever_paid) for c in stored.values()] == [("PAGADO", True), ("PAGADO", True)]


def test_a_paid_cuota_is_never_reverted_and_a_later_other_state_is_an_alert(client, db_session, world):
    upload(client, xlsx([row(code="N-1", document="pay-1234")]))
    paid_at = db_session.query(PaymentPortalInstallment).one().fecha_pago

    response = upload(client, xlsx([row(code="N-1", document="pay-1234", estado="ANULADO")]))

    body = response.json()
    assert (body["nuevas"], body["actualizadas"], body["pagadas_nuevas"]) == (0, 1, 0)
    assert body["alertas"] == [{"documento": "pay-1234", "codigo_cuota": "N-1", "estado": "ANULADO"}]
    db_session.expire_all()
    cuota = db_session.query(PaymentPortalInstallment).one()
    assert (cuota.estado_reportado, cuota.ever_paid, cuota.fecha_pago) == ("ANULADO", True, paid_at)
    assert db_session.query(PaymentPortalImport).order_by(PaymentPortalImport.id.desc()).first().counts["alertas"] == 1


@pytest.mark.parametrize("content,message,errors", [
    (xlsx([row(code="C-1"), row(code="C-2", monto="x")]), "El reporte tiene filas inválidas: no se importó nada",
     [{"row": 3, "message": "Monto inválido"}]),
    (xlsx([], header=["Plantilla"]), "Al reporte le falta la columna «Documento de Identidad»",
     None),
    (b"no es un xlsx", "No se pudo leer el archivo: subí el reporte como Excel (.xlsx)", []),
])
def test_an_invalid_file_is_refused_with_its_reasons_and_writes_nothing(client, db_session, world, content, message,
                                                                         errors):
    upload(client, xlsx([row(code="KEEP-1", estado="PENDIENTE")]))
    before_logs = db_session.query(ActivityLog).filter_by(action="import_reenrollment_payments").count()

    response = upload(client, content)

    assert response.status_code == 422
    body = response.json()
    assert body["message"] == message
    if errors is not None:
        assert body["errors"] == errors
    else:
        assert body["errors"][0] == {"row": 1, "message": message}
    assert [c.codigo_cuota for c in db_session.query(PaymentPortalInstallment)] == ["KEEP-1"]
    assert db_session.query(PaymentPortalImport).count() == 1
    assert db_session.query(ActivityLog).filter_by(action="import_reenrollment_payments").count() == before_logs


def test_the_import_list_shows_the_latest_imports_first(client, db_session, world):
    upload(client, xlsx([row(code="A-1")]))
    upload(client, xlsx([row(code="A-1"), row(code="A-2", estado="PENDIENTE")]), name="segundo.xlsx")

    listed = client.get(f"{ADMIN}/payments/imports")
    limited = client.get(f"{ADMIN}/payments/imports", params={"limit": 1})

    assert [(i["file_name"], i["counts"]["nuevas"]) for i in listed.json()] == [("segundo.xlsx", 1), ("reporte.xlsx", 1)]
    assert listed.json()[0]["imported_at"] and "user" in listed.json()[0]
    assert [i["file_name"] for i in limited.json()] == ["segundo.xlsx"]


@pytest.mark.parametrize("method,path", [
    ("put", "/windows/1/payment-config"), ("post", "/payments/import"), ("get", "/payments/imports"),
])
def test_the_payment_endpoints_are_admin_only(client, db_session, method, path):
    from app.models.user import User
    from app.services.auth_service import auth_service

    authorization = client.headers.pop("Authorization")
    try:
        assert getattr(client, method)(f"{ADMIN}{path}").status_code == 401
        docente = User(ci="PAY-DOCENTE", full_name="Docente", role="docente", is_active=True,
                       password_hash=auth_service.hash_password("testpass123"))
        db_session.add(docente)
        db_session.flush()
        client.headers["Authorization"] = "Bearer " + auth_service.create_access_token(
            {"sub": str(docente.id), "role": "docente"})
        assert getattr(client, method)(f"{ADMIN}{path}").status_code == 403
    finally:
        client.headers["Authorization"] = authorization


# ── The completion gate ──────────────────────────────────────────────────────

def test_completing_without_a_new_plantilla_is_refused_and_leaves_the_request_unchanged(client, db_session, world):
    _window(client)
    _token, request_id = _submit(client, world["good"], world["main"])

    response = _complete(client, request_id)

    assert (response.status_code, response.json()["detail"]) == (409, NO_CONFIG)
    db_session.expire_all()
    stored = db_session.get(ReenrollmentRequest, request_id)
    assert (stored.status, stored.handled_by, stored.handled_at) == ("pendiente", None, None)


def test_completing_names_every_reason_when_the_student_is_not_al_dia(client, db_session, world):
    window = _window(client)
    configure(client, window["id"])
    _token, request_id = _submit(client, world["good"], world["main"])
    upload(client, xlsx([row(code="N-1", estado="PENDIENTE"), row(plantilla=OLD, code="O-1", estado="VENCIDO"),
                         row(plantilla=OLD, code="O-2", estado="VENCIDO")]))

    response = _complete(client, request_id)

    assert (response.status_code, response.json()["detail"]) == (
        409, f"No se puede completar: Cuota 1 de {NEW} sin pagar; 2 cuota(s) vencida(s) en {OLD}")
    db_session.expire_all()
    stored = db_session.get(ReenrollmentRequest, request_id)
    assert (stored.status, stored.handled_by) == ("pendiente", None)


def test_a_student_with_no_cuotas_in_the_report_cannot_be_completed(client, db_session, world):
    window = _window(client)
    configure(client, window["id"])
    _token, request_id = _submit(client, world["good"], world["main"])

    response = _complete(client, request_id)

    assert (response.status_code, response.json()["detail"]) == (409, f"No se puede completar: Cuota 1 de {NEW} sin pagar")


def test_the_request_completes_once_cuota_1_is_paid_and_nothing_is_overdue(client, db_session, world):
    window = _window(client)
    configure(client, window["id"])
    _token, request_id = _submit(client, world["good"], world["main"])
    _other_token, other_id = _submit(client, world["other"], world["main"])
    upload(client, xlsx([row(code="N-1", document="pay 1234"), row(plantilla=OLD, code="O-1", document="PAY-1234",
                                                                    estado="ANULADO"),
                         row(code="N-9", document="PAY-5678", estado="PENDIENTE")]))

    done = _complete(client, request_id)
    refused = _complete(client, other_id)

    assert (done.status_code, done.json()["status"]) == (200, "realizada")  # ANULADO is manual review, not a block
    assert refused.status_code == 409


def test_a_payment_reported_then_annulled_still_lets_the_request_complete(client, db_session, world):
    window = _window(client)
    configure(client, window["id"])
    _token, request_id = _submit(client, world["good"], world["main"])
    upload(client, xlsx([row(code="N-1")]))
    upload(client, xlsx([row(code="N-1", estado="ANULADO")]))

    assert _complete(client, request_id).status_code == 200


def test_observing_and_reopening_do_not_need_the_payment_config(client, world):
    _window(client)
    _token, request_id = _submit(client, world["good"], world["main"])

    observed = client.post(f"{ADMIN}/requests/{request_id}/observe", json={"reason": "pago_pendiente",
                                                                          "message": "Falta el pago de la cuota 1"})
    reopened = client.post(f"{ADMIN}/requests/{request_id}/reopen")

    assert (observed.status_code, reopened.status_code) == (200, 200)


# ── Where the status is shown ────────────────────────────────────────────────

def test_the_inbox_and_the_detail_show_the_payment_status_and_the_last_import_time(client, db_session, world):
    window = _window(client)
    configure(client, window["id"])
    _token, paid_id = _submit(client, world["good"], world["main"])
    _token, unpaid_id = _submit(client, world["other"], world["main"])
    upload(client, xlsx([row(code="N-1", document="PAY-1234"), row(plantilla=OLD, code="O-9", document="PAY-5678",
                                                                    estado="VENCIDO"),
                         row(plantilla=OLD, code="A-1", document="PAY-1234", estado="ANULADO")]))
    last_import = db_session.query(PaymentPortalImport).one().imported_at

    items = {i["id"]: i for i in client.get(f"{ADMIN}/requests").json()["items"]}
    detail = client.get(f"{ADMIN}/requests/{unpaid_id}").json()

    assert items[paid_id]["payment"]["status"] == "al_dia"
    assert items[paid_id]["payment"]["manual_review"] == [{"plantilla": OLD, "codigo_cuota": "A-1"}]
    assert items[unpaid_id]["payment"]["reasons"] == [f"Cuota 1 de {NEW} sin pagar",
                                                      f"1 cuota(s) vencida(s) en {OLD}"]
    assert items[paid_id]["payment"]["last_import_at"].startswith(last_import.isoformat()[:19])
    assert detail["payment"] == items[unpaid_id]["payment"]


def test_the_inbox_says_the_payment_is_not_configured_and_no_import_time_before_any_import(client, world):
    _window(client)
    _token, request_id = _submit(client, world["good"], world["main"])

    item = client.get(f"{ADMIN}/requests").json()["items"][0]

    assert item["payment"] == {"status": "sin_configurar", "reasons": [], "manual_review": [], "last_import_at": None}
    assert client.get(f"{ADMIN}/requests/{request_id}").json()["payment"] == item["payment"]


def test_the_student_sees_only_their_own_payment_status_and_the_last_import_time(client, db_session, world):
    window = _window(client)
    configure(client, window["id"])
    token, _request_id = _submit(client, world["good"], world["main"])
    upload(client, xlsx([row(code="N-1", document="PAY-5678"), row(code="N-2", document="PAY-1234", estado="PENDIENTE")]))

    view = client.get(f"{PORTAL}/reenrollment", headers=_as(token)).json()

    assert view["payment"]["status"] == "no_al_dia"
    assert view["payment"]["reasons"] == [f"Cuota 1 de {NEW} sin pagar"]
    assert view["payment"]["last_import_at"] is not None
