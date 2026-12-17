"""Deploy contract of phase2-hardening S1 + S3 (Postgres part): three database roles and Postgres observability.

The bootstrap superuser stays for the db container, backups and restores; the owner (migrator) role is used only by
Alembic during deploy; the runtime role (DML only) serves the backend and every worker. These tests read the compose
file, the SQL and the scripts; ``test_deploy_db_roles_integration.py`` proves the same against a real PostgreSQL.
"""
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
DEPLOY = ROOT / "deploy"
COMPOSE = (DEPLOY / "compose.production.yml").read_text()
OPERATOR = DEPLOY / "operators" / "db-roles-setup.sh"
SETUP_SQL = DEPLOY / "sql" / "db-roles-setup.sql"
ROLLBACK_SQL = DEPLOY / "sql" / "db-roles-rollback.sql"

ROLE_KEYS = ("DB_RUNTIME_USER", "DB_RUNTIME_PASSWORD", "DB_MIGRATOR_USER", "DB_MIGRATOR_PASSWORD")


def service(name: str) -> str:
    """The text of one top-level service of the compose file (two-space indented key)."""
    services = COMPOSE.split("\nservices:\n", 1)[1].split("\nnetworks:\n", 1)[0]
    match = re.search(rf"^  {re.escape(name)}:\n(.*?)(?=^  [a-z_]+:\n|\Z)", services, re.S | re.M)
    assert match, f"service {name} not found"
    return match.group(1)


def db_command() -> list[str]:
    block = service("db")
    match = re.search(r"^    command:\n((?:      - .*\n)+)", block, re.M)
    assert match, "db has no command"
    return [item.strip()[2:].strip().strip('"') for item in match.group(1).splitlines()]


def sql(path: Path) -> str:
    return re.sub(r"--[^\n]*", "", path.read_text())


# ── compose wiring ───────────────────────────────────────────────────────────────────────────────────────────────────


def test_backend_connects_with_the_runtime_role_and_never_the_bootstrap_or_owner_role():
    backend = service("backend")
    for variable, driver in (("DATABASE_URL", "psycopg2"), ("ASYNC_DATABASE_URL", "asyncpg")):
        line = next(line for line in backend.splitlines() if line.strip().startswith(f"{variable}:"))
        assert re.search(rf"postgresql\+{driver}://\$\{{DB_RUNTIME_USER[^}}]*\}}:\$\{{DB_RUNTIME_PASSWORD[^}}]*\}}@db:5432/\$\{{POSTGRES_DB\}}$", line)
    assert "POSTGRES_USER" not in backend and "POSTGRES_PASSWORD" not in backend
    assert "DB_MIGRATOR" not in backend


def test_every_worker_takes_the_runtime_url_from_the_backend_through_extends():
    for name in ("notifications_worker", "official_whatsapp_worker"):
        block = service(name)
        assert "service: backend" in block
        assert "DATABASE_URL" not in block and "POSTGRES_" not in block and "DB_MIGRATOR" not in block


def test_the_migrate_service_is_the_only_one_with_the_owner_role():
    migrate = service("migrate")
    assert "service: backend" in migrate
    assert "profiles:" in migrate and "migrate" in migrate.split("profiles:", 1)[1].splitlines()[0]
    assert 'command: ["alembic", "upgrade", "head"]' in migrate
    assert "${DB_MIGRATOR_USER}:${DB_MIGRATOR_PASSWORD}@db:5432/${POSTGRES_DB}" in migrate
    assert "DB_RUNTIME" not in migrate
    for name in ("db", "backend", "notifications_worker", "official_whatsapp_worker", "app"):
        assert "DB_MIGRATOR" not in service(name)


def test_db_service_preloads_pg_stat_statements_and_logs_slow_queries():
    command = db_command()
    assert command[0] == "postgres"
    settings = [command[i + 1] for i, item in enumerate(command) if item == "-c"]
    assert "shared_preload_libraries=pg_stat_statements" in settings
    assert "pg_stat_statements.track=top" in settings
    assert "log_min_duration_statement=500" in settings
    prefix = next(item for item in settings if item.startswith("log_line_prefix="))
    for token in ("%m", "%p", "%u", "%d"):
        assert token in prefix
    # The bootstrap superuser remains the db container's own user (backups and restores read it from there).
    db = service("db")
    assert "POSTGRES_USER: ${POSTGRES_USER:?POSTGRES_USER is required}" in db
    assert "DB_RUNTIME" not in db


