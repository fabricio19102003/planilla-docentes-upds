"""The SAADS audit under today's re-enrollment rules (enrollment-changes C25 with C8, C18 and the payment flow)."""
from __future__ import annotations

from datetime import datetime
from io import BytesIO

import pytest
from openpyxl import load_workbook
from sqlalchemy import event

from app.models.financial_tickets import FinancialTicket
from app.models.migration_documents import StudentMigrationSubmission
from app.models.saads import SaadsReportImport, SaadsReportRegistration
from app.models.student_portal import ReenrollmentRequest
from app.services import reenrollment, reenrollment_progress, saads_audit, saads_report
from tests.reenrollment_change_support import (  # noqa: F401  (fixtures)
    REASON, REGULAR, SIN, created, today, world,
)
from tests.test_reenrollment_api import ADMIN
from tests.test_saads_support import regular_registrations, report_for, report_xlsx, offering, set_letters

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@pytest.fixture
def lettered(world):
    world.open_dates()
    groups = world.groups
    assert set_letters(world.client, world.window["id"], [
        {"group_id": groups[key].id, "subject_code": None, "letter": letter}
        for key, letter in (("a", "A"), ("b", "B"), ("r1", "C"), ("r2", "D"))
    ]).status_code == 200
    return world


def _url(world, path=""):
    return f"{ADMIN}/windows/{world.window['id']}/saads-audit{path}"


def _document(world, who):
    return world.students[who].document_number


def _import(world, registrations):
    response = world.client.post(f"{ADMIN}/windows/{world.window['id']}/saads-report",
                                 files={"file": ("r.xlsx", report_for(registrations), XLSX)})
    assert response.status_code == 200, response.text
    return response.json()


def _audit(world, **params):
    response = world.client.get(_url(world), params={"page_size": 100, **params})
    assert response.status_code == 200, response.text
    return response.json()


def _item(world, who):
    return next(i for i in _audit(world)["items"] if i["document_number"] == _document(world, who))


def _regular(world, who, letter, codes=None):
    return regular_registrations(_document(world, who), who, letter, codes or REGULAR)


def _complete(world, ids):
    response = world.client.post(_url(world, "/complete"), json={"request_ids": ids})
    assert response.status_code == 200, response.text
    body = response.json()
    return body["completed"], {r["request_id"]: r["reason"] for r in body["refused"]}


def _sent(world, who="good", **kwargs):
    return world.completed(who, complete=False, **kwargs)


def _without_ticket(world, **params):
    response = world.client.get(_url(world, "/without-ticket"), params=params)
    assert response.status_code == 200, response.text
    return response.json()


# ── Waiting for payment and annulled are not audited ─────────────────────────

def test_waiting_and_annulled_requests_are_out_of_the_audit(lettered):
    world = lettered
    waiting = _sent(world, "good")
    annulled = _sent(world, "third")
    unpaid = world.request(waiting)
    unpaid.status, unpaid.term_paused, unpaid.term_ends_on = "por_pagar", "ticket", None
    world.db.flush()
    assert world.client.post(f"{ADMIN}/requests/{annulled}/annul", json={"reason": "Pidió anular"}).status_code == 200
    _import(world, _regular(world, "good", "A") + _regular(world, "third", "A"))

    body = _audit(world)

    assert (body["items"], body["total"], sum(body["totals"].values())) == ([], 0, 0)
    assert body["without_ticket_total"] == 2
    completed, refused = _complete(world, [waiting, annulled])
    assert completed == []
    assert refused == {waiting: reenrollment.AWAITING_PAYMENT, annulled: reenrollment.ANNULLED_BY_REGISTRO}
    for request_id in (waiting, annulled):
        assert world.request_detail(request_id)["saads_plan"] is None


# ── What completed changes leave is what is expected (C8) ────────────────────

def test_after_a_completed_group_change_the_new_group_letters_are_expected(lettered):
    world = lettered
    request_id = world.completed()
    change = created(world.ask(group="b"))
    _import(world, _regular(world, "good", "A"))
    assert _item(world, "good")["result"] == "coincide"

    assert world.complete(change["id"]).status_code == 200

    item = _item(world, "good")
    assert (item["request_id"], item["result"], item["group_code"]) == (request_id, "grupo_distinto", "M-02")
    assert {(i["expected_letter"], i["found_letter"]) for i in item["issues"]} == {("B", "A")}
    _import(world, _regular(world, "good", "B"))
    assert _item(world, "good")["result"] == "coincide"


