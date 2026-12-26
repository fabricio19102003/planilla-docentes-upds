"""Re-enrollment: choose first, pay, then the request reaches Registro (enrollment-order S5, S14-S21, S23)."""
from __future__ import annotations

from datetime import date

import pytest

from app.models.financial_tickets import FinancialTicket
from app.models.user import User
from app.services import migration_submissions, notification_scheduler, reenrollment, reenrollment_seat as seat
from app.services.auth_service import auth_service
from tests.cuts_support import confirm, map_plantilla, preview
from tests.reenrollment_progress_support import (
    CARNET, DES, FUND, PLAN, ROT, SIN, TICKETS, clock, flow, paid_on,  # noqa: F401  (fixtures)
)
from tests.payments_support import row, xlsx
from tests.test_reenrollment_api import ADMIN, PORTAL, _migratory, _student_token
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as


def _day(number: int) -> date:
    return date(2026, 12, number)


def _paid(flow, who="ana", day=None, plantillas=PLAN):
    return [flow.rows(name, who, paid=day or flow.clock.day) for name in plantillas]


def _pending(flow, who="ana", plantillas=PLAN):
    return [flow.rows(name, who) for name in plantillas]


def _status(flow, request_id):
    return flow.request(request_id).status


RETAKE = "MEDICINA REPROBADA1"


# ── The rules that need no database ──────────────────────────────────────────

@pytest.mark.parametrize("ends, restarted, expected", [
    (_day(13), False, _day(13)), (_day(28), False, _day(25)), (_day(28), True, _day(28)), (None, False, None),
])
def test_the_deadline_caps_only_a_term_started_by_a_choice(ends, restarted, expected):
    assert seat.last_payment_day(ends, restarted, _day(25)) == expected


@pytest.mark.parametrize("foreign, document, allowed", [
    (True, "aprobado", True), (True, "en_revision", False), (False, "en_revision", True),
    (False, "aprobado", True), (False, "rechazado", False), (False, "sin_documento", False),
])
def test_which_document_lets_a_request_be_sent(foreign, document, allowed):
    assert seat.document_allows_sending(foreign, document) is allowed


# ── S15 · The choice ─────────────────────────────────────────────────────────

@pytest.mark.parametrize("status", ["sin_documento", "rechazado"])
def test_choosing_needs_an_uploaded_document(flow, status):
    if status == "rechazado":
        flow.cedula(status="rechazado")

    response = flow.choose()

    assert (response.status_code, response.json()["detail"]) == (409, reenrollment.NO_DOCUMENT)
    assert flow.waiting()["total"] == 0 and flow.notices() == []
    assert flow.view()["gates"]["step"] == "documento"


def test_a_choice_reserves_the_seat_and_waits_for_payment_out_of_registros_sight(flow):
    flow.cedula()
    assert flow.view()["gates"]["step"] == "eleccion"

    response = flow.choose()

    body = response.json()
    assert (response.status_code, body["status"], body["locked"]) == (200, "por_pagar", False)
    assert body["seat"]["term_ends_on"] == "2026-12-13" and body["seat"]["paused"] is False
    assert body["seat"]["payment_deadline"] == "2026-12-25"
    assert body["seat"]["first_payment"]["amount"] == 825 + 250
    assert reenrollment._taken(flow.db, [flow.main.id]) == {flow.main.id: 1}
    assert flow.events(body["id"]) == ["chosen"]
    [notice] = flow.notices()
    assert (notice.title, notice.message) == (
        "Guardamos tu elección",
        "Tu lugar en el grupo M-01 queda reservado. Completa tu primer pago hasta el 13/12/2026.")
    view = flow.view()
    assert view["gates"] == {**view["gates"], "step": "pago", "can_edit": True, "can_cancel": True}
    assert (view["financial_status"], view["financial_message"]) == ("en_orden", None)
    # Registro does not see it: board, metrics, export, global search, student file, schedule.
    assert flow.client.get(f"{ADMIN}/requests").json()["total"] == 0
    metrics = flow.client.get(f"{ADMIN}/windows/{flow.window['id']}/metrics").json()
    assert (metrics["total"], metrics["waiting_payment"], sum(metrics["by_status"].values())) == (0, 1, 0)
    assert "por_pagar" not in metrics["by_status"]
    assert flow.client.get(f"{ADMIN}/windows").json()[0]["requests"]["por_pagar"] == 1
    assert flow.client.get("/api/search", params={"q": "PBS-ANA"}).json()["requests"] == []
    schedule = flow.client.get(f"{PORTAL}/schedule", headers=_as(flow.tokens["ana"])).json()
    assert schedule["status"]["code"] == "no_request"
    opening = flow.client.get("/api/admin/group-opening", params={"window_id": flow.window["id"]}).json()
    assert opening["totals"]["requests"] == 0
    assert flow.client.get(f"{ADMIN}/requests/{body['id']}/receipt.pdf").status_code == 409


