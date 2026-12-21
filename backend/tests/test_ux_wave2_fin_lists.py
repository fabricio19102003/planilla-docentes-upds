"""UX wave 2 (S1, S5): paged, sortable finance lists; the old responses stay for clients that do not ask for pages."""
from __future__ import annotations

from datetime import date, datetime, timedelta
from decimal import Decimal
from itertools import count

import pytest

from app.models.billing_publication import BillingPublication
from app.models.contract import ContractDocument, ContractLine
from app.models.designation import Designation
from app.models.teacher import Teacher
from app.services import app_settings_service

_ids = count(1)


def _teacher(db, ci: str, name: str, **extra) -> Teacher:
    teacher = Teacher(ci=ci, full_name=name, **extra)
    db.add(teacher)
    db.flush()
    return teacher


def _document(db, teacher: Teacher, period: str, sequence: int, lines: list[dict]) -> ContractDocument:
    n = next(_ids)
    root = None
    predecessor = None
    if sequence:
        root = predecessor = (
            db.query(ContractDocument)
            .filter_by(teacher_ci=teacher.ci, academic_period=period, amendment_sequence=0).one().id
        )
    document = ContractDocument(
        public_id=f"00000000-0000-0000-0000-{n:012d}", teacher_ci=teacher.ci, teacher_name=teacher.full_name,
        teacher_snapshot={}, academic_period=period, period_snapshot={},
        document_kind="amendment" if sequence else "original", root_contract_id=root,
        predecessor_contract_id=predecessor, amendment_sequence=sequence, effective_date=date(2026, 8, 1),
        issued_at=datetime(2026, 8, 1) + timedelta(days=n), source_digest=f"{n:064d}", template_version="test",
        department="Pando", full_snapshot={}, artifact_filename=f"c{n}.pdf", artifact_media_type="application/pdf",
        artifact_sha256="0" * 64, artifact_size=1, artifact_content=b"x",
    )
    db.add(document)
    db.flush()
    for number, line in enumerate(lines, start=1):
        db.add(ContractLine(
            contract_id=document.id, line_number=number, activity_kind="theory", rate_class="regular",
            hourly_rate=Decimal(line.get("rate", 70)), hours=Decimal(line["hours"]), hour_basis="weekly",
            subject_label=line.get("subject", "ANATOMIA"), group_label="M-1", semester_label="I", schedule_label="Lunes",
            effective_from=date(2026, 8, 1), effective_to=date(2026, 12, 18), source_kind="legacy",
            source_id=line["source"], designation_id=line["source"], authority_effective_from=date(2026, 8, 1),
            change_kind=line.get("change", "full"),
        ))
    db.flush()
    return document


@pytest.fixture
def ledger(db_session):
    """Three teachers: Ana has an original and an amendment in I/2026 and a new original in II/2026."""
    ana = _teacher(db_session, "L-1", "ANA ARCE")
    bruno = _teacher(db_session, "L-2", "BRUNO BAZAN")
    carla = _teacher(db_session, "L-3", "CARLA CRUZ")
    docs = {
        "ana_1": _document(db_session, ana, "I/2026", 0, [{"hours": 10, "source": 1}, {"hours": 4, "source": 2}]),
        "ana_2": _document(db_session, ana, "I/2026", 1, [{"hours": 6, "source": 2, "change": "changed"}]),
        "ana_3": _document(db_session, ana, "II/2026", 0, [{"hours": 8, "source": 5}]),
        "bruno_1": _document(db_session, bruno, "I/2026", 0, [{"hours": 12, "source": 7, "rate": 80}]),
        "carla_1": _document(db_session, carla, "II/2026", 0, [{"hours": 2, "source": 9}]),
    }
    db_session.commit()
    return docs


# ── H8: contracts history by page of teachers ─────────────────────────────────────────────────────

def test_history_without_page_parameters_keeps_returning_the_whole_list(client, ledger):
    body = client.get("/api/contracts/history").json()

    assert isinstance(body, list)
    assert [(d["teacher_name"], d["academic_period"], d["version"]) for d in body] == [
        ("ANA ARCE", "I/2026", 1), ("ANA ARCE", "I/2026", 2), ("ANA ARCE", "II/2026", 1),
        ("BRUNO BAZAN", "I/2026", 1), ("CARLA CRUZ", "II/2026", 1),
    ]
    assert {"lines", "download_url", "public_id"} <= set(body[0])


