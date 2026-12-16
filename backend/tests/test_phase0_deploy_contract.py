"""Deploy contract of phase0-hardening S4: pool settings reach every DB process; no test tooling in production."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DB_SETTINGS = {"DB_POOL_SIZE": "10", "DB_MAX_OVERFLOW": "5", "DB_POOL_TIMEOUT": "10",
               "DB_STATEMENT_TIMEOUT_MS": "30000", "DB_IDLE_IN_TRANSACTION_TIMEOUT_MS": "60000"}


def test_compose_passes_every_db_setting_with_its_default():
    compose = (ROOT / "deploy/compose.production.yml").read_text()
    for name, default in DB_SETTINGS.items():
        assert f"{name}: ${{{name}:-{default}}}" in compose
    # The workers take the backend environment through ``extends``.
    assert compose.count("service: backend") == 2


def test_production_requirements_carry_no_test_tooling():
    lines = (ROOT / "backend/requirements.txt").read_text().lower().splitlines()
    assert not [line for line in lines if line.strip().startswith(("pytest", "pluggy", "iniconfig", "execnet"))]
