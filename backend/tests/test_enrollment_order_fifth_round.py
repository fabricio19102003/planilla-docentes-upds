"""Closing tickets and reclassifying money do what they say (enrollment-order S38, S44, S45, S48-S51)."""
from datetime import date, timedelta

import pytest

from app.models.teacher import Teacher
from app.models.intensive_courses import IntensiveCourse
from app.services import subject_categories
from tests.cuts_support import P2027, PAYMENTS, map_plantilla
from tests.reenrollment_progress_support import CARNET, DES, FUND, TICKETS, clock, flow  # noqa: F401
from tests.test_enrollment_order_expired_terms import INSURANCE, UNMAPPED, _decide, _expired, _handed_over, _open
from tests.test_enrollment_order_second_round import DAY, _close
from tests.test_intensive_courses_api import ADMIN as COURSES, _payload, _settings

SECOND_CARNET, SUMMER = "MED CARNET 2", "CURSO DE VERANO"
CHANGED = ("Los pagos de este ticket cambiaron desde que lo abriste: están listados arriba, revísalos y decide "
           "de nuevo")
PAID_HERE = ("1 estudiante en espera ya pagó en esta plantilla: confirma para guardar. Su lugar no se liberará solo: "
             "cuando venza su plazo, lo decide Registro")
TOO_FAR = "Puedes dar plazo hasta 60 días desde hoy"


def _sheet(flow, ticket_id):  # noqa: F811
    return flow.client.get(f"{TICKETS}/{ticket_id}").json()


def _resolve(flow, ticket_id, **body):  # noqa: F811
    return flow.client.post(f"{TICKETS}/{ticket_id}/resolve", json={"reason": "Visto con Finanzas", **body})


# ── S49: decisions about what was seen ───────────────────────────────────────