def test_history_page_returns_every_document_of_the_teachers_on_that_page(client, ledger):
    first = client.get("/api/contracts/history", params={"page": 1, "per_page": 2}).json()
    second = client.get("/api/contracts/history", params={"page": 2, "per_page": 2}).json()

    assert (first["page"], first["per_page"], first["total_teachers"], first["total_documents"]) == (1, 2, 3, 5)
    assert [(d["teacher_ci"], d["version"]) for d in first["items"]] == [
        ("L-1", 1), ("L-1", 2), ("L-1", 1), ("L-2", 1),
    ]
    assert first["items"][0]["lines"][0]["hours"] == 10.0
    assert (second["page"], second["total_teachers"]) == (2, 3)
    assert [d["teacher_ci"] for d in second["items"]] == ["L-3"]
    beyond = client.get("/api/contracts/history", params={"page": 9, "per_page": 2}).json()
    assert beyond["items"] == [] and beyond["total_teachers"] == 3


def test_history_page_filters_by_search_period_and_kind_before_paging(client, ledger):
    by_name = client.get("/api/contracts/history", params={"page": 1, "per_page": 10, "search": "bruno"}).json()
    by_ci = client.get("/api/contracts/history", params={"page": 1, "per_page": 10, "search": "L-3"}).json()
    by_period = client.get("/api/contracts/history", params={"page": 1, "per_page": 10, "academic_period": "II/2026"}).json()
    amendments = client.get("/api/contracts/history", params={"page": 1, "per_page": 10, "kind": "amendment"}).json()

    assert [d["teacher_ci"] for d in by_name["items"]] == ["L-2"] and by_name["total_teachers"] == 1
    assert [d["teacher_ci"] for d in by_ci["items"]] == ["L-3"]
    assert sorted({(d["teacher_ci"], d["academic_period"]) for d in by_period["items"]}) == [("L-1", "II/2026"), ("L-3", "II/2026")]
    assert by_period["total_teachers"] == 2 and by_period["total_documents"] == 2
    assert [(d["teacher_ci"], d["version"]) for d in amendments["items"]] == [("L-1", 2)]
    assert amendments["total_teachers"] == 1


def test_history_page_reports_kind_counts_periods_and_the_ledger_summary(client, ledger):
    body = client.get("/api/contracts/history", params={"page": 1, "per_page": 1, "kind": "original", "search": "ana"}).json()

    # The kind counts follow the search and the period but not the kind itself, as the toolbar shows them.
    assert body["kind_counts"] == {"all": 3, "original": 2, "amendment": 1}
    assert body["periods"] == ["II/2026", "I/2026"]
    # Hours and amount use each teacher's latest period with the amendments applied on its original:
    # Ana II/2026 = 8 h x 70; Bruno I/2026 = 12 h x 80; Carla II/2026 = 2 h x 70.
    assert body["summary"] == {
        "documents": 5, "originals": 4, "amendments": 1, "teachers": 3, "hours": 22.0, "amount": 8 * 70 + 12 * 80 + 2 * 70,
    }


def test_history_summary_applies_the_amendment_on_the_latest_period(client, db_session):
    ana = _teacher(db_session, "L-1", "ANA ARCE")
    _document(db_session, ana, "I/2026", 0, [{"hours": 10, "source": 1}, {"hours": 4, "source": 2}])
    _document(db_session, ana, "I/2026", 1, [{"hours": 6, "source": 2, "change": "changed"}, {"hours": 1, "source": 1, "change": "removed"}])
    db_session.commit()

    body = client.get("/api/contracts/history", params={"page": 1, "per_page": 5}).json()

    assert body["summary"]["hours"] == 6.0 and body["summary"]["amount"] == 6 * 70


