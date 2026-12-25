"""Prerequisites (correlatividades) per curriculum plan: the import and the rule in re-enrollment (reenrollment-launch-readiness S10)."""
from __future__ import annotations

import csv
import hashlib
import io

import pytest
from openpyxl import Workbook

from app.models.academic_management import AcademicSubject
from app.models.academic_records import CurriculumPlan, CurriculumPrerequisite
from app.models.activity_log import ActivityLog
from app.models.student_portal import ReenrollmentRequest
from app.services import payment_concepts, reenrollment_plans
from app.services import reenrollment
from app.services import reenrollment_eligibility as eligibility
from tests.test_reenrollment_api import PORTAL, TODAY, _group, _ready, _student_token, _window
from tests.test_reenrollment_eligibility import I_2026, _codes, _load
from tests.test_student_accounts import _as

# These tests start from a request Finance has in order: the plantillas are not what they check.
pytestmark = pytest.mark.usefixtures("finance_in_order")


def _evaluate(db, student, *args):
    """The eligibility with the amounts of the default prices, as the student sees it."""
    return reenrollment_plans.with_prices(eligibility.evaluate(db, student, *args), payment_concepts.defaults())

BASE = "/api/admin/academic-records/curricula"
HEADER = ("Materia", "Requisito")


@pytest.fixture(autouse=True)
def frozen_today(monkeypatch):
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: TODAY)


