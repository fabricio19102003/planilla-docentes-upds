"""Deploy contract of phase0-hardening S4: pool settings reach every DB process; no test tooling in production."""
import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
DB_SETTINGS = {"DB_POOL_SIZE": "10", "DB_MAX_OVERFLOW": "5", "DB_POOL_TIMEOUT": "10",
               "DB_STATEMENT_TIMEOUT_MS": "30000", "DB_IDLE_IN_TRANSACTION_TIMEOUT_MS": "60000"}


def services_extending_backend(compose: str) -> set[str]:
    """Names of the compose services whose block extends ``backend`` (the workers and the migrate step)."""
    services = compose.split("\nservices:\n", 1)[1].split("\nnetworks:\n", 1)[0]
    blocks = re.findall(r"^  ([a-z_]+):\n(.*?)(?=^  [a-z_]+:\n|\Z)", services, re.S | re.M)
    return {name for name, block in blocks if re.search(r"extends:\n\s+service: backend\b", block)}


def test_compose_passes_every_db_setting_with_its_default():
    compose = (ROOT / "deploy/compose.production.yml").read_text()
    for name, default in DB_SETTINGS.items():
        assert f"{name}: ${{{name}:-{default}}}" in compose
    # Exactly the two workers and the migrate step take the backend environment through ``extends``; none of them
    # redefines a pool or timeout setting, so each one inherits every setting with its default.
    assert services_extending_backend(compose) == {"notifications_worker", "official_whatsapp_worker", "migrate"}
    assert compose.count("service: backend") == 3
    for name in DB_SETTINGS:
        assert len(re.findall(rf"^\s+{name}:", compose, re.M)) == 1


@pytest.mark.skipif(shutil.which("docker") is None, reason="docker is not installed")
def test_effective_compose_gives_backend_workers_and_migrate_every_db_setting_and_the_right_role(tmp_path):
    env_file = tmp_path / "env"
    env_file.write_text("".join(f"{key}={value}\n" for key, value in {
        "POSTGRES_DB": "d", "POSTGRES_USER": "boot", "POSTGRES_PASSWORD": "b" * 40,
        "DB_RUNTIME_USER": "app_rt", "DB_RUNTIME_PASSWORD": "r" * 40,
        "DB_MIGRATOR_USER": "app_own", "DB_MIGRATOR_PASSWORD": "o" * 40,
        "IMAGE_TAG": "t", "APP_HOST_PORT": "18080", "CORS_ORIGINS": '["https://x.example"]', "JWT_SECRET": "j" * 64,
        "DOCENTE_DEFAULT_PASSWORD": "Abcdefghijklmnop1"}.items()))
    result = subprocess.run(
        ["docker", "compose", "--env-file", str(env_file), "--file", str(ROOT / "deploy/compose.production.yml"),
         "--profile", "migrate", "config", "--format", "json"], capture_output=True, text=True, timeout=60)
    if result.returncode != 0 and "unknown" in result.stderr.lower():
        pytest.skip("docker compose is not available")
    assert result.returncode == 0, result.stderr
    services = json.loads(result.stdout)["services"]
    for name, role in (("backend", "app_rt"), ("notifications_worker", "app_rt"), ("official_whatsapp_worker", "app_rt"),
                       ("migrate", "app_own")):
        environment = services[name]["environment"]
        assert {key: environment[key] for key in DB_SETTINGS} == DB_SETTINGS, name
        assert environment["DATABASE_URL"].startswith(f"postgresql+psycopg2://{role}:"), name


def test_production_requirements_carry_no_test_tooling():
    lines = (ROOT / "backend/requirements.txt").read_text().lower().splitlines()
    assert not [line for line in lines if line.strip().startswith(("pytest", "pluggy", "iniconfig", "execnet"))]
