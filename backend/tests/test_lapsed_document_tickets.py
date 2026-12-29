"""A paid request whose document approval lapsed gets one ticket for Registro (enrollment-changes C18)."""
from __future__ import annotations

import pytest

from app.models.migration_documents import StudentMigrationSubmission
from app.models.push_notifications import NotificationMarker
from app.services import notification_scheduler
from app.services.migration_submissions import CONSENT_VERSIONS, DOCUMENT_BACK_REQUIRED
from tests.cuts_support import resolve_ticket
from tests.reenrollment_progress_support import CARNET, FUND, TICKETS, clock, flow  # noqa: F401 - fixtures
from tests.test_reenrollment_api import ADMIN, _cedula, _migratory
from tests.test_reenrollment_pay_before_sending import PORTAL, _as, _day, _decide, _paid, _status, _upload, uploads  # noqa: F401

KIND = "documento_vencido"
LAPSED_MESSAGE = ("La aprobación de tu documento venció. Sube tu documento de nuevo. Tu pago está seguro y tu lugar "
                  "sigue reservado; no pagues nada más todavía.")
IN_REVIEW_MESSAGE = ("La aprobación de tu documento venció y estamos revisando el nuevo. Tu pago está seguro y tu "
                     "lugar sigue reservado; no pagues nada más todavía.")


def _approved_until(flow, day, foreign=True, who="ana"):
    flow.students[who].is_foreign = foreign
    item = (_migratory if foreign else _cedula)(flow.db, flow.students[who])
    item.expires_on = _day(day)
    flow.db.flush()
    return item


def _half_paid(flow, day=10):
    """Money of the request with the carnet still owed, so a valid document does not send it yet."""
    return [flow.rows(FUND, paid=_day(day)), flow.rows(CARNET)]


def _job(flow):
    return notification_scheduler.run_scheduled(flow.db, today=flow.clock.day)["lapsed_documents"]


def _tickets(flow, **params):
    return flow.client.get(TICKETS, params=params).json()["items"]


def _kinds_of(flow):
    return [(t["kind"], t["status"], t["resolved_via"]) for t in _tickets(flow)]


def _lapsed_notices(flow):
    return [n for n in flow.notices() if n.notification_type == "reenrollment_document_lapsed"]


def _seat(flow):
    return flow.view()["request"]["seat"]


@pytest.mark.parametrize("foreign", [True, False], ids=["foreign", "national"])
@pytest.mark.parametrize("paid_first", [True, False], ids=["paid-before-lapse", "paid-after-lapse"])
def test_a_lapsed_approval_with_money_opens_one_ticket_and_a_new_document_closes_it(
        flow, uploads, foreign, paid_first):  # noqa: F811
    document = _approved_until(flow, 12, foreign)
    request_id = flow.chosen(document=False)
    if paid_first:
        flow.cut(*_half_paid(flow))
        flow.clock.on(12)  # valid through its last day
        assert _job(flow) == 0 and _kinds_of(flow) == []
    flow.clock.on(13)

    if paid_first:
        assert _job(flow) == 1
    else:
        assert _job(flow) == 0  # nothing paid yet
        flow.cut(*_half_paid(flow, day=13))  # the cut finds it before the next daily job

    assert _kinds_of(flow) == [(KIND, "abierto", None)]
    assert (_seat(flow)["term_ends_on"], _seat(flow)["paused"]) == (None, True)
    view = flow.view()
    assert (view["gates"]["step"], view["financial_message"], view["to_pay"]) == ("documento", LAPSED_MESSAGE, None)
    assert flow.view(language="pt-BR")["financial_message"].startswith("A aprovação do seu documento venceu.")
    [notice] = _lapsed_notices(flow)
    assert notice.message == (
        "La aprobación de tu documento venció el 12/12/2026. Tu pago de la rematrícula de I/2027 está seguro y tu "
        "lugar en el grupo M-01 sigue reservado. Sube tu documento de nuevo.")
    ticket = flow.client.get(f"{TICKETS}/{_tickets(flow)[0]['id']}").json()
    assert ticket["source"] == {"type": "rematricula", "id": request_id}
    assert ticket["lapsed"] == {
        "label": "Tarjeta vecinal fronteriza (visto fronterizo)" if foreign else "Cédula de identidad",
        "expires_on": "2026-12-12", "student_id": flow.students["ana"].id, "status": "vencido", "submission_id": document.id}
    assert _tickets(flow, kind=KIND)[0]["id"] == ticket["id"]
    assert flow.client.get(TICKETS).json()["counters"]["abiertos_por_tipo"][KIND] == 1

    assert _job(flow) == 0  # twice the same day
    flow.cut(*_half_paid(flow, day=13))
    flow.clock.on(29)  # past the payment deadline: the seat stays and no second ticket
    assert _job(flow) == 0
    flow.cut(*_half_paid(flow, day=13))
    assert _kinds_of(flow) == [(KIND, "abierto", None)] and len(_lapsed_notices(flow)) == 1
    assert _status(flow, request_id) == "por_pagar"

    flow.cut(*_paid(flow, day=_day(13)))
    assert _status(flow, request_id) == "por_pagar"
    upload = _upload(flow)
    if foreign:
        assert _kinds_of(flow) == [(KIND, "abierto", None)]
        assert flow.view()["financial_message"] == IN_REVIEW_MESSAGE
        _decide(flow, upload)

    assert _kinds_of(flow) == [(KIND, "resuelto", "documento")]
    assert _status(flow, request_id) == "pendiente"


