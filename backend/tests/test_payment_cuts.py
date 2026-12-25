"""Plantilla mapping, the joint import in two steps and S6 (enrollment-order S3, S4, S6)."""
from __future__ import annotations

from datetime import datetime

import pytest
import sqlalchemy as sa

from app.models.activity_log import ActivityLog
from app.models.payment_concepts import PaymentConcept, PaymentPlantillaMapping
from app.models.payment_portal import PaymentPortalCutPeriod, PaymentPortalImport, PaymentPortalInstallment
from app.models.student_portal import ReenrollmentWindow
from app.services import intensive_progress
from app.services import reenrollment, reenrollment_payments, reenrollment_progress
from tests.cuts_support import (
    CARNET, DES, P2027, PAYMENTS, ROT, SIN, apply_cut, confirm, intensive_course, map_plantilla, map_standard,
    preview, report,
)
from tests.payments_support import row, upload, xlsx
from tests.test_reenrollment_api import TODAY, _student_token, _window, world  # noqa: F401
from tests.test_student_accounts import _as

PLANTILLAS = f"{PAYMENTS}/plantillas"
COURSE = "VERANO ANATOMIA"


@pytest.fixture(autouse=True)
def frozen_today(monkeypatch):
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: TODAY)


def _listing(client):
    response = client.get(PLANTILLAS, params=P2027)
    assert response.status_code == 200, response.text
    return {item["plantilla"]: item for item in response.json()["items"]}


def _standard_files(*documents):
    documents = documents or ("D-1",)
    return [report(SIN, *documents), report(DES, "D-2"), report(CARNET, *documents)]


def _stored(db_session):
    return (db_session.query(PaymentPortalInstallment).count(), db_session.query(PaymentPortalImport).count(),
            db_session.query(PaymentPortalCutPeriod).count())


# ── Mapping ──────────────────────────────────────────────────────────────────

def test_the_screen_lists_every_plantilla_with_rows_its_concept_and_a_suggestion(client, db_session):
    upload(client, xlsx([row(plantilla=SIN, code="A"), row(plantilla=SIN, code="B"), row(plantilla=ROT, code="C"),
                         row(plantilla=COURSE, code="D"), row(plantilla="OTRO PERIODO", code="E", periodo="2")]))
    intensive_course(db_session, COURSE)
    assert map_plantilla(client, "  med sin  beca ", "sin_beca").status_code == 200

    items = _listing(client)

    assert items[SIN] == {"plantilla": SIN, "rows": 2, "concept": "sin_beca", "suggestion": "sin_beca",
                          "intensive": False}
    assert items[ROT] == {"plantilla": ROT, "rows": 1, "concept": None, "suggestion": "rotacion",
                          "intensive": False}
    assert items[COURSE]["intensive"] is True and items[COURSE]["concept"] is None
    assert set(items) == {SIN, ROT, COURSE}
    assert db_session.query(PaymentPlantillaMapping).count() == 1  # a suggestion is never saved by itself


def test_a_mapping_is_changed_removed_and_logged(client, db_session):
    assert map_plantilla(client, SIN, "sin_beca").json()["concept"] == "sin_beca"
    assert map_plantilla(client, "med sin beca", "dif_20").json()["concept"] == "dif_20"
    assert _listing(client)["med sin beca"]["rows"] == 0
    assert map_plantilla(client, SIN, None).json()["concept"] is None

    assert db_session.query(PaymentPlantillaMapping).count() == 0
    assert db_session.query(ActivityLog).filter_by(action="map_payment_plantilla").count() == 3


@pytest.mark.parametrize("plantilla,concept,status", [
    ("", "sin_beca", 422), ("x" * 81, "sin_beca", 422), (SIN, "matricula", 422), (COURSE, "sin_beca", 409),
])
def test_invalid_mappings_are_refused(client, db_session, plantilla, concept, status):
    intensive_course(db_session, COURSE)

    assert map_plantilla(client, plantilla, concept).status_code == status
    assert db_session.query(PaymentPlantillaMapping).count() == 0