def test_the_waiting_list_shows_who_is_expected_to_pay(flow):
    first = flow.chosen()
    flow.clock.on(11)
    second = flow.chosen("luis", group=flow.other)

    page = flow.waiting(page_size=1)

    assert (page["total"], page["page"], page["page_size"]) == (2, 1, 1)
    [item] = page["items"]
    assert (item["id"], item["main_group_code"], item["term_ends_on"], item["paused_reason"]) == (
        first, "M-01", "2026-12-13", None)
    assert item["plan"] == {"category": "fundador", "label": "Beca Fundador"}
    assert item["first_payment"]["amount"] == 1075 and item["full_name"] == flow.students["ana"].full_name
    assert [i["id"] for i in flow.waiting(page=2, page_size=1)["items"]] == [second]
    assert [i["id"] for i in flow.waiting(search="PBS-LUIS")["items"]] == [second]


def test_the_waiting_list_is_only_for_admins(flow):
    assert flow.client.get(f"{ADMIN}/waiting", headers=_as(flow.tokens["ana"])).status_code == 401
    docente = User(ci="PBS-DOC", full_name="Docente", role="docente", is_active=True, password_hash="x")
    flow.db.add(docente)
    flow.db.flush()
    token = auth_service.create_access_token({"sub": str(docente.id), "role": "docente"})
    assert flow.client.get(f"{ADMIN}/waiting", headers=_as(token)).status_code == 403


def test_a_student_who_already_paid_the_right_plan_is_sent_at_once(flow):
    flow.cut(*_paid(flow, day=_day(5)))

    request_id = flow.chosen()

    assert _status(flow, request_id) == "pendiente"
    assert flow.events(request_id) == ["chosen", "payment_validated"]
    assert flow.kinds() == ["request_sent"]
    assert flow.client.get(f"{ADMIN}/requests").json()["total"] == 1
    assert flow.client.get("/api/search", params={"q": "PBS-ANA"}).json()["requests"][0]["id"] == request_id
    view = flow.view()
    assert (view["gates"]["step"], view["gates"]["can_edit"], view["request"]["seat"]) == ("enviada", False, None)


def test_editing_is_free_before_paying_and_never_extends_the_term(flow):
    request_id = flow.chosen()
    flow.clock.on(12)

    same = flow.choose()
    moved = flow.choose(group=flow.other)

    assert same.status_code == moved.status_code == 200
    assert moved.json()["seat"]["term_ends_on"] == "2026-12-13"
    assert moved.json()["main_group"]["code"] == "N-01"
    assert reenrollment._taken(flow.db, [flow.main.id, flow.other.id]) == {flow.other.id: 1}
    assert flow.kinds() == ["choice_saved", "choice_saved"]  # not for the identical resend
    assert flow.request(request_id).status == "por_pagar"


def test_a_paid_expected_cuota_freezes_a_choice_that_still_waits(flow):
    flow.cedula()
    flow.students["ana"].is_foreign = True  # a foreign student waits for the approval even after paying
    _migratory(flow.db, flow.students["ana"], status="en_revision")
    request_id = flow.chosen(document=False)
    flow.cut(flow.rows(CARNET), flow.rows(FUND, paid=_day(11)))

    changed = flow.choose(group=flow.other)
    cancelled = flow.cancel()
    same = flow.choose()

    assert (changed.status_code, changed.json()["detail"]) == (409, reenrollment.PAID_NO_CHANGES)
    assert (cancelled.status_code, cancelled.json()["detail"]) == (409, reenrollment.PAID_NO_CHANGES)
    assert same.status_code == 200
    assert _status(flow, request_id) == "por_pagar"
    assert flow.view()["gates"] == {**flow.view()["gates"], "can_edit": False, "can_cancel": False}


@pytest.mark.parametrize("plantilla, change", [(ROT, 200), (DES, 409)])
def test_money_the_choice_does_not_expect_stops_cancelling_and_a_plan_also_changing(flow, plantilla, change):
    map_plantilla(flow.client, ROT, "rotacion")
    flow.chosen()
    flow.one_file(flow.rows(plantilla, paid=_day(10)))

    assert flow.choose(group=flow.other).status_code == change
    assert flow.cancel().status_code == 409


def test_choosing_closes_with_the_window(flow):
    flow.chosen()
    flow.clock.on(21)

    changed = flow.choose(group=flow.other)

    assert (changed.status_code, changed.json()["detail"]) == (409, reenrollment.NOT_OPEN)
    assert flow.view()["gates"]["can_edit"] is False


def test_the_last_seat_goes_to_the_student_who_chose_first_even_without_paying(flow):
    flow.main.expected_size = 1
    flow.db.flush()
    flow.chosen()
    flow.cedula("luis")

    second = flow.choose("luis")

    assert (second.status_code, second.json()["detail"]) == (409, "El grupo M-01 ya no tiene cupos")
    assert flow.cancel().status_code == 200  # an unpaid choice can be cancelled and frees the seat
    assert flow.choose("luis").status_code == 200
    assert flow.cancel("luis").status_code == 200
    assert flow.cancel("luis").status_code == 409


def test_a_student_only_cancels_their_own_request(flow):
    request_id = flow.chosen()

    assert flow.cancel("luis").status_code == 409
    assert _status(flow, request_id) == "por_pagar"


