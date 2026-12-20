"""UX wave 1 (S4): the batch contract preview, the three-figure result and the baja guard on new contracts."""
from __future__ import annotations

from datetime import date

import pytest

from app.models.activity_log import ActivityLog
from app.models.contract import ContractDocument
from app.models.designation import Designation
from app.models.teacher import Teacher
from app.services import contract_ledger_service as ledger
from tests.test_contract_ledger import _source, contract_sources  # noqa: F401  (fixture reused as is)

PERIOD = "I/2026"
BODY = {"department": "Pando", "academic_period": PERIOD}


def _second_teacher(db_session, state, ci="CONTRACT-2", name="Segundo Docente") -> Teacher:
    teacher = Teacher(ci=ci, full_name=name)
    db_session.add(teacher)
    db_session.flush()
    designation = Designation(
        teacher_ci=teacher.ci, subject="Fisiología", semester="I", group_code="M-2", academic_period=PERIOD,
        designation_type="regular", schedule_json=[], semester_hours=80,
        contract_start_date=date(2026, 2, 2), contract_end_date=date(2026, 6, 20),
    )
    db_session.add(designation)
    db_session.flush()
    state["theory"] = [*state["theory"], _source(designation, activity="theory", hours=2)]
    return teacher


def _without_load(db_session, ci="CONTRACT-3", name="Sin Carga") -> Teacher:
    teacher = Teacher(ci=ci, full_name=name)
    db_session.add(teacher)
    db_session.flush()
    return teacher


def _logged(db_session) -> int:
    return db_session.query(ActivityLog).count()


def test_preview_counts_new_recovered_and_skipped_without_writing(client, db_session, contract_sources):  # noqa: F811
    first, _theory, _practice, state = contract_sources
    ledger.issue_contract(db_session, teacher_ci=first.ci, academic_period=PERIOD, department="Pando")
    _second_teacher(db_session, state)
    _without_load(db_session)
    db_session.commit()
    documents_before = db_session.query(ContractDocument).count()
    logs_before = _logged(db_session)

    response = client.post("/api/contracts/generate-batch/preview", json=BODY)

    assert response.status_code == 200
    assert response.json() == {
        "academic_period": PERIOD,
        "department": "Pando",
        "total_teachers": 3,
        "to_issue": 1,
        "to_recover": 1,
        "skipped": 1,
        "skipped_items": [
            {
                "teacher_ci": "CONTRACT-3",
                "teacher_name": "Sin Carga",
                "reason": "El docente Sin Carga no tiene carga efectiva en I/2026.",
            }
        ],
    }
    assert db_session.query(ContractDocument).count() == documents_before
    assert _logged(db_session) == logs_before


def test_preview_honors_the_teacher_selection_and_refuses_an_empty_one(client, db_session, contract_sources):  # noqa: F811
    first, _theory, _practice, state = contract_sources
    _second_teacher(db_session, state)
    db_session.commit()

    selected = client.post("/api/contracts/generate-batch/preview", json={**BODY, "teacher_cis": [first.ci]})
    nobody = client.post("/api/contracts/generate-batch/preview", json={**BODY, "teacher_cis": ["NOPE"]})

    assert selected.json()["total_teachers"] == 1
    assert nobody.status_code == 404
    assert nobody.json()["detail"] == "No se encontraron docentes para emitir contratos"


def test_preview_rejects_an_unknown_department(client, contract_sources):  # noqa: F811
    response = client.post("/api/contracts/generate-batch/preview", json={"department": "Marte"})

    assert response.status_code == 400


def test_batch_result_repeats_the_three_figures_and_keeps_the_previous_fields(client, db_session, contract_sources):  # noqa: F811
    first, _theory, _practice, state = contract_sources
    ledger.issue_contract(db_session, teacher_ci=first.ci, academic_period=PERIOD, department="Pando")
    _second_teacher(db_session, state)
    _without_load(db_session)
    db_session.commit()

    response = client.post("/api/contracts/generate-batch", json=BODY)

    assert response.status_code == 200
    body = response.json()
    assert (body["issued_new"], body["recovered"], body["skipped"]) == (1, 1, 1)
    assert body["total_generated"] == 2
    assert len(body["contracts"]) == 2
    assert body["errors"] == ["Sin Carga (CONTRACT-3): El docente Sin Carga no tiene carga efectiva en I/2026."]
    assert body["zip_filename"].startswith("Contratos_")


def test_a_second_batch_recovers_everything_and_issues_nothing_new(client, db_session, contract_sources):  # noqa: F811
    first, _theory, _practice, _state = contract_sources
    client.post("/api/contracts/generate-batch", json={**BODY, "teacher_cis": [first.ci]})

    body = client.post("/api/contracts/generate-batch", json={**BODY, "teacher_cis": [first.ci]}).json()

    assert (body["issued_new"], body["recovered"], body["skipped"]) == (0, 1, 0)
    assert db_session.query(ContractDocument).count() == 1


# ── Baja ──────────────────────────────────────────────────────────────────────────────────────

def test_a_teacher_de_baja_is_skipped_for_a_new_contract_in_preview_and_batch(client, db_session, contract_sources):  # noqa: F811
    first, _theory, _practice, _state = contract_sources
    first.is_active = False
    db_session.commit()
    reason = "El docente está dado de baja; reactívalo para emitirle contratos nuevos."

    preview = client.post("/api/contracts/generate-batch/preview", json=BODY).json()
    batch = client.post("/api/contracts/generate-batch", json=BODY)

    assert (preview["to_issue"], preview["to_recover"], preview["skipped"]) == (0, 0, 1)
    assert preview["skipped_items"][0]["reason"] == reason
    assert batch.status_code == 400
    assert batch.json()["detail"] == f"No se pudo emitir ningún contrato. Docente Contrato (CONTRACT-1): {reason}"
    assert db_session.query(ContractDocument).count() == 0


def test_a_teacher_de_baja_keeps_the_existing_contract_recoverable(client, db_session, contract_sources):  # noqa: F811
    first, _theory, _practice, _state = contract_sources
    ledger.issue_contract(db_session, teacher_ci=first.ci, academic_period=PERIOD, department="Pando")
    first.is_active = False
    db_session.commit()

    batch = client.post("/api/contracts/generate-batch", json=BODY)
    single = client.post(f"/api/contracts/issue/{first.ci}", json=BODY)

    assert batch.status_code == 200
    assert (batch.json()["issued_new"], batch.json()["recovered"]) == (0, 1)
    assert single.status_code == 200
    assert db_session.query(ContractDocument).count() == 1


def test_single_issue_for_a_teacher_de_baja_is_refused_when_it_would_create_a_contract(client, db_session, contract_sources):  # noqa: F811
    first, _theory, _practice, _state = contract_sources
    first.is_active = False
    db_session.commit()

    response = client.post(f"/api/contracts/issue/{first.ci}", json=BODY)

    assert response.status_code == 409
    assert response.json()["detail"] == "El docente está dado de baja; reactívalo para emitirle contratos nuevos."
    assert db_session.query(ContractDocument).count() == 0


def test_an_active_teacher_still_gets_a_new_contract_from_the_single_route(client, db_session, contract_sources):  # noqa: F811
    first, _theory, _practice, _state = contract_sources

    response = client.post(f"/api/contracts/issue/{first.ci}", json=BODY)

    assert response.status_code == 200
    assert db_session.query(ContractDocument).count() == 1