def test_the_payment_admin_api_is_for_admins_only(client, world):
    token = _student_token(client, world["good"])

    for headers in (_as(token), {"Authorization": ""}):
        assert client.get(PLANTILLAS, params=P2027, headers=headers).status_code in (401, 403)
        assert client.put(PLANTILLAS, json={}, headers=headers).status_code in (401, 403)
        for path in ("cuts/preview", "cuts/confirm"):
            assert client.post(f"{PAYMENTS}/{path}", files=[("files", ("a.xlsx", b"x"))], data={"digest": "a"},
                               headers=headers).status_code in (401, 403)


# ── Preview and confirm ──────────────────────────────────────────────────────

def effects(**counts):
    """The counts a cut reports: every effect, zero unless given."""
    return {**dict.fromkeys((*reenrollment_progress.EFFECTS, *intensive_progress.CUT_COUNTS), 0), **counts}


def test_the_preview_reports_without_writing_anything(client, db_session, world):
    map_standard(client)
    files = [report(SIN, world["good"].document_number, "NADIE-1"), report(DES, "NADIE-2"),
             report("OTRA", "NADIE-1")]

    response = preview(client, files)

    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["rows"], body["new"], body["updated"], body["newly_paid"]) == (4, 4, 0, 4)
    assert body["unknown_documents"] == ["NADIE-1", "NADIE-2"] and body["unknown_documents_count"] == 2
    assert body["files"] == [{"name": f"{SIN}.xlsx", "rows": 2}, {"name": f"{DES}.xlsx", "rows": 1},
                             {"name": "OTRA.xlsx", "rows": 1}]
    assert body["periods"] == [{
        "year": 2027, "period": 1, "is_complete": False, "unmapped_plantillas": ["OTRA"],
        "unmapped_suggestions": {"OTRA": None}, "missing_plantillas": [{"plantilla": CARNET, "concept": "carnet_universitario"}],
        "waiting_mapping": 0}]
    assert body["effects"] == effects()
    assert len(body["digest"]) == 64
    assert _stored(db_session) == (0, 0, 0)


def test_the_preview_suggests_a_concept_for_each_unmapped_plantilla_without_saving_it(client, db_session):
    files = [report(SIN, "NADIE-1"), report(ROT, "NADIE-2"), report("OTRA", "NADIE-3")]

    period = preview(client, files).json()["periods"][0]

    assert period["unmapped_plantillas"] == [SIN, ROT, "OTRA"]  # the shape old readers know
    assert period["unmapped_suggestions"] == {SIN: "sin_beca", ROT: "rotacion", "OTRA": None}
    assert db_session.query(PaymentPlantillaMapping).count() == 0


def test_confirming_writes_every_file_as_one_batch(client, db_session):
    map_standard(client)
    files = _standard_files("D-1", "D-3")
    today = str(reenrollment.bolivia_today())
    digest = preview(client, files, report_date=today).json()["digest"]

    response = confirm(client, files, digest, report_date=today)

    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["new"], body["already_applied"], body["periods"][0]["is_complete"]) == (5, False, True)
    batch = db_session.query(PaymentPortalImport).one()
    assert body["batch_id"] == batch.id and batch.report_date == datetime.combine(reenrollment.bolivia_today(), datetime.min.time())
    assert [(f["name"], f["rows"]) for f in batch.files] == [(f"{SIN}.xlsx", 2), (f"{DES}.xlsx", 1),
                                                            (f"{CARNET}.xlsx", 2)]
    assert batch.counts["filas_leidas"] == 5 and batch.imported_at > datetime(2026, 1, 1)
    assert [(p.payment_year, p.payment_period, p.is_complete) for p in batch.periods] == [(2027, 1, True)]
    assert db_session.query(PaymentPortalInstallment).count() == 5
    assert db_session.query(ActivityLog).filter_by(action="import_payment_cut").count() == 1