@pytest.mark.parametrize("action, body", [
    ("complete", None), ("reopen", None), ("observe", {"reason": "otro", "message": "Falta algo"}),
])
def test_registro_cannot_move_a_request_that_waits_for_payment(flow, action, body):
    request_id = flow.chosen()

    response = flow.client.post(f"{ADMIN}/requests/{request_id}/{action}", json=body)

    assert (response.status_code, response.json()["detail"]) == (409, reenrollment.AWAITING_PAYMENT)
    moved = flow.client.put(f"{ADMIN}/requests/{request_id}/main-group",
                            json={"group_id": flow.other.id, "reason": "Por cupos del grupo"})
    assert (moved.status_code, moved.json()["detail"]) == (409, reenrollment.AWAITING_PAYMENT)
    assert _status(flow, request_id) == "por_pagar"


# ── S16, S17 · Seat term, release and payment deadline ───────────────────────

def test_a_complete_cut_after_the_term_without_payment_releases_the_seat(flow):
    flow.main.expected_size = 1
    flow.db.flush()
    request_id = flow.chosen()
    flow.clock.on(14)

    first = flow.cut(*_pending(flow))
    second = flow.cut(*_pending(flow))

    assert first["effects"]["cupos_liberados"] == 1 and second["effects"]["cupos_liberados"] == 0
    request = flow.request(request_id)
    assert (request.status, request.released_at is not None) == ("anulada", True)
    assert flow.events(request_id) == ["chosen", "expired"]
    assert flow.kinds() == ["choice_saved", "seat_released"]
    assert flow.notices()[-1].message == (
        "Se liberó tu lugar en el grupo M-01 porque no registramos tu pago hasta el 13/12/2026. Faltaba: Cuota 1 "
        "del plan Beca Fundador; Carnet universitario. Puedes volver a elegir mientras la rematrícula esté abierta.")
    assert reenrollment._taken(flow.db, [flow.main.id]) == {}
    completed = flow.client.post(f"{ADMIN}/requests/{request_id}/complete")
    assert (completed.status_code, completed.json()["detail"]) == (409, reenrollment.SEAT_RELEASED_REQUEST)

    again = flow.choose()
    assert (again.status_code, again.json()["status"]) == (200, "por_pagar")
    assert again.json()["seat"]["term_ends_on"] == "2026-12-17"
    assert flow.request(request_id).released_at is None


def test_the_preview_counts_what_would_be_released_and_writes_nothing(flow):
    request_id = flow.chosen()
    flow.clock.on(14)
    files = [(f"{name}.xlsx", xlsx([flow.rows(name)])) for name in PLAN]
    files.append((f"{DES}.xlsx", xlsx([row(plantilla=DES, document="NADIE", code="DES-NADIE")])))

    body = preview(flow.client, files, report_date="2026-12-14").json()

    assert body["effects"]["cupos_liberados"] == 1
    assert _status(flow, request_id) == "por_pagar"
    assert flow.kinds() == ["choice_saved"]


@pytest.mark.parametrize("day, released", [(13, False), (14, True)])
def test_only_a_cut_later_than_the_term_releases(flow, day, released):
    request_id = flow.chosen()
    flow.clock.on(day)

    flow.cut(*_pending(flow))

    assert (_status(flow, request_id) == "anulada") is released


def test_a_partial_cut_never_releases(flow):
    request_id = flow.chosen()
    flow.clock.on(20)

    result = flow.cut(*_pending(flow), complete=False)
    flow.one_file(flow.rows(FUND))

    assert result["effects"]["cupos_liberados"] == 0 and _status(flow, request_id) == "por_pagar"
    assert flow.tickets() == []


def test_a_payment_inside_the_term_counts_even_when_imported_later(flow):
    request_id = flow.chosen()
    flow.clock.on(22)  # after the window and the term

    result = flow.cut(*_paid(flow, day=_day(13)))

    assert result["effects"]["rematriculas_enviadas"] == 1
    assert _status(flow, request_id) == "pendiente"
    assert flow.kinds() == ["choice_saved", "request_sent"]


def test_payments_are_dated_in_bolivia_up_to_midnight(flow):
    inside, late = flow.chosen(), flow.chosen("luis")
    flow.clock.on(14)

    flow.cut(*[flow.rows(name, paid=paid_on(_day(13), "11:59:00 p. m.")) for name in PLAN],
             *[flow.rows(name, "luis", paid=paid_on(_day(14), "12:01:00 a. m.")) for name in PLAN])

    assert (_status(flow, inside), _status(flow, late)) == ("pendiente", "por_pagar")
    assert flow.tickets() == [("plazo_vencido", "abierto", None)]  # paid late while holding the seat (S48)


def test_the_window_closes_but_the_extra_days_still_count(flow):
    flow.clock.on(20)
    request_id = flow.chosen()
    assert flow.view()["request"]["seat"]["term_ends_on"] == "2026-12-23"
    flow.clock.on(24)

    flow.cut(*_paid(flow, day=_day(23)))

    assert _status(flow, request_id) == "pendiente"


def test_a_term_started_by_a_choice_never_passes_the_deadline_which_registro_can_move(flow):
    flow.client.put(f"{ADMIN}/windows/{flow.window['id']}",
                    json={"starts_on": "2026-12-01", "ends_on": "2026-12-20", "payment_days": 1})
    flow.clock.on(20)
    flow.chosen()

    assert flow.view()["request"]["seat"]["term_ends_on"] == "2026-12-21"

    flow.client.put(f"{ADMIN}/windows/{flow.window['id']}",
                    json={"starts_on": "2026-12-01", "ends_on": "2026-12-20", "payment_days": 10})
    assert flow.view()["request"]["seat"]["term_ends_on"] == "2026-12-23"