@pytest.fixture
def world(client, db_session):
    good = _load(db_session, "PRE-GOOD", [
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
        ("Salud Pública Comunidad I SPC-0100", "Aprobado", 75, I_2026),
        ("Caso Básico Clínico Integrador II CBC-0200", "Retirado", 0, I_2026),
    ])
    failing = _load(db_session, "PRE-FAIL", [
        ("Inglés Técnico I LIN-0130", "Reprobado", 40, I_2026),
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    db_session.add(AcademicSubject(code="OUT 0001", name="Fuera del plan"))
    main = _group(db_session, 3, "M-01", capacity=30)
    recursado = _group(db_session, 1, "M-01", capacity=30)
    _ready(db_session, main, recursado)
    plan = db_session.query(CurriculumPlan).one()
    return {"good": good, "failing": failing, "plan": plan, "main": main, "recursado": recursado}


def _csv(rows, header=HEADER, delimiter=",") -> bytes:
    buffer = io.StringIO()
    csv.writer(buffer, delimiter=delimiter).writerows([header, *rows])
    return ("\ufeff" + buffer.getvalue()).encode("utf-8")


def _xlsx(rows, header=HEADER) -> bytes:
    workbook = Workbook()
    for row in [header, *rows]:
        workbook.active.append(list(row))
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def _preview(client, plan, content, name="correlatividades.csv"):
    return client.post(f"{BASE}/{plan.id}/prerequisites/preview", files={"file": (name, content)})


def _apply(client, plan, content, name="correlatividades.csv", sha=None):
    return client.post(f"{BASE}/{plan.id}/prerequisites/apply", files={"file": (name, content)},
                       data={"expected_sha256": sha or hashlib.sha256(content).hexdigest()})


def _listed(client, plan):
    body = client.get(f"{BASE}/{plan.id}/prerequisites").json()
    return body["count"], [(i["subject_code"], i["required_code"]) for i in body["items"]]


# ── The import ───────────────────────────────────────────────────────────────

def test_a_plan_without_prerequisites_lists_none(client, world):
    response = client.get(f"{BASE}/{world['plan'].id}/prerequisites")

    assert (response.status_code, response.json()) == (200, {"plan_id": world["plan"].id, "count": 0, "items": []})


def test_preview_reports_every_kind_of_error_with_its_row_and_writes_nothing(client, db_session, world):
    content = _csv([
        ("FUN 0300", "MRF 0200"),   # 2 valid
        ("XXX 9999", "MRF 0200"),   # 3 unknown subject
        ("FUN 0310", "XXX 9999"),   # 4 unknown requirement
        ("CIR 0300", "CIR 0300"),   # 5 itself
        ("OUT 0001", "MRF 0100"),   # 6 subject outside the plan
        ("SCP 0300", "OUT 0001"),   # 7 requirement outside the plan
        ("fun 0300", " MRF 0200 "),  # 8 repeats row 2 (codes are trimmed and uppercased)
        ("", "MRF 0100"),           # 9 no subject
        ("INF 0310", ""),           # 10 no requirement
        ("", ""),                   # blank rows are skipped
    ])

    response = _preview(client, world["plan"], content)

    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["rows"], body["valid_rows"], body["error_count"], body["current"]) == (9, 1, 8, 0)
    assert body["file_sha256"] == hashlib.sha256(content).hexdigest()
    assert [(e["row"], e["message"]) for e in body["errors"]] == [
        (3, "Fila 3: la materia XXX 9999 no existe"),
        (4, "Fila 4: el requisito XXX 9999 no existe"),
        (5, "Fila 5: CIR 0300 no puede ser requisito de sí misma"),
        (6, "Fila 6: la materia OUT 0001 no está en el plan 510-01"),
        (7, "Fila 7: el requisito OUT 0001 no está en el plan 510-01"),
        (8, "Fila 8: repite la fila 2"),
        (9, "Fila 9: falta la materia"),
        (10, "Fila 10: falta el requisito"),
    ]
    assert db_session.query(CurriculumPrerequisite).count() == 0


def test_a_valid_csv_xlsx_and_semicolon_file_preview_the_same(client, world):
    rows = [("FUN 0300", "MRF 0200"), ("FUN 0300", "FUN 0200"), ("CIR 0300", "MRF 0100")]

    previews = [
        _preview(client, world["plan"], _csv(rows)),
        _preview(client, world["plan"], _csv(rows, delimiter=";")),
        _preview(client, world["plan"], _xlsx(rows), "correlatividades.xlsx"),
    ]

    for response in previews:
        body = response.json()
        assert (response.status_code, body["rows"], body["valid_rows"], body["errors"]) == (200, 3, 3, [])


def test_extra_columns_are_ignored_and_a_missing_column_refuses_the_file(client, db_session, world):
    wide = _csv([("x", "FUN 0300", "MRF 0200")], header=("Nota", "Materia", "Requisito"))
    assert _preview(client, world["plan"], wide).json()["valid_rows"] == 1

    for name in HEADER:
        header = tuple(h for h in HEADER if h != name)
        response = _preview(client, world["plan"], _csv([("FUN 0300",)], header=header))
        assert (response.status_code, response.json()["detail"]) == (422, f"Al archivo le falta la columna «{name}»")
        refused = _apply(client, world["plan"], _csv([("FUN 0300",)], header=header))
        assert (refused.status_code, refused.json()["detail"]) == (422, f"Al archivo le falta la columna «{name}»")
    assert db_session.query(CurriculumPrerequisite).count() == 0


def test_an_unreadable_empty_or_unknown_plan_upload_is_refused(client, world):
    broken = _preview(client, world["plan"], b"PK\x03\x04 not really a workbook", "x.xlsx")
    assert (broken.status_code, broken.json()["detail"]) == (422, "No se pudo leer el archivo; usa un CSV o un XLSX")
    empty = _preview(client, world["plan"], b"")
    assert (empty.status_code, empty.json()["detail"]) == (400, "El archivo está vacío")
    unknown = client.post(f"{BASE}/999999/prerequisites/preview", files={"file": ("a.csv", _csv([]))})
    assert (unknown.status_code, unknown.json()["detail"]) == (404, "Plan de estudio no encontrado")


def test_preview_lists_at_most_200_errors_but_counts_them_all(client, world):
    response = _preview(client, world["plan"], _csv([("XXX 9999", "MRF 0200")] * 250))

    body = response.json()
    assert (body["rows"], body["valid_rows"], body["error_count"], len(body["errors"])) == (250, 0, 250, 200)
    assert body["errors"][-1]["row"] == 201


def test_apply_loads_the_set_and_logs_it(client, db_session, world):
    content = _csv([("FUN 0300", "MRF 0200"), ("FUN 0300", "FUN 0200"), ("CIR 0300", "MRF 0100")])

    response = _apply(client, world["plan"], content)

    assert response.status_code == 200, response.text
    assert response.json() == {"file_sha256": hashlib.sha256(content).hexdigest(), "count": 3, "removed": 0}
    count, pairs = _listed(client, world["plan"])
    assert count == 3
    assert sorted(pairs) == [("CIR 0300", "MRF 0100"), ("FUN 0300", "FUN 0200"), ("FUN 0300", "MRF 0200")]
    log = db_session.query(ActivityLog).filter(ActivityLog.action == "apply_curriculum_prerequisites").one()
    assert (log.category, log.details["plan_id"], log.details["count"]) == ("academic_records", world["plan"].id, 3)
    assert _preview(client, world["plan"], content).json()["current"] == 3


def test_apply_replaces_the_whole_set_of_the_plan(client, world):
    _apply(client, world["plan"], _csv([("FUN 0300", "MRF 0200"), ("CIR 0300", "MRF 0100")]))

    response = _apply(client, world["plan"], _xlsx([("SCP 0300", "MRF 0100")]), "nueva.xlsx")

    assert (response.status_code, response.json()["count"], response.json()["removed"]) == (200, 1, 2)
    assert _listed(client, world["plan"]) == (1, [("SCP 0300", "MRF 0100")])


def test_a_refused_apply_leaves_the_previous_set_unchanged(client, db_session, world):
    _apply(client, world["plan"], _csv([("FUN 0300", "MRF 0200"), ("CIR 0300", "MRF 0100")]))
    before = _listed(client, world["plan"])
    bad = _csv([("SCP 0300", "MRF 0100"), ("XXX 9999", "MRF 0100")])

    refused = _apply(client, world["plan"], bad)
    stale = _apply(client, world["plan"], _csv([("SCP 0300", "MRF 0100")]), sha="0" * 64)

    assert (refused.status_code, refused.json()["detail"]) == (
        422, "El archivo tiene 1 fila(s) con errores; no se cargó nada")
    assert (stale.status_code, stale.json()["detail"]) == (
        409, "El archivo cambió desde la vista previa; vuelve a revisarlo")
    assert _listed(client, world["plan"]) == before
    assert db_session.query(ActivityLog).filter(ActivityLog.action == "apply_curriculum_prerequisites").count() == 1


def test_a_cycle_of_prerequisites_is_refused_naming_the_cycle_and_changes_nothing(client, world):
    _apply(client, world["plan"], _csv([("CIR 0300", "MRF 0100")]))
    before = _listed(client, world["plan"])
    direct = _csv([("FUN 0300", "MRF 0200"), ("MRF 0200", "FUN 0300")])
    longer = _csv([("FUN 0300", "MRF 0200"), ("MRF 0200", "FUN 0200"), ("FUN 0200", "FUN 0300")])

    preview_direct = _preview(client, world["plan"], direct).json()
    preview_longer = _preview(client, world["plan"], longer).json()
    refused = _apply(client, world["plan"], longer)

    assert (preview_direct["valid_rows"], preview_direct["errors"]) == (1, [
        {"row": 3, "message": "Fila 3: crea un ciclo de requisitos: MRF 0200 → FUN 0300 → MRF 0200"}])
    assert preview_longer["errors"] == [
        {"row": 4, "message": "Fila 4: crea un ciclo de requisitos: FUN 0200 → FUN 0300 → MRF 0200 → FUN 0200"}]
    assert (refused.status_code, refused.json()["detail"]) == (
        422, "El archivo tiene 1 fila(s) con errores; no se cargó nada")
    assert _listed(client, world["plan"]) == before


def test_a_file_with_only_the_header_is_refused_and_keeps_the_current_set(client, world):
    _apply(client, world["plan"], _csv([("FUN 0300", "MRF 0200"), ("CIR 0300", "MRF 0100")]))
    before = _listed(client, world["plan"])

    for content, name in ((_csv([]), "solo-encabezado.csv"), (_xlsx([]), "solo-encabezado.xlsx"),
                          (_csv([("", ""), ("", "")]), "filas-vacias.csv")):
        preview = _preview(client, world["plan"], content, name)
        applied = _apply(client, world["plan"], content, name)
        assert (preview.status_code, preview.json()["detail"]) == (422, "El archivo no tiene filas de prerrequisitos"), name
        assert (applied.status_code, applied.json()["detail"]) == (422, "El archivo no tiene filas de prerrequisitos"), name

    assert _listed(client, world["plan"]) == before


def test_the_prerequisite_endpoints_need_an_admin(client, world):
    token = _student_token(client, world["good"])
    plan_id = world["plan"].id

    assert client.get(f"{BASE}/{plan_id}/prerequisites", headers=_as(token)).status_code in (401, 403)
    assert client.post(f"{BASE}/{plan_id}/prerequisites/preview", headers=_as(token),
                       files={"file": ("a.csv", _csv([]))}).status_code in (401, 403)


# ── The rule in re-enrollment ────────────────────────────────────────────────

def _load_prerequisites(client, plan, rows):
    response = _apply(client, plan, _csv(rows))
    assert response.status_code == 200, response.text


def test_without_prerequisites_the_eligibility_is_what_it_always_was(client, db_session, world):
    result = _evaluate(db_session, world["good"])

    assert result["blocked"] == []
    assert _codes(result["regular"]) == ["FUN 0300", "FUN 0310", "CIR 0300", "SCP 0300", "INF 0310", "CBC 0300", "LIN 0330"]
    assert [p["code"] for p in result["pending"]] == ["CBC 0200"]
    failing = _evaluate(db_session, world["failing"])
    assert [(r["code"], r["semester"]) for r in failing["recursado"]] == [("LIN 0130", 1)]
    assert failing["blocked"] == []
    assert failing["recursado_fee"]["total"] == 1200


def test_prerequisites_that_are_all_approved_change_nothing(client, db_session, world):
    before = _evaluate(db_session, world["good"])
    # MRF 0200, FUN 0200 are approved; SPC 0100 (legacy code) counts as SCP 0100.
    _load_prerequisites(client, world["plan"], [("FUN 0300", "MRF 0200"), ("FUN 0300", "FUN 0200"),
                                                ("INF 0310", "SCP 0100")])

    assert _evaluate(db_session, world["good"]) == before


def test_a_regular_subject_with_missing_prerequisites_is_listed_as_blocked_not_offered(client, db_session, world):
    _load_prerequisites(client, world["plan"], [("CIR 0300", "MRF 0100"), ("SCP 0300", "LIN 0130"),
                                                ("SCP 0300", "MRF 0100"), ("FUN 0300", "MRF 0200")])

    result = _evaluate(db_session, world["good"])

    assert _codes(result["regular"]) == ["FUN 0300", "FUN 0310", "INF 0310", "CBC 0300", "LIN 0330"]
    assert result["blocked"] == [
        {"code": "CIR 0300", "name": "Introducción a la Cirugía I", "semester": 3, "missing": ["MRF 0100"]},
        {"code": "SCP 0300", "name": "Promoción de la Salud en el Ciclo de Vida I", "semester": 3,
         "missing": ["MRF 0100", "LIN 0130"]},
    ]


def test_recursado_and_pending_subjects_with_missing_prerequisites_are_blocked_too(client, db_session, world):
    _load_prerequisites(client, world["plan"], [("LIN 0130", "MRF 0110"), ("CBC 0200", "MRF 0100")])

    failing = _evaluate(db_session, world["failing"])
    good = _evaluate(db_session, world["good"])

    assert failing["recursado"] == []
    assert failing["recursado_fee"] == {"per_subject": 1200, "subjects": 0, "charged_subjects": 0, "total": 0}
    assert [(b["code"], b["missing"]) for b in failing["blocked"]] == [("LIN 0130", ["MRF 0110"])]
    assert good["pending"] == []
    assert [(b["code"], b["semester"], b["missing"]) for b in good["blocked"]] == [("CBC 0200", 2, ["MRF 0100"])]


def test_the_student_view_returns_the_blocked_list(client, world):
    _window(client)
    _load_prerequisites(client, world["plan"], [("CIR 0300", "MRF 0100")])
    token = _student_token(client, world["good"])

    body = client.get(f"{PORTAL}/reenrollment", headers=_as(token)).json()

    assert body["eligibility"]["blocked"] == [
        {"code": "CIR 0300", "name": "Introducción a la Cirugía I", "semester": 3, "missing": ["MRF 0100"]},
    ]
    assert "CIR 0300" not in _codes(body["eligibility"]["regular"])


def _submit(client, token, items):
    return client.post(f"{PORTAL}/reenrollment/request", headers=_as(token), json={
        "main_group_id": items["main"].id,
        "items": [{"subject_code": code, "group_id": group.id} for code, group in items["items"]],
    })


def test_a_blocked_subject_sent_by_an_old_client_never_becomes_an_item(client, db_session, world):
    # Registro schedules recursado subjects now; items in the submission are ignored and blocked subjects are left out.
    _window(client)
    _load_prerequisites(client, world["plan"], [("LIN 0130", "MRF 0110"), ("LIN 0130", "MRF 0100")])
    token = _student_token(client, world["failing"])

    response = _submit(client, token, {"main": world["main"], "items": [("LIN 0130", world["recursado"])]})

    assert response.status_code == 200
    request = db_session.query(ReenrollmentRequest).one()
    assert "LIN 0130" not in {item.subject_code for item in request.items}


def test_a_student_can_still_submit_the_subjects_that_are_not_blocked(client, db_session, world):
    _window(client)
    _load_prerequisites(client, world["plan"], [("CIR 0300", "MRF 0100")])
    token = _student_token(client, world["failing"])

    response = _submit(client, token, {"main": world["main"], "items": [("LIN 0130", world["recursado"])]})

    assert (response.status_code, response.json()["status"]) == (200, "pendiente")
    snapshot = db_session.query(ReenrollmentRequest).one().snapshot
    assert "CIR 0300" not in _codes(snapshot["regular"])