def test_backups_and_restores_stay_on_the_bootstrap_superuser():
    for script in ("backup.sh", "backup-cron.sh", "verify-restore.sh"):
        text = (DEPLOY / "scripts" / script).read_text()
        assert '-U "$POSTGRES_USER"' in text, script
        assert "DB_RUNTIME" not in text and "DB_MIGRATOR" not in text, script


# ── scripts ──────────────────────────────────────────────────────────────────────────────────────────────────────────


def test_migrate_script_runs_alembic_through_the_migrate_service_and_keeps_its_gates():
    text = (DEPLOY / "scripts" / "migrate.sh").read_text()
    assert re.search(r"compose run --rm --no-deps[^\n]*\\\n[^\n]*\n?[^\n]* migrate alembic upgrade head", text)
    assert "backend alembic upgrade head" not in text
    # The external supervised-migrate operator drives this script through these exact names.
    for gate in ("PREMIGRATION_BACKUP_PATH", "CONFIRM_EXTERNAL_BACKUP", "alembic current", "Migration gate passed"):
        assert gate in text
    assert 'PGOPTIONS="-c statement_timeout=0 -c idle_in_transaction_session_timeout=0"' in text


def test_preflight_requires_and_validates_the_role_settings():
    preflight = (DEPLOY / "scripts" / "preflight.sh").read_text()
    common = (DEPLOY / "scripts" / "common.sh").read_text()
    for key in ROLE_KEYS:
        assert key in preflight
    assert "validate_db_role_settings" in preflight and "must be different" in common


def test_role_variables_example_lists_names_and_placeholders_only():
    # Agents never read or edit .env* files, so the example lives next to them and the operator copies it by hand.
    lines = (DEPLOY / "db-roles.env.example").read_text().splitlines()
    pairs = dict(line.split("=", 1) for line in lines if "=" in line and not line.lstrip().startswith("#"))
    assert set(pairs) == set(ROLE_KEYS)
    assert all("CHANGE_ME" in pairs[key] for key in ("DB_RUNTIME_PASSWORD", "DB_MIGRATOR_PASSWORD"))
    assert pairs["DB_RUNTIME_USER"] != pairs["DB_MIGRATOR_USER"]


# ── SQL invariants ───────────────────────────────────────────────────────────────────────────────────────────────────


def test_setup_sql_creates_unprivileged_login_roles_and_never_contains_a_password():
    text = sql(SETUP_SQL)
    assert "CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS" in text
    assert "PASSWORD %L" in text and ":'owner_password'" in text and ":'runtime_password'" in text
    assert not re.search(r"PASSWORD\s+'", text)


def test_setup_sql_grants_the_runtime_role_only_dml_sequences_and_functions():
    text = sql(SETUP_SQL)
    assert "GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I.%I TO %I" in text
    assert "GRANT USAGE, SELECT, UPDATE ON SEQUENCE %I.%I TO %I" in text
    assert "GRANT EXECUTE ON ROUTINE %s TO %I" in text
    assert "REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE %I.%I FROM %I" in text
    assert "REVOKE CREATE ON SCHEMA public FROM PUBLIC" in text
    # Per object, not ON ALL ...: extension members (pg_stat_statements_reset) keep their own privileges.
    assert not re.search(r"\bON ALL\b", text)
    assert not re.search(r"GRANT\s+ALL", text, re.I)
    assert not re.search(r"GRANT[^\n;]*\bTRUNCATE\b", text, re.I)


def test_setup_sql_sets_default_privileges_for_the_owner_role():
    text = sql(SETUP_SQL)
    assert len(re.findall(r"ALTER DEFAULT PRIVILEGES FOR ROLE :\"owner_role\" IN SCHEMA public GRANT", text)) == 3
    for grant in ("SELECT, INSERT, UPDATE, DELETE ON TABLES", "USAGE, SELECT, UPDATE ON SEQUENCES", "EXECUTE ON FUNCTIONS"):
        assert grant in text


def test_setup_sql_moves_only_application_objects_and_never_the_database():
    text = sql(SETUP_SQL)
    for kind in ("ALTER TABLE", "ALTER SEQUENCE", "ALTER VIEW", "ALTER FUNCTION", "ALTER TYPE"):
        assert kind in text
    assert "deptype = 'e'" in text  # extension members (pg_trgm, pg_stat_statements) keep their owner
    assert "REASSIGN OWNED" not in text  # would also move the database itself
    assert "OWNER TO" in text