def test_seat_and_payment_days_are_returned_and_validated(flow):
    window = flow.client.get(f"{ADMIN}/windows").json()[0]
    assert (window["seat_days"], window["payment_days"], window["payment_deadline"]) == (3, 5, "2026-12-25")
    dates = {"starts_on": "2026-12-01", "ends_on": "2026-12-20"}
    for field, value in (("seat_days", 0), ("seat_days", 31), ("payment_days", -1), ("payment_days", 61)):
        assert flow.client.put(f"{ADMIN}/windows/{window['id']}", json={**dates, field: value}).status_code == 422
    saved = flow.client.put(f"{ADMIN}/windows/{window['id']}", json={**dates, "seat_days": 7}).json()
    kept = flow.client.put(f"{ADMIN}/windows/{window['id']}", json=dates).json()

    assert (saved["seat_days"], kept["seat_days"], kept["payment_days"]) == (7, 7, 5)
    flow.chosen()
    assert flow.view()["request"]["seat"]["term_ends_on"] == "2026-12-17"


def test_a_late_payment_opens_one_ticket_that_registro_can_close(flow):
    request_id = flow.chosen()
    flow.clock.on(14)
    flow.cut(*_pending(flow))  # released
    flow.clock.on(16)

    late = flow.cut(*_paid(flow, day=_day(15)))
    repeated = flow.cut(*_paid(flow, day=_day(15)))

    assert late["effects"]["pago_fuera_de_plazo_abiertos"] == 1
    assert repeated["effects"]["pago_fuera_de_plazo_abiertos"] == 0
    assert flow.tickets() == [("pago_fuera_de_plazo", "abierto", None)]
    assert _status(flow, request_id) == "anulada"
    view = flow.view()
    assert view["financial_status"] == "en_revision"
    assert view["financial_message"] == (
        "Registro está revisando tu situación de pagos con Finanzas. Te avisaremos.")

    ticket = flow.client.get(TICKETS).json()["items"][0]
    flow.client.post(f"{TICKETS}/{ticket['id']}/resolve", json={"reason": "Finanzas devuelve el pago", "payment": "not_usable"})
    flow.cut(*_paid(flow, day=_day(15)))
    assert flow.tickets() == [("pago_fuera_de_plazo", "resuelto", "registro")]


def test_choosing_again_after_a_late_payment_uses_it_and_closes_the_ticket(flow):
    request_id = flow.chosen()
    flow.clock.on(14)
    flow.cut(*_pending(flow))
    flow.clock.on(15)
    flow.cut(*_paid(flow, day=_day(15)))

    response = flow.choose()

    assert response.json()["status"] == "pendiente"
    assert flow.tickets() == [("pago_fuera_de_plazo", "resuelto", "eleccion")]
    assert _status(flow, request_id) == "pendiente"


# ── Pauses and restarts ──────────────────────────────────────────────────────

def _upload(flow, who="ana"):
    png = b"\x89PNG\r\n\x1a\n" + b"0" * 16
    foreign = flow.students[who].is_foreign
    alternative = "visto_fronterizo" if foreign else "cedula_identidad"
    version = migration_submissions.CONSENT_VERSIONS["migratorio" if foreign else "cedula"]
    files = {"file": ("a.png", png, "image/png"), **({} if foreign else {"file_back": ("b.png", png, "image/png")})}
    response = flow.client.post(f"{PORTAL}/migration-submissions", headers=_as(flow.tokens[who]), files=files,
                                data={"alternative": alternative, "consent_version": version})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _decide(flow, submission_id, approve=True):
    url = f"/api/admin/migration-documents/submissions/{submission_id}/{'approve' if approve else 'reject'}"
    response = flow.client.post(url, json={} if approve else {"reason": "La foto no se lee"})
    assert response.status_code == 200, response.text


@pytest.fixture
def uploads(monkeypatch, tmp_path):
    from app.config import settings

    monkeypatch.setattr(settings, "UPLOAD_DIR", str(tmp_path / "uploads"))


def test_a_document_in_review_stops_the_term_and_a_decision_restarts_it_complete(flow, uploads):
    flow.students["ana"].is_foreign = True  # only a foreign student has to wait for the approval
    submission = _upload(flow)
    request_id = flow.chosen(document=False)
    assert flow.view()["request"]["seat"] == {**flow.view()["request"]["seat"], "term_ends_on": None, "paused": True}
    assert flow.waiting()["items"][0]["paused_reason"] == "documento"
    assert flow.notices()[0].message == (
        "Tu lugar en el grupo M-01 queda reservado. El plazo para pagar corre cuando Registro termine su revisión.")
    flow.clock.on(24)  # one day before the deadline

    flow.cut(*_pending(flow))
    assert _status(flow, request_id) == "por_pagar"
    _decide(flow, submission, approve=False)

    seat_ = flow.view()["request"]["seat"]
    assert (seat_["term_ends_on"], seat_["paused"]) == ("2026-12-27", False)


