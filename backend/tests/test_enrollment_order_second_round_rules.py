"""The rules the second verification added (enrollment-order S32-S37)."""
from datetime import date, datetime
from decimal import Decimal
from types import SimpleNamespace

import pytest

from app.models.academic_management import AcademicSubject
from app.models.intensive_courses import IntensiveCourse
from app.models.teacher import Teacher
from app.services import intensive_pricing, notification_copy
from app.services.student_i18n import translate
from app.services import reenrollment_situation as situations
from tests.cuts_support import map_plantilla, preview, resolve_ticket
from tests.payments_support import xlsx
from tests.reenrollment_progress_support import CARNET, CONCEPTS, DES, FUND, TICKETS, clock, flow  # noqa: F401
from tests.test_enrollment_order_courses import LATE_PAID_AT, _paid_without_document, _resolve  # noqa: F401
from tests.test_intensive_payment_flow import (  # noqa: F401 - fixtures
    ADMIN, PORTAL, _close, _course, _cut, _request, _status, _submission, _tickets, report_clock,
    catalog, configured, frozen_today, set_today, world,
)
from tests.test_student_accounts import _as

DAY = date(2026, 12, 10)
PAYMENT_RECEIVED = "Recibimos tu pago y Registro lo está revisando. No pagues todavía; te avisaremos."


def _open(flow):  # noqa: F811
    return next(t for t in flow.client.get(TICKETS).json()["items"] if t["status"] == "abierto")


def _close_ticket(flow, payment=None):  # noqa: F811
    ticket = _open(flow)
    body = {"reason": "Revisado con Finanzas", **({"payment": payment} if payment else {})}
    response = resolve_ticket(flow.client, ticket['id'], body)
    assert response.status_code == 200, response.text
    return ticket["id"]


def _correct(client, ticket_id, payment, reason="Me equivoqué de opción"):
    return client.post(f"{TICKETS}/{ticket_id}/correct", json={"reason": reason, "payment": payment})


def _amounts(view):
    return [(line["amount"], line["state"]) for line in view["to_pay"]["lines"]]


# ── S32: a waiting request always shows a true amount ────────────────────────

def test_the_amount_charged_by_the_report_wins(flow):  # noqa: F811
    flow.chosen()

    flow.cut(flow.rows(FUND, monto="900.00"), flow.rows(CARNET, monto="260.00"))

    view = flow.view()
    assert _amounts(view) == [(900, "pending"), (260, "pending")] and view["to_pay"]["amount"] == 1160
    assert flow.waiting()["items"][0]["to_pay"] == view["to_pay"]