def test_a_rejected_new_document_keeps_the_same_ticket(flow, uploads):  # noqa: F811
    _approved_until(flow, 12)
    request_id = flow.chosen(document=False)
    flow.clock.on(13)
    flow.cut(*_paid(flow, day=_day(13)))
    assert _kinds_of(flow) == [(KIND, "abierto", None)]

    _decide(flow, _upload(flow), approve=False)
    flow.clock.on(14)
    _job(flow)

    assert _kinds_of(flow) == [(KIND, "abierto", None)]
    assert _status(flow, request_id) == "por_pagar"
    assert flow.view()["financial_message"] == LAPSED_MESSAGE


def test_another_document_already_in_review_still_tells_registro(flow, uploads):  # noqa: F811
    _approved_until(flow, 12)
    flow.chosen(document=False)
    flow.clock.on(13)
    newer = _upload(flow)
    flow.cut(*_paid(flow, day=_day(13)))

    [ticket] = _tickets(flow)
    assert (ticket["kind"], ticket["status"]) == (KIND, "abierto")
    assert flow.client.get(f"{TICKETS}/{ticket['id']}").json()["lapsed"]["submission_id"] == newer
    [notice] = _lapsed_notices(flow)
    assert "Estamos revisando el nuevo." in notice.message


def test_without_money_nothing_opens(flow):
    _approved_until(flow, 12)
    flow.chosen(document=False)
    flow.clock.on(13)

    assert _job(flow) == 0 and _kinds_of(flow) == []


def test_registro_closing_it_keeps_the_seat_and_it_never_opens_again(flow):
    _approved_until(flow, 12)
    request_id = flow.chosen(document=False)
    flow.clock.on(13)
    flow.cut(*_paid(flow, day=_day(13)))
    ticket = _tickets(flow)[0]["id"]

    refused = resolve_ticket(flow.client, ticket, {"reason": "Hablamos con ella", "payment": "not_usable"})
    assert refused.status_code == 422
    closed = resolve_ticket(flow.client, ticket, {"reason": "Hablamos con ella"})

    assert closed.status_code == 200, closed.text
    assert _status(flow, request_id) == "por_pagar"
    flow.clock.on(29)
    assert _job(flow) == 0
    flow.cut(*_paid(flow, day=_day(13)))
    assert _kinds_of(flow) == [(KIND, "resuelto", "registro")]
    assert _status(flow, request_id) == "por_pagar"


@pytest.mark.parametrize("outcome", ["usable", "not_usable"])
def test_annulled_while_open_leaves_the_money_ticket_which_decides_what_follows(flow, outcome):
    _approved_until(flow, 12)
    request_id = flow.chosen(document=False)
    flow.clock.on(13)
    flow.cut(*_paid(flow, day=_day(13)))

    annulled = flow.client.post(f"{ADMIN}/requests/{request_id}/annul", json={"reason": "Pidió anular"})
    assert annulled.status_code == 200, annulled.text
    assert _kinds_of(flow) == [(KIND, "resuelto", "eleccion"), ("pago_sin_inscripcion", "abierto", None)]
    assert _job(flow) == 0  # a pending money decision
    money = _tickets(flow, status="abierto")[0]["id"]
    assert resolve_ticket(flow.client, money, {"reason": "Visto con Finanzas", "payment": outcome}).status_code == 200

    restored = flow.client.post(f"{ADMIN}/requests/{request_id}/reopen")

    if outcome == "usable":  # the payment counts, the document still does not: Registro is told again
        assert restored.status_code == 200, restored.text
        assert _kinds_of(flow)[-1] == (KIND, "abierto", None)
        assert _seat(flow)["paused"] is True
    else:
        assert restored.status_code == 409
        flow.clock.on(14)
        assert _job(flow) == 0 and _tickets(flow, status="abierto") == []