def test_setup_sql_refuses_to_run_off_the_alembic_head_and_runs_in_one_transaction():
    text = sql(SETUP_SQL)
    assert "alembic_version" in text and ":'expected_heads'" in text
    assert re.search(r"RAISE EXCEPTION '[^']*Alembic", text)
    assert text.index("BEGIN;") < text.index("alembic_version") < text.index("CREATE ROLE")
    assert re.search(r"^:finish;", text, re.M)
    assert "CREATE EXTENSION IF NOT EXISTS pg_stat_statements" in text
    assert "ALTER ROLE :\"runtime_role\" SET statement_timeout = '30s'" in text
    assert "ALTER ROLE :\"runtime_role\" SET idle_in_transaction_session_timeout = '60s'" in text


def test_setup_sql_accepts_a_new_server_only_when_asked_and_only_when_the_database_is_empty():
    text = sql(SETUP_SQL)
    assert "allow_empty" in text and "CREATE EXTENSION IF NOT EXISTS pg_trgm" in text
    assert re.search(r"to_regclass\('public.alembic_version'\) IS NULL AND NOT EXISTS", text)


def test_rollback_sql_reassigns_everything_back_to_the_bootstrap_role():
    text = sql(ROLLBACK_SQL)
    assert "REASSIGN OWNED BY :\"owner_role\" TO CURRENT_USER" in text
    assert "DROP OWNED BY :\"owner_role\";" in text and "DROP OWNED BY :\"runtime_role\";" in text
    assert re.search(r"^:finish;", text, re.M)


def test_role_timeouts_sql_names_its_target_role_explicitly():
    text = (DEPLOY / "sql" / "app-role-timeouts.sql").read_text()
    assert ":USER" not in sql(DEPLOY / "sql" / "app-role-timeouts.sql")
    assert "runtime role" in text
    assert re.search(r":\{\?app_role\}", text)
    assert "ALTER ROLE :\"app_role\" SET statement_timeout" in text


def test_monitor_role_grant_is_inherited():
    sql = (DEPLOY / "sql" / "db-roles-setup.sql").read_text()
    assert 'GRANT pg_read_all_stats TO :"monitor_role" WITH INHERIT TRUE;' in sql


def test_setup_sql_leaves_the_runtime_role_read_only_on_alembic_version():
    text = sql(SETUP_SQL)
    assert "GRANT SELECT ON TABLE public.alembic_version TO %I" in text
    assert "REVOKE INSERT, UPDATE, DELETE ON TABLE public.alembic_version FROM %I" in text
    assert "runtime_alembic_version_not_read_only" in text
    # The generic DML grant skips it, so a rerun never grants and revokes the same privilege.
    grant = text.split("GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I.%I TO %I", 1)[1].split("\\gexec", 1)[0]
    assert "alembic_version" in grant


def test_empty_database_flag_on_a_database_with_tables_says_it_is_not_empty():
    text = sql(SETUP_SQL)
    assert re.search(r"RAISE EXCEPTION '[^']*database is not empty", text)


def test_setup_sql_does_not_print_notices_for_extensions_that_already_exist():
    assert "SET LOCAL client_min_messages = warning;" in sql(SETUP_SQL)


# ── operator script ──────────────────────────────────────────────────────────────────────────────────────────────────


def run_operator(*args: str, env_file: Path | None = None, extra_env: dict | None = None):
    env = {"PATH": os.environ["PATH"], "HOME": os.environ.get("HOME", "/tmp"), **(extra_env or {})}
    if env_file is not None:
        env["ENV_FILE"] = str(env_file)
    return subprocess.run(["bash", str(OPERATOR), *args], capture_output=True, text=True, env=env, timeout=60)


def write_env(path: Path, **overrides: str) -> Path:
    values = {"POSTGRES_DB": "d", "POSTGRES_USER": "boot", "POSTGRES_PASSWORD": "b" * 40,
              "DB_RUNTIME_USER": "sipad_app", "DB_RUNTIME_PASSWORD": "r" * 40,
              "DB_MIGRATOR_USER": "sipad_owner", "DB_MIGRATOR_PASSWORD": "o" * 40, **overrides}
    path.write_text("".join(f"{key}={value}\n" for key, value in values.items()))
    path.chmod(0o600)
    return path


def test_operator_script_is_valid_bash_and_never_traces_commands():
    assert subprocess.run(["bash", "-n", str(OPERATOR)], capture_output=True).returncode == 0
    text = OPERATOR.read_text()
    assert "set -x" not in text and "xtrace" not in text
    for mode in ("check", "apply", "rollback", "--dry-run", "--reset-passwords", "--expected-head", "--empty-database"):
        assert mode in text


