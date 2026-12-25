"""Re-enrollment: Registro annuls and reopens a request, and no payment of an annulled choice goes unnoticed (S25)."""
from __future__ import annotations

from datetime import date

import pytest
import sqlalchemy as sa

from app.models.activity_log import ActivityLog
from app.models.financial_tickets import FinancialTicket
from app.models.student_portal import ReenrollmentWindow
from app.models.user import User
from app.services import notification_scheduler, reenrollment
from app.services.auth_service import auth_service
from tests.reenrollment_progress_support import (
    CARNET, DES, FUND, PLAN, TICKETS, clock, flow,  # noqa: F401  (fixtures)
)
from tests.test_reenrollment_api import ADMIN, PORTAL, _group, _migratory, _ready, _student_token
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as

REASON = "Duplicó su matrícula en otra sede"
UNENROLLED = "pago_sin_inscripcion"
BLOCKED = "Registro tiene a cargo el pago de tu solicitud anulada: no puedes volver a elegir. Acércate a Registro."
ANNULLED_NOTICE = "Registro anuló tu solicitud de rematrícula. Si tienes dudas, acércate a Registro."
BAD_REASON = "El motivo debe tener entre 5 y 500 caracteres"


def _annul(flow, request_id, reason=REASON, **options):
    return flow.client.post(f"{ADMIN}/requests/{request_id}/annul", json={"reason": reason}, **options)


def _reopen(flow, request_id, **options):
    return flow.client.post(f"{ADMIN}/requests/{request_id}/reopen", **options)


def _paid(flow, who="ana", day=None):
    return [flow.rows(name, who, paid=day or flow.clock.day) for name in PLAN]


def _pending(flow, who="ana"):
    return [flow.rows(name, who) for name in PLAN]


def _sent(flow, who="ana", **options) -> int:
    request_id = flow.chosen(who, **options)
    flow.cut(*_paid(flow, who))
    assert flow.request(request_id).status == "pendiente"
    return request_id


def _resolve(flow, ticket_id=None):
    ticket_id = ticket_id or flow.db.query(FinancialTicket.id).filter_by(status="abierto").scalar()
    response = flow.client.post(f"{TICKETS}/{ticket_id}/resolve", json={"reason": "Se devolvió el pago", "payment": "not_usable"})
    assert response.status_code == 200, response.text


def _taken(flow):
    return reenrollment._taken(flow.db, [flow.main.id, flow.other.id])


def _snapshot(flow, request_id):
    request = flow.request(request_id)
    return (request.status, request.annulled_at, flow.events(request_id), flow.kinds(), flow.tickets())


# ── Annulling ────────────────────────────────────────────────────────────────

def test_annulling_an_unpaid_choice_releases_the_seat_and_leaves_the_student_free(flow):
    request_id = flow.chosen()
    flow.clock.on(22)  # the window closed on the 20th: Registro may annul anyway
    flow.clock.on(11)

    response = _annul(flow, request_id, f"  {REASON}  ")

    assert response.status_code == 200, response.text
    assert (response.json()["id"], response.json()["status"]) == (request_id, "anulada")
    assert response.json()["annulled_at"] is not None
    assert _taken(flow) == {} and flow.tickets() == []
    assert flow.events(request_id) == ["chosen", "annulled"]
    history = flow.client.get(f"{ADMIN}/requests/{request_id}/events").json()
    assert history[-1]["message"] == REASON and history[-1]["actor_user_id"] is not None
    [log] = flow.db.query(ActivityLog).filter_by(action="annul_reenrollment_request").all()
    assert log.category == "reenrollment"
    notice = flow.notices(kind="reenrollment_annulled")[0]
    assert (notice.title, notice.message) == (
        "Registro anuló tu solicitud de rematrícula",
        "Registro anuló tu solicitud de rematrícula de I/2027 y se liberó tu lugar en el grupo M-01. "
        "Si tienes dudas, acércate a Registro.")
    view = flow.view()
    assert view["request"]["annulled_notice"] == ANNULLED_NOTICE
    assert (view["gates"]["step"], view["gates"]["can_edit"], view["gates"]["can_cancel"]) == ("eleccion", True, False)
    assert REASON not in str(view)

    assert flow.choose().status_code == 200
    again = flow.view()
    assert "annulled_notice" not in again["request"] and "annulled_at" not in again["request"]


