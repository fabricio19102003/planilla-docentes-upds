"""Student gates of re-enrollment: prerequisites, Registro-assigned recursado groups and payment before sending
(reenrollment-student-gates S3, S4, S5)."""
from __future__ import annotations

from datetime import time

import pytest

from app.models.activity_log import ActivityLog
from app.models.payment_portal import PaymentPortalInstallment
from app.models.student_portal import ReenrollmentRequest, ReenrollmentRequestEvent
from app.services import reenrollment
from app.services import reenrollment_eligibility as eligibility
from tests.payments_support import NEW_PLANTILLA, row, upload, xlsx
from tests.test_curriculum_prerequisites import _apply, _csv
from tests.test_reenrollment_api import (
    ADMIN, PORTAL, TODAY, _group, _migratory, _ready, _student_token, _window,
)
from tests.test_reenrollment_clashes import _add_block
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as

# These tests start from a request Finance has in order: the plantillas are not what they check.
pytestmark = pytest.mark.usefixtures("finance_in_order")

T = time


@pytest.fixture(autouse=True)
def frozen_today(monkeypatch):
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: TODAY)


def _history():
    return [
        ("Inglés Técnico I LIN-0130", "Reprobado", 40, I_2026),
        ("Caso Básico Clínico Integrador II CBC-0200", "Retirado", 0, I_2026),
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ]


@pytest.fixture
def world(client, db_session):
    """Two students retaking LIN 0130 (sem 1) with CBC 0200 (sem 2) pending, and the groups of the term."""
    ana = _load(db_session, "GATE-ANA", _history())
    luis = _load(db_session, "GATE-LUIS", _history())
    main = _group(db_session, 3, "N-01", shift="N")
    lin = _group(db_session, 1, "M-01", capacity=1)
    lin_night = _group(db_session, 1, "N-01", shift="N")
    cbc = _group(db_session, 2, "M-01")
    _ready(db_session, main, lin, lin_night, cbc)
    _add_block(db_session, main, "FUN 0300", "Fisiología", "monday", T(8, 0), T(10, 0))
    _add_block(db_session, lin, "LIN 0130", "Inglés Técnico I", "monday", T(9, 0), T(11, 0))  # clashes with FUN 0300
    _add_block(db_session, lin_night, "LIN 0130", "Inglés Técnico I", "wednesday", T(18, 0), T(20, 0))
    _add_block(db_session, cbc, "CBC 0200", "Caso Básico II", "thursday", T(8, 0), T(10, 0))
    _window(client)
    return {"ana": ana, "luis": luis, "main": main, "lin": lin, "lin_night": lin_night, "cbc": cbc,
            "token": _student_token(client, ana), "luis_token": _student_token(client, luis)}


def _send(client, token, main, items=None):
    body = {"main_group_id": main.id}
    if items is not None:
        body["items"] = items
    return client.post(f"{PORTAL}/reenrollment/request", headers=_as(token), json=body)


def _item(client, request_id, code):
    return next(i for i in client.get(f"{ADMIN}/requests/{request_id}").json()["items"] if i["subject_code"] == code)


def _assign(client, request_id, code, group):
    item = _item(client, request_id, code)
    return client.put(f"{ADMIN}/requests/{request_id}/items/{item['id']}/group",
                      json={"group_id": group.id if group is not None else None})


def _unpay(db_session):
    db_session.query(PaymentPortalInstallment).delete()
    db_session.commit()


def _sent(client, world, who="token"):
    response = _send(client, world[who], world["main"])
    assert response.status_code == 200, response.text
    return response.json()["id"]


# ── S4 · Registro schedules every recursado and pendiente subject ────────────