def test_a_completed_withdrawal_leaves_the_subject_out_of_what_is_expected(lettered):
    world = lettered
    world.completed("failing", plantilla=SIN, monto=1650)
    retakes = [("LIN 0130", "C", _document(world, "failing"), "f"), ("MRF 0100", "C", _document(world, "failing"), "f")]
    _import(world, _regular(world, "failing", "A") + retakes)
    assert _item(world, "failing")["result"] == "coincide"
    change = created(world.withdraw(codes=("LIN 0130",)))

    assert world.complete(change["id"]).status_code == 200

    item = _item(world, "failing")
    assert item["result"] == "de_mas"
    assert [(i["kind"], i["subject_code"]) for i in item["issues"]] == [("extra", "LIN 0130")]
    _import(world, _regular(world, "failing", "A") + retakes[1:])
    assert _item(world, "failing")["result"] == "coincide"


def test_a_pending_change_is_shown_beside_the_difference(lettered):
    world = lettered
    world.completed()
    change = created(world.ask(group="b"))
    _import(world, _regular(world, "good", "B"))  # Registro already moved the student in SAADS

    item = _item(world, "good")

    assert item["result"] == "grupo_distinto"
    pending = item["pending_change"]
    assert (pending["id"], pending["kind"]) == (change["id"], "cambio_grupo")
    assert (pending["before"]["main_group"]["code"], pending["after"]["main_group"]["code"]) == ("M-01", "M-02")
    sheet = load_workbook(BytesIO(world.client.get(_url(world, "/export.xlsx")).content)).worksheets[0]
    header, row = list(sheet.iter_rows(values_only=True))[:2]
    assert header[-1] == "Cambio pendiente" and row[-1] == "Cambio de grupo pendiente"
    assert world.reject(change["id"]).status_code == 200
    assert _item(world, "good")["pending_change"] is None


def test_the_sheet_of_a_change_says_what_to_type_in_saads(lettered):
    world = lettered
    world.completed()
    change = created(world.ask(group="b"))

    steps = world.client.get(f"{ADMIN}/changes/{change['id']}/saads-steps").json()

    assert [(s["subject_code"], s["saads_code"], s["before"], s["after"]) for s in steps] == [
        (code, code.replace(" ", "-"), {"group_code": "M-01", "letter": "A"}, {"group_code": "M-02", "letter": "B"})
        for code in REGULAR
    ]
    assert all(s["name"] for s in steps)


def test_the_saads_steps_of_a_retake_change_and_of_a_withdrawal(lettered):
    world = lettered
    request_id = world.completed("failing", plantilla=SIN, monto=1650)
    item = next(i for i in world.request_detail(request_id)["items"] if i["subject_code"] == "LIN 0130")
    moved = created(world.ask("failing", group="r2", item=item["id"]))

    steps = world.client.get(f"{ADMIN}/changes/{moved['id']}/saads-steps").json()

    assert [(s["subject_code"], s["before"], s["after"]) for s in steps] == [
        ("LIN 0130", {"group_code": "M-01", "letter": "C"}, {"group_code": "M-02", "letter": "D"})]
    assert world.reject(moved["id"]).status_code == 200
    assert world.client.get(f"{ADMIN}/changes/{moved['id']}/saads-steps").json() == []  # nothing left to type

    withdrawal = created(world.withdraw(codes=("FUN 0300", "LIN 0130")))
    steps = world.client.get(f"{ADMIN}/changes/{withdrawal['id']}/saads-steps").json()

    assert [(s["subject_code"], s["before"], s["after"]) for s in steps] == [
        ("FUN 0300", {"group_code": "M-01", "letter": "A"}, None),
        ("LIN 0130", {"group_code": "M-01", "letter": "C"}, None),
    ]
    assert world.client.get(f"{ADMIN}/changes/999999/saads-steps").status_code == 404


# ── Bulk completion passes every guard of completing one by one ──────────────

def _ticket(world, request_id):
    world.db.add(FinancialTicket(
        student_id=world.request(request_id).student_id, kind="plan_distinto", reenrollment_request_id=request_id,
        expected=[], assigned=[], status="abierto", opened_at=datetime.utcnow(), updated_at=datetime.utcnow()))
    world.db.flush()


