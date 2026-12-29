"""Seeding the missing settings when two API processes start at once."""
from app.models.app_setting import AppSetting
from app.services import app_settings_service

SPEC = [("SEED_A", "new", "a"), ("SEED_B", "new", "b")]


def test_only_the_missing_settings_are_added(db_session):
    db_session.add(AppSetting(key="SEED_A", value="chosen", description="a"))
    db_session.flush()

    assert app_settings_service.seed_missing(db_session, SPEC) == 1

    assert {s.key: s.value for s in db_session.query(AppSetting).filter(AppSetting.key.like("SEED_%"))} == {
        "SEED_A": "chosen", "SEED_B": "new"}
    assert app_settings_service.seed_missing(db_session, SPEC) == 0


def test_a_setting_another_process_added_meanwhile_is_kept(db_session, monkeypatch):
    db_session.add(AppSetting(key="SEED_A", value="other process", description="a"))
    db_session.commit()
    db_session.expunge_all()
    monkeypatch.setattr(app_settings_service, "_existing_keys", lambda _db: set())  # read before the other committed

    assert app_settings_service.seed_missing(db_session, SPEC) == 1

    db_session.expire_all()
    assert db_session.get(AppSetting, "SEED_A").value == "other process"
    assert db_session.get(AppSetting, "SEED_B").value == "new"