def test_a_payment_inside_a_restarted_term_counts_past_the_deadline(flow, uploads):
    flow.students["ana"].is_foreign = True  # only a foreign student has to wait for the approval
    submission = _upload(flow)
    request_id = flow.chosen(document=False)
    flow.clock.on(28)  # the review ends after the deadline
    _decide(flow, submission, approve=False)
    assert flow.view()["request"]["seat"]["term_ends_on"] == "2026-12-31"
    flow.clock.on(31)
    flow.cut(*_paid(flow, day=_day(30)))  # paid, but the document was rejected

    assert _status(flow, request_id) == "por_pagar"
    assert flow.view()["gates"]["step"] == "documento"

    _decide(flow, _upload(flow))

    assert _status(flow, request_id) == "pendiente"


def test_a_rejected_document_after_paying_neither_sends_nor_releases(flow, uploads):
    submission = _upload(flow)
    request_id = flow.chosen(document=False)
    _decide(flow, submission, approve=False)
    flow.cut(*_paid(flow, day=_day(11)))
    flow.clock.on(20)

    flow.cut(*_paid(flow, day=_day(11)))

    assert _status(flow, request_id) == "por_pagar"
    assert flow.kinds().count("seat_released") == 0


def test_reopening_the_document_stops_the_term_again(flow, uploads):
    flow.students["ana"].is_foreign = True  # only a foreign student has to wait for the approval
    submission = _upload(flow)
    flow.chosen(document=False)
    _decide(flow, submission, approve=False)

    reopened = flow.client.post(f"/api/admin/migration-documents/submissions/{submission}/reopen",
                                json={"reason": "La foto sí se lee"})

    assert reopened.status_code == 200, reopened.text
    assert flow.view()["request"]["seat"]["paused"] is True


def test_changing_a_choice_keeps_the_end_of_a_restarted_term(flow, uploads):
    flow.students["ana"].is_foreign = True  # only a foreign student has to wait for the approval
    submission = _upload(flow)
    flow.chosen(document=False)
    flow.clock.on(19)
    _decide(flow, submission, approve=False)
    _upload(flow)  # stops it again
    _decide(flow, _latest_submission(flow), approve=True)
    assert flow.view()["request"]["seat"]["term_ends_on"] == "2026-12-22"
    flow.clock.on(20)

    moved = flow.choose(group=flow.other)

    assert moved.json()["seat"]["term_ends_on"] == "2026-12-22"


def _latest_submission(flow):
    from app.models.migration_documents import StudentMigrationSubmission as Submission

    return flow.db.query(Submission).filter_by(status="en_revision").one().id


# ── S18 · Plan check and financial tickets ───────────────────────────────────

def test_a_different_plan_opens_a_ticket_stops_the_term_and_says_not_to_pay(flow):
    flow.cut(*_pending(flow, plantillas=(DES, CARNET)))

    request_id = flow.chosen()

    assert flow.tickets() == [("plan_distinto", "abierto", None)]
    assert flow.events(request_id) == ["chosen", "plan_ticket_opened"]
    assert flow.kinds() == ["plan_review", "choice_saved"]
    assert flow.notices()[0].message == (
        "Registro está revisando con Finanzas tu plan de pago de I/2027. No pagues todavía; te avisaremos.")
    view = flow.view()
    assert (view["gates"]["step"], view["financial_status"], view["request"]["seat"]["paused"]) == (
        "revision_pago", "en_revision", True)
    assert view["financial_message"] == (
        "Registro está revisando tu situación de pagos con Finanzas. No pagues todavía; te avisaremos.")
    assert "Desafio" not in str(view["request"]) and "plan_distinto" not in str(view)
    assert flow.waiting()["items"][0]["paused_reason"] == "ticket"
    flow.clock.on(24)
    assert flow.cut(*_pending(flow, plantillas=(DES, CARNET)))["effects"]["cupos_liberados"] == 0
    assert flow.tickets() == [("plan_distinto", "abierto", None)]


def test_a_later_complete_cut_that_matches_closes_the_ticket_and_restarts_the_term(flow):
    flow.cut(*_pending(flow, plantillas=(DES, CARNET)))
    request_id = flow.chosen()
    flow.clock.on(23)
    annulled = flow.rows(DES)
    annulled[7] = "ANULADO"

    result = flow.cut(annulled, *_pending(flow))

    assert result["effects"]["plan_distinto_resueltos"] == 1
    assert flow.tickets() == [("plan_distinto", "resuelto", "reporte")]
    assert flow.view()["request"]["seat"]["term_ends_on"] == "2026-12-26"  # complete, past the deadline
    assert flow.kinds()[-1] == "plan_ready"
    assert flow.notices()[-1].message == "Ya puedes pagar tu rematrícula de I/2027: tienes hasta el 26/12/2026."
    assert flow.events(request_id)[-1] == "plan_ticket_resolved"


def test_a_matching_partial_cut_closes_nothing(flow):
    flow.cut(*_pending(flow, plantillas=(DES, CARNET)))
    flow.chosen()
    annulled = flow.rows(DES)
    annulled[7] = "ANULADO"

    flow.cut(annulled, flow.rows(FUND), complete=False)

    assert flow.tickets() == [("plan_distinto", "abierto", None)]