def test_submitting_adds_every_offered_recursado_and_pending_subject_without_a_group(client, db_session, world):
    response = _send(client, world["token"], world["main"])

    assert response.status_code == 200, response.text
    assert [(i["kind"], i["subject_code"], i["semester"], i["group"]) for i in response.json()["items"]] == [
        ("recursado", "LIN 0130", 1, None), ("pendiente", "CBC 0200", 2, None),
    ]
    assert response.json()["unscheduled_count"] == 2
    request = db_session.query(ReenrollmentRequest).one()
    assert [(i.subject_code, i.group_id) for i in request.items] == [("LIN 0130", None), ("CBC 0200", None)]
    assert request.snapshot["recursado_fee"] == {"per_subject": 1200, "subjects": 1, "charged_subjects": 1, "total": 1200}


def test_items_sent_by_an_old_client_are_ignored_and_no_seat_is_taken(client, db_session, world):
    response = _send(client, world["token"], world["main"], [{"subject_code": "LIN 0130", "group_id": world["lin"].id}])

    assert response.status_code == 200, response.text
    assert [(i["subject_code"], i["group"]) for i in response.json()["items"]] == [("LIN 0130", None), ("CBC 0200", None)]
    assert reenrollment._taken(db_session, [world["lin"].id, world["cbc"].id]) == {}


def test_assigning_a_group_records_it_takes_a_seat_and_leaves_a_scheduled_event_and_activity(client, db_session, world):
    request_id = _sent(client, world)

    response = _assign(client, request_id, "LIN 0130", world["lin_night"])

    assert response.status_code == 200, response.text
    item = next(i for i in response.json()["items"] if i["subject_code"] == "LIN 0130")
    assert (item["group"]["code"], item["group"]["shift"]) == ("N-01", "N")
    assert item["group"]["blocks"] == [{"subject_code": "LIN 0130", "subject_name": "Inglés Técnico I",
                                        "weekday": "wednesday", "start_time": "18:00", "end_time": "20:00"}]
    assert response.json()["unscheduled_count"] == 1
    assert reenrollment._taken(db_session, [world["lin_night"].id]) == {world["lin_night"].id: 1}
    event = db_session.query(ReenrollmentRequestEvent).filter_by(kind="scheduled").one()
    assert "LIN 0130" in event.message and "N-01" in event.message
    assert event.details["group_id"] == world["lin_night"].id
    assert db_session.query(ActivityLog).filter_by(action="assign_reenrollment_item_group").count() == 1


def test_the_student_sees_the_assigned_group_and_its_schedule_and_the_inbox_counts_unscheduled(client, world):
    request_id = _sent(client, world)
    _assign(client, request_id, "LIN 0130", world["lin_night"])

    seen = client.get(f"{PORTAL}/reenrollment", headers=_as(world["token"])).json()["request"]
    row_ = client.get(f"{ADMIN}/requests").json()["items"][0]

    assert [(i["subject_code"], i["group"] and i["group"]["code"]) for i in seen["items"]] == [
        ("LIN 0130", "N-01"), ("CBC 0200", None)]
    assert seen["items"][0]["group"]["blocks"][0]["weekday"] == "wednesday"
    assert row_["unscheduled_count"] == 1


def test_a_group_of_another_semester_or_not_ready_is_refused(client, db_session, world):
    request_id = _sent(client, world)
    wrong = _assign(client, request_id, "LIN 0130", world["cbc"])
    assert (wrong.status_code, wrong.json()["detail"]) == (422, "El grupo de LIN 0130 debe ser del semestre 1")

    world["lin_night"].expected_size = None
    db_session.flush()
    unready = _assign(client, request_id, "LIN 0130", world["lin_night"])
    assert unready.status_code == 422
    assert "todavía no está habilitado" in unready.json()["detail"]
    assert db_session.query(ReenrollmentRequest).one().items[0].group_id is None