def test_repeating_a_confirm_applies_nothing_and_returns_the_same_batch(client, db_session):
    map_standard(client)
    files = _standard_files()
    digest = preview(client, files).json()["digest"]
    first = confirm(client, files, digest).json()
    before = _stored(db_session)

    again = confirm(client, list(reversed(files)), digest)

    assert again.status_code == 200, again.text
    assert (again.json()["already_applied"], again.json()["batch_id"], again.json()["new"]) == (
        True, first["batch_id"], first["new"])
    assert _stored(db_session) == before
    assert db_session.query(ActivityLog).filter_by(action="import_payment_cut").count() == 1


@pytest.mark.parametrize("change", ["mapping", "concept", "import", "files"])
def test_a_change_between_the_steps_is_reported_again_and_not_applied(client, db_session, change):
    map_standard(client)
    files = _standard_files()
    digest = preview(client, files).json()["digest"]
    if change == "mapping":
        map_plantilla(client, ROT, "rotacion")
    elif change == "concept":
        client.patch(f"{PAYMENTS}/concepts/sin_beca", params=P2027, json={"amount": "1700"})
    elif change == "import":
        upload(client, xlsx([row(code="ELSE-1")]))
    else:
        files = _standard_files("D-9")
    before = _stored(db_session)

    response = confirm(client, files, digest)

    assert response.status_code == 409, response.text
    body = response.json()
    assert body["message"] and body["preview"]["digest"] != digest
    assert _stored(db_session) == before
    assert confirm(client, files, body["preview"]["digest"]).status_code == 200


def test_updates_count_only_what_changed_and_keep_payments(client, db_session):
    apply_cut(client, [("a.xlsx", xlsx([row(code="A"), row(code="B", estado="PENDIENTE")]))])

    body = apply_cut(client, [("b.xlsx", xlsx([row(code="A", estado="ANULADO"), row(code="B"), row(code="C")]))])

    assert (body["rows"], body["new"], body["updated"], body["newly_paid"]) == (3, 1, 2, 2)
    assert body["alerts"] == [{"documento": "PAY-1234", "codigo_cuota": "A", "estado": "ANULADO"}]
    db_session.expire_all()
    stored = {c.codigo_cuota: c for c in db_session.query(PaymentPortalInstallment)}
    assert stored["A"].ever_paid and stored["A"].fecha_pago and stored["A"].estado_reportado == "ANULADO"
    assert stored["B"].ever_paid and stored["B"].fecha_pago


@pytest.mark.parametrize("files,message", [
    ([("a.xlsx", xlsx([row(code="A")])), ("b.xlsx", b"nope")], "b.xlsx"),
    ([("a.xlsx", xlsx([row(code="A")])), ("b.xlsx", xlsx([row(code="A")]))], "b.xlsx"),
])
def test_one_bad_file_refuses_the_whole_cut(client, db_session, files, message):
    response = preview(client, files)

    assert response.status_code == 422, response.text
    assert response.json()["errors"][0]["file"] == message
    assert confirm(client, files, "0" * 64).status_code == 422
    assert _stored(db_session) == (0, 0, 0)


def test_the_number_and_size_of_files_are_limited(client, db_session):
    one = xlsx([row()])

    assert preview(client, [(f"{n}.xlsx", one) for n in range(21)]).status_code == 422
    assert preview(client, [("big.xlsx", b"x" * (10 * 1024 * 1024 + 1))]).status_code == 413
    assert client.post(f"{PAYMENTS}/cuts/preview").status_code == 422
    assert _stored(db_session) == (0, 0, 0)


def test_a_partial_cut_stores_its_data_and_is_marked_partial(client, db_session):
    map_standard(client)
    assert reenrollment_payments.latest_complete_cut(db_session, (2027, 1)) is None
    complete = apply_cut(client, _standard_files())
    assert complete["periods"][0]["is_complete"] is True

    body = apply_cut(client, [report(SIN, "D-5")])

    assert body["periods"][0]["is_complete"] is False
    assert [m["plantilla"] for m in body["periods"][0]["missing_plantillas"]] == [DES, CARNET]
    assert db_session.query(PaymentPortalInstallment).filter_by(documento_normalizado="D5").count() == 1
    assert reenrollment_payments.latest_complete_cut(db_session, (2027, 1)).id == complete["batch_id"]
    assert [p["is_complete"] for p in client.get("/api/admin/reenrollment/payments/imports").json()[0]["periods"]] == [False]