def test_every_refusal_of_the_bulk_completion_is_the_one_of_completing_one_by_one(lettered):
    world = lettered
    no_cedula, ticketed, foreign = _sent(world, "good"), _sent(world, "third"), _sent(world, "failing", plantilla=SIN,
                                                                                     monto=1650)
    world.db.query(StudentMigrationSubmission).filter_by(student_id=world.students["good"].id).delete()
    _ticket(world, ticketed)
    world.students["failing"].is_foreign = True
    world.db.flush()
    retakes = [(code, "C", _document(world, "failing"), "f") for code in ("LIN 0130", "MRF 0100")]
    _import(world, _regular(world, "good", "A") + _regular(world, "third", "A") + _regular(world, "failing", "A")
            + retakes)
    assert _audit(world)["totals"]["coincide"] == 3
    one_by_one = {request_id: world.client.post(f"{ADMIN}/requests/{request_id}/complete").json()["detail"]
                  for request_id in (no_cedula, ticketed, foreign)}

    completed, refused = _complete(world, [no_cedula, ticketed, foreign])

    assert completed == []
    assert refused == one_by_one
    assert refused[no_cedula] == reenrollment.CEDULA_PENDING
    assert refused[ticketed] == reenrollment.OPEN_FINANCIAL_TICKET
    assert "migratorio" in refused[foreign].lower()


def test_who_completes_in_bulk_takes_the_ticket(lettered):
    world = lettered
    request_id = _sent(world, "good")
    _import(world, _regular(world, "good", "A"))
    assert world.request_detail(request_id)["assignee"] is None

    completed, refused = _complete(world, [request_id])

    assert (completed, refused) == ([request_id], {})
    detail = world.request_detail(request_id)
    assert detail["status"] == "realizada"
    assert detail["assignee"] is not None


def test_a_completed_request_with_an_open_change_is_refused_for_the_change(lettered):
    world = lettered
    request_id = world.completed()
    created(world.ask(group="b"))
    _import(world, _regular(world, "good", "A"))

    completed, refused = _complete(world, [request_id])

    assert (completed, refused) == ([], {request_id: reenrollment.RESOLVE_CHANGE_FIRST})


def test_a_ticket_that_stopped_matching_before_its_lock_is_not_completed(lettered, monkeypatch):
    world = lettered
    request_id = _sent(world)
    _import(world, _regular(world, "good", "A"))
    real, other = reenrollment_progress.lock_request, world.groups["b"].id

    def moved_meanwhile(db, found_id):
        db.query(ReenrollmentRequest).filter_by(id=found_id).update(
            {"main_group_id": other}, synchronize_session=False)
        return real(db, found_id)

    monkeypatch.setattr(reenrollment_progress, "lock_request", moved_meanwhile)

    completed, refused = _complete(world, [request_id])

    assert (completed, refused) == ([], {request_id: saads_audit.NOT_MATCHING})
    assert world.request(request_id).status == "pendiente"


def test_the_bulk_completion_takes_one_page_at_most(lettered):
    response = lettered.client.post(_url(lettered, "/complete"), json={"request_ids": list(range(1, 102))})

    assert response.status_code == 422


# ── The list ─────────────────────────────────────────────────────────────────

def test_the_result_filter_accepts_every_result(lettered):
    world = lettered
    _sent(world)
    _import(world, _regular(world, "good", "A"))

    for result in saads_audit.RESULTS:
        assert _audit(world, result=result)["total"] == (1 if result == "coincide" else 0)


def test_a_regular_subject_without_a_code_is_never_taken_as_matching(lettered):
    world = lettered
    request_id = _sent(world)
    request = world.request(request_id)
    request.snapshot = {**request.snapshot,
                        "regular": [*request.snapshot["regular"], {"code": None, "name": "Electiva I"}]}
    world.db.flush()
    _import(world, _regular(world, "good", "A"))

    item = _item(world, "good")

    assert item["result"] == "sin_letra"
    assert [(i["kind"], i["name"]) for i in item["issues"]] == [("no_subject", "Electiva I")]