def test_registro_closing_without_a_match_sends_a_paid_request_and_is_not_reopened(flow):
    flow.cut(*_pending(flow, plantillas=(DES, CARNET)))
    request_id = flow.chosen()
    flow.cut(*_paid(flow, plantillas=(DES, CARNET)))
    assert _status(flow, request_id) == "por_pagar"
    ticket = flow.client.get(TICKETS).json()["items"][0]

    resolved = flow.client.post(f"{TICKETS}/{ticket['id']}/resolve", json={"reason": "Acordado con Finanzas"})

    assert resolved.status_code == 200, resolved.text
    assert _status(flow, request_id) == "pendiente"
    assert flow.kinds()[-1] == "request_sent"
    assert flow.events(request_id)[-2:] == ["plan_ticket_resolved", "payment_validated"]
    flow.cut(*_paid(flow, plantillas=(DES, CARNET)))
    assert flow.tickets() == [("plan_distinto", "resuelto", "registro")]


def test_registro_closing_an_unpaid_mismatch_lets_the_student_pay(flow):
    flow.cut(*_pending(flow, plantillas=(DES, CARNET)))
    flow.chosen()
    ticket = flow.client.get(TICKETS).json()["items"][0]

    flow.client.post(f"{TICKETS}/{ticket['id']}/resolve", json={"reason": "Paga el plan asignado"})

    assert flow.kinds()[-1] == "plan_ready"
    flow.cut(*_pending(flow, plantillas=(DES, CARNET)))
    assert flow.tickets() == [("plan_distinto", "resuelto", "registro")]


def test_a_different_mismatch_after_registro_closed_one_is_a_new_ticket(flow):
    flow.cut(*_pending(flow, plantillas=(DES, CARNET)))
    flow.chosen()
    ticket = flow.client.get(TICKETS).json()["items"][0]
    flow.client.post(f"{TICKETS}/{ticket['id']}/resolve", json={"reason": "Paga el plan asignado"})
    annulled = flow.rows(CARNET)
    annulled[7] = "ANULADO"

    flow.cut(annulled, flow.rows(DES))

    # The accepted plan stays accepted (S38): the new difference is only the carnet Finance annulled.
    assert flow.tickets("abierto") == [("cobro_faltante", "abierto", None)]


def test_two_semester_plans_are_a_mismatch_and_changing_the_choice_reevaluates(flow):
    flow.cut(*_pending(flow, plantillas=(FUND, DES, CARNET)))
    request_id = flow.chosen()
    assert flow.tickets() == [("plan_distinto", "abierto", None)]

    annulled = flow.rows(DES)
    annulled[7] = "ANULADO"
    flow.one_file(annulled)  # a partial cut changes the data but closes nothing
    assert flow.tickets("abierto") != []

    response = flow.choose(group=flow.other)

    assert response.json()["seat"]["paused"] is False
    assert flow.tickets() == [("plan_distinto", "resuelto", "eleccion")]
    assert response.json()["seat"]["term_ends_on"] == "2026-12-13"
    assert flow.events(request_id)[-1] == "plan_ticket_resolved"


def test_cancelling_closes_the_plan_ticket(flow):
    flow.cut(*_pending(flow, plantillas=(DES, CARNET)))
    flow.chosen()

    assert flow.cancel().status_code == 200

    assert flow.tickets() == [("plan_distinto", "resuelto", "eleccion")]


def test_a_missing_carnet_is_a_missing_charge(flow):
    flow.cut(*_pending(flow, plantillas=(FUND,)))

    flow.chosen()

    assert flow.tickets() == [("cobro_faltante", "abierto", None)]


def test_rotation_is_not_compared_but_has_to_be_paid(flow):
    assert map_plantilla(flow.client, ROT, "rotacion").status_code == 200
    flow.cut(*_pending(flow, plantillas=(*PLAN, ROT)))
    request_id = flow.chosen()
    assert flow.tickets() == []

    flow.cut(*_paid(flow), flow.rows(ROT))
    assert _status(flow, request_id) == "por_pagar"
    flow.cut(*_paid(flow), flow.rows(ROT, paid=_day(10)))
    assert _status(flow, request_id) == "pendiente"


def test_nothing_is_compared_before_the_first_complete_cut(flow):
    flow.one_file(flow.rows(DES))

    flow.chosen()

    assert flow.tickets() == []
    assert flow.view()["gates"]["step"] == "pago"


@pytest.mark.parametrize("paid", [(CARNET,), (DES, CARNET)])
def test_before_the_first_complete_cut_only_a_matching_plan_is_sent(flow, paid):
    request_id = flow.chosen()

    for plantilla in paid:
        flow.one_file(flow.rows(plantilla, paid=_day(10)))

    assert _status(flow, request_id) == "por_pagar"
    # Money on a plan that was not chosen is ticketed as soon as it is known (S33).
    assert flow.tickets() == ([] if paid == (CARNET,) else [("plan_distinto", "abierto", None)])
    flow.one_file(flow.rows(FUND, paid=_day(10)))
    assert _status(flow, request_id) == ("pendiente" if paid == (CARNET,) else "por_pagar")


def test_repeated_cuts_change_and_notify_once(flow):
    request_id = flow.chosen()

    first = flow.cut(*_paid(flow))
    second = flow.cut(*_paid(flow))

    assert (first["effects"]["rematriculas_enviadas"], second["effects"]["rematriculas_enviadas"]) == (1, 0)
    assert flow.kinds() == ["choice_saved", "request_sent"]
    assert flow.events(request_id) == ["chosen", "payment_validated"]


