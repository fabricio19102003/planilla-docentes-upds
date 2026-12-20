"""UX wave 1 (S2): the active academic period is validated on the server (I/AAAA or II/AAAA)."""
from __future__ import annotations

import pytest

from app.models.activity_log import ActivityLog
from app.models.app_setting import AppSetting
from app.services import app_settings_service

KEY = app_settings_service.KEY_ACTIVE_ACADEMIC_PERIOD
MESSAGE = "El período debe tener el formato I/AAAA o II/AAAA, por ejemplo II/2026."


def _seed(db_session, value: str = "I/2026") -> None:
    setting = db_session.get(AppSetting, KEY)
    if setting is None:
        db_session.add(AppSetting(key=KEY, value=value, description="test"))
    else:
        setting.value = value
    db_session.commit()


@pytest.mark.parametrize("period", ["xx", "", "III/2026", "I/26", "I-2026", "i/2026", "I/20266", "II/2026 extra", "1/2026"])
def test_an_invalid_period_is_refused_and_nothing_is_stored_or_logged(client, db_session, period):
    _seed(db_session)

    response = client.put("/api/admin/settings", json={"active_academic_period": period})

    assert response.status_code == 422
    assert db_session.get(AppSetting, KEY).value == "I/2026"
    assert db_session.query(ActivityLog).count() == 0


def test_the_refusal_names_the_expected_format(client, db_session):
    _seed(db_session)

    response = client.put("/api/admin/settings", json={"active_academic_period": "xx"})

    assert response.json()["detail"] == MESSAGE


@pytest.mark.parametrize("period, stored", [("II/2026", "II/2026"), ("I/2027", "I/2027"), ("  II/2026  ", "II/2026")])
def test_a_valid_period_is_stored_trimmed(client, db_session, period, stored):
    _seed(db_session)

    response = client.put("/api/admin/settings", json={"active_academic_period": period})

    assert response.status_code == 200
    assert response.json()["active_academic_period"] == stored


def test_an_invalid_period_does_not_apply_the_other_fields_of_the_same_request(client, db_session):
    _seed(db_session)

    response = client.put("/api/admin/settings", json={"active_academic_period": "xx", "company_name": "Otra"})

    assert response.status_code == 422
    assert response.json()["detail"] == MESSAGE
    assert db_session.get(AppSetting, app_settings_service.KEY_COMPANY_NAME) is None


def test_updates_without_a_period_still_work(client, db_session):
    _seed(db_session)

    response = client.put("/api/admin/settings", json={"hourly_rate": 80})

    assert response.status_code == 200
    assert response.json()["hourly_rate"] == 80
    assert response.json()["active_academic_period"] == "I/2026"