def test_history_page_validates_its_bounds_and_keeps_the_teacher_filter(client, ledger):
    assert client.get("/api/contracts/history", params={"page": 0, "per_page": 5}).status_code == 422
    assert client.get("/api/contracts/history", params={"page": 1, "per_page": 101}).status_code == 422
    assert client.get("/api/contracts/history", params={"page": 1, "per_page": 5, "kind": "bogus"}).status_code == 422
    one = client.get("/api/contracts/history", params={"teacher_ci": "L-2"}).json()
    assert [d["teacher_ci"] for d in one] == ["L-2"]


# ── H9: designations by page, with the counters of the whole filter ───────────────────────────────

PERIOD = "II/2026"


def _designation(db, ci: str, subject: str, *, end: date | None, semester: str = "PRIMERO", hours: int = 8, group: str = "M-1") -> Designation:
    item = Designation(
        teacher_ci=ci, subject=subject, semester=semester, group_code=group, academic_period=PERIOD,
        designation_type="regular", schedule_json=[], monthly_hours=hours, weekly_hours=2, weekly_hours_calculated=2,
        semester_hours=40, contract_start_date=date(2026, 8, 10), contract_end_date=end,
    )
    db.add(item)
    db.flush()
    return item


@pytest.fixture
def designations(db_session):
    _teacher(db_session, "D-1", "ANA ARCE")
    _teacher(db_session, "D-2", "BRUNO BAZAN")
    past = date.today() - timedelta(days=30)
    future = date.today() + timedelta(days=30)
    _designation(db_session, "D-1", "ANATOMIA", end=future, hours=8)
    _designation(db_session, "D-1", "BIOLOGIA", end=past, hours=4)
    _designation(db_session, "D-1", "CIRUGIA", end=None, hours=6)
    _designation(db_session, "D-2", "DERMATOLOGIA", end=past, hours=2)
    db_session.commit()


def test_designations_without_page_parameters_keep_the_old_shape(client, designations):
    body = client.get("/api/admin/designations", params={"academic_period": PERIOD}).json()

    assert set(body) == {"academic_period", "periods", "items"}
    assert [item["subject"] for item in body["items"]] == ["ANATOMIA", "BIOLOGIA", "CIRUGIA", "DERMATOLOGIA"]


def test_designations_page_slices_after_the_status_filter_and_counts_the_whole_filter(client, designations):
    first = client.get("/api/admin/designations", params={"academic_period": PERIOD, "page": 1, "per_page": 2}).json()
    second = client.get("/api/admin/designations", params={"academic_period": PERIOD, "page": 2, "per_page": 2}).json()
    active = client.get("/api/admin/designations", params={"academic_period": PERIOD, "page": 1, "per_page": 2, "status": "active"}).json()

    assert [i["subject"] for i in first["items"]] == ["ANATOMIA", "BIOLOGIA"]
    assert [i["subject"] for i in second["items"]] == ["CIRUGIA", "DERMATOLOGIA"]
    assert (first["page"], first["per_page"], first["total"]) == (1, 2, 4)
    assert first["summary"] == {
        "total": 4, "active": 2, "finalized": 2, "monthly_hours": 20, "with_contract": 0,
        "subjects": ["ANATOMIA", "BIOLOGIA", "CIRUGIA", "DERMATOLOGIA"],
    }
    # The summary ignores the status filter so the counters next to the quick filter stay complete.
    assert [i["subject"] for i in active["items"]] == ["ANATOMIA", "CIRUGIA"]
    assert active["total"] == 2 and active["summary"]["total"] == 4


def test_designations_page_keeps_the_other_filters_and_validates_bounds(client, designations):
    teacher = client.get("/api/admin/designations", params={"academic_period": PERIOD, "page": 1, "per_page": 10, "teacher_ci": "D-2"}).json()
    search = client.get("/api/admin/designations", params={"academic_period": PERIOD, "page": 1, "per_page": 10, "q": "cirug"}).json()

    assert [i["subject"] for i in teacher["items"]] == ["DERMATOLOGIA"] and teacher["summary"]["total"] == 1
    assert [i["subject"] for i in search["items"]] == ["CIRUGIA"]
    assert client.get("/api/admin/designations", params={"page": 0}).status_code == 422
    assert client.get("/api/admin/designations", params={"page": 1, "per_page": 201}).status_code == 422
    # Each paged item is the same item the old list returns, actions included.
    old = client.get("/api/admin/designations", params={"academic_period": PERIOD}).json()["items"]
    paged = client.get("/api/admin/designations", params={"academic_period": PERIOD, "page": 1, "per_page": 10}).json()["items"]
    assert paged == old