def test_a_group_with_no_places_left_refuses_a_second_student(client, db_session, world):
    # lin has one place; make both students able to take it by moving its block off Monday 8-10.
    from app.models.academic_management import AcademicSchedulePublishedBlock
    db_session.query(AcademicSchedulePublishedBlock).filter_by(subject_code="LIN 0130", group_code="M-01").one().weekday = "friday"
    db_session.flush()
    first, second = _sent(client, world), _sent(client, world, "luis_token")
    assert _assign(client, first, "LIN 0130", world["lin"]).status_code == 200

    full = _assign(client, second, "LIN 0130", world["lin"])

    assert (full.status_code, full.json()["detail"]) == (409, "El grupo M-01 ya no tiene cupos")


def test_a_clash_with_the_main_group_or_another_assigned_subject_is_refused(client, world):
    request_id = _sent(client, world)

    with_main = _assign(client, request_id, "LIN 0130", world["lin"])
    assert (with_main.status_code, with_main.json()["detail"]) == (
        422, "Choque de horario: Fisiología (N-01) y Inglés Técnico I (M-01) el lunes de 09:00 a 10:00")

    assert _assign(client, request_id, "LIN 0130", world["lin_night"]).status_code == 200
    assert _item(client, request_id, "LIN 0130")["group"]["code"] == "N-01"


def test_a_group_can_be_removed_with_null(client, db_session, world):
    request_id = _sent(client, world)
    _assign(client, request_id, "LIN 0130", world["lin_night"])

    response = _assign(client, request_id, "LIN 0130", None)

    assert response.status_code == 200
    assert response.json()["unscheduled_count"] == 2
    assert reenrollment._taken(db_session, [world["lin_night"].id]) == {}


@pytest.mark.parametrize("action", ["cancelled", "completed"])
def test_nothing_is_assigned_to_a_cancelled_or_completed_request(client, db_session, world, action):
    if action == "cancelled":
        _unpay(db_session)  # only an unpaid choice is cancelled by the student
    request_id = _sent(client, world)
    if action == "cancelled":
        client.post(f"{PORTAL}/reenrollment/request/cancel", headers=_as(world["token"]))
        expected = (409, "La solicitud fue anulada por el estudiante")
    else:
        _assign(client, request_id, "LIN 0130", world["lin_night"])
        _assign(client, request_id, "CBC 0200", world["cbc"])
        assert client.post(f"{ADMIN}/requests/{request_id}/complete").status_code == 200
        expected = (409, "La solicitud ya fue realizada")

    response = _assign(client, request_id, "LIN 0130", world["lin_night"])

    assert (response.status_code, response.json()["detail"]) == expected


def test_completing_is_refused_while_a_subject_has_no_group(client, db_session, world):
    request_id = _sent(client, world)
    _assign(client, request_id, "LIN 0130", world["lin_night"])

    refused = client.post(f"{ADMIN}/requests/{request_id}/complete")

    assert (refused.status_code, refused.json()["detail"]) == (409, "Asigna grupo a: CBC 0200 Caso Básico Clínico II")
    assert db_session.query(ReenrollmentRequest).one().status == "pendiente"
    _assign(client, request_id, "CBC 0200", world["cbc"])
    done = client.post(f"{ADMIN}/requests/{request_id}/complete")
    assert (done.status_code, done.json()["status"]) == (200, "realizada")


def test_the_candidate_groups_of_an_item_show_places_and_clashes(client, world):
    request_id = _sent(client, world)
    item = _item(client, request_id, "LIN 0130")

    response = client.get(f"{ADMIN}/requests/{request_id}/items/{item['id']}/groups")

    assert response.status_code == 200, response.text
    candidates = {g["code"] + g["shift"]: g for g in response.json()}
    assert set(candidates) == {"M-01M", "N-01N"}
    assert (candidates["M-01M"]["capacity"], candidates["M-01M"]["free"]) == (1, 1)
    assert candidates["M-01M"]["clash"].startswith("Choque de horario: Fisiología")
    assert candidates["N-01N"]["clash"] is None