def test_registro_annuls_after_the_window_closed(flow):
    request_id = _sent(flow)
    flow.clock.on(30)

    assert _annul(flow, request_id).status_code == 200
    assert _taken(flow) == {}


@pytest.mark.parametrize("status", ["pendiente", "observada"])
def test_annulling_a_paid_request_hands_the_payment_to_registro(flow, status):
    request_id = _sent(flow)
    if status == "observada":
        flow.client.post(f"{ADMIN}/requests/{request_id}/observe",
                         json={"reason": "otro", "message": "Revisa los datos."})

    assert _annul(flow, request_id).status_code == 200

    assert flow.tickets() == [(UNENROLLED, "abierto", None)]
    [item] = flow.client.get(TICKETS).json()["items"]
    detail = flow.client.get(f"{TICKETS}/{item['id']}").json()
    assert detail["source"] == {"type": "rematricula", "id": request_id}
    assert {e["concept"] for e in detail["expected"]} == {"beca_fundador", "carnet_universitario"}
    assert {a["concept"] for a in detail["assigned"]} == {"beca_fundador", "carnet_universitario"}
    assert flow.notices(kind="reenrollment_annulled")[0].message.endswith(
        "en el grupo M-01. Registro revisará tu pago con Finanzas. Si tienes dudas, acércate a Registro.")
    view = flow.view()
    assert (view["gates"]["step"], view["gates"]["can_edit"], view["gates"]["can_cancel"]) == ("anulada", False, False)
    assert view["request"]["annulled_notice"] == BLOCKED
    assert view["financial_status"] == "en_revision"
    refused = flow.choose()
    assert (refused.status_code, refused.json()["detail"]) == (409, BLOCKED)
    assert flow.request(request_id).status == "anulada" and _taken(flow) == {}

    _resolve(flow)

    assert flow.choose().json()["detail"] == BLOCKED  # a closed ticket (a refund) does not free the payment
    assert flow.view()["gates"]["step"] == "anulada"


def test_annulling_a_waiting_choice_already_paid_opens_the_ticket(flow):
    flow.students["ana"].is_foreign = True  # waits for the document even after paying
    _migratory(flow.db, flow.students["ana"], status="en_revision")
    request_id = flow.chosen(document=False)
    flow.cut(*_paid(flow))
    assert flow.request(request_id).status == "por_pagar"

    assert _annul(flow, request_id).status_code == 200

    assert flow.tickets() == [(UNENROLLED, "abierto", None)]
    request = flow.request(request_id)
    assert (request.term_ends_on, request.term_paused) == (None, None)


def test_annulling_closes_the_open_plan_ticket(flow):
    flow.cut(flow.rows(DES), flow.rows(CARNET))
    request_id = flow.chosen()
    assert flow.tickets() == [("plan_distinto", "abierto", None)]

    assert _annul(flow, request_id).status_code == 200

    assert flow.tickets() == [("plan_distinto", "resuelto", "eleccion")]


def test_the_notices_of_an_annulment_reach_a_student_in_portuguese(flow):
    request_id = _sent(flow)
    _annul(flow, request_id)

    view = flow.view(language="pt-BR")
    listed = flow.client.get(f"{PORTAL}/notifications",
                             headers={**_as(flow.tokens["ana"]), "Accept-Language": "pt-BR"}).json()

    assert view["request"]["annulled_notice"].startswith("O Registro está responsável pelo pagamento")
    assert any(n["title"] == "O Registro anulou sua solicitação de rematrícula"
               and "vai revisar seu pagamento" in n["message"] for n in listed)
    assert flow.choose(language="pt-BR").json()["detail"].startswith("O Registro está responsável")