def test_a_required_plantilla_seen_before_must_come_again_and_asignados_need_not(client):
    map_standard(client, (SIN, DES, CARNET, ROT))
    apply_cut(client, [*_standard_files(), report("DESAFIO ANTIGUO", "D-7")])
    map_plantilla(client, "DESAFIO ANTIGUO", "beca_desafio")

    body = apply_cut(client, _standard_files("D-8"))

    assert body["periods"][0]["is_complete"] is False
    assert body["periods"][0]["missing_plantillas"] == [{"plantilla": "DESAFIO ANTIGUO", "concept": "beca_desafio"}]


def test_intensive_plantillas_need_no_mapping(client, db_session):
    map_standard(client)
    intensive_course(db_session, COURSE)

    body = preview(client, [*_standard_files(), report(COURSE, "D-1")]).json()

    assert body["periods"][0] == {"year": 2027, "period": 1, "is_complete": True, "unmapped_plantillas": [],
                                  "unmapped_suggestions": {}, "missing_plantillas": [], "waiting_mapping": 0}


def test_the_single_file_import_keeps_its_contract_and_is_a_one_file_cut(client, db_session):
    map_standard(client)

    response = upload(client, xlsx([row(plantilla=SIN, code="A")]), name="uno.xlsx")

    assert response.status_code == 200
    assert set(response.json()) == {"filas_leidas", "nuevas", "actualizadas", "pagadas_nuevas", "alertas",
                                    "documentos_no_reconocidos", "imported_at"}
    batch = db_session.query(PaymentPortalImport).one()
    assert batch.file_name == "uno.xlsx" and [f["name"] for f in batch.files] == ["uno.xlsx"]
    assert [p.is_complete for p in batch.periods] == [False]
    assert upload(client, xlsx([row(plantilla=SIN, code="A")]), name="uno.xlsx").json()["nuevas"] == 0
    assert db_session.query(PaymentPortalImport).count() == 2


def test_a_cut_uses_a_fixed_number_of_queries(client, db_session):
    map_standard(client)
    counts = []
    for size in (5, 400):
        files = _standard_files(*(f"Q{size}-{n}" for n in range(size)))
        digest = preview(client, files).json()["digest"]
        statements = []

        def count(*args):
            statements.append(args[2])

        engine = db_session.get_bind().engine
        sa.event.listen(engine, "before_cursor_execute", count)
        try:
            assert confirm(client, files, digest).status_code == 200
        finally:
            sa.event.remove(engine, "before_cursor_execute", count)
        counts.append(len(statements))
        client.get(f"{PAYMENTS}/concepts", params=P2027)

    assert abs(counts[1] - counts[0]) <= 2, counts  # only the upsert batches may grow
    assert counts[1] < 40, counts


# ── S6: intensive plantillas never count for re-enrollment ───────────────────

def _status(db_session, window_id, student):
    window = db_session.get(ReenrollmentWindow, window_id)
    return reenrollment_payments.status_and_due_for_student(db_session, window, student)


def test_intensive_plantillas_are_left_out_of_the_reenrollment_payment(client, db_session, world):
    window = _window(client)
    student = world["good"]
    document = student.document_number
    intensive_course(db_session, COURSE)
    upload(client, xlsx([row(plantilla=COURSE, document=document, code="I-1", estado="PENDIENTE"),
                         row(plantilla=COURSE, document=document, code="I-0", estado="VENCIDO", anio="2026")]))

    status, due = _status(db_session, window["id"], student)

    assert status["reasons"] == ["Sin cuotas del período 2027/1 en el reporte de pagos"]
    assert status["paid"]["plantillas"] == [] and due == (False, [])

    upload(client, xlsx([row(plantilla=SIN, document=document, code="S-1")]))
    status, due = _status(db_session, window["id"], student)

    assert status["status"] == "al_dia" and due == (True, [])
    assert [p["plantilla"] for p in status["paid"]["plantillas"]] == [SIN]
    assert db_session.query(PaymentConcept).count() == 10