# ── S19, S20 · Completing and changing subjects ──────────────────────────────

def test_an_open_financial_ticket_blocks_completing(flow):
    flow.cut(*_paid(flow))
    request_id = flow.chosen()
    flow.db.add(FinancialTicket(
        student_id=flow.students["ana"].id, kind="pago_fuera_de_plazo", reenrollment_request_id=request_id,
        expected=[], assigned=[], status="abierto", opened_at=flow.request(request_id).submitted_at,
        updated_at=flow.request(request_id).submitted_at))
    flow.db.flush()

    response = flow.client.post(f"{ADMIN}/requests/{request_id}/complete")

    assert (response.status_code, response.json()["detail"]) == (409, reenrollment.OPEN_FINANCIAL_TICKET)


def _observe(flow, request_id, reason="cambio_materias"):
    response = flow.client.post(f"{ADMIN}/requests/{request_id}/observe",
                                json={"reason": reason, "message": "Ajusta tus materias"})
    assert response.status_code == 200, response.text
    return response.json()


def test_a_subject_change_observation_unlocks_the_choice_and_sends_it_again(flow):
    flow.cut(*_paid(flow))
    request_id = flow.chosen()
    observed = _observe(flow, request_id)
    assert (observed["locked"], observed["observation_label"]) == (False, "Cambio de materias")
    assert flow.view()["gates"] == {**flow.view()["gates"], "step": "observada", "can_edit": True}

    response = flow.choose(group=flow.other)

    body = response.json()
    assert (body["status"], body["main_group"]["code"], body["observation_reason"]) == ("pendiente", "N-01", None)
    assert flow.events(request_id)[-3:] == ["observed", "chosen", "payment_validated"]