def test_without_ticket_is_searched_and_paged_on_the_server(lettered):
    world = lettered
    _import(world, [("FUN 0300", "A", f"OUT-{n:03}", name) for n, name in
                    enumerate(["Zoe Ríos", "Ana Pérez", "Luis Soto"], start=1)])

    first = _without_ticket(world, page_size=2)
    assert ([r["name"] for r in first["items"]], first["total"]) == (["Ana Pérez", "Luis Soto"], 3)
    assert [r["name"] for r in _without_ticket(world, page=2, page_size=2)["items"]] == ["Zoe Ríos"]
    assert [r["name"] for r in _without_ticket(world, search="perez")["items"]] == ["Ana Pérez"]
    assert [r["name"] for r in _without_ticket(world, search="out001")["items"]] == ["Zoe Ríos"]
    assert _without_ticket(world, search="nadie") == {"items": [], "total": 0, "page": 1, "page_size": 25}
    assert world.client.get(_url(world, "/without-ticket"), params={"page_size": 101}).status_code == 422


def test_the_audit_list_runs_the_same_queries_whatever_the_page(lettered):
    world = lettered

    def queries(page_size):
        statements = []
        engine = world.db.get_bind()
        listener = lambda conn, cursor, statement, *a: statements.append(statement)  # noqa: E731
        world.db.expire_all()
        event.listen(engine, "before_cursor_execute", listener)
        try:
            _audit(world, page_size=page_size)
        finally:
            event.remove(engine, "before_cursor_execute", listener)
        return len([s for s in statements if "SAVEPOINT" not in s])  # the test harness's own

    _sent(world, "good")
    _import(world, _regular(world, "good", "A"))
    one_ticket = queries(1)
    _sent(world, "third")
    _sent(world, "failing", plantilla=SIN, monto=1650)

    assert (queries(1), queries(100)) == (one_ticket, one_ticket)
    assert one_ticket <= 12


# ── Preview before replacing the report ──────────────────────────────────────

def _preview(world, content):
    return world.client.post(f"{ADMIN}/windows/{world.window['id']}/saads-report/preview",
                             files={"file": ("nuevo.xlsx", content, XLSX)})


def test_the_preview_reads_the_report_and_stores_nothing(lettered):
    world = lettered
    first = report_for(_regular(world, "good", "A") + [("FUN 0300", "A", "NADIE-1", "n")])

    body = _preview(world, first).json()

    assert body == {"period": "I/2027", "offerings": 7, "subjects": 7, "students": 2, "registrations": 8,
                    "unknown_documents": ["NADIE-1"], "current": None}
    assert world.db.query(SaadsReportImport).count() == world.db.query(SaadsReportRegistration).count() == 0

    _import(world, _regular(world, "good", "A"))
    again = _preview(world, first).json()
    assert (again["current"]["file_name"], again["current"]["students"]) == ("r.xlsx", 1)
    assert world.db.query(SaadsReportImport).count() == 1


@pytest.mark.parametrize("content,message", [
    (lambda: b"not a workbook", saads_report.ERR_UNREADABLE),
    (lambda: report_xlsx([offering("1", "FUN-0300", "A", [("1", "a")], period="2 / 1 / 2026")]),
     "El reporte es de II/2026 y la ventana es I/2027"),
], ids=["unreadable", "other-period"])
def test_the_preview_refuses_what_the_import_refuses(lettered, content, message):
    response = _preview(lettered, content())

    assert (response.status_code, response.json()["detail"]) == (422, message)


def test_the_preview_is_admin_only(lettered):
    lettered.client.headers.pop("Authorization")

    assert _preview(lettered, b"x").status_code == 401
    assert lettered.client.get(_url(lettered, "/without-ticket")).status_code == 401
    assert lettered.client.get(f"{ADMIN}/changes/1/saads-steps").status_code == 401


def test_a_letters_file_with_too_many_rows_is_refused(lettered):
    from openpyxl import Workbook
    from app.services import saads_letters

    book = Workbook()
    sheet = book.active
    sheet.append(saads_letters.HEADERS)
    sheet.cell(row=saads_letters.MAX_ROWS + 2, column=1, value="3")
    buffer = BytesIO()
    book.save(buffer)

    response = lettered.client.post(f"{ADMIN}/windows/{lettered.window['id']}/saads-letters/import",
                                    files={"file": ("l.xlsx", buffer.getvalue(), XLSX)})

    assert response.status_code == 422
    assert response.json()["errors"] == [f"El archivo tiene demasiadas filas (máximo {saads_letters.MAX_ROWS})"]