# ── H17: teachers sorted and filtered by type ─────────────────────────────────────────────────────

@pytest.fixture
def roster(db_session):
    _teacher(db_session, "T-3", "CARLA CRUZ", profession="Medico", external_permanent="EXTERNO")
    _teacher(db_session, "T-1", "ANA ARCE", profession="Odontologo", external_permanent="TITULAR")
    _teacher(db_session, "T-2", "BRUNO BAZAN", profession=None, external_permanent="PERMANENTE")
    _teacher(db_session, "T-4", "DIEGO DIAZ", profession="Enfermero", external_permanent=None)
    db_session.commit()


def _names(response) -> list[str]:
    return [item["full_name"] for item in response.json()["items"]]


def test_teachers_default_order_is_still_by_name(client, roster):
    assert _names(client.get("/api/teachers")) == ["ANA ARCE", "BRUNO BAZAN", "CARLA CRUZ", "DIEGO DIAZ"]


def test_teachers_sort_by_each_column_in_both_directions(client, roster):
    assert _names(client.get("/api/teachers", params={"sort_by": "full_name", "sort_dir": "desc"})) == [
        "DIEGO DIAZ", "CARLA CRUZ", "BRUNO BAZAN", "ANA ARCE",
    ]
    assert _names(client.get("/api/teachers", params={"sort_by": "ci", "sort_dir": "desc"}))[:2] == ["DIEGO DIAZ", "CARLA CRUZ"]
    assert _names(client.get("/api/teachers", params={"sort_by": "profession"})) == [
        "DIEGO DIAZ", "CARLA CRUZ", "ANA ARCE", "BRUNO BAZAN",
    ]
    assert _names(client.get("/api/teachers", params={"sort_by": "profession", "sort_dir": "desc"})) == [
        "ANA ARCE", "CARLA CRUZ", "DIEGO DIAZ", "BRUNO BAZAN",
    ]
    assert _names(client.get("/api/teachers", params={"sort_by": "type"})) == [
        "CARLA CRUZ", "BRUNO BAZAN", "ANA ARCE", "DIEGO DIAZ",
    ]


def test_teachers_sort_keeps_paging_stable_and_rejects_unknown_columns(client, roster):
    first = client.get("/api/teachers", params={"sort_by": "ci", "per_page": 3, "page": 1}).json()
    second = client.get("/api/teachers", params={"sort_by": "ci", "per_page": 3, "page": 2}).json()

    assert [i["ci"] for i in first["items"]] == ["T-1", "T-2", "T-3"] and [i["ci"] for i in second["items"]] == ["T-4"]
    assert first["total"] == 4
    assert client.get("/api/teachers", params={"sort_by": "password_hash"}).status_code == 422
    assert client.get("/api/teachers", params={"sort_dir": "sideways"}).status_code == 422


def test_teachers_filter_by_type_and_combine_with_search_and_status(client, db_session, roster):
    assert _names(client.get("/api/teachers", params={"type": "TITULAR"})) == ["ANA ARCE"]
    assert client.get("/api/teachers", params={"type": "TITULAR"}).json()["total"] == 1
    assert _names(client.get("/api/teachers", params={"type": "EXTERNO", "search": "ana"})) == []
    db_session.query(Teacher).filter_by(ci="T-3").update({"is_active": False})
    db_session.commit()
    assert _names(client.get("/api/teachers", params={"type": "EXTERNO", "status": "active"})) == []
    assert _names(client.get("/api/teachers", params={"type": "EXTERNO", "status": "inactive"})) == ["CARLA CRUZ"]
    assert client.get("/api/teachers", params={"type": "bogus"}).status_code == 422


def test_profession_suggestions_merge_spellings_and_keep_the_most_used_one(client, db_session):
    for number, profession in enumerate(["Médico", "MEDICO", "Médico", "Medico general", "  ", None, "Bioquímica"]):
        _teacher(db_session, f"P-{number}", f"DOCENTE {number}", profession=profession)
    db_session.commit()

    body = client.get("/api/teachers/professions").json()

    assert body == ["Bioquímica", "Médico", "Medico general"]