def test_operator_script_without_a_mode_prints_usage_and_changes_nothing():
    result = run_operator()
    assert result.returncode == 2
    assert "Usage:" in result.stderr and "check" in result.stderr and "apply" in result.stderr
    result = run_operator("frobnicate")
    assert result.returncode == 2


def test_operator_script_rejects_weak_or_equal_passwords_without_printing_them(tmp_path):
    secret = "Weak password with spaces"
    env_file = write_env(tmp_path / "env", DB_RUNTIME_PASSWORD=secret)
    result = run_operator("check", env_file=env_file)
    assert result.returncode == 1
    assert "DB_RUNTIME_PASSWORD" in result.stderr
    assert secret not in result.stdout + result.stderr

    same = "s" * 40
    env_file = write_env(tmp_path / "env2", DB_RUNTIME_PASSWORD=same, DB_MIGRATOR_PASSWORD=same)
    result = run_operator("check", env_file=env_file)
    assert result.returncode == 1 and "must be different" in result.stderr
    assert same not in result.stdout + result.stderr


def test_operator_script_rejects_role_names_that_collide_with_the_bootstrap_role(tmp_path):
    env_file = write_env(tmp_path / "env", DB_MIGRATOR_USER="boot")
    result = run_operator("check", env_file=env_file)
    assert result.returncode == 1 and "must be different" in result.stderr


def test_db_settings_step_is_an_explicit_gated_operator_mode():
    text = OPERATOR.read_text()
    assert "apply-db-settings" in text
    # Same gate as migrate.sh: a fresh, checksummed, externally copied backup before the database is recreated.
    for gate in ("PREMIGRATION_BACKUP_PATH", "CONFIRM_EXTERNAL_BACKUP", ".sha256"):
        assert gate in text
    # Only the db service is recreated, and only when its configuration hash differs from the running container.
    assert "up --detach --no-build --no-deps db" in text
    assert "config-hash" in text and "config --hash" in text


def test_db_settings_step_refuses_to_run_without_the_backup_gate(tmp_path):
    env_file = write_env(tmp_path / "env")
    result = run_operator("apply-db-settings", env_file=env_file, extra_env={"STATE_DIR": str(tmp_path / "state")})
    assert result.returncode == 1
    assert "PREMIGRATION_BACKUP_PATH" in result.stderr
    result = run_operator("apply-db-settings", env_file=env_file, extra_env={
        "STATE_DIR": str(tmp_path / "state"), "PREMIGRATION_BACKUP_PATH": str(tmp_path / "missing.dump")})
    assert result.returncode == 1


# ── effective compose configuration ──────────────────────────────────────────────────────────────────────────────────


@pytest.mark.skipif(shutil.which("docker") is None, reason="docker is not installed")
def test_effective_compose_config_gives_each_service_its_own_role(tmp_path):
    env_file = write_env(tmp_path / "env", IMAGE_TAG="t", APP_HOST_PORT="18080", CORS_ORIGINS='["https://x.example"]',
                         JWT_SECRET="j" * 64, DOCENTE_DEFAULT_PASSWORD="Abcdefghijklmnop1")
    result = subprocess.run(
        ["docker", "compose", "--env-file", str(env_file), "--file", str(DEPLOY / "compose.production.yml"),
         "--profile", "migrate", "config", "--format", "json"],
        capture_output=True, text=True, timeout=60)
    if result.returncode != 0 and "docker" in result.stderr.lower() and "compose" in result.stderr.lower() \
            and "unknown" in result.stderr.lower():
        pytest.skip("docker compose is not available")
    assert result.returncode == 0, result.stderr
    services = json.loads(result.stdout)["services"]
    expected = {"backend": "sipad_app", "notifications_worker": "sipad_app", "official_whatsapp_worker": "sipad_app",
                "migrate": "sipad_owner"}
    for name, role in expected.items():
        url = services[name]["environment"]["DATABASE_URL"]
        assert url.startswith(f"postgresql+psycopg2://{role}:") and url.endswith("@db:5432/d"), name
        assert "boot" not in url.split("@")[0], name
    assert "postgres" in services["db"]["command"][0]
    assert services["db"]["environment"]["POSTGRES_USER"] == "boot"
    assert services["migrate"]["command"] == ["alembic", "upgrade", "head"]


