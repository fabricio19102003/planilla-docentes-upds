"""Audit of the tickets against the SAADS report, bulk completion and the SAADS plan of a ticket (saads-audit S2, S4-S6)."""
from __future__ import annotations

from io import BytesIO

import pytest
from openpyxl import load_workbook

from app.models.activity_log import ActivityLog
from app.models.student_portal import ReenrollmentRequest, ReenrollmentRequestEvent
from app.services import saads_audit
from tests.payments_support import NEW_PLANTILLA, row as cuota_row, upload as upload_payments, xlsx as payments_xlsx
from tests.test_reenrollment_api import (
    ADMIN, _assign, _window, frozen_today, world,  # noqa: F401  (fixtures)
)
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_saads_support import (
    SEMESTER_3, regular_registrations, report_for, send, set_letters, upload_report,
)

# These tests start from a request Finance has in order: the plantillas are not what they check.
pytestmark = pytest.mark.usefixtures("finance_in_order")

AUDIT = f"{ADMIN}/windows/{{}}/saads-audit"
GOOD_HISTORY = [("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026), ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026)]


def _clone(db_session, document):
    return _load(db_session, document, GOOD_HISTORY)


def _by_document(body):
    return {item["document_number"]: item for item in body["items"]}


def _without(client, window_id):
    return client.get(f"{AUDIT.format(window_id)}/without-ticket").json()["items"]


def _audit(client, window_id, **params):
    response = client.get(AUDIT.format(window_id), params=params)
    assert response.status_code == 200, response.text
    return response.json()


@pytest.fixture
def scene(client, db_session, world):
    """A window with letters for N-01 (B) and the first-semester group (C) but none for M-01, and a SAADS report."""
    window = _window(client)
    groups = world["groups"]
    assert set_letters(client, window["id"], [
        {"group_id": groups["N-01"].id, "subject_code": None, "letter": "B"},
        {"group_id": groups["S1-M-01"].id, "subject_code": None, "letter": "C"},
    ]).status_code == 200
    tickets = {}
    for document in ("AUD-OK", "AUD-MISS", "AUD-WRONG", "AUD-EXTRA", "AUD-NONE", "AUD-DONE"):
        tickets[document] = send(client, _clone(db_session, document), groups["N-01"])
    tickets["GOOD-API"] = send(client, world["good"], groups["M-01"])
    tickets["FAIL-API"] = send(client, world["failing"], groups["N-01"])
    done = client.post(f"{ADMIN}/requests/{tickets['AUD-DONE']}/complete")
    assert done.status_code == 200, done.text
    registrations = (
        regular_registrations("AUD-OK", "Ok Uno", "B")
        + regular_registrations("AUD-MISS", "Falta Dos", "B", SEMESTER_3[:-1]) + [("MRF 0100", "D", "AUD-MISS", "Falta Dos")]
        + [(code, "A" if code == "FUN 0300" else "B", "AUD-WRONG", "Distinto Tres") for code in SEMESTER_3]
        + regular_registrations("AUD-EXTRA", "Demas Cuatro", "B") + [("MRF 0100", "D", "AUD-EXTRA", "Demas Cuatro")]
        + regular_registrations("GOOD-API", "Bueno Uno", "A")
        + regular_registrations("FAIL-API", "Malo Dos", "B")
        + regular_registrations("AUD-OUT", "Sin Ticket", "B", SEMESTER_3[:2])
    )
    assert upload_report(client, window["id"], report_for(registrations)).status_code == 200
    return {"window": window, "tickets": tickets, "groups": groups}


def test_every_ticket_gets_the_most_severe_result_with_all_its_issues(client, scene):
    body = _audit(client, scene["window"]["id"], page_size=100)

    items = _by_document(body)
    assert {d: i["result"] for d, i in items.items()} == {
        "AUD-OK": "coincide", "AUD-MISS": "faltan", "AUD-WRONG": "grupo_distinto", "AUD-EXTRA": "de_mas",
        "AUD-NONE": "faltan", "AUD-DONE": "realizada_sin_registro", "GOOD-API": "sin_letra",
        "FAIL-API": "sin_grupo",
    }
    assert items["AUD-OK"]["issues"] == []
    assert [(i["kind"], i["subject_code"], i["expected_letter"], i["found_letter"]) for i in items["AUD-MISS"]["issues"]] == [
        ("missing", "LIN 0330", "B", None), ("extra", "MRF 0100", None, "D"),
    ]
    assert items["AUD-MISS"]["issues"][0]["name"]
    assert [(i["kind"], i["subject_code"], i["expected_letter"], i["found_letter"]) for i in items["AUD-WRONG"]["issues"]] == [
        ("wrong_letter", "FUN 0300", "B", "A"),
    ]
    assert [(i["kind"], i["subject_code"], i["found_letter"]) for i in items["AUD-EXTRA"]["issues"]] == [
        ("extra", "MRF 0100", "D")]
    assert len(items["AUD-NONE"]["issues"]) == 7 and {i["kind"] for i in items["AUD-NONE"]["issues"]} == {"missing"}
    assert {i["kind"] for i in items["AUD-DONE"]["issues"]} == {"missing"}
    assert {i["kind"] for i in items["GOOD-API"]["issues"]} == {"no_letter"} and len(items["GOOD-API"]["issues"]) == 7
    # The unscheduled recursado subject has no group yet: Registro must assign it before it can be verified.
    assert [(i["kind"], i["subject_code"], i["expected_letter"]) for i in items["FAIL-API"]["issues"]] == [
        ("unscheduled", "LIN 0130", None)]
    first = items["AUD-OK"]
    assert (first["student"], first["semester"], first["group_code"], first["status"], first["request_id"]) == (
        "Est AUD-OK", 3, "N-01", "pendiente", scene["tickets"]["AUD-OK"])
    assert first["assignee"] is None
    assert [e["saads_code"] for e in first["expected"]] == [c.replace(" ", "-") for c in SEMESTER_3]
    assert {r["letter"] for r in first["registered"]} == {"B"}


def test_totals_the_report_and_the_students_without_a_ticket(client, scene):
    body = _audit(client, scene["window"]["id"])

    assert body["totals"] == {"coincide": 1, "faltan": 2, "grupo_distinto": 1, "de_mas": 1,
                              "realizada_sin_registro": 1, "sin_letra": 1, "sin_grupo": 1}
    assert body["total"] == 8
    report = body["report"]
    assert (report["file_name"], report["offerings"], report["students"]) == ("reporte.xlsx", 15, 7)
    assert body["without_ticket_total"] == 1
    assert _without(client, scene["window"]["id"]) == [{"document_number": "AUD-OUT", "name": "Sin Ticket",
                                                        "subjects": ["FUN-0300 B", "FUN-0310 B"]}]


def test_the_audit_filters_and_pages(client, db_session, scene):
    window_id = scene["window"]["id"]
    groups = scene["groups"]

    only = _audit(client, window_id, result="faltan")
    assert sorted(i["document_number"] for i in only["items"]) == ["AUD-MISS", "AUD-NONE"]
    assert only["total"] == 2
    assert only["totals"]["coincide"] == 1  # totals do not follow the result filter

    assert [i["document_number"] for i in _audit(client, window_id, group_id=groups["M-01"].id)["items"]] == ["GOOD-API"]
    assert len(_audit(client, window_id, semester=3)["items"]) == 8
    assert _audit(client, window_id, semester=1)["items"] == []
    assert len(_audit(client, window_id, assignee="none")["items"]) == 7
    # who completed AUD-DONE took it (enrollment-changes C22)
    assert [i["document_number"] for i in _audit(client, window_id, assignee="me")["items"]] == ["AUD-DONE"]
    assert client.get(AUDIT.format(window_id), params={"assignee": "x"}).status_code == 422
    assert client.get(AUDIT.format(window_id), params={"result": "nope"}).status_code == 422

    page = _audit(client, window_id, page=2, page_size=3)
    assert (len(page["items"]), page["total"]) == (3, 8)
    assert len(_audit(client, window_id, page=3, page_size=3)["items"]) == 2

    # Cancelled tickets leave the audit and their student shows up as registered without a ticket.
    db_session.get(ReenrollmentRequest, scene["tickets"]["AUD-OK"]).status = "anulada"
    db_session.flush()
    after = _audit(client, window_id)
    assert after["totals"]["coincide"] == 0 and after["total"] == 7
    assert "AUD-OK" in [w["document_number"] for w in _without(client, window_id)]


def test_the_audit_without_a_report_is_empty(client, world):
    window = _window(client)

    body = _audit(client, window["id"])

    assert body == {"report": None, "totals": {"coincide": 0, "faltan": 0, "grupo_distinto": 0, "de_mas": 0,
                                               "realizada_sin_registro": 0, "sin_letra": 0, "sin_grupo": 0},
                    "items": [], "total": 0, "without_ticket_total": 0}


def test_a_matching_unscheduled_recursado_follows_its_assigned_group(client, db_session, scene):
    window_id = scene["window"]["id"]
    request_id = scene["tickets"]["FAIL-API"]
    _assign(client, request_id, "LIN 0130", scene["groups"]["S1-M-01"])
    registrations = (
        regular_registrations("AUD-OK", "Ok Uno", "B") + regular_registrations("FAIL-API", "Malo Dos", "B")
        + [("LIN 0130", "C", "FAIL-API", "Malo Dos")]
    )
    assert upload_report(client, window_id, report_for(registrations), "nuevo.xlsx").json()["replaced"] is True

    items = _by_document(_audit(client, window_id, page_size=100))

    assert items["FAIL-API"]["result"] == "coincide"
    plan = items["FAIL-API"]["expected"][-1]
    assert (plan["subject_code"], plan["kind"], plan["group_code"], plan["letter"]) == ("LIN 0130", "recursado", "M-01", "C")
    assert items["AUD-MISS"]["result"] == "faltan"  # absent from the new report: no registrations at all


def test_equivalent_saads_codes_match_the_curriculum(client, db_session, world):
    window = _window(client)
    groups = world["groups"]
    assert set_letters(client, window["id"], [
        {"group_id": groups["N-01"].id, "subject_code": None, "letter": "B"},
        {"group_id": groups["S1-M-01"].id, "subject_code": None, "letter": "C"},
    ]).status_code == 200
    student = _load(db_session, "AUD-EQ", GOOD_HISTORY + [("Salud Pública Comunidad I SPC-0100", "Reprobado", 40, I_2026)])
    request_id = send(client, student, groups["N-01"])
    _assign(client, request_id, "SCP 0100", groups["S1-M-01"])
    # SAADS still calls the curriculum's SCP 0100 «SPC-0100».
    registrations = regular_registrations("AUD-EQ", "Eq", "B") + [("SPC 0100", "C", "AUD-EQ", "Eq")]
    assert upload_report(client, window["id"], report_for(registrations)).status_code == 200

    item = _audit(client, window["id"])["items"][0]

    assert (item["result"], item["issues"]) == ("coincide", [])
    assert "SCP 0100" in [r["subject_code"] for r in item["registered"]]


# ── Bulk completion (S6) ─────────────────────────────────────────────────────

def _complete(client, window_id, ids):
    response = client.post(f"{AUDIT.format(window_id)}/complete", json={"request_ids": ids})
    assert response.status_code == 200, response.text
    return response.json()


def test_bulk_completion_marks_only_matching_tickets_through_the_normal_path(client, db_session, scene):
    window_id, tickets = scene["window"]["id"], scene["tickets"]

    body = _complete(client, window_id, [tickets["AUD-OK"], tickets["AUD-MISS"], tickets["AUD-DONE"], 999999])

    assert body["completed"] == [tickets["AUD-OK"]]
    refused = {r["request_id"]: r["reason"] for r in body["refused"]}
    assert refused == {
        tickets["AUD-MISS"]: "La auditoría de SAADS no coincide con el ticket: no se completó",
        tickets["AUD-DONE"]: "La solicitud ya está en ese estado",
        999999: "La solicitud no pertenece a esta ventana",
    }
    ok = db_session.get(ReenrollmentRequest, tickets["AUD-OK"])
    assert ok.status == "realizada" and ok.handled_by is not None
    events = db_session.query(ReenrollmentRequestEvent).filter_by(request_id=ok.id, kind="completed").all()
    assert len(events) == 1
    logs = db_session.query(ActivityLog).filter_by(action="bulk_complete_reenrollment").all()
    assert [(log.category, log.details["request_id"]) for log in logs] == [("reenrollment", ok.id)]
    assert _audit(client, window_id)["totals"]["coincide"] == 1  # a realizada ticket with its registrations still matches
    again = _complete(client, window_id, [tickets["AUD-OK"]])
    assert again["completed"] == [] and again["refused"][0]["reason"] == "La solicitud ya está en ese estado"


def test_bulk_completion_reports_the_guard_that_refuses_a_matching_ticket(client, db_session, scene):
    window_id, tickets = scene["window"]["id"], scene["tickets"]
    overdue = payments_xlsx([cuota_row(plantilla=NEW_PLANTILLA, document="AUD-OK", code="OVD-1", estado="VENCIDO",
                                       cuota="Cuota 2", anio="2026", periodo="1")])
    assert upload_payments(client, overdue).status_code == 200

    body = _complete(client, window_id, [tickets["AUD-OK"]])

    assert body["completed"] == []
    assert body["refused"][0]["request_id"] == tickets["AUD-OK"]
    assert body["refused"][0]["reason"].startswith("No se puede completar: ")
    assert db_session.get(ReenrollmentRequest, tickets["AUD-OK"]).status == "pendiente"
    assert db_session.query(ActivityLog).filter_by(action="bulk_complete_reenrollment").count() == 0


def test_bulk_completion_includes_observed_tickets(client, scene):
    window_id, tickets = scene["window"]["id"], scene["tickets"]
    observed = client.post(f"{ADMIN}/requests/{tickets['AUD-OK']}/observe",
                           json={"reason": "otro", "message": "Revisar algo del ticket."})
    assert observed.status_code == 200

    assert _complete(client, window_id, [tickets["AUD-OK"]])["completed"] == [tickets["AUD-OK"]]


def test_bulk_completion_needs_an_imported_report(client, world):
    window = _window(client)

    response = client.post(f"{AUDIT.format(window['id'])}/complete", json={"request_ids": [1]})

    assert (response.status_code, response.json()["detail"]) == (409, "Importa el reporte de SAADS antes de completar en lote")


# ── The SAADS plan of a ticket and the Excel files (S2, S5) ──────────────────

def test_the_ticket_lists_every_subject_with_its_saads_code_and_letter(client, scene):
    detail = client.get(f"{ADMIN}/requests/{scene['tickets']['FAIL-API']}").json()

    plan = detail["saads_plan"]
    assert [(p["subject_code"], p["saads_code"], p["kind"], p["group_code"], p["letter"]) for p in plan] == [
        (code, code.replace(" ", "-"), "regular", "N-01", "B") for code in SEMESTER_3
    ] + [("LIN 0130", "LIN-0130", "recursado", None, None)]
    assert plan[0]["name"]
    unlettered = client.get(f"{ADMIN}/requests/{scene['tickets']['GOOD-API']}").json()["saads_plan"]
    assert {p["letter"] for p in unlettered} == {None} and unlettered[0]["group_code"] == "M-01"


def test_the_audit_export_has_the_results_and_the_students_without_a_ticket(client, db_session, scene):
    response = client.get(f"{AUDIT.format(scene['window']['id'])}/export.xlsx", params={"result": "faltan"})

    assert response.status_code == 200
    workbook = load_workbook(BytesIO(response.content))
    audit, extra = workbook.worksheets
    rows = list(audit.iter_rows(values_only=True))
    assert list(rows[0]) == ["CI", "Nombre", "Semestre", "Grupo", "Estado", "Responsable", "Resultado", "Detalle",
                             "Cambio pendiente"]
    assert sorted(r[0] for r in rows[1:]) == ["AUD-MISS", "AUD-NONE"]
    miss = next(r for r in rows[1:] if r[0] == "AUD-MISS")
    assert miss[6] == "Faltan materias" and "Falta LIN-0330 (B)" in miss[7] and "De más MRF-0100 (D)" in miss[7]
    extra_rows = list(extra.iter_rows(values_only=True))
    assert list(extra_rows[0]) == ["CI", "Nombre", "Materias en SAADS"]
    assert extra_rows[1] == ("AUD-OUT", "Sin Ticket", "FUN-0300 B; FUN-0310 B")
    assert db_session.query(ActivityLog).filter_by(action="export_saads_audit").count() == 1


def test_the_audit_runs_in_few_queries_for_many_tickets(client, db_session, scene):
    from sqlalchemy import event

    window = db_session.get(ReenrollmentRequest, scene["tickets"]["AUD-OK"]).window
    statements = []
    engine = db_session.get_bind()
    listener = lambda conn, cursor, statement, *a: statements.append(statement)  # noqa: E731
    event.listen(engine, "before_cursor_execute", listener)
    try:
        audit = saads_audit.run(db_session, window)
    finally:
        event.remove(engine, "before_cursor_execute", listener)

    assert len(audit.rows) == 8
    assert len(statements) <= 12


@pytest.mark.parametrize("method,path", [
    ("get", "/windows/1/saads-audit"), ("get", "/windows/1/saads-audit/export.xlsx"),
    ("post", "/windows/1/saads-audit/complete"),
])
def test_the_audit_is_admin_only(client, db_session, world, method, path):
    from app.models.user import User
    from app.services.auth_service import auth_service
    
    authorization = client.headers.pop("Authorization")
    try:
        assert getattr(client, method)(f"{ADMIN}{path}").status_code == 401
        docente = User(ci="SAADS-AUDIT-DOCENTE", full_name="Docente", role="docente", is_active=True,
                       password_hash=auth_service.hash_password("testpass123"))
        db_session.add(docente)
        db_session.flush()
        client.headers["Authorization"] = "Bearer " + auth_service.create_access_token(
            {"sub": str(docente.id), "role": "docente"})
        assert getattr(client, method)(f"{ADMIN}{path}").status_code == 403
    finally:
        client.headers["Authorization"] = authorization


def test_a_ticket_without_expected_subjects_never_matches(client, db_session, scene):
    # Nothing to compare is not a match: bulk completion must not offer it.
    request = db_session.get(ReenrollmentRequest, scene["tickets"]["AUD-OK"])
    request.snapshot = {**(request.snapshot or {}), "regular": []}
    for item in list(request.items):
        db_session.delete(item)
    db_session.flush()
    db_session.expire_all()

    row = next(r for r in saads_audit.run(db_session, request.window).rows if r.request.id == request.id)

    assert row.result != "coincide"


@pytest.mark.parametrize("text", ["=HYPERLINK(\"http://x\",\"a\")", "+1", "-2", "@cmd"])
def test_spreadsheet_text_never_starts_a_formula(text):
    assert saads_audit.spreadsheet_text(text) == "'" + text
    assert saads_audit.spreadsheet_text("Juan") == "Juan"


def test_a_recursado_without_an_assigned_group_is_reported_as_such_not_as_a_missing_letter(client, db_session, scene):
    from app.models.student_portal import ReenrollmentRequestItem
    request = db_session.get(ReenrollmentRequest, scene["tickets"]["AUD-OK"])
    db_session.add(ReenrollmentRequestItem(request_id=request.id, kind="recursado", subject_code="LIN 0130",
                                           subject_name="Inglés Técnico I", semester=1, group_id=None))
    db_session.flush()
    db_session.expire_all()

    row = next(r for r in saads_audit.run(db_session, request.window).rows if r.request.id == request.id)

    assert row.result == "sin_grupo"
    assert [(i["kind"], i["subject_code"]) for i in row.issues] == [("unscheduled", "LIN 0130")]


def test_the_same_letter_in_different_semesters_is_told_apart_by_the_subject(client, db_session, world):
    # SAADS reuses letters across semesters: «A» is a first-semester group in Anatomía I and a third-semester group in
    # another subject. A letter only means something together with its subject code.
    window = _window(client)
    groups = world["groups"]
    assert set_letters(client, window["id"], [
        {"group_id": groups["N-01"].id, "subject_code": None, "letter": "A"},
        {"group_id": groups["S1-M-01"].id, "subject_code": None, "letter": "A"},
    ]).status_code == 200
    send(client, _clone(db_session, "SAME-OK"), groups["N-01"])
    send(client, _clone(db_session, "SAME-EXTRA"), groups["N-01"])
    registrations = (
        regular_registrations("SAME-OK", "Ok", "A")
        + regular_registrations("SAME-EXTRA", "Extra", "A") + [("MRF 0100", "A", "SAME-EXTRA", "Extra")]
    )
    assert upload_report(client, window["id"], report_for(registrations)).status_code == 200

    items = _by_document(_audit(client, window["id"], page_size=100))

    assert (items["SAME-OK"]["result"], items["SAME-OK"]["issues"]) == ("coincide", [])
    # The first-semester «A» of Anatomía I is not the student's «A»: it is a subject of more, not a match.
    assert items["SAME-EXTRA"]["result"] == "de_mas"
    assert [(i["kind"], i["subject_code"], i["found_letter"]) for i in items["SAME-EXTRA"]["issues"]] == [
        ("extra", "MRF 0100", "A")]
