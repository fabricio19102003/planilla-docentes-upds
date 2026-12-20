"""UX wave 1 (S2): a manual payment adjustment needs a reason, stored in the audit trail of the generation."""
from __future__ import annotations

from decimal import Decimal

import pytest

import app.routers.planilla as planilla_router
import app.routers.practice_planilla as practice_router
from app.models.activity_log import ActivityLog
from app.models.planilla import PlanillaOutput
from app.models.practice_planilla import PracticePlanillaOutput
from app.services.planilla.dto import PlanillaResult
from app.services.planilla.practice_dto import PracticePlanillaResult

CASES = [
    # (url, router module, generator attribute, output model, activity action)
    ("/api/planilla/generate", planilla_router, "PlanillaGenerator", PlanillaOutput, "generate_planilla"),
    ("/api/practice-planilla/generate", practice_router, "PracticePlanillaGenerator", PracticePlanillaOutput,
     "generate_practice_planilla"),
]


@pytest.fixture(params=CASES, ids=["theory", "practice"])
def endpoint(request, db_session, monkeypatch):
    url, module, generator_name, model, action = request.param
    calls: list[dict] = []

    def fake_generate(self, db, month, year, payment_overrides=None, **kwargs):
        calls.append({"overrides": payment_overrides})
        output = model(month=month, year=year, file_path="x.xlsx", total_teachers=1, total_hours=2,
                       total_payment=Decimal("150.00"), status="generated")
        db.add(output)
        db.flush()
        common = dict(file_path="x.xlsx", month=month, year=year, total_teachers=1, total_rows=1, total_hours=2,
                      total_payment=150.0, planilla_output_id=output.id, warnings=[])
        return (PlanillaResult if model is PlanillaOutput else PracticePlanillaResult)(**common)

    monkeypatch.setattr(getattr(module, generator_name), "generate", fake_generate)
    return url, action, calls


def _post(client, url, **extra):
    return client.post(url, json={"month": 4, "year": 2026, **extra})


def _entry(db_session, action):
    return db_session.query(ActivityLog).filter(ActivityLog.action == action).one()


def test_an_adjustment_without_reason_is_refused_before_generating(client, db_session, endpoint):
    url, action, calls = endpoint

    response = _post(client, url, payment_overrides={"T-1": 100})

    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "payment_override_reason_missing"
    assert response.json()["detail"]["message"] == "Cada ajuste manual necesita un motivo."
    assert calls == []
    assert db_session.query(ActivityLog).count() == 0


@pytest.mark.parametrize("reason", ["", "   "])
def test_a_blank_reason_counts_as_missing(client, endpoint, reason):
    url, _action, calls = endpoint

    response = _post(client, url, payment_overrides={"T-1": 100}, payment_override_reasons={"T-1": reason})

    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "payment_override_reason_missing"
    assert calls == []


def test_every_adjustment_needs_its_own_reason(client, endpoint):
    url, _action, calls = endpoint

    response = _post(client, url, payment_overrides={"T-1": 100, "T-2": 50}, payment_override_reasons={"T-1": "ok"})

    assert response.status_code == 422
    assert calls == []


def test_a_reason_longer_than_200_characters_is_refused(client, endpoint):
    url, _action, calls = endpoint

    response = _post(client, url, payment_overrides={"T-1": 100}, payment_override_reasons={"T-1": "x" * 201})

    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "payment_override_reason_too_long"
    assert calls == []


def test_a_negative_adjustment_is_refused_with_a_message_in_spanish(client, endpoint):
    url, _action, calls = endpoint

    response = _post(client, url, payment_overrides={"T-1": -5}, payment_override_reasons={"T-1": "corrección"})

    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "payment_override_out_of_range"
    assert response.json()["detail"]["message"] == "El ajuste debe ser un monto de cero o más, con un máximo de 9.999.999.999,99."
    assert calls == []


def test_adjustments_with_reasons_generate_and_the_audit_entry_keeps_amount_and_reason(client, db_session, endpoint):
    url, action, calls = endpoint

    response = _post(
        client, url,
        payment_overrides={"T-1": 100.5, "T-2": 0},
        payment_override_reasons={"T-1": "  Reemplazo del 3 al 7  ", "T-2": "Licencia sin goce", "STALE": "ignored"},
    )

    assert response.status_code == 200
    assert calls[0]["overrides"] == {"T-1": 100.5, "T-2": 0}
    details = _entry(db_session, action).details
    assert details["payment_overrides"] == [
        {"key": "T-1", "amount": 100.5, "reason": "Reemplazo del 3 al 7"},
        {"key": "T-2", "amount": 0.0, "reason": "Licencia sin goce"},
    ]


def test_generation_without_adjustments_is_unchanged(client, db_session, endpoint):
    url, action, calls = endpoint

    response = _post(client, url)

    assert response.status_code == 200
    assert calls[0]["overrides"] == {}
    details = _entry(db_session, action).details
    assert "payment_overrides" not in details
    assert details["total_teachers"] == 1