def test_the_export_says_por_asignar_for_a_subject_without_group(client, world):
    from io import BytesIO
    from openpyxl import load_workbook

    request_id = _sent(client, world)
    _assign(client, request_id, "LIN 0130", world["lin_night"])

    sheet = load_workbook(BytesIO(client.get(f"{ADMIN}/requests/export.xlsx").content)).active

    assert sheet["I2"].value == "LIN 0130 Inglés Técnico I (N-01)"
    assert sheet["J2"].value == "CBC 0200 Caso Básico Clínico II (Por asignar)"


# ── S3 · Prerequisites are respected ─────────────────────────────────────────

def _prerequisites(client, db_session, rows):
    from app.models.academic_records import CurriculumPlan

    response = _apply(client, db_session.query(CurriculumPlan).one(), _csv(rows))
    assert response.status_code == 200, response.text


def _blocked(db_session, student):
    return {b["code"]: b["missing"] for b in eligibility.evaluate(db_session, student)["blocked"]}


def test_a_prerequisite_that_was_failed_blocks_the_dependent_subject(client, db_session, world):
    _prerequisites(client, db_session, [("FUN 0300", "LIN 0130")])

    assert _blocked(db_session, world["ana"]) == {"FUN 0300": ["LIN 0130"]}


def test_a_prerequisite_still_in_progress_blocks_the_dependent_subject(client, db_session):
    student = _load(db_session, "GATE-PROGRESS", [
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
        ("Anatomía Humana I MRF-0100", "Pendiente", 0, I_2026),
    ])
    _prerequisites(client, db_session, [("FUN 0300", "MRF 0100")])

    assert _blocked(db_session, student) == {"FUN 0300": ["MRF 0100"]}


def test_a_prerequisite_being_retaken_this_term_blocks_the_dependent_subject(client, db_session, world):
    _prerequisites(client, db_session, [("FUN 0300", "LIN 0130")])
    offered = eligibility.evaluate(db_session, world["ana"])

    assert "LIN 0130" in [s["code"] for s in offered["recursado"]]
    assert "FUN 0300" not in [s["code"] for s in offered["regular"]]


def test_a_chain_with_a_failed_middle_subject_blocks_the_last_one(client, db_session, world):
    # CBC 0200 (pending, retirado) requires LIN 0130 (failed); FUN 0300 requires CBC 0200.
    _prerequisites(client, db_session, [("CBC 0200", "LIN 0130"), ("FUN 0300", "CBC 0200")])

    blocked = _blocked(db_session, world["ana"])

    assert blocked["CBC 0200"] == ["LIN 0130"] and blocked["FUN 0300"] == ["CBC 0200"]


def test_an_equivalent_legacy_code_still_satisfies_a_prerequisite(client, db_session):
    student = _load(db_session, "GATE-EQUIV", [
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
        ("Salud Pública Comunidad I SPC-0100", "Aprobado", 75, I_2026),
    ])
    _prerequisites(client, db_session, [("INF 0310", "SCP 0100")])

    assert _blocked(db_session, student) == {}


def test_a_blocked_subject_is_never_added_to_a_request_even_if_an_old_client_sends_it(client, db_session, world):
    _prerequisites(client, db_session, [("LIN 0130", "MRF 0110")])

    response = _send(client, world["token"], world["main"], [{"subject_code": "LIN 0130", "group_id": world["lin"].id}])

    assert response.status_code == 200, response.text
    assert [i["subject_code"] for i in response.json()["items"]] == ["CBC 0200"]


def test_registro_cannot_assign_a_group_to_a_subject_whose_prerequisite_is_missing(client, db_session, world):
    request_id = _sent(client, world)
    _prerequisites(client, db_session, [("LIN 0130", "MRF 0110")])

    response = _assign(client, request_id, "LIN 0130", world["lin_night"])

    assert (response.status_code, response.json()["detail"]) == (422, "LIN 0130 requiere aprobar MRF 0110")
    assert _item(client, request_id, "LIN 0130")["group"] is None