# ── H16: what the teacher profile says about designations, contracts and payments ─────────────────

def test_teacher_detail_counts_finalized_designations_and_contracts_of_the_active_period(client, db_session):
    period = app_settings_service.get_active_academic_period(db_session)
    teacher = _teacher(db_session, "H-1", "ANA ARCE")
    past = date.today() - timedelta(days=5)
    for subject in ("ANATOMIA", "BIOLOGIA", "CIRUGIA"):
        item = _designation(db_session, "H-1", subject, end=past)
        item.academic_period = period
    other = _designation(db_session, "H-1", "OTRA", end=past)
    other.academic_period = "I/1999"
    _document(db_session, teacher, period, 0, [{"hours": 4, "source": 1}])
    _document(db_session, teacher, period, 1, [{"hours": 5, "source": 1, "change": "changed"}])
    db_session.commit()

    body = client.get("/api/teachers/H-1").json()

    assert body["designations"] == []
    assert body["designation_summary"] == {"academic_period": period, "finalized": 3}
    assert body["contracts_summary"] == {"count": 2, "latest_period": period}


def test_teacher_detail_without_history_reports_zeroes_and_keeps_its_old_fields(client, db_session):
    period = app_settings_service.get_active_academic_period(db_session)
    _teacher(db_session, "H-2", "BRUNO BAZAN")
    db_session.commit()

    body = client.get("/api/teachers/H-2").json()

    assert body["designation_summary"] == {"academic_period": period, "finalized": 0}
    assert body["contracts_summary"] == {"count": 0, "latest_period": None}
    assert {"ci", "full_name", "designations", "attendance_summary", "is_active"} <= set(body)


def _publication(db, month: int, year: int, ci: str, net: str, kind: str = "regular", status: str = "published",
                 colleague: str | None = None) -> None:
    entries = [{
        "teacher_ci": who, "total_hours": 40, "has_retention": False, "gross_payment": amount, "net_payment": amount,
        "designations": [],
    } for who, amount in [(ci, net), *([(colleague, "5.00")] if colleague else [])]]
    db.add(BillingPublication(
        month=month, year=year, planilla_type=kind, status=status, published_at=datetime(year, month, 28),
        billing_snapshot={"teacher_details": entries},
    ))
    db.flush()


def test_recent_payments_list_the_last_published_months_of_the_teacher(client, db_session):
    _teacher(db_session, "H-3", "CARLA CRUZ")
    _publication(db_session, 8, 2026, "H-3", "1000.00")
    _publication(db_session, 9, 2026, "H-3", "1100.00")
    _publication(db_session, 10, 2026, "H-3", "1200.00", colleague="OTHER")
    _publication(db_session, 11, 2026, "H-3", "1300.00")
    _publication(db_session, 11, 2026, "H-3", "300.00", kind="practice")
    _publication(db_session, 12, 2026, "H-3", "9999.00", status="draft")
    db_session.commit()

    body = client.get("/api/teachers/H-3/recent-payments").json()

    assert [(p["month"], p["year"], p["planilla_type"], p["net_payment"]) for p in body] == [
        (11, 2026, "regular", 1300.0), (11, 2026, "practice", 300.0), (10, 2026, "regular", 1200.0),
    ]
    assert len(client.get("/api/teachers/H-3/recent-payments", params={"limit": 5}).json()) == 5
    assert client.get("/api/teachers/H-3/recent-payments", params={"limit": 0}).status_code == 422
    assert client.get("/api/teachers/NOPE/recent-payments").status_code == 404


def test_recent_payments_of_a_teacher_without_publications_is_an_empty_list(client, db_session):
    _teacher(db_session, "H-4", "DIEGO DIAZ")
    db_session.commit()

    assert client.get("/api/teachers/H-4/recent-payments").json() == []


def test_recent_payments_require_an_admin(client, db_session):
    _teacher(db_session, "H-5", "ELENA ESPINOZA")
    db_session.commit()

    anonymous = client.get("/api/teachers/H-5/recent-payments", headers={"Authorization": "Bearer nope"})

    assert anonymous.status_code in (401, 403)