@pytest.mark.parametrize("reason", ["    ", "cort", "  cort  ", "x" * 501])
def test_a_reason_of_the_wrong_length_changes_nothing(flow, reason):
    request_id = _sent(flow)
    before = _snapshot(flow, request_id)

    response = _annul(flow, request_id, reason)

    assert (response.status_code, response.json()["detail"]) == (422, BAD_REASON)
    assert _snapshot(flow, request_id) == before


@pytest.mark.parametrize("reason", ["cinco", "x" * 500])
def test_the_limits_of_the_reason_are_accepted(flow, reason):
    assert _annul(flow, flow.chosen(), reason).status_code == 200


def test_a_done_request_is_reopened_before_it_can_be_annulled(flow):
    request_id = _sent(flow)
    assert flow.client.post(f"{ADMIN}/requests/{request_id}/complete").status_code == 200
    before = _snapshot(flow, request_id)

    refused = _annul(flow, request_id)

    assert (refused.status_code, refused.json()["detail"]) == (
        409, "La rematrícula ya fue realizada: primero reábrela como pendiente")
    assert _snapshot(flow, request_id) == before
    assert _reopen(flow, request_id).status_code == 200
    assert _annul(flow, request_id).status_code == 200


def test_an_annulled_or_unknown_request_cannot_be_annulled(flow):
    request_id = flow.chosen()
    assert flow.cancel().status_code == 200
    before = _snapshot(flow, request_id)

    refused = _annul(flow, request_id)

    assert (refused.status_code, refused.json()["detail"]) == (409, "La solicitud está anulada")
    assert _snapshot(flow, request_id) == before
    assert _annul(flow, 999_999).status_code == 404


def test_only_admins_annul_or_reopen(flow):
    request_id = flow.chosen()
    docente = User(ci="ANN-DOC", full_name="Docente", role="docente", is_active=True, password_hash="x")
    flow.db.add(docente)
    flow.db.flush()
    teacher = auth_service.create_access_token({"sub": str(docente.id), "role": "docente"})
    before = _snapshot(flow, request_id)

    for headers, status in ((_as(flow.tokens["ana"]), 401), (_as(teacher), 403)):
        assert _annul(flow, request_id, headers=headers).status_code == status
        assert _reopen(flow, request_id, headers=headers).status_code == status

    assert _snapshot(flow, request_id) == before


def test_staff_cannot_work_on_a_request_registro_annulled(flow):
    request_id = _sent(flow)
    _annul(flow, request_id)

    refused = flow.client.post(f"{ADMIN}/requests/{request_id}/complete")

    assert (refused.status_code, refused.json()["detail"]) == (409, "La solicitud fue anulada por Registro")


# ── Reopening ────────────────────────────────────────────────────────────────

def test_reopening_a_paid_request_sends_it_again_and_closes_the_ticket(flow):
    request_id = _sent(flow)
    _annul(flow, request_id)
    flow.clock.on(30)  # the window and the payment deadline are over: the payment is already there

    response = _reopen(flow, request_id)

    assert response.status_code == 200, response.text
    assert response.json()["status"] == "pendiente" and "annulled_at" not in response.json()
    assert flow.tickets() == [(UNENROLLED, "resuelto", "eleccion")]
    assert _taken(flow) == {flow.main.id: 1}
    assert flow.events(request_id)[-3:] == ["annulled", "reopened", "payment_validated"]
    assert flow.db.query(ActivityLog).filter_by(action="reopen_reenrollment_request").count() == 1
    restored = flow.notices(kind="reenrollment_restored")[0]
    assert (restored.title, restored.message) == (
        "Registro reabrió tu solicitud de rematrícula",
        "Registro reabrió tu solicitud de rematrícula de I/2027 y reservó tu lugar en el grupo M-01.")
    view = flow.view()
    assert view["financial_status"] == "en_orden" and "annulled_notice" not in view["request"]


