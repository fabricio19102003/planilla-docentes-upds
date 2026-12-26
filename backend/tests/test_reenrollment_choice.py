"""Subject choice, payment plans, exact «te falta pagar» and the review lock
(reenrollment-payment-plans S6, S7, S8, S9, S12; server side)."""
from __future__ import annotations

import copy
from io import BytesIO

import pytest
from openpyxl import load_workbook

from app.models.payment_portal import PaymentPortalInstallment
from app.models.student_portal import ReenrollmentRequest
from tests.cuts_support import CARNET, map_plantilla
from tests.payments_support import NEW_PLANTILLA, PREVIOUS_PLANTILLA, pay_document, row, upload, xlsx
from tests.test_reenrollment_api import ADMIN, PORTAL, _group, _ready, _student_token
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_reenrollment_student_gates import (  # noqa: F401  (world is a fixture, frozen_today is autouse)
    _history, _prerequisites, _send, frozen_today, world,
)
from tests.test_student_accounts import _as

# These tests start from a request Finance has in order: the plantillas are not what they check.
pytestmark = pytest.mark.usefixtures("finance_in_order")

PT = {"Accept-Language": "pt-BR"}
LOCKED = ("Tu solicitud está en revisión por Registro: no puedes cambiar el grupo ni las materias. "
          "Si necesitas cambiarla, acércate a Registro.")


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
    return _codes(eligibility["regular"]), _codes(eligibility["recursado"])


def _stored(db_session):
    db_session.expire_all()
    request = db_session.query(ReenrollmentRequest).one()
    return (request.status, request.main_group_id, sorted((i.subject_code, i.kind) for i in request.items),
            copy.deepcopy(request.snapshot), request.submitted_at, request.observation_reason)


def _observe(client, request_id):
    response = client.post(f"{ADMIN}/requests/{request_id}/observe",
                           json={"reason": "otro", "message": "Revisa los datos de tu solicitud."})
    assert response.status_code == 200, response.text


SEMESTER_SIZE = 7  # the 3rd semester of the bundled malla


def _plan(category, label, cuota, counted, total=SEMESTER_SIZE, reason=None):
    """A semester plan; ``reason`` is the review note of a diferenciado plan (none: no review needed)."""
    return {"category": category, "label": label, "cuota": cuota, "cuotas": 5, "total": cuota * 5,
            "counted_subjects": counted, "total_subjects": total, "review_required": reason is not None,
            "review_reason": reason}


def _d50(counted):
    return _plan("diferenciado_50", "Diferenciado 50%", 825, counted,
                 reason=f"Diferenciado: {counted} de 7 materias del semestre ({round(counted * 100 / 7)}%)")


def _d20(counted):
    return _plan("diferenciado_20", "Diferenciado 20%", 1320, counted,
                 reason=f"Diferenciado: {counted} de 7 materias del semestre ({round(counted * 100 / 7)}%)")


def _reprobadas(subjects, charged, cuota):
    return {"subjects": subjects, "charged": charged, "cuota": cuota, "cuotas": 5, "total": cuota * 5}


@pytest.fixture
def other_main(db_session, world):
    group = _group(db_session, 3, "M-02")
    _ready(db_session, group)
    return group


@pytest.fixture
def unpaid(client, db_session, world):
    """The same history as Ana, but with no payment imported yet."""
    student = _load(db_session, "PLAN-UNPAID", _history())
    return student, _student_token(client, student, paid=False)