def test_a_subject_change_that_adds_a_charge_waits_again_keeping_the_seat(flow):
    retaker = _load(flow.db, "PBS-RET", [
        ("Inglés Técnico I LIN-0130", "Reprobado", 40, I_2026),
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    flow.students["rita"] = retaker
    flow.tokens["rita"] = _student_token(flow.client, retaker, paid=False, document=False)
    flow.main.expected_size = 1
    flow.db.flush()
    for name, concept in ((SIN, "sin_beca"), (RETAKE, "reprobada_1")):
        assert map_plantilla(flow.client, name, concept).status_code == 200
    stranger = [row(plantilla=name, document="NADIE", code=f"{name}-NADIE") for name in (SIN, RETAKE)]
    flow.cut(*_paid(flow, "rita", plantillas=(SIN, CARNET)), *stranger)
    request_id = flow.chosen("rita", recursado=[])
    assert _status(flow, request_id) == "pendiente"
    _observe(flow, request_id)
    flow.clock.on(15)

    response = flow.choose("rita", recursado=["LIN 0130"])

    body = response.json()
    assert (response.status_code, body["status"], body["observation_reason"]) == (200, "por_pagar", None)
    assert flow.tickets() == [("cobro_faltante", "abierto", None)]
    assert reenrollment._taken(flow.db, [flow.main.id]) == {flow.main.id: 1}
    flow.cut(*_paid(flow, "rita", day=_day(10), plantillas=(SIN, CARNET)), flow.rows(RETAKE, "rita", paid=_day(16)),
             *stranger)
    assert _status(flow, request_id) == "pendiente"


def test_other_observations_keep_the_choice_locked(flow):
    flow.cut(*_paid(flow))
    request_id = flow.chosen()
    _observe(flow, request_id, reason="otro")

    changed = flow.choose(group=flow.other)
    identical = flow.choose()

    assert (changed.status_code, changed.json()["detail"]) == (409, reenrollment.REQUEST_LOCKED)
    assert identical.json()["status"] == "pendiente"


# ── Readers, notices and translations ────────────────────────────────────────

def test_a_waiting_student_is_not_reminded_to_choose(flow):
    flow.chosen()

    notification_scheduler.run_scheduled(flow.db, today=_day(20))

    assert "reminder_last" not in flow.kinds()
    assert "reminder_last" in flow.kinds("luis")


def test_the_document_review_queue_ignores_a_waiting_request(flow, uploads):
    flow.students["ana"].is_foreign = False
    _upload(flow)
    flow.chosen(document=False)

    [item] = flow.client.get("/api/admin/migration-documents/review-queue",
                             params={"status": "en_revision"}).json()["items"]

    assert item["reenrollment"]["request_status"] is None


def test_the_student_is_warned_once_the_day_before_the_term_ends(flow):
    flow.chosen()
    paid = flow.chosen("luis")
    flow.cedula("luis")
    flow.one_file(*[flow.rows(name, "luis", paid=_day(10)) for name in PLAN])
    assert _status(flow, paid) == "pendiente"

    early = notification_scheduler.run_scheduled(flow.db, today=_day(11))
    due = notification_scheduler.run_scheduled(flow.db, today=_day(12))
    again = notification_scheduler.run_scheduled(flow.db, today=_day(12))

    assert (early["term_ending"], due["term_ending"], again["term_ending"]) == (0, 1, 0)
    notice = flow.notices(kind="reenrollment_term_ending")[0]
    assert (notice.title, notice.message) == (
        "Mañana vence tu plazo de pago",
        "Completa el primer pago de tu rematrícula hasta el 13/12/2026 para no perder tu lugar en el grupo M-01.")


def test_a_new_term_is_warned_again(flow):
    flow.chosen()
    notification_scheduler.run_scheduled(flow.db, today=_day(12))
    flow.cancel()
    flow.clock.on(13)
    flow.choose()

    again = notification_scheduler.run_scheduled(flow.db, today=_day(15))

    assert again["term_ending"] == 1


def test_the_new_messages_reach_a_student_in_portuguese(flow):
    flow.cut(*_pending(flow, plantillas=(DES, CARNET)))
    flow.chosen()

    view = flow.view(language="pt-BR")
    listed = flow.client.get(f"{PORTAL}/notifications",
                             headers={**_as(flow.tokens["ana"]), "Accept-Language": "pt-BR"}).json()

    assert view["financial_message"].startswith("O Registro está analisando sua situação de pagamentos")
    assert {n["title"] for n in listed} >= {"Seu plano de pagamento está em análise", "Guardamos sua escolha"}
    assert all("Registro está revisando" not in n["message"] for n in listed)
    refused = flow.choose("luis", language="pt-BR")
    assert refused.json()["detail"] == "Para escolher sua turma, primeiro envie seu documento de identidade"


# ── A release needs a report that proves the term passed without a payment ───

@pytest.mark.parametrize("exported", [date(2026, 12, 13), None])
def test_a_report_exported_before_the_term_ended_releases_nothing_even_if_imported_later(flow, exported):
    request_id = flow.chosen()  # chosen on the 10th: the last day to pay is the 13th
    flow.clock.on(18)

    done = flow.cut(*(flow.rows(name) for name in PLAN), exported=exported)

    assert done["effects"]["cupos_liberados"] == 0
    assert flow.request(request_id).status == "por_pagar"
    assert flow.cut(*(flow.rows(name) for name in PLAN), exported=date(2026, 12, 14))["effects"]["cupos_liberados"] == 1
    assert flow.request(request_id).status == "anulada"


def test_a_report_date_in_the_future_is_refused(flow):
    files = [("a.xlsx", xlsx([flow.rows(FUND)]))]
    response = preview(flow.client, files, report_date="2026-12-11")
    assert (response.status_code, response.json()["detail"]) == (422, "La fecha del reporte no puede ser futura")


def test_the_confirm_must_carry_the_report_date_of_the_preview(flow):
    files = [("a.xlsx", xlsx([flow.rows(FUND)]))]
    digest = preview(flow.client, files, report_date="2026-12-09").json()["digest"]
    assert confirm(flow.client, files, digest, report_date="2026-12-10").status_code == 409
    assert confirm(flow.client, files, digest, report_date="2026-12-09").status_code == 200


def test_the_term_of_a_national_runs_while_the_cedula_is_in_review(flow):
    flow.cedula(status="en_revision")
    request_id = flow.chosen(document=False)
    request = flow.request(request_id)
    assert (request.term_paused, request.term_ends_on) == (None, date(2026, 12, 13))
    flow.clock.on(14)
    assert flow.cut(*(flow.rows(name) for name in PLAN))["effects"]["cupos_liberados"] == 1


# ── What the portal needs to know, without guessing it ───────────────────────

def test_the_view_says_that_a_seat_was_released_and_forgets_it_after_a_new_choice(flow):
    flow.chosen()
    assert flow.view()["request"]["seat_released"] is None
    flow.clock.on(14)
    flow.cut(*(flow.rows(name) for name in PLAN))

    assert flow.view()["request"]["seat_released"] == (
        "Se liberó tu lugar en el grupo M-01 porque no registramos tu pago hasta el 13/12/2026. Faltaba: Cuota 1 "
        "del plan Beca Fundador; Carnet universitario. Puedes volver a elegir mientras la rematrícula esté abierta.")
    assert flow.view(language="pt-BR")["request"]["seat_released"].startswith("Sua vaga na turma M-01 foi liberada")
    assert flow.choose().status_code == 200
    assert flow.cancel().status_code == 200
    assert flow.view()["request"]["seat_released"] is None  # cancelled by the student, not released


def test_the_view_says_that_a_payment_is_registered_even_after_the_window_closed(flow):
    flow.students["ana"].is_foreign = True
    _migratory(flow.db, flow.students["ana"], status="en_revision")
    flow.chosen(document=False)
    assert flow.view()["gates"]["payment_registered"] is False
    flow.cut(*(flow.rows(name, paid=flow.clock.day) for name in PLAN))
    assert flow.view()["gates"]["payment_registered"] is True
    flow.clock.on(22)  # the window closed on the 20th
    assert (flow.view()["gates"]["payment_registered"], flow.view()["gates"]["can_cancel"]) == (True, False)


@pytest.mark.parametrize("status", ["pendiente", "observada"])
def test_a_sent_request_is_paid_so_only_registro_can_undo_it(flow, status):
    request_id = flow.chosen()
    flow.cut(*(flow.rows(name, paid=flow.clock.day) for name in PLAN))
    flow.request(request_id).status = status
    flow.db.flush()

    refused = flow.cancel()

    assert (refused.status_code, refused.json()["detail"]) == (
        409, "Ya registramos tu pago: no puedes cambiar ni anular tu elección")
    assert (flow.request(request_id).status, flow.view()["gates"]["can_cancel"]) == (status, False)