def test_accepting_a_missing_charge_keeps_the_lines_and_paying_them_sends(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.cut()
    _close_ticket(flow)
    assert _amounts(flow.view()) == [(825, "pending"), (250, "pending")]

    flow.cut(flow.rows(FUND, paid=DAY), flow.rows(CARNET, paid=DAY))

    assert flow.request(request_id).status == "pendiente"


def test_an_accepted_different_plan_stands_in_for_the_chosen_one(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.cut(flow.rows(DES, monto="1320.00"), flow.rows(CARNET, monto="250.00"))
    _close_ticket(flow)
    assert _amounts(flow.view()) == [(1320, "pending"), (250, "pending")]

    flow.cut(flow.rows(DES, paid=DAY), flow.rows(CARNET, paid=DAY))

    assert flow.request(request_id).status == "pendiente"


# ── S33: one predicate for the message, the amount and the term ─────────────

def test_money_the_mapping_cannot_place_is_counted_for_registro_without_tickets(flow):  # noqa: F811
    for name in CONCEPTS:
        if name in (FUND, DES, CARNET):
            map_plantilla(flow.client, name, None)
    request_id = flow.chosen()
    files = [(f"{CARNET}.xlsx", xlsx([flow.rows(CARNET, paid=DAY)]))]
    assert preview(flow.client, files, report_date=DAY.isoformat()).json()["periods"][0]["waiting_mapping"] == 1
    assert flow.request(request_id).term_paused is None  # a preview changes nothing

    applied = flow.cut(flow.rows(CARNET, paid=DAY), complete=False)

    assert applied["periods"][0]["waiting_mapping"] == 1
    view = flow.view()
    assert (view["financial_message"], view["to_pay"], view["gates"]["step"]) == (
        PAYMENT_RECEIVED, None, "revision_pago")
    assert view["request"]["seat"]["paused"] is True and view["request"]["seat"]["term_ends_on"] is None
    assert flow.tickets() == []
    waiting = flow.waiting()
    assert waiting["waiting_for_mapping"] == 1
    assert (waiting["items"][0]["paused_reason"], waiting["items"][0]["to_pay"]) == ("mapeo", None)
    assert flow.view(language="pt-BR")["financial_message"].startswith("Recebemos seu pagamento")


def test_mapping_the_plantillas_ends_the_review_and_restarts_the_term_complete(flow):  # noqa: F811
    for name in (FUND, DES, CARNET):
        map_plantilla(flow.client, name, None)
    request_id = flow.chosen()
    flow.cut(flow.rows(CARNET, paid=DAY), complete=False)
    flow.clock.on(15)

    for name in (FUND, DES, CARNET):
        map_plantilla(flow.client, name, CONCEPTS[name])

    request = flow.request(request_id)
    assert (request.term_paused, request.term_ends_on) == (None, date(2026, 12, 18))
    assert flow.view()["to_pay"]["amount"] == 825
    assert "plan_ready" in flow.kinds()


def test_money_on_another_plan_is_ticketed_even_by_a_partial_cut(flow):  # noqa: F811
    request_id = flow.chosen()

    flow.cut(flow.rows(DES, paid=DAY), complete=False)

    assert flow.tickets() == [("plan_distinto", "abierto", None)]
    assert flow.request(request_id).term_paused == "ticket"
    assert "No pagues todavía" in flow.view()["financial_message"] and flow.view()["to_pay"] is None


def test_a_change_of_subjects_under_review_says_the_choice_is_unlocked(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.cut(flow.rows(DES, paid=DAY), flow.rows(CARNET))

    flow.client.post(f"/api/admin/reenrollment/requests/{request_id}/observe",
                     json={"reason": "cambio_materias", "message": "Cambia"})

    assert flow.view()["financial_message"].endswith("ya puedes cambiar tus materias.")


# ── S34: not_usable covers the payments that existed ─────────────────────────

def _refused(flow):  # noqa: F811
    """Annulled with the carnet paid and closed as refunded."""
    request_id = flow.chosen()
    flow.cut(flow.rows(FUND), flow.rows(CARNET, paid=DAY))
    flow.client.post(f"/api/admin/reenrollment/requests/{request_id}/annul", json={"reason": "Lo pidió"})
    return request_id, _close_ticket(flow, "not_usable")


def test_new_money_closed_as_usable_lets_the_student_choose_again(flow):  # noqa: F811
    request_id, _ticket = _refused(flow)
    assert flow.choose().status_code == 409
    flow.cut(flow.rows(FUND, paid=DAY), flow.rows(CARNET, paid=DAY))
    _close_ticket(flow, "usable")
    flow.cut(flow.rows(FUND, paid=DAY), flow.rows(CARNET, paid=DAY))
    assert [t for t in flow.tickets() if t[1] == "abierto"] == []

    assert flow.choose().status_code == 200

    # The later decision covers the carnet payment too, and the latest one about a payment wins (S45).
    assert flow.request(request_id).status == "pendiente"


def test_registro_corrects_an_outcome_and_the_history_keeps_both(flow):  # noqa: F811
    request_id, ticket_id = _refused(flow)

    corrected = _correct(flow.client, ticket_id, "usable")

    assert corrected.status_code == 200, corrected.text
    body = corrected.json()
    assert (body["payment"], body["reason"], body["correctable"]) == ("usable", "Me equivoqué de opción", True)
    assert [(h["payment"], h["reason"], bool(h["by"])) for h in body["history"]] == [
        ("not_usable", "Revisado con Finanzas", True)]
    assert flow.client.post(f"/api/admin/reenrollment/requests/{request_id}/reopen").status_code == 200
    assert _correct(flow.client, ticket_id, "usable").status_code == 409  # already that outcome


def test_a_payment_an_enrollment_used_cannot_be_refused_afterwards(flow):  # noqa: F811
    request_id, ticket_id = _refused(flow)
    _correct(flow.client, ticket_id, "usable")
    flow.client.post(f"/api/admin/reenrollment/requests/{request_id}/reopen")
    flow.cut(flow.rows(FUND, paid=DAY), flow.rows(CARNET, paid=DAY))
    assert flow.request(request_id).status == "pendiente"

    refused = _correct(flow.client, ticket_id, "not_usable")

    assert (refused.status_code, refused.json()["detail"]) == (
        409, "Una inscripción ya usó ese pago: no se puede marcar como no utilizable")
    assert flow.client.get(f"{TICKETS}/{ticket_id}").json()["correctable"] is False


def test_only_a_closed_money_ticket_can_be_corrected(flow):  # noqa: F811
    flow.chosen()
    flow.cut()
    ticket_id = _close_ticket(flow)

    assert _correct(flow.client, ticket_id, "usable").status_code == 409


# ── S35: a usable payment has a way forward (courses) ────────────────────────

def test_a_cancelled_course_request_with_a_usable_payment_is_reopened_after_the_dates(client, db_session, world):
    course = _course(client)
    token, body = _request(client, world, course)
    reopen = f"{ADMIN}/enrollments/{body['enrollment']['id']}/reopen"
    client.post(f"{PORTAL}/{course['id']}/cancel", headers=_as(token))
    set_today(date(2026, 12, 24))  # past enrollment and payment
    _cut(client, "IC-FAIL")
    [ticket] = _tickets(client)
    assert client.post(reopen).status_code == 409
    _resolve(client, ticket, "usable")

    response = client.post(reopen)

    assert response.status_code == 200, response.text
    assert _status(db_session, world["failing"]) in ("pendiente", "por_pagar")


def test_a_course_that_did_not_open_says_what_to_do_instead_of_reopening(client, db_session, world):
    course = _course(client)
    _token, body = _request(client, world, course)
    _cut(client, "IC-FAIL")
    set_today(date(2026, 12, 24))
    assert _close(client, course, "not_open").status_code == 200

    refused = client.post(f"{ADMIN}/enrollments/{body['enrollment']['id']}/reopen")

    assert refused.status_code == 409 and "devolución o traslado" in refused.json()["detail"]


def test_new_money_after_a_refused_course_payment_is_ticketed_and_usable_enrolls(client, db_session, world):
    course, token, enrollment_id, submission = _paid_without_document(client, db_session, world)
    set_today(date(2026, 12, 24))
    _cut(client, "IC-FAIL")
    _resolve(client, _tickets(client)[0], "not_usable")
    from tests.test_intensive_payment_flow import PLANTILLA, ON_TIME
    from tests.payments_support import row
    from tests.cuts_support import apply_cut
    second = row(plantilla=PLANTILLA, document="IC-FAIL", code="V2-IC-FAIL", paid_at=ON_TIME)

    apply_cut(client, [(f"{PLANTILLA}.xlsx", xlsx([second]))], report_date="2026-12-24")

    open_tickets = [t for t in _tickets(client) if t["status"] == "abierto"]
    assert [t["kind"] for t in open_tickets] == ["pago_sin_inscripcion"]
    _resolve(client, open_tickets[0], "usable")
    submission.status = "aprobado"
    db_session.commit()
    assert client.post(f"{ADMIN}/enrollments/{enrollment_id}/reopen").status_code == 200
    assert _status(db_session, world["failing"]) == "pendiente"


# ── S36: a document recorded by hand ─────────────────────────────────────────

def test_a_document_recorded_by_hand_sends_the_paid_request_at_once(flow):  # noqa: F811
    ana = flow.students["ana"]
    ana.is_foreign = True
    flow.db.flush()
    upload = _foreign_upload(flow)
    request_id = flow.chosen(document=False)
    flow.cut(flow.rows(FUND, paid=DAY), flow.rows(CARNET, paid=DAY))
    assert flow.request(request_id).status == "por_pagar"
    doc_type = flow.client.post("/api/admin/migration-documents/types",
                                json={"name": "Visa", "requires_expiry": False}).json()

    saved = flow.client.put(f"/api/admin/migration-documents/students/{ana.id}/documents/{doc_type['id']}", json={})

    assert saved.status_code == 200, saved.text
    assert upload.status == "en_revision" and flow.request(request_id).status == "pendiente"


def _foreign_upload(flow):  # noqa: F811
    from tests.test_reenrollment_api import _migratory

    return _migratory(flow.db, flow.students["ana"], "en_revision")


# ── S37: the numbers before closing ──────────────────────────────────────────

@pytest.mark.parametrize("decision, key", [("confirm", "tickets_on_confirm"), ("not_open", "tickets_on_not_open")])
def test_the_numbers_before_closing_are_the_ones_closing_opens(client, db_session, world, decision, key):
    course = _course(client)
    _request(client, world, course)
    _request(client, world, course, "failing2")
    _submission(db_session, world["failing"]).status = "rechazado"
    db_session.commit()
    _cut(client, "IC-FAIL", "IC-FAIL2")
    set_today(date(2026, 12, 24))

    numbers = client.get(f"{ADMIN}/{course['id']}/closing").json()

    assert (numbers["paid"], numbers["held_by_document"], numbers["unpaid"]) == (1, 1, 0)
    before = len(_tickets(client))
    assert _close(client, course, decision).status_code == 200
    opened = len([t for t in _tickets(client) if t["status"] == "abierto"]) - before
    assert numbers[key] == opened == (1 if decision == "confirm" else 2)


def test_an_unmapped_charge_is_shown_before_the_student_pays_not_after(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.cut(flow.rows("MED SEGURO", monto="100.00"), complete=False)

    assert [line["amount"] for line in flow.view()["to_pay"]["lines"]] == [825, 250, 100]

    flow.cut(flow.rows(FUND, paid=DAY), flow.rows(CARNET, paid=DAY), flow.rows("MED SEGURO", paid=DAY))
    assert flow.request(request_id).status == "pendiente"


# ── S33: a plantilla without a concept never opens one ticket per student ───

def test_a_paid_plantilla_that_lost_its_concept_waits_for_the_mapping_without_a_ticket(flow):  # noqa: F811
    request_id = flow.chosen()
    map_plantilla(flow.client, FUND, None)

    applied = flow.cut(flow.rows(FUND, paid=DAY), flow.rows(CARNET, paid=DAY))

    assert applied["periods"][0]["is_complete"] is True
    assert flow.tickets() == [] and flow.request(request_id).term_paused == "mapeo"
    assert flow.view()["financial_message"] == PAYMENT_RECEIVED


def test_a_missing_charge_that_is_mapped_is_still_ticketed_beside_unmapped_money(flow):  # noqa: F811
    flow.chosen()

    flow.cut(flow.rows(CARNET, paid=DAY), flow.rows("MED SEGURO", paid=DAY))

    assert flow.tickets() == [("cobro_faltante", "abierto", None)]


def test_the_waiting_list_counts_the_mapping_wait_of_the_window_whatever_the_search(flow):  # noqa: F811
    map_plantilla(flow.client, CARNET, None)
    flow.chosen()
    flow.cut(flow.rows(CARNET, paid=DAY), complete=False)

    found = flow.waiting(search="nobody")

    assert (found["total"], found["waiting_for_mapping"]) == (0, 1)


def test_giving_the_plantilla_to_a_course_ends_the_mapping_wait(flow):  # noqa: F811
    course = _summer_course(flow)
    request_id = flow.chosen()
    flow.cut(flow.rows(FUND), flow.rows(CARNET), flow.rows("VERANO MED", paid=DAY))
    assert flow.request(request_id).term_paused == "mapeo"
    flow.clock.on(15)

    response = flow.client.put(f"{ADMIN}/{course}", json={"payment_plantilla": "VERANO MED", "confirm": True})

    assert response.status_code == 200, response.text
    request = flow.request(request_id)
    assert (request.term_paused, request.term_ends_on) == (None, date(2026, 12, 18))
    assert flow.view()["to_pay"]["amount"] > 0 and "plan_ready" in flow.kinds()


def _summer_course(flow):  # noqa: F811
    subject = AcademicSubject(code="INT 0001", name="Intensiva", category="troncal")
    flow.db.add_all([subject, Teacher(ci="T-INV", full_name="Docente")])
    settings = intensive_pricing.get_settings(flow.db)
    settings.theory_hourly_rate, settings.practice_hourly_rate = 100, 60
    flow.db.flush()
    course = IntensiveCourse(
        term_code="VER/2027", subject_id=subject.id, teacher_ci="T-INV", price=1650,
        enrollment_starts_on=date(2026, 12, 1), enrollment_ends_on=date(2026, 12, 20),
        payment_ends_on=date(2026, 12, 23), theory_hours=10, practice_hours=0)
    flow.db.add(course)
    flow.db.commit()
    return course.id


# ── Notices never ask for a payment the screen does not ask for ─────────────

def _foreign_in_review(flow):  # noqa: F811
    flow.students["ana"].is_foreign = True
    flow.db.flush()
    return _foreign_upload(flow)


def test_a_plan_that_gets_ready_during_a_document_review_does_not_ask_to_pay_yet(flow):  # noqa: F811
    _foreign_in_review(flow)
    flow.chosen(document=False)
    flow.cut()

    flow.cut(flow.rows(FUND), flow.rows(CARNET))

    notice = flow.notices()[-1]
    assert flow.kinds()[-1] == "plan_ready"
    assert notice.message == ("Tu plan de pago de I/2027 ya está listo. No pagues todavía: el plazo para pagar corre "
                              "cuando Registro apruebe tu documento.")


def test_saving_a_choice_already_paid_does_not_ask_to_pay(flow):  # noqa: F811
    _foreign_in_review(flow)
    flow.cut(flow.rows(FUND, paid=DAY), flow.rows(CARNET, paid=DAY))

    flow.chosen(document=False)

    assert flow.notices()[-1].message == (
        "Tu lugar en el grupo M-01 queda reservado y tu pago ya está registrado. Tu solicitud se envía a Registro "
        "cuando tu documento esté aprobado.")


@pytest.mark.parametrize("template, portuguese", [
    (notification_copy.CHOICE_SAVED, "primeiro pagamento"),
    (notification_copy.TERM_ENDING, "primeiro pagamento"),
    (notification_copy.PLAN_READY_PAUSED, "Não pague ainda"),
    (notification_copy.CHOICE_SAVED_PAID, "já está registrado"),
])
def test_the_notices_read_the_same_in_portuguese(template, portuguese):
    translated = dict(notification_copy.STUDENT_PAIRS)[template]

    assert portuguese in translated and "Parcela 1" not in translated


# ── Pure rules of the situation ──────────────────────────────────────────────

def _cuota(plantilla, paid=False, annulled=False, amount=825, code=None):
    state = "ANULADO" if annulled else "PAGADO" if paid else "PENDIENTE"
    return SimpleNamespace(codigo_cuota=code or plantilla, plantilla=plantilla, anio=2027, periodo=1, numero_cuota=1,
                           monto=Decimal(amount), estado_reportado=state, ever_paid=paid,
                           fecha_pago=datetime(2026, 12, 10, 14) if paid else None)


def test_an_annulled_wrong_semester_plan_stops_counting_before_the_reprobadas_are_charged():
    mapping = {"fund": "beca_fundador", "des": "beca_desafio"}
    cuotas = [_cuota("DES", paid=True, annulled=True), _cuota("FUND")]

    counted = situations.counted((2027, 1), cuotas, mapping, ["beca_fundador", "reprobada_1"])

    assert [c.plantilla for c in counted] == ["FUND"]


def test_a_cuota_of_zero_bolivianos_is_nothing_to_pay():
    mapping = {"fund": "beca_fundador"}
    cuotas = [_cuota("FUND", paid=True), _cuota("EXONERADO", amount=0)]

    found = situations.situation((2027, 1), cuotas, mapping, [("beca_fundador", "Cuota 1", 825)])

    assert found.complete and [line.label for line in found.lines] == ["Cuota 1"]


# ── S33: the quote says when Registro has to look, like the view ────────────

def _quote(flow, language=None):  # noqa: F811
    headers = {**_as(flow.tokens["ana"]), **({"Accept-Language": language} if language else {})}
    response = flow.client.post("/api/student-portal/reenrollment/quote", headers=headers, json={})
    assert response.status_code == 200, response.text
    return response.json()


def _status_of(payload):
    return payload["financial_status"], payload["financial_message"], payload["to_pay"]


def test_a_quote_without_money_to_look_at_is_in_order(flow):  # noqa: F811
    flow.cedula()

    quote = _quote(flow)

    assert (quote["financial_status"], quote["financial_message"]) == ("en_orden", None)
    assert quote["to_pay"]["amount"] > 0


def test_money_the_mapping_cannot_place_is_under_review_before_saving_the_choice(flow):  # noqa: F811
    map_plantilla(flow.client, CARNET, None)
    flow.cedula()
    flow.cut(flow.rows(CARNET, paid=DAY), complete=False)

    assert _status_of(_quote(flow)) == ("en_revision", PAYMENT_RECEIVED, None)
    assert _quote(flow, language="pt-BR")["financial_message"].startswith("Recebemos seu pagamento")


def test_a_quote_of_a_waiting_choice_under_review_reads_like_the_view(flow):  # noqa: F811
    flow.chosen()
    flow.cut(flow.rows(DES, paid=DAY), flow.rows(CARNET))

    assert _status_of(_quote(flow)) == _status_of(flow.view())
    assert _quote(flow)["financial_status"] == "en_revision"


def test_a_quote_of_the_choice_whose_plan_registro_accepted_reads_like_the_view(flow):  # noqa: F811
    flow.chosen()
    flow.cut(flow.rows(DES, monto="1320.00"), flow.rows(CARNET, monto="250.00"))
    _close_ticket(flow)

    assert _status_of(_quote(flow)) == _status_of(flow.view())
    assert _quote(flow)["financial_status"] == "en_orden"


@pytest.mark.parametrize("plantilla, message", (
    (DES, "Registro está revisando tu situación de pagos con Finanzas. No pagues todavía; te avisaremos."),
    (CARNET, PAYMENT_RECEIVED),
), ids=("wrong-plan", "unmapped"))
def test_the_view_without_a_saved_choice_reads_like_the_quote(flow, plantilla, message):  # noqa: F811
    if plantilla == CARNET:
        map_plantilla(flow.client, CARNET, None)
    flow.cedula()
    flow.cut(flow.rows(plantilla, paid=DAY), complete=False)

    view = flow.view()

    assert _status_of(view) == _status_of(_quote(flow)) == ("en_revision", message, None)
    assert view["request"] is None and view["gates"]["can_edit"] and view["gates"]["step"] == "eleccion"
    assert not view["payment"]["reasons"] and not view["payment"]["manual_review"]
    assert not view["payment"]["paid"]["plantillas"] and view["payment"]["due"]["source"] == "computed"
    assert flow.choose().status_code in (200, 201)
    assert _status_of(flow.view()) == ("en_revision", message, None)


def test_the_view_of_a_cancelled_choice_with_money_to_look_at_asks_for_nothing(flow):  # noqa: F811
    flow.chosen()
    assert flow.cancel().status_code == 200
    flow.cut(flow.rows(DES, paid=DAY), complete=False)

    view = flow.view(language="pt-BR")

    assert (view["financial_status"], view["to_pay"]) == ("en_revision", None)
    assert view["financial_message"].startswith("O Registro está")


# ── S16, S17: the term ran out and no complete report has released the seat yet ──

def _term_over(flow):  # noqa: F811
    return flow.view()["request"]["seat"]["term_over"], flow.waiting()["items"][0]["term_over"]


def test_the_term_is_over_only_after_its_last_day_and_without_the_payment(flow):  # noqa: F811
    flow.chosen()  # on the 10th: the last day to pay is the 13th

    flow.clock.on(13)
    assert _term_over(flow) == (False, False)
    flow.clock.on(14)
    assert _term_over(flow) == (True, True)
    flow.cut(flow.rows(FUND, paid=date(2026, 12, 14)), flow.rows(CARNET, paid=date(2026, 12, 14)), complete=False)
    assert _term_over(flow) == (True, True)  # paid late: the report shows it, the choice still did not pay in time


def test_money_paid_after_the_term_is_reviewed_by_registro_when_the_seat_is_released(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.clock.on(15)  # past the term, before the payment deadline
    late = (flow.rows(FUND, paid=date(2026, 12, 14)), flow.rows(CARNET, paid=date(2026, 12, 14)))

    flow.cut(*late)

    # A late payment of a request that still holds its seat is Registro's to decide in the expired term (S48).
    assert flow.request(request_id).status == "por_pagar"
    assert flow.tickets() == [("plazo_vencido", "abierto", None)]


def test_a_payment_by_the_last_day_is_not_an_overdue_term_while_the_document_holds_it(flow):  # noqa: F811
    cedula = flow.cedula()
    flow.chosen(document=False)
    cedula.status = "rechazado"
    flow.db.commit()
    flow.cut(flow.rows(FUND, paid=DAY), flow.rows(CARNET, paid=DAY), complete=False)
    flow.clock.on(14)

    assert _term_over(flow) == (False, False)


def test_a_change_made_after_the_term_does_not_ask_to_pay_by_a_day_already_gone(flow):  # noqa: F811
    flow.chosen()
    flow.clock.on(14)

    assert flow.choose(group=flow.other).status_code == 200

    spanish = flow.notices()[-1].message
    assert "el plazo para pagar terminó el 13/12/2026" in spanish and "Registro revisará ese pago" in spanish
    assert "Completa tu primer pago" not in spanish
    assert translate(spanish, "pt-BR").startswith("Sua vaga na turma N-01")
    assert "terminou em 13/12/2026" in translate(spanish, "pt-BR")


# ── S37: paid requests held by their document are not «waiting for payment» ─

def test_the_course_counts_the_paid_requests_their_document_holds_apart(client, db_session, world):
    course = _course(client)
    _request(client, world, course)
    _request(client, world, course, "failing2")
    _submission(db_session, world["failing"]).status = "rechazado"
    db_session.commit()
    _cut(client, "IC-FAIL")

    detail = client.get(f"{ADMIN}/{course['id']}").json()
    [listed] = [c for c in client.get(ADMIN).json() if c["id"] == course["id"]]
    closing = client.get(f"{ADMIN}/{course['id']}/closing").json()

    assert (detail["requested"], detail["waiting_document_paid"], detail["paid_enrolled"]) == (1, 1, 0)
    assert (listed["requested"], listed["waiting_document_paid"]) == (1, 1)
    assert (closing["unpaid"], closing["held_by_document"]) == (1, 1)


def test_a_quote_after_a_change_of_subjects_keeps_what_registro_accepted(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.cut(flow.rows(DES, monto="1320.00"), flow.rows(CARNET, monto="250.00"))
    _close_ticket(flow)
    flow.cut(flow.rows(DES, paid=DAY), flow.rows(CARNET, paid=DAY))
    flow.client.post(f"/api/admin/reenrollment/requests/{request_id}/observe",
                     json={"reason": "cambio_materias", "message": "Cambia"})

    assert _quote(flow)["financial_status"] == "en_orden"