def test_operator_check_tells_the_operator_to_reapply_when_the_roles_are_not_in_place():
    text = OPERATOR.read_text()
    assert "check_needs_apply" in text
    assert re.search(r"after a restore", text, re.I) and "db-roles-setup.sh apply" in text


def test_second_apply_db_settings_does_not_print_the_extension_notice():
    text = OPERATOR.read_text()
    assert "SET client_min_messages = warning;" in text.split("apply_db_settings() {", 1)[1].split("\nSQL\n", 1)[0]


# ── nginx ────────────────────────────────────────────────────────────────────────────────────────────────────────────


def test_nginx_resolves_the_backend_again_after_it_is_recreated():
    conf = (DEPLOY / "nginx" / "app-nginx.conf").read_text()
    upstream = re.search(r"upstream sipad_backend \{(.*?)\n    \}", conf, re.S).group(1)
    assert re.search(r"^\s*zone sipad_backend \d+k;", upstream, re.M)
    assert re.search(r"^\s*server backend:8000 resolve;", upstream, re.M)
    assert re.search(r"^    resolver 127\.0\.0\.11 valid=\d+s ipv6=off;", conf, re.M)  # Docker's embedded DNS


# ── documentation ────────────────────────────────────────────────────────────────────────────────────────────────────


def test_deployment_guide_documents_the_switch_in_order_and_the_rollback():
    text = (ROOT / "DEPLOYMENT.md").read_text()
    for needle in ("db-roles-setup.sh", "apply-db-settings", "config hash", "check", "--dry-run", "rollback", "DB_RUNTIME_USER", "DB_MIGRATOR_USER",
                   "shared_preload_libraries", "pg_stat_statements", "log_min_duration_statement"):
        assert needle in text, needle
    setup = text.index("db-roles-setup.sh apply")
    assert setup < text.index("pg_stat_statements", setup)
    assert re.search(r"(?i)downtime", text[setup:])


def test_restore_boundary_says_to_reapply_the_roles():
    text = (DEPLOY.parent / "DEPLOYMENT.md").read_text()
    section = text.split("### Database restore boundary", 1)[1].split("\n## ", 1)[0]
    assert "db-roles-setup.sh apply" in section
    assert "--expected-head" in section and "before starting the backend" in section.lower()


def test_restore_drill_and_verify_restore_guidance_mentions_the_role_setup():
    text = (DEPLOY.parent / "DEPLOYMENT.md").read_text()
    drill = text.split("## External backup and restore drill", 1)[1].split("\n## ", 1)[0]
    assert "db-roles-setup.sh apply" in drill


def test_rollback_guidance_says_the_previous_compose_recreates_db_without_the_preload():
    text = (DEPLOY.parent / "DEPLOYMENT.md").read_text()
    section = text.split("### Rotate a password, or go back", 1)[1].split("\n### ", 1)[0]
    assert "recreates `db`" in section and "without" in section and "pg_stat_statements" in section
    assert "20-40" in section


def test_apply_guidance_says_the_head_comes_from_the_image_tag_of_the_env_file():
    text = (DEPLOY.parent / "DEPLOYMENT.md").read_text()
    section = text.split("### What the operator script does", 1)[1].split("### The switch", 1)[0]
    assert "running backend image" not in text
    assert "IMAGE_TAG" in section and "locally" in section


def test_documented_final_check_keys_are_printed_by_check():
    text = (DEPLOY.parent / "DEPLOYMENT.md").read_text()
    step = text.split("Expected final `check`", 1)[1].split("\n", 1)[0]
    documented = set(re.findall(r"`(?:before\.)?([a-z_.]+?)=", step))
    printed = set(re.findall(r"'(runtime_[a-z_]+|default_privileges_ok|[a-z_]+_not_owned_by_owner)'", SETUP_SQL.read_text()))
    printed |= {"db.pg_stat_statements_preloaded", "db.compose_config_matches_running_container"}
    assert "before." in step
    assert documented - {"*_not_owned_by_owner"} <= printed | {"runtime_alembic_version_not_read_only"}
    assert "runtime_alembic_version_not_read_only" in documented


def test_rollback_section_reapplies_the_roles_before_redeploying_the_current_release():
    text = (DEPLOY.parent / "DEPLOYMENT.md").read_text()
    sentence = text.split("To come back to the current release later", 1)[1].split("\n", 1)[0]
    assert sentence.index("apply-db-settings") < sentence.index("db-roles-setup.sh apply") < sentence.index(
        "only then deploy the current release")