@pytest.mark.parametrize("payment, status", [("usable", 200), ("not_usable", 409)])
def test_reopening_after_registro_decided_about_the_money_follows_that_decision(flow, payment, status):
    request_id = _sent(flow)
    _annul(flow, request_id)
    ticket = flow.client.get(TICKETS).json()["items"][0]
    resolved = flow.client.post(f"{TICKETS}/{ticket['id']}/resolve", json={"reason": "Se revisó", "payment": payment})
    assert resolved.status_code == 200, resolved.text

    assert _reopen(flow, request_id).status_code == status
    assert flow.tickets() == [(UNENROLLED, "resuelto", "registro")]


def test_reopening_an_unpaid_choice_waits_for_the_payment_with_a_new_term(flow):
    request_id = flow.chosen()
    _annul(flow, request_id)
    flow.clock.on(19)

    response = _reopen(flow, request_id)

    body = response.json()
    assert (response.status_code, body["status"], body["seat"]["term_ends_on"]) == (200, "por_pagar", "2026-12-22")
    assert flow.events(request_id) == ["chosen", "annulled", "reopened"]
    assert _taken(flow) == {flow.main.id: 1}


def test_an_unpaid_choice_is_not_reopened_after_the_payment_deadline(flow):
    request_id = flow.chosen()
    _annul(flow, request_id)
    flow.clock.on(26)  # the deadline was the 25th
    before = _snapshot(flow, request_id)

    response = _reopen(flow, request_id)

    assert (response.status_code, response.json()["detail"]) == (
        409, "El plazo de pago de la ventana ya venció y esta solicitud no tiene un pago registrado: extiende la "
             "ventana para reabrirla")
    assert _snapshot(flow, request_id) == before and _taken(flow) == {}


def test_reopening_needs_a_place_in_the_group(flow):
    flow.main.expected_size = 1
    flow.db.flush()
    request_id = _sent(flow)
    _annul(flow, request_id)
    flow.chosen("luis")  # takes the only place
    before = _snapshot(flow, request_id)

    response = _reopen(flow, request_id)

    assert (response.status_code, response.json()["detail"]) == (
        409, "El grupo M-01 ya no tiene cupos. Amplía el cupo del grupo y vuelve a reabrir la solicitud")
    assert _snapshot(flow, request_id) == before
    # Luis chose after a complete cut without any cuota of his, so he has a ticket of his own.
    assert flow.tickets() == [(UNENROLLED, "abierto", None), ("cobro_faltante", "abierto", None)]
    flow.cancel("luis")
    assert _reopen(flow, request_id).status_code == 200
    assert _taken(flow) == {flow.main.id: 1}


def test_reopening_a_request_whose_group_is_no_longer_enabled_is_refused(flow):
    request_id = flow.chosen()
    _annul(flow, request_id)
    flow.main.active = False
    flow.db.flush()

    response = _reopen(flow, request_id)

    assert (response.status_code, response.json()["detail"]) == (
        422, "El grupo no está habilitado para la rematrícula. Habilita el grupo M-01 (cupo y horario publicado) y "
             "vuelve a reabrir la solicitud")
    assert flow.request(request_id).status == "anulada"