@pytest.fixture
def good(client, db_session, world):
    """Never failed, average 72.5: Fundador. Al día."""
    student = _load(db_session, "PLAN-GOOD", [
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    return student, _student_token(client, student)


# ── S8, S9 · plans of the default choice in the view ─────────────────────────

def test_the_view_carries_the_plans_of_the_default_choice_and_keeps_its_keys(client, world):
    body = _view(client, world["token"]).json()

    regular, recursado = _offered(client, world["token"])
    assert (len(regular), recursado) == (7, ["LIN 0130"])
    assert body["plans"] == {"semester": _plan("sin_beca", "Sin beca", 1650, 8), "reprobadas": _reprobadas(1, 1, 240)}
    assert body["plans"]["semester"]["review_required"] is False
    assert {"window", "eligibility", "main_groups", "groups_by_semester", "request", "payment", "gates"} <= set(body)
    assert body["eligibility"]["scholarship"]["category"] == "sin_beca"


def test_the_view_plans_of_a_student_with_beca_and_without_recursadas(client, good):
    body = _view(client, good[1]).json()

    assert body["plans"]["semester"]["category"] == "fundador"
    assert (body["plans"]["semester"]["cuota"], body["plans"]["semester"]["counted_subjects"]) == (825, 7)
    assert body["plans"]["semester"]["review_required"] is False
    assert body["plans"]["reprobadas"] is None


def test_the_view_flags_a_diferenciado_default_choice_for_review(client, db_session, world):
    # Four of the seven regular subjects blocked: the default choice is 3 regular + 1 recursada = 4 of 7.
    _prerequisites(client, db_session, [(code, "LIN 0130") for code in ("FUN 0300", "FUN 0310", "CIR 0300", "SCP 0300")])

    plans = _view(client, world["token"]).json()["plans"]

    assert plans["semester"] == _d20(4)
    assert plans["semester"]["review_reason"] == "Diferenciado: 4 de 7 materias del semestre (57%)"


def test_the_review_reason_speaks_portuguese_on_request(client, db_session, world):
    _prerequisites(client, db_session, [(code, "LIN 0130") for code in ("FUN 0300", "FUN 0310", "CIR 0300", "SCP 0300")])

    plans = _view(client, world["token"], PT).json()["plans"]
    quoted = _quote(client, world["token"], {"regular": ["CBC 0300"], "recursado": []}, PT).json()["plans"]

    assert plans["semester"]["review_reason"] == "Diferenciado: 4 de 7 disciplinas do semestre (57%)"
    assert quoted["semester"]["review_reason"] == "Diferenciado: 1 de 7 disciplinas do semestre (14%)"


def test_the_blocked_subjects_still_count_in_the_size_of_the_semester(client, db_session, world):
    _prerequisites(client, db_session, [("FUN 0300", "LIN 0130")])

    plans = _view(client, world["token"]).json()["plans"]

    assert plans["semester"]["total_subjects"] == 7
    assert plans["semester"]["counted_subjects"] == 7  # 6 regular + 1 recursada


# ── S12 · quote ──────────────────────────────────────────────────────────────

def test_the_quote_gives_the_plans_and_the_due_of_the_choice_without_storing_anything(client, db_session, world):
    regular, _ = _offered(client, world["token"])

    response = _quote(client, world["token"], {"regular": regular[:4], "recursado": ["LIN 0130"]})

    assert response.status_code == 200, response.text
    assert response.json()["plans"] == {"semester": _d20(5), "reprobadas": _reprobadas(1, 1, 240)}
    assert response.json()["plans"]["semester"]["review_required"] is True
    assert response.json()["due"] == {"amount": 0, "source": "report", "lines": []}  # Ana is al día
    assert db_session.query(ReenrollmentRequest).count() == 0


@pytest.mark.parametrize("count,expected", [
    (1, _d50(1)), (3, _d50(3)), (4, _d20(4)), (5, _d20(5)), (6, _plan("sin_beca", "Sin beca", 1650, 6)),
    (7, _plan("sin_beca", "Sin beca", 1650, 7)),
])
def test_the_quote_follows_the_share_of_the_semester_taken_by_regular_plus_recursado_chosen(
        client, world, count, expected):
    regular, _ = _offered(client, world["token"])

    body = _quote(client, world["token"], {"regular": regular[:count], "recursado": []}).json()

    assert body["plans"]["semester"] == expected
    assert body["plans"]["reprobadas"] is None


def test_the_quote_counts_the_recursadas_but_never_the_pendientes(client, world):
    regular, _ = _offered(client, world["token"])

    three_regular = _quote(client, world["token"], {"regular": regular[:3], "recursado": []}).json()
    # CBC 0200 is pendiente: it is in the offer but does not count. 3 regular + 1 recursada is 4 of 7.
    with_recursada = _quote(client, world["token"], {"regular": regular[:3], "recursado": ["LIN 0130"]}).json()

    assert three_regular["plans"]["semester"] == _d50(3)
    assert with_recursada["plans"]["semester"] == _d20(4)


def test_a_student_with_a_beca_taking_few_subjects_gets_no_review_flag(client, good):
    plan = _quote(client, good[1], {"regular": ["FUN 0300"], "recursado": []}).json()["plans"]["semester"]

    assert plan == _plan("fundador", "Beca Fundador", 825, 1)


def test_the_quote_without_lists_means_everything_offered(client, world):
    assert _quote(client, world["token"], {}).json()["plans"] == _view(client, world["token"]).json()["plans"]


def test_the_quote_does_not_need_the_student_to_be_al_dia(client, unpaid):
    response = _quote(client, unpaid[1], {"regular": ["FUN 0300"], "recursado": []})

    assert response.status_code == 200, response.text
    assert response.json()["plans"]["semester"]["category"] == "diferenciado_50"


def test_the_quote_needs_a_student_session(client, world):
    assert client.post(f"{PORTAL}/reenrollment/quote", json={}).status_code == 401
    assert client.post(f"{PORTAL}/reenrollment/quote", headers={"Authorization": "Bearer nope"}, json={}).status_code == 401


@pytest.mark.parametrize("body,detail", [
    ({"regular": ["XXX 0000"], "recursado": []}, "La materia XXX 0000 no está entre las que puedes elegir"),
    ({"regular": [], "recursado": ["FUN 0300"]}, "La materia FUN 0300 no está entre las que puedes elegir"),
    ({"regular": ["LIN 0130"], "recursado": []}, "La materia LIN 0130 no está entre las que puedes elegir"),
    ({"regular": [], "recursado": ["CBC 0200"]}, "La materia CBC 0200 no está entre las que puedes elegir"),
    ({"regular": [], "recursado": []}, "Elige al menos una materia regular o recursada"),
])
def test_the_quote_refuses_what_is_not_offered_and_an_empty_choice(client, db_session, world, body, detail):
    response = _quote(client, world["token"], body)

    assert (response.status_code, response.json()["detail"]) == (422, detail)
    assert db_session.query(ReenrollmentRequest).count() == 0


def test_the_quote_refuses_a_blocked_subject(client, db_session, world):
    _prerequisites(client, db_session, [("FUN 0300", "LIN 0130")])

    response = _quote(client, world["token"], {"regular": ["FUN 0300"], "recursado": []})

    assert (response.status_code, response.json()["detail"]) == (
        422, "La materia FUN 0300 no está entre las que puedes elegir")


def test_the_quote_refusals_speak_portuguese_on_request(client, world):
    not_offered = _quote(client, world["token"], {"regular": ["XXX 0000"], "recursado": []}, PT)
    empty = _quote(client, world["token"], {"regular": [], "recursado": []}, PT)

    assert not_offered.json()["detail"] == "A disciplina XXX 0000 não está entre as que você pode escolher"
    assert empty.json()["detail"] == "Escolha pelo menos uma disciplina regular ou a refazer"


# ── S12 · submit with a subset ───────────────────────────────────────────────

def test_submitting_a_subset_stores_only_the_chosen_subjects_and_their_plans(client, db_session, world):
    regular, _ = _offered(client, world["token"])

    response = _submit(client, world["token"], world["main"], regular=regular[:4], recursado=[])

    assert response.status_code == 200, response.text
    snapshot = response.json()["snapshot"]
    assert _codes(snapshot["regular"]) == regular[:4]
    assert snapshot["recursado"] == []
    assert _codes(snapshot["pending"]) == ["CBC 0200"]
    assert snapshot["plans"] == {"semester": _d20(4), "reprobadas": None}
    assert snapshot["recursado_fee"] == {"per_subject": 1200, "subjects": 0, "charged_subjects": 0, "total": 0}
    assert [(i["kind"], i["subject_code"]) for i in response.json()["items"]] == [("pendiente", "CBC 0200")]
    assert [(i.kind, i.subject_code) for i in db_session.query(ReenrollmentRequest).one().items] == [
        ("pendiente", "CBC 0200")]


def test_submitting_a_chosen_recursado_makes_it_an_item_and_counts_in_the_reprobadas_plan(client, world):
    regular, _ = _offered(client, world["token"])

    response = _submit(client, world["token"], world["main"], regular=regular[:2], recursado=["LIN 0130"])

    assert response.status_code == 200, response.text
    assert [(i["kind"], i["subject_code"]) for i in response.json()["items"]] == [
        ("recursado", "LIN 0130"), ("pendiente", "CBC 0200")]
    assert response.json()["snapshot"]["plans"] == {
        "semester": _d50(3), "reprobadas": _reprobadas(1, 1, 240)}
    assert response.json()["snapshot"]["plans"]["semester"]["review_required"] is True


def test_submitting_without_lists_keeps_taking_everything_offered(client, db_session, world):
    response = _submit(client, world["token"], world["main"])

    assert response.status_code == 200, response.text
    snapshot = response.json()["snapshot"]
    assert (len(snapshot["regular"]), _codes(snapshot["recursado"]), _codes(snapshot["pending"])) == (
        7, ["LIN 0130"], ["CBC 0200"])
    assert [(i["kind"], i["subject_code"]) for i in response.json()["items"]] == [
        ("recursado", "LIN 0130"), ("pendiente", "CBC 0200")]
    assert snapshot["recursado_fee"] == {"per_subject": 1200, "subjects": 1, "charged_subjects": 1, "total": 1200}
    assert snapshot["plans"] == _view(client, world["token"]).json()["plans"]


def test_a_chosen_subset_keeps_the_beca(client, good, world):
    response = _submit(client, good[1], world["main"], regular=["FUN 0300", "FUN 0310"], recursado=[])

    assert response.status_code == 200, response.text
    assert response.json()["snapshot"]["plans"]["semester"] == _plan("fundador", "Beca Fundador", 825, 2)


def test_only_the_chosen_regular_subjects_are_checked_for_clashes(client, db_session, world):
    from datetime import time
    from tests.test_reenrollment_clashes import _add_block
    _add_block(db_session, world["main"], "FUN 0310", "Fisiología Lab", "monday", time(9, 0), time(11, 0))

    everything = _submit(client, world["token"], world["main"])
    assert everything.status_code == 422
    assert everything.json()["detail"].startswith("Choque de horario: Fisiología")
    assert db_session.query(ReenrollmentRequest).count() == 0

    subset = _submit(client, world["token"], world["main"], regular=["FUN 0310"], recursado=["LIN 0130"])

    assert subset.status_code == 200, subset.text
    assert _codes(subset.json()["snapshot"]["regular"]) == ["FUN 0310"]


@pytest.mark.parametrize("lists,detail", [
    ({"regular": ["XXX 0000"]}, "La materia XXX 0000 no está entre las que puedes elegir"),
    ({"recursado": ["CBC 0200"]}, "La materia CBC 0200 no está entre las que puedes elegir"),
    ({"regular": [], "recursado": []}, "Elige al menos una materia regular o recursada"),
])
def test_submitting_an_invalid_choice_is_refused_and_stores_nothing(client, db_session, world, lists, detail):
    response = _submit(client, world["token"], world["main"], **lists)

    assert (response.status_code, response.json()["detail"]) == (422, detail)
    assert db_session.query(ReenrollmentRequest).count() == 0


def test_a_chosen_subject_that_became_blocked_is_refused(client, db_session, world):
    _prerequisites(client, db_session, [("FUN 0300", "LIN 0130")])

    response = _submit(client, world["token"], world["main"], regular=["FUN 0300"], recursado=[])

    assert (response.status_code, response.json()["detail"]) == (
        422, "La materia FUN 0300 no está entre las que puedes elegir")
    assert db_session.query(ReenrollmentRequest).count() == 0


def test_a_choice_without_payment_is_stored_but_not_sent(client, db_session, unpaid, world):
    response = _submit(client, unpaid[1], world["main"], regular=["FUN 0300"], recursado=[])

    assert (response.status_code, response.json()["status"]) == (200, "por_pagar")
    assert client.get(f"{ADMIN}/requests").json()["total"] == 0


def test_staff_see_the_plans_and_only_the_chosen_subjects(client, world):
    regular, _ = _offered(client, world["token"])
    request_id = _submit(client, world["token"], world["main"], regular=regular[:4], recursado=[]).json()["id"]

    detail = client.get(f"{ADMIN}/requests/{request_id}").json()
    sheet = load_workbook(BytesIO(client.get(f"{ADMIN}/requests/export.xlsx").content)).active

    assert detail["snapshot"]["plans"]["semester"]["category"] == "diferenciado_20"
    assert detail["snapshot"]["plans"]["semester"]["review_required"] is True
    assert [i["subject_code"] for i in detail["items"]] == ["CBC 0200"]
    headers = [cell.value for cell in sheet[1]]
    assert sheet.cell(2, headers.index("Materias recursadas") + 1).value in (None, "")
    assert sheet.cell(2, headers.index("Materias pendientes") + 1).value == "CBC 0200 Caso Básico Clínico II (Por asignar)"


def test_staff_see_the_review_flag_in_the_inbox_the_detail_and_the_export(client, world, good):
    regular, _ = _offered(client, world["token"])
    flagged = _submit(client, world["token"], world["main"], regular=regular[:4], recursado=[]).json()["id"]
    plain = _submit(client, good[1], world["main"]).json()["id"]
    reason = "Diferenciado: 4 de 7 materias del semestre (57%)"

    rows = {row["id"]: row for row in client.get(f"{ADMIN}/requests").json()["items"]}
    detail = client.get(f"{ADMIN}/requests/{flagged}").json()["snapshot"]["plans"]["semester"]
    sheet = load_workbook(BytesIO(client.get(f"{ADMIN}/requests/export.xlsx").content)).active
    headers = [cell.value for cell in sheet[1]]
    exported = {row[0]: dict(zip(headers, row)) for row in sheet.iter_rows(min_row=2, values_only=True)}

    assert (rows[flagged]["review_required"], rows[flagged]["review_reason"]) == (True, reason)
    assert (rows[plain]["review_required"], rows[plain]["review_reason"]) == (False, None)
    assert (detail["review_required"], detail["review_reason"]) == (True, reason)
    assert (exported["PLAN-GOOD"]["Plan del semestre"], exported["PLAN-GOOD"]["Revisión de Registro"]) == (
        "Beca Fundador", None)
    assert exported["PLAN-GOOD"]["Beca"] == "Beca Fundador"
    assert (exported[world["ana"].document_number]["Plan del semestre"],
            exported[world["ana"].document_number]["Revisión de Registro"]) == ("Diferenciado 20%", reason)


# ── S6 · the lock ────────────────────────────────────────────────────────────

def test_the_view_says_whether_the_request_is_locked(client, world):
    assert _view(client, world["token"]).json()["request"] is None
    request_id = _submit(client, world["token"], world["main"]).json()["id"]
    assert _view(client, world["token"]).json()["request"]["locked"] is True

    _observe(client, request_id)
    assert _view(client, world["token"]).json()["request"]["locked"] is True

    annulled = client.post(f"{ADMIN}/requests/{request_id}/annul", json={"reason": "Datos duplicados"})
    assert annulled.status_code == 200, annulled.text
    assert _view(client, world["token"]).json()["request"]["locked"] is False


@pytest.mark.parametrize("state", ["pendiente", "observada"])
@pytest.mark.parametrize("change", ["group", "regular", "recursado"])
def test_changing_the_group_or_the_subjects_while_in_review_is_refused_and_changes_nothing(
        client, db_session, world, other_main, state, change):
    regular, _ = _offered(client, world["token"])
    request_id = _submit(client, world["token"], world["main"]).json()["id"]
    if state == "observada":
        _observe(client, request_id)
    before = _stored(db_session)
    body = {"group": {"main": other_main}, "regular": {"regular": regular[:3]},
            "recursado": {"recursado": []}}[change]

    response = _submit(client, world["token"], body.pop("main", world["main"]), **body)

    assert (response.status_code, response.json()["detail"]) == (409, LOCKED)
    assert _stored(db_session) == before


@pytest.mark.parametrize("state", ["pendiente", "observada"])
@pytest.mark.parametrize("lists", [{}, "explicit"])
def test_an_identical_resubmission_while_in_review_behaves_as_before(client, db_session, world, state, lists):
    regular, recursado = _offered(client, world["token"])
    request_id = _submit(client, world["token"], world["main"]).json()["id"]
    if state == "observada":
        _observe(client, request_id)
    lists = {"regular": regular, "recursado": recursado} if lists == "explicit" else lists

    response = _submit(client, world["token"], world["main"], **lists)

    assert response.status_code == 200, response.text
    assert (response.json()["id"], response.json()["status"], response.json()["observation_message"]) == (
        request_id, "pendiente", None)
    assert db_session.query(ReenrollmentRequest).count() == 1


def test_the_lock_message_speaks_portuguese_on_request(client, world, other_main):
    _submit(client, world["token"], world["main"])

    response = _submit(client, world["token"], other_main, headers=PT)

    assert (response.status_code, response.json()["detail"]) == (409, (
        "Sua solicitação está em revisão pelo Registro: você não pode alterar a turma nem as disciplinas. "
        "Se precisar alterá-la, procure o Registro."))


def test_cancelling_before_paying_frees_the_choice(client, db_session, world, other_main):
    db_session.query(PaymentPortalInstallment).delete()
    db_session.commit()
    assert _submit(client, world["token"], world["main"]).json()["status"] == "por_pagar"

    cancelled = client.post(f"{PORTAL}/reenrollment/request/cancel", headers=_as(world["token"]))
    assert (cancelled.status_code, cancelled.json()["status"]) == (200, "anulada")

    pay_document(client, world["ana"].document_number)
    again = _submit(client, world["token"], other_main, regular=["FUN 0300"], recursado=[])
    assert again.status_code == 200, again.text
    assert (again.json()["status"], again.json()["main_group"]["code"]) == ("pendiente", "M-02")
    assert db_session.query(ReenrollmentRequest).count() == 1


def test_a_completed_request_is_still_refused_as_before(client, world):
    request_id = _submit(client, world["token"], world["main"]).json()["id"]
    from tests.test_reenrollment_student_gates import _assign
    _assign(client, request_id, "LIN 0130", world["lin_night"])
    _assign(client, request_id, "CBC 0200", world["cbc"])
    assert client.post(f"{ADMIN}/requests/{request_id}/complete").status_code == 200

    response = _submit(client, world["token"], world["main"])

    assert (response.status_code, response.json()["detail"]) == (409, "Tu rematrícula ya fue realizada")


# ── S7 · «te falta pagar» ────────────────────────────────────────────────────

def test_an_al_dia_student_owes_nothing(client, world):
    assert map_plantilla(client, NEW_PLANTILLA, "sin_beca").status_code == 200  # unmapped money is under review
    payment = _view(client, world["token"]).json()["payment"]

    assert payment["status"] == "al_dia"
    assert payment["due"] == {"amount": 0, "source": "report", "lines": []}
    assert {"status", "reasons", "manual_review", "paid", "last_import_at"} <= set(payment)


def test_the_due_from_the_report_is_cuota_one_per_plantilla_plus_overdue_cuotas_of_earlier_periods(client, unpaid):
    student, token = unpaid
    doc = student.document_number
    assert map_plantilla(client, CARNET, "carnet_universitario").status_code == 200  # unmapped money is under review
    report = xlsx([
        row(plantilla=NEW_PLANTILLA, document=doc, code="D-1", monto="825.00", cuota="Cuota 1", estado="PENDIENTE"),
        row(plantilla=NEW_PLANTILLA, document=doc, code="D-2", monto="825.00", cuota="Cuota 2", estado="PENDIENTE"),
        row(plantilla="MED RECURSADO", document=doc, code="D-3", monto="240.00", cuota="Cuota 1", estado="PENDIENTE"),
        row(plantilla="MED CARNET", document=doc, code="D-4", monto="250.00", cuota="Cuota 1", estado="PAGADO"),
        row(plantilla=PREVIOUS_PLANTILLA, document=doc, code="D-5", monto="1320.00", cuota="Cuota 4",
            estado="VENCIDO", anio="2026", periodo="2"),
        row(plantilla=PREVIOUS_PLANTILLA, document=doc, code="D-6", monto="1320.00", cuota="Cuota 5",
            estado="VENCIDO", anio="2026", periodo="2"),
        row(plantilla=PREVIOUS_PLANTILLA, document=doc, code="D-7", monto="1320.00", cuota="Cuota 3",
            estado="PAGADO", anio="2026", periodo="2"),
    ])
    assert upload(client, report).status_code == 200
    expected = {
        "amount": 3705.0, "source": "report",
        "lines": [
            {"label": "MED RECURSADO", "amount": 240.0},
            {"label": NEW_PLANTILLA, "amount": 825.0},
            {"label": f"2 cuota(s) vencida(s) en {PREVIOUS_PLANTILLA} (2026/2)", "amount": 2640.0},
        ],
    }

    assert _view(client, token).json()["payment"]["due"] == expected
    assert _quote(client, token, {"regular": ["FUN 0300"], "recursado": []}).json()["due"] == expected


def test_the_due_from_the_report_in_portuguese_keeps_the_plantilla_names(client, unpaid):
    student, token = unpaid
    report = xlsx([
        row(document=student.document_number, code="D-1", monto="825.00", estado="PENDIENTE"),
        row(plantilla=PREVIOUS_PLANTILLA, document=student.document_number, code="D-5", monto="500.00",
            cuota="Cuota 4", estado="VENCIDO", anio="2026", periodo="2"),
    ])
    assert upload(client, report).status_code == 200

    lines = _view(client, token, PT).json()["payment"]["due"]["lines"]

    assert lines == [{"label": NEW_PLANTILLA, "amount": 825.0},
                     {"label": f"1 parcela(s) vencida(s) em {PREVIOUS_PLANTILLA} (2026/2)", "amount": 500.0}]


def test_without_cuotas_of_the_period_the_due_is_computed_from_the_plans_of_the_choice(client, unpaid):
    _student, token = unpaid
    regular, _ = _offered(client, token)

    default = _view(client, token).json()["payment"]["due"]
    subset = _quote(client, token, {"regular": regular[:4], "recursado": ["LIN 0130"]}).json()["due"]
    only_regular = _quote(client, token, {"regular": regular[:3], "recursado": []}).json()["due"]

    assert default == {"amount": 1890, "source": "computed", "lines": [
        {"label": "Cuota 1 del plan Sin beca", "amount": 1650},
        {"label": "Cuota 1 de materias reprobadas", "amount": 240}]}
    assert subset == {"amount": 1560, "source": "computed", "lines": [
        {"label": "Cuota 1 del plan Diferenciado 20%", "amount": 1320},
        {"label": "Cuota 1 de materias reprobadas", "amount": 240}]}
    assert only_regular == {"amount": 825, "source": "computed", "lines": [
        {"label": "Cuota 1 del plan Diferenciado 50%", "amount": 825}]}


def test_the_computed_due_also_applies_when_the_report_has_only_other_students(client, db_session, unpaid, good):
    assert upload(client, xlsx([row(document="NADIE-1", code="X-1")])).status_code == 200

    due = _view(client, unpaid[1]).json()["payment"]["due"]

    assert (due["source"], due["amount"]) == ("computed", 1890)


def test_the_computed_due_uses_the_beca_cuota(client, db_session, world):
    student = _load(db_session, "PLAN-GOOD-2", [
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    token = _student_token(client, student, paid=False)

    assert _view(client, token).json()["payment"]["due"] == {
        "amount": 825, "source": "computed", "lines": [{"label": "Cuota 1 del plan Beca Fundador", "amount": 825}]}


def test_the_computed_due_speaks_portuguese_on_request(client, unpaid):
    due = _view(client, unpaid[1], PT).json()["payment"]["due"]

    assert [line["label"] for line in due["lines"]] == [
        "Parcela 1 do plano Sem bolsa", "Parcela 1 de disciplinas reprovadas"]


def test_the_payment_status_of_a_student_not_al_dia_is_unchanged(client, unpaid):
    student, token = unpaid
    report = xlsx([row(document=student.document_number, code="D-1", estado="PENDIENTE")])
    assert upload(client, report).status_code == 200

    payment = _view(client, token).json()["payment"]

    assert (payment["status"], payment["reasons"]) == ("no_al_dia", [f"Cuota 1 de {NEW_PLANTILLA} sin pagar"])
    assert payment["paid"]["totals"]["monto_pendiente"] == 150.0