@pytest.mark.parametrize("earlier", ["plazo_vencido", "plan_distinto"])
def test_another_open_ticket_already_explaining_the_wait_wins(flow, earlier):
    from tests.reenrollment_progress_support import DES

    _approved_until(flow, 20)
    flow.chosen(document=False)
    if earlier == "plazo_vencido":
        flow.cut(*_half_paid(flow))
        flow.clock.on(16)
        flow.cut(*_half_paid(flow))
    else:
        flow.cut(flow.rows(DES, paid=_day(10)), flow.rows(CARNET))
    assert _kinds_of(flow) == [(earlier, "abierto", None)]
    flow.clock.on(21)

    assert _job(flow) == 0

    assert _kinds_of(flow) == [(earlier, "abierto", None)]


def test_the_job_looks_once_a_day_and_marks_it(flow, db_session):
    _approved_until(flow, 12)
    flow.chosen(document=False)
    flow.clock.on(13)

    assert (_job(flow), _job(flow)) == (0, 0)

    assert [m.kind for m in db_session.query(NotificationMarker).filter(
        NotificationMarker.kind.like("lapsed%"))] == ["lapsed_documents:2026-12-13"]


def test_the_portal_is_told_who_has_to_act_and_whether_anything_is_left_to_pay(flow, uploads):  # noqa: F811
    _approved_until(flow, 12)
    flow.chosen(document=False)
    assert flow.view()["gates"]["document_lapsed"] is None
    flow.clock.on(13)

    def told():
        gates = flow.view()["gates"]
        return gates["document_lapsed"], gates["payment_registered"]

    flow.cut(*_half_paid(flow, day=13))
    assert told() == ("subir", False)
    flow.cut(*_paid(flow, day=_day(13)))
    assert told() == ("subir", True)
    _upload(flow)
    assert told() == ("revision", True)


def test_an_old_one_sided_approval_counts_until_it_lapses_and_the_two_sided_one_releases_the_request(
        flow, uploads):  # noqa: F811
    old = _approved_until(flow, 12)  # approved before two sides were asked: it has no back
    assert old.back_file_path is None
    request_id = flow.chosen(document=False)
    assert flow.view()["gates"]["document_status"] == "aprobado"
    flow.cut(*_half_paid(flow))
    flow.clock.on(13)
    assert _job(flow) == 1
    [notice] = _lapsed_notices(flow)
    assert notice.url == "/estudiante/rematricula"  # where the guided upload is

    flow.cut(*_paid(flow, day=_day(13)))
    refused = flow.client.post(
        f"{PORTAL}/migration-submissions", headers=_as(flow.tokens["ana"]),
        files={"file": ("a.png", b"\x89PNG\r\n\x1a\n" + b"0" * 16, "image/png")},
        data={"alternative": "visto_fronterizo", "consent_version": CONSENT_VERSIONS["migratorio"]})
    assert (refused.status_code, refused.json()["detail"]) == (422, DOCUMENT_BACK_REQUIRED)
    upload = _upload(flow)  # front and back of the Tarjeta vecinal
    stored = flow.db.get(StudentMigrationSubmission, upload)
    assert stored.alternative == "visto_fronterizo" and stored.back_file_path is not None
    _decide(flow, upload)

    assert _kinds_of(flow) == [(KIND, "resuelto", "documento")]
    assert _status(flow, request_id) == "pendiente"
    assert flow.view()["gates"]["document_lapsed"] is None


def test_an_old_one_sided_approval_still_sends_a_paid_request(flow):
    old = _approved_until(flow, 28)
    request_id = flow.chosen(document=False)

    flow.cut(*_paid(flow))

    assert old.back_file_path is None
    assert _status(flow, request_id) == "pendiente" and _kinds_of(flow) == []