@pytest.mark.parametrize("why", ["full", "disabled"])
def test_a_subject_group_that_cannot_take_the_student_goes_back_to_registro_on_reopening(flow, why):
    for name in ("rita", "rex"):
        retaker = _load(flow.db, f"PBS-{name}", [
            ("Inglés Técnico I LIN-0130", "Reprobado", 40, I_2026),
            ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
            ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
        ])
        flow.students[name] = retaker
        flow.tokens[name] = _student_token(flow.client, retaker, paid=False, document=False)
    retakes = _group(flow.db, 1, "R-01", capacity=1)
    _ready(flow.db, retakes)
    request_id = flow.chosen("rita")
    flow.request(request_id).items[0].group_id = retakes.id
    flow.db.flush()
    _annul(flow, request_id)
    if why == "full":
        other = flow.chosen("rex")
        flow.request(other).items[0].group_id = retakes.id
    else:
        retakes.active = False
    flow.db.flush()

    response = _reopen(flow, request_id)

    assert response.status_code == 200, response.text
    assert response.json()["unscheduled_count"] == 1


@pytest.mark.parametrize("how, detail", [
    ("student", "La solicitud fue anulada por el estudiante. Se reabre solo con un pago que Registro haya cerrado "
                "como utilizable en su ticket; sin pago, puede volver a elegir mientras la rematrícula esté abierta"),
    ("released", "No hay un pago registrado: el estudiante puede volver a elegir mientras la rematrícula esté abierta"),
])
def test_registro_reopens_only_what_it_annulled(flow, how, detail):
    request_id = flow.chosen()
    if how == "student":
        flow.cancel()
    else:
        flow.clock.on(14)
        flow.cut(*_pending(flow))
    before = _snapshot(flow, request_id)

    response = _reopen(flow, request_id)

    assert (response.status_code, response.json()["detail"]) == (409, detail)
    assert _snapshot(flow, request_id) == before


# ── Money of an annulled choice that shows up later ──────────────────────────

@pytest.mark.parametrize("how", ["student", "registro"])
def test_a_later_payment_of_an_annulled_choice_opens_one_ticket(flow, how):
    request_id = flow.chosen()
    assert (flow.cancel() if how == "student" else _annul(flow, request_id)).status_code == 200
    rows = _paid(flow, day=date(2026, 12, 10))
    flow.cut(*rows, complete=False)
    assert flow.tickets() == []  # a partial cut never opens financial tickets

    first = flow.cut(*rows)
    again = flow.cut(*rows)

    assert first["effects"]["pago_sin_inscripcion_abiertos"] == 1
    assert again["effects"]["pago_sin_inscripcion_abiertos"] == 0
    assert flow.tickets() == [(UNENROLLED, "abierto", None)]
    _resolve(flow)
    assert flow.cut(*rows)["effects"]["pago_sin_inscripcion_abiertos"] == 0
    assert flow.tickets() == [(UNENROLLED, "resuelto", "registro")]
    assert flow.choose().json()["detail"] == BLOCKED


def test_an_unpaid_annulled_choice_opens_nothing(flow):
    flow.chosen()
    flow.cancel()

    done = flow.cut(*_pending(flow))

    assert done["effects"]["pago_sin_inscripcion_abiertos"] == 0 and flow.tickets() == []


def test_a_student_who_cancelled_uses_the_later_payment_by_choosing_again(flow):
    request_id = flow.chosen()
    flow.cancel()
    flow.cut(*_paid(flow))
    view = flow.view()
    assert (view["gates"]["step"], view["gates"]["can_edit"]) == ("eleccion", True)
    assert "annulled_notice" not in view["request"]

    assert flow.choose().status_code == 200

    assert flow.request(request_id).status == "pendiente"
    assert flow.tickets() == [(UNENROLLED, "resuelto", "eleccion")]


def test_a_late_payment_of_a_released_seat_keeps_its_own_ticket_only(flow):
    flow.chosen()
    flow.clock.on(14)
    flow.cut(*_pending(flow))
    late = _paid(flow)

    flow.cut(*late)
    done = flow.cut(*late)

    assert done["effects"]["pago_sin_inscripcion_abiertos"] == 0
    assert flow.tickets() == [("pago_fuera_de_plazo", "abierto", None)]