def test_a_missing_charge_accepted_after_its_replacement_was_annulled_stays_accepted(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.cut(flow.rows(DES), flow.rows(CARNET))
    _close(flow)
    annulled = flow.rows(DES)
    annulled[7] = "ANULADO"
    flow.cut(annulled, flow.rows(CARNET))
    _close(flow)
    told = len(flow.notices(kind="reenrollment_plan_review"))

    flow.cut(annulled, flow.rows(CARNET))

    assert not _open(flow)
    assert len(flow.notices(kind="reenrollment_plan_review")) == told
    assert flow.request(request_id).status == "por_pagar"


def test_a_refusal_never_covers_a_payment_registro_was_not_shown(flow):  # noqa: F811
    request_id = _handed_over(flow)
    ticket = _expired(flow)
    shown = _sheet(flow, ticket["id"])
    paid = (flow.rows(FUND, monto="825.00", paid=date(2026, 12, 15)), flow.rows(CARNET, monto="250.00", paid=DAY))
    flow.cut(*paid)

    refused = _resolve(flow, ticket["id"], decision="release", payment="not_usable", seen=shown["seen"])

    assert refused.status_code == 409 and refused.json()["detail"] == CHANGED
    updated = refused.json()["ticket"]
    assert updated["status"] == "abierto" and updated["seen"] != shown["seen"]
    assert sorted(item["amount"] for item in updated["payments"]) == [250, 825]
    assert sorted(item["amount"] for item in updated["term"]["paid"]) == [250, 825]
    after = _sheet(flow, ticket["id"])
    assert (after["status"], after["payment"], after["reason"]) == ("abierto", None, None)
    assert flow.request(request_id).status == "por_pagar"

    accepted = _resolve(flow, ticket["id"], decision="release", payment="not_usable", seen=updated["seen"])
    assert accepted.status_code == 200, accepted.text
    assert flow.request(request_id).status == "anulada"


@pytest.mark.parametrize("seen", (None, "", "otro"))
def test_closing_about_money_needs_the_mark_of_what_was_shown(flow, seen):  # noqa: F811
    _handed_over(flow)
    ticket = _expired(flow)

    body = {"decision": "release", "payment": "usable", **({} if seen is None else {"seen": seen})}
    refused = _resolve(flow, ticket["id"], **body)

    assert refused.status_code == 409 and refused.json()["detail"] == CHANGED
    assert _sheet(flow, ticket["id"])["status"] == "abierto"


def test_a_money_ticket_lists_the_payments_it_would_cover(flow):  # noqa: F811
    request_id = flow.chosen()
    flow.cut(flow.rows(FUND), flow.rows(CARNET, monto="250.00", paid=DAY))
    flow.client.post(f"/api/admin/reenrollment/requests/{request_id}/annul", json={"reason": "Lo pidió"})
    [ticket] = _open(flow)
    shown = _sheet(flow, ticket["id"])
    assert shown["payments"] == [{"plantilla": CARNET, "installment": 1, "amount": 250, "paid_on": "2026-12-10"}]

    flow.cut(flow.rows(FUND, monto="825.00", paid=DAY), flow.rows(CARNET, monto="250.00", paid=DAY))
    refused = _resolve(flow, ticket["id"], payment="not_usable", seen=shown["seen"])

    assert refused.status_code == 409 and len(refused.json()["ticket"]["payments"]) == 2
    assert _resolve(flow, ticket["id"], payment="not_usable",
                    seen=refused.json()["ticket"]["seen"]).status_code == 200


# ── S50: reclassifying money ─────────────────────────────────────────────────

def _map(flow, plantilla, concept, **body):  # noqa: F811
    return flow.client.put(f"{PAYMENTS}/plantillas",
                           json={**P2027, "plantilla": plantilla, "concept": concept, **body})


def _concept(flow, plantilla):  # noqa: F811
    items = flow.client.get(f"{PAYMENTS}/plantillas", params=P2027).json()["items"]
    return next(item["concept"] for item in items if item["plantilla"] == plantilla)


def _goes_to_registro(flow, request_id, rows):  # noqa: F811
    flow.clock.on(20)
    flow.cut(*rows)
    assert flow.request(request_id).status == "por_pagar"
    assert _expired(flow)


@pytest.mark.parametrize("plantilla,before", ((SECOND_CARNET, "carnet_universitario"), (UNMAPPED, None)))
def test_money_moved_to_otro_cobro_asks_first_and_never_frees_the_seat(flow, plantilla, before):  # noqa: F811
    if before:
        map_plantilla(flow.client, plantilla, before)
    request_id = flow.chosen()
    rows = (flow.rows(FUND), flow.rows(CARNET), flow.rows(plantilla, monto="250.00", paid=DAY))
    flow.cut(*rows)

    asked = _map(flow, plantilla, "otro")

    assert asked.status_code == 409
    assert asked.json() == {"message": PAID_HERE, "affected_waiting": 1, "paid_waiting": 1}
    assert _concept(flow, plantilla) == before
    assert _map(flow, plantilla, "otro", confirm=True).status_code == 200
    _goes_to_registro(flow, request_id, rows)
    term = _sheet(flow, _expired(flow)["id"])["term"]
    # «Otro cobro» money is shown as such, without the mark of S50 (S55).
    assert term["reclassified"] == []
    assert [(line["plantilla"], line["other"]) for line in term["paid"]] == [(plantilla, True)]


def test_an_otro_cobro_nobody_waiting_paid_is_saved_without_asking(flow):  # noqa: F811
    request_id = flow.chosen()
    rows = (flow.rows(FUND), flow.rows(CARNET), flow.rows(INSURANCE))
    flow.cut(*rows)

    assert _map(flow, INSURANCE, "otro").status_code == 200

    flow.clock.on(20)
    flow.cut(*rows)
    assert flow.request(request_id).status == "anulada"


@pytest.fixture
def courses(flow, db_session):  # noqa: F811
    db_session.add(Teacher(ci="T-100", full_name="Docente Cien"))
    db_session.flush()
    subject_categories.fill_missing(db_session.connection())
    db_session.expire_all()
    assert _settings(flow.client).status_code == 200


def _course_body(**extra):
    return _payload(theory_hours=33, practice_hours=0, **extra)


@pytest.mark.parametrize("existing", (False, True))
def test_a_paid_plantilla_given_to_a_course_asks_first_and_never_frees_the_seat(
        flow, courses, db_session, existing):  # noqa: F811
    request_id = flow.chosen()
    rows = (flow.rows(FUND), flow.rows(CARNET), flow.rows(SUMMER, paid=DAY))
    flow.cut(*rows)
    course = flow.client.post(COURSES, json=_course_body()).json() if existing else None

    def assign(**body):
        if existing:
            return flow.client.put(f"{COURSES}/{course['id']}", json={"payment_plantilla": SUMMER, **body})
        return flow.client.post(COURSES, json=_course_body(payment_plantilla=SUMMER, **body))

    asked = assign()

    assert asked.status_code == 409
    assert asked.json() == {"message": PAID_HERE, "affected_waiting": 1, "paid_waiting": 1}
    db_session.expire_all()
    assert db_session.query(IntensiveCourse).filter(IntensiveCourse.payment_plantilla.isnot(None)).count() == 0
    assert assign(confirm=True).status_code == (200 if existing else 201)
    _goes_to_registro(flow, request_id, rows)


# ── S51 ──────────────────────────────────────────────────────────────────────

def test_more_time_is_at_most_sixty_days(flow):  # noqa: F811
    request_id = _handed_over(flow)
    today = flow.clock.day

    far = _decide(flow, "extend", last_day=(today + timedelta(days=61)).isoformat())

    assert far.status_code == 422 and far.json()["detail"] == TOO_FAR
    assert _expired(flow) and flow.request(request_id).status == "por_pagar"
    assert _decide(flow, "extend", last_day=(today + timedelta(days=60)).isoformat()).status_code == 200
    assert flow.request(request_id).term_ends_on == today + timedelta(days=60)


@pytest.mark.parametrize("payment,offered", (("not_usable", False), ("usable", True)))
def test_the_released_notice_offers_to_choose_again_only_when_the_portal_would(flow, payment, offered):  # noqa: F811
    _handed_over(flow)

    assert _decide(flow, "release", payment=payment).status_code == 200

    [notice] = flow.notices(kind="reenrollment_seat_released")
    assert ("volver a elegir" in notice.message) is offered
    assert flow.choose().status_code == (200 if offered else 409)
