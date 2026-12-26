"""Payment control from the payment-portal report, by period and with every plantilla (payment-plantillas-by-period)."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Optional

import pytest

from app.models.activity_log import ActivityLog
from app.models.payment_portal import PaymentPortalImport, PaymentPortalInstallment
from app.models.student_portal import ReenrollmentRequest, ReenrollmentWindow
from app.services import reenrollment
from app.services import reenrollment_payments as payments
from tests.payments_support import NEW_PLANTILLA, PREVIOUS_PLANTILLA, configure, row, upload, xlsx
from tests.test_reenrollment_api import (
    ADMIN, PORTAL, TODAY, _as_sent, _group, _ready, _student_token, _window,
)
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as

IMPORT = f"{ADMIN}/payments/import"
NEW, OLD = NEW_PLANTILLA, PREVIOUS_PLANTILLA
REP, ROT, OFF = "MEDICINA REPROBADA1", "MEDICINAROT", "MEDICINA 20 OFF DIFERENCIADO"
PERIOD = (2027, 1)
NO_PERIOD = "Configura el período de pago de la ventana antes de completar rematrículas"
NO_IMPORT = "Importa el reporte del portal de pagos antes de completar rematrículas"
NO_CUOTAS = "Sin cuotas del período 2027/1 en el reporte de pagos"


@pytest.fixture(autouse=True)
def frozen_today(monkeypatch):
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: TODAY)


@dataclass
class Cuota:
    plantilla: str
    estado_reportado: str
    ever_paid: bool
    codigo_cuota: str = "C"
    anio: Optional[int] = 2027
    periodo: Optional[int] = 1
    numero_cuota: Optional[int] = 1
    monto: int = 100


def paid(plantilla=NEW, n=1, **kw):
    return Cuota(plantilla, "PAGADO", True, numero_cuota=n, **kw)


def due(plantilla=NEW, n=1, estado="PENDIENTE", **kw):
    return Cuota(plantilla, estado, False, numero_cuota=n, **kw)


# ── The status rule ──────────────────────────────────────────────────────────

def _status(cuotas, period=PERIOD):
    return payments.payment_status(period, cuotas)


def test_al_dia_needs_cuota_1_paid_and_nothing_overdue_before():
    result = _status([paid(), due(n=2), paid(OLD, n=5, anio=2026, periodo=2)])

    assert result == {"status": "al_dia", "reasons": [], "manual_review": []}


def test_every_live_plantilla_of_the_period_needs_its_cuota_1_including_recursado_and_rotacion():
    result = _status([paid(), due(n=2), due(REP), due(REP, n=2), due(ROT)])

    assert result["status"] == "no_al_dia"
    assert result["reasons"] == [f"Cuota 1 de {REP} sin pagar", f"Cuota 1 de {ROT} sin pagar"]
    assert _status([paid(), paid(REP), paid(ROT)])["status"] == "al_dia"


def test_paying_a_later_cuota_does_not_replace_cuota_1():
    assert _status([due(), paid(n=2)])["reasons"] == [f"Cuota 1 de {NEW} sin pagar"]


def test_without_live_cuotas_in_the_period_the_student_is_not_al_dia():
    assert _status([])["reasons"] == [NO_CUOTAS]
    assert _status([due(estado="ANULADO"), due(n=2, estado="ANULADO")])["reasons"] == [NO_CUOTAS]
    assert _status([paid(anio=2026, periodo=2)])["reasons"] == [NO_CUOTAS]


def test_a_plantilla_annulled_as_a_whole_is_ignored_and_not_sent_to_manual_review():
    cuotas = [due(OFF, n=n, estado="ANULADO", codigo_cuota=f"OFF-{n}") for n in range(1, 6)] + [paid(OLD)]

    assert _status(cuotas) == {"status": "al_dia", "reasons": [], "manual_review": []}


def test_overdue_cuotas_of_earlier_periods_are_counted_per_plantilla_and_period_after_the_cuota_1_reasons():
    cuotas = [due(REP), paid(),
              due(NEW, n=4, estado="VENCIDO", anio=2026, periodo=2), due(NEW, n=5, estado="VENCIDO", anio=2026, periodo=2),
              due(ROT, estado="VENCIDO", anio=2026, periodo=1), paid(ROT, n=2, anio=2026, periodo=1)]

    assert _status(cuotas)["reasons"] == [f"Cuota 1 de {REP} sin pagar", f"1 cuota(s) vencida(s) en {ROT} (2026/1)",
                                          f"2 cuota(s) vencida(s) en {NEW} (2026/2)"]


def test_paid_overdue_cuotas_current_vencidos_and_later_periods_are_not_previous_debts():
    cuotas = [paid(), due(n=3, estado="VENCIDO"), Cuota(NEW, "VENCIDO", True, anio=2026, periodo=2, numero_cuota=5),
              due(NEW, estado="VENCIDO", anio=2027, periodo=2)]

    assert _status(cuotas)["status"] == "al_dia"


def test_a_paid_cuota_stays_paid_whatever_the_portal_reports_later():
    assert _status([Cuota(NEW, "ANULADO", True, numero_cuota=1)])["status"] == "al_dia"


def test_annulled_unpaid_cuotas_of_a_live_plantilla_go_to_manual_review_and_neither_pay_nor_block():
    cuotas = [paid(), due(n=2, estado="ANULADO", codigo_cuota="A-2"), due(OLD, estado="ANULADO", codigo_cuota="A-9",
                                                                         anio=2026, periodo=2)]
    blocked = _status([due(estado="ANULADO", codigo_cuota="A-1"), due(n=2)])

    assert _status(cuotas) == {"status": "al_dia", "reasons": [],
                               "manual_review": [{"plantilla": NEW, "codigo_cuota": "A-2"}]}
    assert blocked["reasons"] == [f"Cuota 1 de {NEW} sin pagar"]
    assert blocked["manual_review"] == [{"plantilla": NEW, "codigo_cuota": "A-1"}]


def test_plantillas_group_ignoring_case_and_edge_spaces():
    assert _status([Cuota(f"  {NEW.lower()} ", "PAGADO", True), due(NEW.upper(), n=2)])["status"] == "al_dia"


def test_cuotas_without_a_period_are_ignored():
    assert _status([paid(anio=None, periodo=None)])["reasons"] == [NO_CUOTAS]


def test_a_window_without_a_payment_period_is_not_configured():
    assert payments.payment_status(None, [paid()]) == {"status": "sin_configurar", "reasons": [NO_PERIOD],
                                                         "manual_review": []}


def test_the_payment_period_comes_from_the_term():
    assert [payments.period_of_term(t) for t in ("I/2027", "II/2026", " ii/2026 ", "VER/2027", "2026", "")] == [
        (2027, 1), (2026, 2), (2026, 2), None, None, None]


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


@pytest.fixture(autouse=True)
def sending_is_not_gated(monkeypatch):
    """These tests are about completing: they send first and change the payment control afterwards.

    The payment gate on sending itself is covered by test_reenrollment_student_gates.py.
    """
    monkeypatch.setattr(reenrollment, "_ensure_can_send", lambda *args, **kwargs: None)


def _submit(client, student, group):
    token = _student_token(client, student, paid=False)
    sent = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token),
                       json={"main_group_id": group.id, "items": []})
    assert sent.status_code == 200, sent.text
    return token, sent.json()["id"]


def _complete(client, request_id):
    return client.post(f"{ADMIN}/requests/{request_id}/complete")


def _old(**kw):
    return row(plantilla=OLD, anio="2026", periodo="2", **kw)


def _listed(client, window_id):
    return next(w for w in client.get(f"{ADMIN}/windows").json() if w["id"] == window_id)


def test_a_window_starts_with_the_payment_period_of_its_term(client, db_session, world):
    _ready(db_session, _group(db_session, 3, "M-01", capacity=30, period="II/2027"))
    first = _window(client)
    second = _window(client, starts="2027-06-01", ends="2027-06-20", term="II/2027")

    assert _listed(client, first["id"])["payment_config"] == {"year": 2027, "period": 1}
    assert _listed(client, second["id"])["payment_config"] == {"year": 2027, "period": 2}
    stored = db_session.get(ReenrollmentWindow, second["id"])
    assert (stored.payment_year, stored.payment_period) == (2027, 2)


def test_the_admin_changes_or_clears_the_payment_period_and_it_is_logged(client, db_session, world):
    window = _window(client)

    changed = configure(client, window["id"], year=2026, period=2)
    cleared = configure(client, window["id"], year=None, period=None)

    assert changed.status_code == 200, changed.text
    assert changed.json()["payment_config"] == {"year": 2026, "period": 2}
    assert cleared.json()["payment_config"] == {"year": None, "period": None}
    assert _listed(client, window["id"])["payment_config"] == {"year": None, "period": None}
    logs = db_session.query(ActivityLog).filter_by(action="update_reenrollment_payment_config").all()
    assert [(log.details["year"], log.details["period"]) for log in logs] == [(2026, 2), (None, None)]


@pytest.mark.parametrize("year,period", [(2026, None), (None, 2), (1999, 1), (2101, 1), (2026, 0), (2026, 10)])
def test_the_payment_period_needs_both_values_in_range(client, db_session, world, year, period):
    window = _window(client)

    response = configure(client, window["id"], year=year, period=period)

    assert response.status_code == 422
    stored = db_session.get(ReenrollmentWindow, window["id"])
    assert (stored.payment_year, stored.payment_period) == (2027, 1)


def test_configuring_a_missing_window_is_404(client, world):
    missing = configure(client, 9999)
    assert (missing.status_code, missing.json()["detail"]) == (404, "Ventana de rematrícula no encontrada")


def test_a_valid_report_is_imported_with_its_counts_period_and_cuota_and_logged(client, db_session, world):
    content = xlsx([
        row(code="N-1", document="pay-1234"),
        row(code="N-2", document="PAY-1234", estado="PENDIENTE", cuota="Cuota 2"),
        _old(code="O-1", document="PAY-1234", estado="VENCIDO", cuota="Cuota 5"),
        _old(code="O-2", document="PAY-5678", estado="PAGADO"),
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
    assert {code: (c.estado_reportado, c.ever_paid, c.anio, c.periodo, c.numero_cuota) for code, c in stored.items()} == {
        "N-1": ("PAGADO", True, 2027, 1, 1), "N-2": ("PENDIENTE", False, 2027, 1, 2),
        "O-1": ("VENCIDO", False, 2026, 2, 5), "O-2": ("PAGADO", True, 2026, 2, 1),
        "X-1": ("PENDIENTE", False, 2027, 1, 1), "X-2": ("PENDIENTE", False, 2027, 1, 1),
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
    content = xlsx([row(code="N-1"), _old(code="O-1", estado="VENCIDO")])
    first = upload(client, content).json()

    again = upload(client, content)

    assert (first["nuevas"], first["pagadas_nuevas"]) == (2, 1)
    assert {k: again.json()[k] for k in ("filas_leidas", "nuevas", "actualizadas", "pagadas_nuevas", "alertas")} == {
        "filas_leidas": 2, "nuevas": 0, "actualizadas": 0, "pagadas_nuevas": 0, "alertas": []}
    assert db_session.query(PaymentPortalInstallment).count() == 2
    assert db_session.query(PaymentPortalImport).count() == 2


def test_a_cuota_moving_to_a_new_state_is_updated_and_a_late_payment_is_counted(client, db_session, world):
    upload(client, xlsx([_old(code="O-1", estado="VENCIDO"), row(code="N-1", estado="PENDIENTE")]))

    response = upload(client, xlsx([_old(code="O-1", estado="PAGADO"), row(code="N-1", estado="PAGADO")]))

    body = response.json()
    assert (body["nuevas"], body["actualizadas"], body["pagadas_nuevas"], body["alertas"]) == (0, 2, 2, [])
    db_session.expire_all()
    stored = {c.codigo_cuota: c for c in db_session.query(PaymentPortalInstallment)}
    assert [(c.estado_reportado, c.ever_paid) for c in stored.values()] == [("PAGADO", True), ("PAGADO", True)]


def test_a_cuota_whose_period_or_number_changes_is_updated(client, db_session, world):
    upload(client, xlsx([row(code="N-1", estado="PENDIENTE")]))

    body = upload(client, xlsx([row(code="N-1", estado="PENDIENTE", anio="2026", periodo="2", cuota="Cuota 3")])).json()

    assert (body["nuevas"], body["actualizadas"]) == (0, 1)
    db_session.expire_all()
    cuota = db_session.query(PaymentPortalInstallment).one()
    assert (cuota.anio, cuota.periodo, cuota.numero_cuota) == (2026, 2, 3)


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
    (xlsx([row(code="C-1"), row(code="C-2", cuota="2")]), "El reporte tiene filas inválidas: no se importó nada",
     [{"row": 3, "message": "Cuota inválida"}]),
    (xlsx([], header=["Plantilla"]), "Al reporte le falta la columna «Año»",
     None),
    (b"no es un xlsx", "No se pudo leer el archivo: sube el reporte como Excel (.xlsx)", []),
], ids=["invalid-amount", "invalid-installment", "missing-year-column", "not-an-xlsx"])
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

def _unchanged(db_session, request_id):
    db_session.expire_all()
    stored = db_session.get(ReenrollmentRequest, request_id)
    return (stored.status, stored.handled_by, stored.handled_at) == ("pendiente", None, None)


def test_completing_without_a_payment_period_is_refused_and_leaves_the_request_unchanged(client, db_session, world):
    window = _window(client)
    configure(client, window["id"], year=None, period=None)
    upload(client, xlsx([row(code="N-1")]))
    _token, request_id = _submit(client, world["good"], world["main"])
    _as_sent(db_session, request_id)

    response = _complete(client, request_id)

    assert (response.status_code, response.json()["detail"]) == (409, NO_PERIOD)
    assert _unchanged(db_session, request_id)


def test_completing_before_any_report_import_is_refused(client, db_session, world):
    _window(client)
    _token, request_id = _submit(client, world["good"], world["main"])
    _as_sent(db_session, request_id)

    response = _complete(client, request_id)

    assert (response.status_code, response.json()["detail"]) == (409, NO_IMPORT)
    assert _unchanged(db_session, request_id)


def test_completing_names_every_reason_when_the_student_is_not_al_dia(client, db_session, world):
    _window(client)
    _token, request_id = _submit(client, world["good"], world["main"])
    _as_sent(db_session, request_id)
    upload(client, xlsx([row(code="N-1", estado="PENDIENTE"), _old(code="O-1", estado="VENCIDO", cuota="Cuota 4"),
                         _old(code="O-2", estado="VENCIDO", cuota="Cuota 5")]))

    response = _complete(client, request_id)

    assert (response.status_code, response.json()["detail"]) == (
        409, f"No se puede completar: Cuota 1 de {NEW} sin pagar; 2 cuota(s) vencida(s) en {OLD} (2026/2)")
    assert _unchanged(db_session, request_id)


def test_a_student_with_no_cuotas_of_the_period_cannot_be_completed(client, db_session, world):
    _window(client)
    _token, request_id = _submit(client, world["good"], world["main"])
    _as_sent(db_session, request_id)
    upload(client, xlsx([row(code="N-9", document="PAY-5678")]))

    response = _complete(client, request_id)

    assert (response.status_code, response.json()["detail"]) == (409, f"No se puede completar: {NO_CUOTAS}")


def test_the_request_completes_once_every_cuota_1_is_paid_and_nothing_is_overdue(client, db_session, world):
    _window(client)
    _token, request_id = _submit(client, world["good"], world["main"])
    _as_sent(db_session, request_id)
    _other_token, other_id = _submit(client, world["other"], world["main"])
    _as_sent(db_session, other_id)
    upload(client, xlsx([row(code="N-1", document="pay 1234"), row(plantilla=ROT, code="R-1", document="PAY-1234"),
                         _old(code="O-1", document="PAY-1234", estado="ANULADO"),
                         row(code="N-9", document="PAY-5678"), row(plantilla=ROT, code="R-9", document="PAY-5678",
                                                                   estado="PENDIENTE")]))

    done = _complete(client, request_id)
    refused = _complete(client, other_id)

    assert (done.status_code, done.json()["status"]) == (200, "realizada")
    assert (refused.status_code, refused.json()["detail"]) == (409, f"No se puede completar: Cuota 1 de {ROT} sin pagar")


def test_a_payment_reported_then_annulled_still_lets_the_request_complete(client, db_session, world):
    _window(client)
    _token, request_id = _submit(client, world["good"], world["main"])
    _as_sent(db_session, request_id)
    upload(client, xlsx([row(code="N-1")]))
    upload(client, xlsx([row(code="N-1", estado="ANULADO")]))

    assert _complete(client, request_id).status_code == 200


def test_observing_and_reopening_do_not_need_the_payment_control(client, db_session, world):
    window = _window(client)
    configure(client, window["id"], year=None, period=None)
    _token, request_id = _submit(client, world["good"], world["main"])
    _as_sent(db_session, request_id)

    observed = client.post(f"{ADMIN}/requests/{request_id}/observe", json={"reason": "pago_pendiente",
                                                                          "message": "Falta el pago de la cuota 1"})
    reopened = client.post(f"{ADMIN}/requests/{request_id}/reopen")

    assert (observed.status_code, reopened.status_code) == (200, 200)


# ── Where the status is shown ────────────────────────────────────────────────

def test_the_inbox_and_the_detail_show_the_payment_status_and_the_last_import_time(client, db_session, world):
    _window(client)
    _token, paid_id = _submit(client, world["good"], world["main"])
    _as_sent(db_session, paid_id)
    _token, unpaid_id = _submit(client, world["other"], world["main"])
    _as_sent(db_session, unpaid_id)
    upload(client, xlsx([row(code="N-1", document="PAY-1234"),
                         row(code="A-1", document="PAY-1234", estado="ANULADO", cuota="Cuota 2"),
                         _old(code="O-9", document="PAY-5678", estado="VENCIDO")]))
    last_import = db_session.query(PaymentPortalImport).one().imported_at

    items = {i["id"]: i for i in client.get(f"{ADMIN}/requests").json()["items"]}
    detail = client.get(f"{ADMIN}/requests/{unpaid_id}").json()

    assert items[paid_id]["payment"]["status"] == "al_dia"
    assert items[paid_id]["payment"]["manual_review"] == [{"plantilla": NEW, "codigo_cuota": "A-1"}]
    assert items[unpaid_id]["payment"]["reasons"] == [NO_CUOTAS, f"1 cuota(s) vencida(s) en {OLD} (2026/2)"]
    assert items[paid_id]["payment"]["last_import_at"].startswith(last_import.isoformat()[:19])
    assert detail["payment"] == items[unpaid_id]["payment"]


def test_before_any_import_the_inbox_says_the_payments_are_not_controlled_yet(client, db_session, world):
    _window(client)
    _token, request_id = _submit(client, world["good"], world["main"])
    _as_sent(db_session, request_id)

    item = client.get(f"{ADMIN}/requests").json()["items"][0]

    assert item["payment"] == {"status": "sin_configurar", "reasons": [NO_IMPORT], "manual_review": [],
                               "last_import_at": None,
                               "paid": {"plantillas": [], "totals": {"monto_total": 0.0, "monto_pagado": 0.0,
                                                                     "monto_pendiente": 0.0}}}
    assert client.get(f"{ADMIN}/requests/{request_id}").json()["payment"] == item["payment"]


def test_the_student_sees_only_their_own_payment_status_and_the_last_import_time(client, db_session, world):
    _window(client)
    token, _request_id = _submit(client, world["good"], world["main"])
    upload(client, xlsx([row(code="N-1", document="PAY-5678"), row(code="N-2", document="PAY-1234", estado="PENDIENTE")]))

    view = client.get(f"{PORTAL}/reenrollment", headers=_as(token)).json()

    assert view["payment"]["status"] == "no_al_dia"
    assert view["payment"]["reasons"] == [f"Cuota 1 de {NEW} sin pagar"]
    assert view["payment"]["last_import_at"] is not None