def test_completing_rechecks_the_prerequisites_of_the_items_and_the_regular_subjects(client, db_session, world):
    request_id = _sent(client, world)
    _assign(client, request_id, "LIN 0130", world["lin_night"])
    _assign(client, request_id, "CBC 0200", world["cbc"])

    _prerequisites(client, db_session, [("CBC 0200", "MRF 0100")])
    item = client.post(f"{ADMIN}/requests/{request_id}/complete")
    assert (item.status_code, item.json()["detail"]) == (409, "CBC 0200 requiere aprobar MRF 0100")

    _prerequisites(client, db_session, [("FUN 0300", "MRF 0100")])  # a regular subject of the snapshot
    regular = client.post(f"{ADMIN}/requests/{request_id}/complete")
    assert (regular.status_code, regular.json()["detail"]) == (409, "FUN 0300 requiere aprobar MRF 0100")


# ── S5 · Payment before sending ──────────────────────────────────────────────

def _unpaid_world(client, db_session):
    student = _load(db_session, "GATE-PAY", [
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    main = _group(db_session, 3, "N-01", shift="N")
    _ready(db_session, main)
    _window(client)
    return student, main, _student_token(client, student, paid=False)


def test_choosing_needs_no_payment_and_waits_for_it(client, db_session):
    _student, main, token = _unpaid_world(client, db_session)

    response = _send(client, token, main)

    assert (response.status_code, response.json()["status"]) == (200, "por_pagar")
    assert client.get(f"{ADMIN}/requests").json()["total"] == 0


def test_a_choice_with_an_unpaid_cuota_is_not_sent(client, db_session):
    student, main, token = _unpaid_world(client, db_session)
    report = xlsx([row(document=student.document_number, code="U-1", estado="PENDIENTE")])
    assert upload(client, report).status_code == 200

    response = _send(client, token, main)

    assert (response.status_code, response.json()["status"]) == (200, "por_pagar")
    assert client.get(f"{ADMIN}/requests").json()["total"] == 0


def test_saving_changes_is_refused_when_the_student_stops_being_al_dia(client, db_session):
    student, main, token = _unpaid_world(client, db_session)
    assert upload(client, xlsx([row(document=student.document_number, code="P-1")])).status_code == 200
    assert _send(client, token, main).status_code == 200
    # A second plantilla with its cuota 1 unpaid makes the student not al día again.
    other = xlsx([row(plantilla="MED OTRA", document=student.document_number, code="P-2", estado="PENDIENTE")])
    assert upload(client, other).status_code == 200

    response = _send(client, token, main)

    assert response.status_code == 409
    assert response.json()["detail"].startswith("Para reenviar tu solicitud tienes que estar al día")


NO_DOCUMENT = "Para elegir tu grupo primero tienes que subir tu documento de identidad"


def test_a_foreign_student_without_a_migratory_document_cannot_choose(client, db_session, world):
    world["ana"].is_foreign = True  # the cédula on file does not count for a foreign student
    db_session.flush()

    response = _send(client, world["token"], world["main"])

    assert (response.status_code, response.json()["detail"]) == (409, NO_DOCUMENT)
    assert db_session.query(ReenrollmentRequest).count() == 0


def test_a_foreign_student_without_a_document_and_not_al_dia_is_told_about_the_document(client, db_session):
    student, main, token = _unpaid_world(client, db_session)
    student.is_foreign = True
    db_session.flush()
    report = xlsx([row(document=student.document_number, code="U-1", estado="PENDIENTE")])
    assert upload(client, report).status_code == 200

    response = _send(client, token, main)

    assert (response.status_code, response.json()["detail"]) == (409, NO_DOCUMENT)
    assert db_session.query(ReenrollmentRequest).count() == 0


def test_a_foreign_student_with_an_approved_migratory_document_is_sent(client, db_session, world):
    world["ana"].is_foreign = True
    db_session.flush()
    _migratory(db_session, world["ana"])

    response = _send(client, world["token"], world["main"])

    assert (response.status_code, response.json()["status"]) == (200, "pendiente")


def test_the_view_and_the_admin_detail_carry_what_the_student_already_paid_per_plantilla(client, db_session, world):
    doc = world["ana"].document_number
    report = xlsx([
        row(document=doc, code="S-1", monto="800.00", cuota="Cuota 1"),
        row(document=doc, code="S-2", monto="800.00", cuota="Cuota 2", estado="PENDIENTE"),
        row(document=doc, code="S-3", monto="800.00", cuota="Cuota 3", estado="ANULADO"),
        row(plantilla="MED RECURSADO", document=doc, code="R-1", monto="1200.00", cuota="Cuota 1"),
    ])
    assert upload(client, report).status_code == 200
    request_id = _sent(client, world)

    paid = client.get(f"{PORTAL}/reenrollment", headers=_as(world["token"])).json()["payment"]["paid"]

    # The fixture already paid a cuota 1 of 150 Bs in the main plantilla; the annulled cuota is left out.
    assert paid == {
        "plantillas": [
            {"plantilla": "MED RECURSADO", "cuotas": 1, "pagadas": 1, "monto_total": 1200.0, "monto_pagado": 1200.0},
            {"plantilla": NEW_PLANTILLA, "cuotas": 3, "pagadas": 2, "monto_total": 1750.0, "monto_pagado": 950.0},
        ],
        "totals": {"monto_total": 2950.0, "monto_pagado": 2150.0, "monto_pendiente": 800.0},
    }
    assert client.get(f"{ADMIN}/requests/{request_id}").json()["payment"]["paid"] == paid


def test_without_any_cuota_the_paid_summary_is_empty(client, db_session):
    student, main, token = _unpaid_world(client, db_session)

    paid = client.get(f"{PORTAL}/reenrollment", headers=_as(token)).json()["payment"]["paid"]

    assert paid == {"plantillas": [], "totals": {"monto_total": 0.0, "monto_pagado": 0.0, "monto_pendiente": 0.0}}


def test_the_view_tells_whether_the_migration_gate_applies(client, db_session, world, monkeypatch):
    before = client.get(f"{PORTAL}/reenrollment", headers=_as(world["token"])).json()["gates"]
    assert (before["is_foreign"], before["migration_regularizado"]) == (False, None)
    world["ana"].is_foreign = True
    db_session.flush()

    gates = client.get(f"{PORTAL}/reenrollment", headers=_as(world["token"])).json()["gates"]

    assert (gates["is_foreign"], gates["migration_regularizado"]) == (True, False)


# ── Resubmission keeps only groups that are still valid (verifier probes) ────

def test_resending_keeps_a_valid_assigned_group(client, db_session, world):
    request_id = _sent(client, world)
    _assign(client, request_id, "LIN 0130", world["lin_night"])

    assert _send(client, world["token"], world["main"]).status_code == 200

    assert _item(client, request_id, "LIN 0130")["group"]["id"] == world["lin_night"].id


def test_resending_drops_an_assigned_group_that_was_deactivated(client, db_session, world):
    request_id = _sent(client, world)
    _assign(client, request_id, "LIN 0130", world["lin_night"])
    world["lin_night"].active = False
    db_session.commit()

    response = _send(client, world["token"], world["main"])

    assert response.status_code == 200
    assert _item(client, request_id, "LIN 0130")["group"] is None
    assert reenrollment._taken(db_session, [world["lin_night"].id]) == {}


def test_resending_a_cancelled_request_starts_its_scheduling_again(client, db_session, world):
    _unpay(db_session)
    request_id = _sent(client, world)
    item = next(i for i in db_session.get(ReenrollmentRequest, request_id).items if i.subject_code == "LIN 0130")
    item.group_id = world["lin_night"].id  # Registro cannot schedule a choice that still waits for its payment
    db_session.commit()
    assert client.post(f"{PORTAL}/reenrollment/request/cancel", headers=_as(world["token"])).status_code == 200

    response = _send(client, world["token"], world["main"])

    assert response.status_code == 200
    assert response.json()["unscheduled_count"] == 2