def test_a_cut_reads_an_annulled_request_stored_without_plans(flow):
    request_id = flow.chosen()
    flow.cancel()
    flow.request(request_id).snapshot = {}
    flow.db.flush()

    assert flow.cut(*_paid(flow))["effects"]["pago_sin_inscripcion_abiertos"] == 1


# ── The window reminder never asks a blocked student to choose ──────────────

def _reminded(flow, who):
    return "reminder_last" in flow.kinds(who)


@pytest.mark.parametrize("how", ["registro_holds_it", "registro_closed_it"])
def test_a_blocked_student_is_not_reminded_to_choose(flow, how):
    request_id = flow.chosen()
    if how == "registro_holds_it":
        flow.cut(*_paid(flow))
        _annul(flow, request_id)
    else:
        flow.cancel()
        flow.cut(*_paid(flow))
        _resolve(flow)
    flow.chosen("luis")
    flow.cancel("luis")  # an unpaid choice the student cancelled: still free to choose

    notification_scheduler.run_scheduled(flow.db, today=date(2026, 12, 20))

    assert not _reminded(flow, "ana") and _reminded(flow, "luis")


@pytest.mark.parametrize("how", ["registro_unpaid", "student_with_open_ticket"])
def test_a_student_who_can_still_choose_is_reminded(flow, how):
    request_id = flow.chosen()
    if how == "registro_unpaid":
        _annul(flow, request_id)
    else:
        flow.cancel()
        flow.cut(*_paid(flow))

    notification_scheduler.run_scheduled(flow.db, today=date(2026, 12, 20))

    assert _reminded(flow, "ana")


def test_the_reminder_reads_the_blocked_students_with_the_same_queries(flow):
    def statements():
        window = flow.db.query(ReenrollmentWindow).one()
        seen: list[str] = []
        record = lambda *args: seen.append(args[2])  # noqa: E731
        sa.event.listen(flow.db.get_bind(), "before_cursor_execute", record)
        notification_scheduler._without_request(flow.db, window)
        sa.event.remove(flow.db.get_bind(), "before_cursor_execute", record)
        return len(seen)

    empty = statements()
    for who in ("ana", "luis"):
        request_id = flow.chosen(who)
        flow.cut(*_paid(flow, who))
        _annul(flow, request_id)

    assert statements() == empty


# ── A released seat never hides money ────────────────────────────────────────

def _released(flow, *rows):
    request_id = flow.chosen()
    flow.clock.on(14)
    done = flow.cut(*rows)
    assert done["effects"]["cupos_liberados"] == 1
    return request_id, done["effects"]


def test_a_seat_released_with_only_part_of_it_paid_opens_a_ticket(flow):
    paid_part = [flow.rows(PLAN[0], paid=date(2026, 12, 12)), *(flow.rows(name) for name in PLAN[1:])]

    request_id, effects = _released(flow, *paid_part)

    assert effects["pago_sin_inscripcion_abiertos"] == 1
    assert flow.tickets() == [("pago_sin_inscripcion", "abierto", None)]
    assert flow.cut(*paid_part)["effects"]["pago_sin_inscripcion_abiertos"] == 0  # once
    assert flow.choose().status_code == 200  # the student may still choose again, and the money has where to go
    assert flow.tickets() == [("pago_sin_inscripcion", "resuelto", "eleccion")]
    assert flow.request(request_id).status == "por_pagar"


def test_a_payment_made_in_time_but_reported_after_the_release_opens_a_ticket(flow):
    _request, effects = _released(flow, *(flow.rows(name) for name in PLAN))
    assert effects["pago_sin_inscripcion_abiertos"] == 0
    flow.clock.on(16)

    later = flow.cut(*(flow.rows(name, paid=date(2026, 12, 12)) for name in PLAN))

    assert (later["effects"]["pago_sin_inscripcion_abiertos"], later["effects"]["pago_fuera_de_plazo_abiertos"]) == (1, 0)
    assert flow.tickets() == [("pago_sin_inscripcion", "abierto", None)]
