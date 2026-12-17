"""Integration proof of phase2-hardening S1 + S3 (Postgres part) against throwaway PostgreSQL containers.

Opt-in (it starts Docker containers and runs ~50 Alembic revisions):  P2A_DB_INTEGRATION=1 pytest this_file  (not with -n).

1. ``p2a-pg``: the production image started with the exact ``db`` command of the compose file, a copy of the schema
   (``alembic upgrade head`` as the bootstrap superuser on an empty database), then the real operator script.
   Proves, as the runtime role: the real app starts (production mode, schema check, seeds), logs in, and the notifications
   worker runs a cycle, CRUD on every table works, advisory locks and LOCK TABLE work, and every DDL/privilege escalation
   is refused; as the owner role: ``alembic upgrade head`` from one revision back works and new tables are granted to
   the runtime role by default privileges; a rerun of the setup is a no-op; rollback gives everything back.
2. ``p2a-compose``: a Compose project with the real compose file proves that ``apply-db-settings`` recreates only the db
   service once, keeps its data, and that a following ``compose up`` finds the same configuration hash (no recreation).
"""
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import time
from pathlib import Path

import psycopg2
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
DEPLOY = ROOT / "deploy"
OPERATOR = DEPLOY / "operators" / "db-roles-setup.sh"
COMPOSE_FILE = DEPLOY / "compose.production.yml"
IMAGE = "postgres:16.6-alpine3.21"  # the image of the compose file
CONTAINER = "p2a-pg"
PROJECT = "p2a-compose"
DB, BOOT = "sipad_it", "sipad"

pytestmark = pytest.mark.skipif(
    os.environ.get("P2A_DB_INTEGRATION") != "1" or shutil.which("docker") is None or "PYTEST_XDIST_WORKER" in os.environ,
    reason="set P2A_DB_INTEGRATION=1 (and run without -n) to start the throwaway PostgreSQL containers")


def sh(*args, check=True, **kwargs):
    kwargs.setdefault("capture_output", True)
    kwargs.setdefault("text", True)
    kwargs.setdefault("timeout", 600)
    return subprocess.run(list(args), check=check, **kwargs)


def compose_db_command() -> list[str]:
    text = COMPOSE_FILE.read_text()
    block = text.split("\n  db:\n", 1)[1].split("\n  backend:\n", 1)[0]
    items = re.search(r"^    command:\n((?:      - .*\n)+)", block, re.M).group(1)
    return [line.strip()[2:].strip().strip('"') for line in items.splitlines()]


def head_revisions() -> str:
    config = Config(str(BACKEND / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND / "alembic"))
    return ",".join(sorted(ScriptDirectory.from_config(config).get_heads()))


def write_env(path: Path, **values) -> Path:
    path.write_text("".join(f"{key}={value}\n" for key, value in values.items()))
    path.chmod(0o600)
    return path


def alembic(url: str, *args: str) -> subprocess.CompletedProcess:
    env = {**os.environ, "DATABASE_URL": url, "ASYNC_DATABASE_URL": url}
    return sh(sys.executable, "-m", "alembic", *args, cwd=BACKEND, env=env)


def wait_ready(connect, seconds=90):
    deadline = time.time() + seconds
    while time.time() < deadline:
        try:
            connect().close()
            return
        except psycopg2.Error:
            time.sleep(1)
    raise AssertionError("PostgreSQL did not become ready")


@pytest.fixture(scope="module")
def pg(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("p2a")
    secrets_ = {name: secrets.token_hex(16) for name in ("boot", "runtime", "owner")}
    sh("docker", "rm", "-f", CONTAINER, check=False)  # only a leftover of this very test
    sh("docker", "run", "-d", "--name", CONTAINER, "--label", "p2a=1", "-p", "127.0.0.1::5432", "--shm-size", "128m",
       "-e", f"POSTGRES_USER={BOOT}", "-e", f"POSTGRES_PASSWORD={secrets_['boot']}", "-e", f"POSTGRES_DB={DB}",
       IMAGE, *compose_db_command())
    try:
        port = sh("docker", "port", CONTAINER, "5432/tcp").stdout.split(":")[-1].strip()

        def url(user, password):
            return f"postgresql+psycopg2://{user}:{password}@127.0.0.1:{port}/{DB}"

        def connect(user, password):
            return lambda: psycopg2.connect(host="127.0.0.1", port=port, dbname=DB, user=user, password=password)

        wait_ready(connect(BOOT, secrets_["boot"]))
        env_file = write_env(
            tmp / "env", POSTGRES_DB=DB, POSTGRES_USER=BOOT, POSTGRES_PASSWORD=secrets_["boot"],
            DB_RUNTIME_USER="sipad_app", DB_RUNTIME_PASSWORD=secrets_["runtime"],
            DB_MIGRATOR_USER="sipad_owner", DB_MIGRATOR_PASSWORD=secrets_["owner"],
            IMAGE_TAG="t", APP_HOST_PORT="18080", CORS_ORIGINS='["https://x.example"]', JWT_SECRET="j" * 64,
            DOCENTE_DEFAULT_PASSWORD="Abcdefghijklmnop1", COMPOSE_PROJECT_NAME="p2a-unused")
        world = {"port": port, "url": url, "connect": connect, "env_file": env_file, "secrets": secrets_,
                 "head": head_revisions(), "outputs": []}
        alembic(url(BOOT, secrets_["boot"]), "upgrade", "head")  # the copy of the schema, as the bootstrap superuser
        yield world
    finally:
        sh("docker", "rm", "-f", CONTAINER, check=False)


def operator(world, *args, check=True, env=None):
    full_env = {"PATH": os.environ["PATH"], "HOME": os.environ.get("HOME", "/tmp"), "ENV_FILE": str(world["env_file"]),
                "SIPAD_DB_CONTAINER": CONTAINER, **(env or {})}
    result = subprocess.run(["bash", str(OPERATOR), *args], capture_output=True, text=True, env=full_env, timeout=600)
    world["outputs"].append(result.stdout + result.stderr)
    if check:
        assert result.returncode == 0, result.stdout + result.stderr
    return result


def boot(world):
    return world["connect"](BOOT, world["secrets"]["boot"])()


def query(conn, sql, params=None):
    with conn.cursor() as cursor:
        cursor.execute(sql, params)
        return cursor.fetchall() if cursor.description else None


def snapshot(world) -> str:
    """Owner and ACL of every object of schema public plus default privileges and role settings, order independent."""
    conn = boot(world)
    conn.autocommit = True
    acl = "(SELECT string_agg(grantee::regrole::text || '/' || grantor::regrole::text || '=' || privilege_type, ',' ORDER BY 1) FROM aclexplode(%s))"
    parts = query(conn, f"""
        SELECT 'rel:' || c.relname || ':' || pg_get_userbyid(c.relowner) || ':' || coalesce({acl % 'c.relacl'}, '')
          FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r','S','v','p')
        UNION ALL
        SELECT 'fn:' || p.oid::regprocedure::text || ':' || pg_get_userbyid(p.proowner) || ':' || coalesce({acl % 'p.proacl'}, '')
          FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'
        UNION ALL
        SELECT 'default:' || a.defaclrole::regrole::text || ':' || a.defaclobjtype::text || ':' || {acl % 'a.defaclacl'} FROM pg_default_acl a
        UNION ALL
        SELECT 'schema:' || coalesce({acl % 'nspacl'}, '') FROM pg_namespace WHERE nspname = 'public'
        UNION ALL
        SELECT 'role:' || rolname || ':' || rolsuper::text || rolcreatedb::text || rolcreaterole::text || ':' || coalesce(rolconfig::text, '')
          FROM pg_roles WHERE rolname LIKE 'sipad\\_%' ORDER BY 1""")
    conn.close()
    return "\n".join(row[0] for row in parts)


def report(output: str, phase: str) -> dict[str, int]:
    return {key: int(value) for key, value in re.findall(rf"^{phase}\.(\w+)=(\d+)$", output, re.M)}


@pytest.fixture(scope="module")
def applied(pg):
    """Before-setup evidence (check, dry run, refusal off the head), then the real setup."""
    evidence = {"snapshot_before": snapshot(pg)}
    head = pg["head"]
    evidence["check"] = operator(pg, "check", "--expected-head", head)
    evidence["snapshot_after_check"] = snapshot(pg)

    # Refuses when Alembic is not at head: nothing is created or moved.
    alembic(pg["url"](BOOT, pg["secrets"]["boot"]), "downgrade", "-1")
    evidence["off_head"] = operator(pg, "apply", "--expected-head", head, check=False)
    evidence["snapshot_after_refusal"] = snapshot(pg)
    alembic(pg["url"](BOOT, pg["secrets"]["boot"]), "upgrade", "head")

    evidence["dry_run"] = operator(pg, "apply", "--dry-run", "--expected-head", head)
    evidence["snapshot_after_dry_run"] = snapshot(pg)
    evidence["apply"] = operator(pg, "apply", "--expected-head", head)
    evidence["snapshot_after_apply"] = snapshot(pg)
    return evidence


# ── operator: check, refusal, dry run, apply, rerun ──────────────────────────────────────────────────────────────────


def test_check_is_read_only_and_reports_counts_before_the_setup(pg, applied):
    check = applied["check"].stdout
    counts = report(check, "before")
    assert counts["tables_total"] >= 80 and counts["tables_not_owned_by_owner"] == counts["tables_total"]
    assert counts["owner_role_present"] == 0 and counts["runtime_role_present"] == 0
    assert "alembic_at_head=true" in check and "transaction=ROLLBACK" in check
    assert applied["snapshot_after_check"] == applied["snapshot_before"]


def test_apply_refuses_when_alembic_is_not_at_head_and_changes_nothing(pg, applied):
    off_head = applied["off_head"]
    assert off_head.returncode != 0
    assert "alembic_at_head=false" in off_head.stdout and "not at the expected head" in off_head.stderr
    assert applied["snapshot_after_refusal"] == applied["snapshot_before"]


def test_dry_run_prints_counts_and_rolls_everything_back(pg, applied):
    dry = applied["dry_run"].stdout
    before, after = report(dry, "before"), report(dry, "after")
    assert before["tables_not_owned_by_owner"] == before["tables_total"] > 0
    assert after["tables_not_owned_by_owner"] == after["sequences_not_owned_by_owner"] == 0
    assert after["owner_role_present"] == after["runtime_role_present"] == 1
    assert "transaction=ROLLBACK" in dry
    assert applied["snapshot_after_dry_run"] == applied["snapshot_before"]
    assert "role:sipad_app" not in applied["snapshot_after_dry_run"]  # not even the roles were created


def test_apply_moves_ownership_grants_the_runtime_role_and_reports_the_final_state(pg, applied):
    apply = applied["apply"].stdout
    after = report(apply, "after")
    assert "transaction=COMMIT" in apply
    for kind in ("tables", "views", "sequences", "functions", "types"):
        assert after[f"{kind}_not_owned_by_owner"] == 0, kind
    assert after["tables_total"] >= 80
    assert after["owner_role_unprivileged"] == after["runtime_role_unprivileged"] == 1
    assert after["runtime_tables_missing_dml"] == after["runtime_tables_extra_privileges"] == 0
    assert after["runtime_sequences_missing_privileges"] == after["runtime_can_create_in_public"] == 0
    assert after["owner_can_create_in_public"] == 1 and after["runtime_member_of_owner"] == 0
    assert after["default_privileges_ok"] == 3 and after["runtime_timeouts_set"] == 1
    assert after["pg_stat_statements_installed"] == 1

    conn = boot(pg)
    # Extension members keep their owner; everything of the application is owned by the owner role.
    assert query(conn, """SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                           WHERE n.nspname = 'public' AND c.relkind = 'r' AND pg_get_userbyid(c.relowner) <> 'sipad_owner'""") == [(0,)]
    assert query(conn, "SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE proname = 'similarity' LIMIT 1") == [(BOOT,)]
    assert query(conn, "SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls FROM pg_roles "
                       "WHERE rolname IN ('sipad_app', 'sipad_owner')") == [(False,) * 5] * 2
    conn.close()


def test_rerun_is_a_noop(pg, applied):
    again = operator(pg, "apply", "--expected-head", pg["head"])
    before = report(again.stdout, "before")
    assert all(before[f"{kind}_not_owned_by_owner"] == 0 for kind in ("tables", "views", "sequences", "functions", "types"))
    assert before["runtime_tables_missing_dml"] == 0 and before["default_privileges_ok"] == 3
    assert snapshot(pg) == applied["snapshot_after_apply"]


def test_passwords_never_reach_the_operator_output_or_the_server_log(pg, applied):
    operator(pg, "check", "--expected-head", pg["head"])
    operator(pg, "apply", "--expected-head", "0" * 12, check=False)
    logs = sh("docker", "logs", CONTAINER).stdout + sh("docker", "logs", CONTAINER).stderr
    for secret in pg["secrets"].values():
        assert secret not in logs
        assert not any(secret in output for output in pg["outputs"])


# ── runtime role ─────────────────────────────────────────────────────────────────────────────────────────────────────


def runtime_conn(pg):
    conn = pg["connect"]("sipad_app", pg["secrets"]["runtime"])()
    conn.autocommit = True
    return conn


def test_runtime_role_serves_the_real_application_and_the_workers(pg, applied):
    url = pg["url"]("sipad_app", pg["secrets"]["runtime"])
    env = {**os.environ, "DATABASE_URL": url, "ASYNC_DATABASE_URL": url, "APP_ENV": "production",
           "AUTO_SCHEMA_BOOTSTRAP": "false", "JWT_SECRET": "j" * 64, "CORS_ORIGINS": '["https://x.example"]',
           "ADMIN_DEFAULT_PASSWORD": "Abcdefghijklmnop1", "DOCENTE_DEFAULT_PASSWORD": "Abcdefghijklmnop1"}
    script = """
import json
from fastapi.testclient import TestClient
from sqlalchemy import text
from app.database import SessionLocal
from app.main import app
from app.workers import notifications_runner, official_whatsapp_runner

result = {}
with TestClient(app) as client:  # lifespan: Alembic head check, seeds (INSERT), default admins (INSERT)
    login = client.post("/api/auth/login", json={"ci": "admin", "password": "Abcdefghijklmnop1"})
    result["login"] = login.status_code
    headers = {"Authorization": "Bearer " + login.json()["access_token"]}
    result["me"] = client.get("/api/auth/me", headers=headers).status_code
    result["change_password"] = client.put("/api/auth/change-password", headers=headers, json={
        "current_password": "Abcdefghijklmnop1", "new_password": "Zyxwvutsrqpon987"}).status_code  # UPDATE + INSERT log
    result["teachers"] = client.get("/api/teachers", headers=headers).status_code
db = SessionLocal()
try:
    result["worker_select"] = db.execute(text("SELECT 1")).scalar()
    result["notifications_cycle"] = sorted(notifications_runner.run_cycle(db))
    result["whatsapp_sweeps"] = [official_whatsapp_runner.sweep_expired_activations(db),
                                 official_whatsapp_runner.rollback_unleased(db)]
    db.commit()
finally:
    db.close()
print("RESULT " + json.dumps(result))
"""
    run = sh(sys.executable, "-c", script, cwd=BACKEND, env=env, check=False)
    assert run.returncode == 0, run.stderr[-3000:]
    result = json.loads(next(line for line in run.stdout.splitlines() if line.startswith("RESULT "))[7:])
    assert result["login"] == result["me"] == result["change_password"] == result["teachers"] == 200
    assert result["worker_select"] == 1 and result["notifications_cycle"] == ["delivered", "scheduled"]
    conn = boot(pg)
    assert query(conn, "SELECT count(*) FROM users WHERE role = 'admin'")[0][0] >= 1  # written by the runtime role
    conn.close()


def test_runtime_role_can_read_and_write_every_table_and_use_locks_and_extension_functions(pg, applied):
    conn = runtime_conn(pg)
    tables = [row[0] for row in query(conn, "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1")]
    assert len(tables) >= 80
    for table in tables:
        assert query(conn, f'SELECT count(*) FROM public."{table}"') is not None
        query(conn, f'DELETE FROM public."{table}" WHERE false')  # DELETE privilege without touching data
    query(conn, "INSERT INTO app_settings (key, value, description, updated_at) VALUES ('P2A_PROBE', '1', 'probe', now())")
    query(conn, "UPDATE app_settings SET value = '2' WHERE key = 'P2A_PROBE'")
    assert query(conn, "SELECT value FROM app_settings WHERE key = 'P2A_PROBE'") == [("2",)]
    query(conn, "DELETE FROM app_settings WHERE key = 'P2A_PROBE'")
    sequences = [row[0] for row in query(conn, "SELECT sequencename FROM pg_sequences WHERE schemaname = 'public' LIMIT 5")]
    for sequence in sequences:
        value = query(conn, f"SELECT nextval('public.\"{sequence}\"')")[0][0]
        query(conn, f"SELECT setval('public.\"{sequence}\"', {value})")
    conn.autocommit = False
    query(conn, "SELECT pg_advisory_xact_lock(42)")
    query(conn, "LOCK TABLE app_settings IN SHARE ROW EXCLUSIVE MODE")
    conn.rollback()
    conn.autocommit = True
    assert query(conn, "SELECT similarity('abc', 'abd') > 0")[0][0] is True  # pg_trgm function, EXECUTE
    assert query(conn, "SELECT count(*) FROM students WHERE lower(first_names || ' ' || last_names) LIKE '%zz%'") == [(0,)]  # trigram index
    assert query(conn, "SHOW statement_timeout") == [("30s",)]
    assert query(conn, "SHOW idle_in_transaction_session_timeout") == [("1min",)]
    conn.close()


DENIED = [
    "CREATE TABLE public.p2a_denied (id int)",
    "CREATE TABLE p2a_denied_default (id int)",
    "DROP TABLE public.users",
    "ALTER TABLE public.users ADD COLUMN p2a_denied int",
    "ALTER TABLE public.users DISABLE TRIGGER ALL",
    "TRUNCATE public.users",
    "CREATE INDEX p2a_denied_idx ON public.users (id)",
    "CREATE FUNCTION public.p2a_denied() RETURNS int LANGUAGE sql AS 'SELECT 1'",
    "CREATE SEQUENCE public.p2a_denied_seq",
    "DROP SEQUENCE public.users_id_seq",
    "DROP SCHEMA public CASCADE",
    "CREATE SCHEMA p2a_denied",
    "DROP EXTENSION pg_trgm",
    "CREATE EXTENSION IF NOT EXISTS hstore",
    "CREATE ROLE p2a_denied",
    "ALTER ROLE sipad_app SUPERUSER",
    "CREATE DATABASE p2a_denied",
    "SET ROLE sipad_owner",
    "SET ROLE sipad",
    "COMMENT ON TABLE public.users IS 'p2a'",
]


@pytest.mark.parametrize("statement", DENIED)
def test_runtime_role_cannot_change_the_schema_or_escalate(pg, applied, statement):
    before = snapshot(pg)
    conn = runtime_conn(pg)
    with pytest.raises(psycopg2.errors.InsufficientPrivilege):
        query(conn, statement)
    conn.close()
    assert snapshot(pg) == before
    check = boot(pg)
    assert query(check, "SELECT count(*) FROM pg_roles WHERE rolname = 'p2a_denied'") == [(0,)]
    assert query(check, "SELECT to_regclass('public.p2a_denied'), to_regclass('public.users')")[0][1] is not None
    check.close()


# ── owner role: migrations and default privileges ────────────────────────────────────────────────────────────────────


def test_owner_role_migrates_one_revision_back_and_new_objects_reach_the_runtime_role(pg, applied):
    owner_url = pg["url"]("sipad_owner", pg["secrets"]["owner"])
    alembic(owner_url, "downgrade", "-1")
    alembic(owner_url, "upgrade", "head")
    current = alembic(owner_url, "current").stdout + alembic(owner_url, "current").stderr
    assert "(head)" in current

    owner = pg["connect"]("sipad_owner", pg["secrets"]["owner"])()
    owner.autocommit = True
    query(owner, "CREATE TABLE public.p2a_probe (id serial PRIMARY KEY, v text)")
    query(owner, "CREATE FUNCTION public.p2a_probe_fn() RETURNS int LANGUAGE sql AS 'SELECT 7'")
    runtime = runtime_conn(pg)
    try:
        assert query(runtime, "INSERT INTO p2a_probe (v) VALUES ('x') RETURNING id") == [(1,)]
        query(runtime, "UPDATE p2a_probe SET v = 'y'")
        assert query(runtime, "SELECT v FROM p2a_probe") == [("y",)]
        assert query(runtime, "SELECT p2a_probe_fn()") == [(7,)]
        query(runtime, "DELETE FROM p2a_probe")
        with pytest.raises(psycopg2.errors.InsufficientPrivilege):
            query(runtime, "TRUNCATE p2a_probe")
        with pytest.raises(psycopg2.errors.InsufficientPrivilege):
            query(runtime, "DROP TABLE p2a_probe")
        # The owner role is not an administrator either.
        with pytest.raises(psycopg2.errors.InsufficientPrivilege):
            query(owner, "CREATE ROLE p2a_denied")
        with pytest.raises(psycopg2.errors.InsufficientPrivilege):
            query(owner, "CREATE DATABASE p2a_denied")
    finally:
        runtime.close()
        query(owner, "DROP TABLE IF EXISTS public.p2a_probe")
        query(owner, "DROP FUNCTION IF EXISTS public.p2a_probe_fn()")
        owner.close()
    assert report(operator(pg, "check", "--expected-head", pg["head"]).stdout, "before")["runtime_tables_missing_dml"] == 0


# ── server settings ──────────────────────────────────────────────────────────────────────────────────────────────────


def test_server_runs_with_the_compose_flags_and_logs_slow_statements(pg, applied):
    conn = boot(pg)
    conn.autocommit = True
    assert query(conn, "SHOW shared_preload_libraries") == [("pg_stat_statements",)]
    assert query(conn, "SHOW pg_stat_statements.track") == [("top",)]
    assert query(conn, "SHOW log_min_duration_statement") == [("500ms",)]
    query(conn, "SELECT pg_sleep(0.7)")
    assert query(conn, "SELECT count(*) FROM pg_stat_statements WHERE query LIKE '%pg_sleep%'")[0][0] >= 1
    conn.close()
    time.sleep(1)
    logs = sh("docker", "logs", CONTAINER).stderr
    assert re.search(rf"\[\d+\] {BOOT}@{DB} LOG:  duration: \d+\.\d+ ms  statement: SELECT pg_sleep", logs)


# ── rollback ─────────────────────────────────────────────────────────────────────────────────────────────────────────


def test_rollback_gives_everything_back_and_the_setup_can_be_applied_again(pg, applied):
    snap = snapshot(pg)
    dry = operator(pg, "rollback", "--dry-run")
    assert "transaction=ROLLBACK" in dry.stdout and snapshot(pg) == snap

    done = operator(pg, "rollback")
    assert report(done.stdout, "after")["relations_owned_by_owner"] == 0
    conn = boot(pg)
    assert query(conn, """SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                           WHERE n.nspname = 'public' AND c.relkind = 'r' AND pg_get_userbyid(c.relowner) <> %s""", (BOOT,)) == [(0,)]
    assert query(conn, "SELECT count(*) FROM pg_default_acl") == [(0,)]
    conn.close()
    denied = pg["connect"]("sipad_app", pg["secrets"]["runtime"])()
    with pytest.raises(psycopg2.errors.InsufficientPrivilege):
        query(denied, "SELECT count(*) FROM public.users")
    denied.close()

    operator(pg, "rollback")  # a rerun finds nothing left
    operator(pg, "apply", "--expected-head", pg["head"])
    assert snapshot(pg) == snap


# ── backups and restores stay on the bootstrap superuser ─────────────────────────────────────────────────────────────


def test_backup_and_restore_check_work_as_the_bootstrap_user_after_the_setup(pg, applied):
    """The exact pg_dump / pg_restore commands of backup.sh and verify-restore.sh, on the database after the setup."""
    sh("docker", "rm", "-f", "p2a-restore", check=False)
    sh("docker", "run", "-d", "--name", "p2a-restore", "--label", "p2a=1", "--network", "none", "--tmpfs",
       "/var/lib/postgresql/data:rw,size=1g", "-e", "POSTGRES_HOST_AUTH_METHOD=trust", "-e", "POSTGRES_DB=verify", IMAGE)
    try:
        for _ in range(90):
            ready = sh("docker", "exec", "p2a-restore", "pg_isready", "-U", "postgres", "-d", "verify", check=False)
            if ready.returncode == 0 and "init process complete" in sh("docker", "logs", "p2a-restore").stderr + sh("docker", "logs", "p2a-restore").stdout:
                break
            time.sleep(1)
        dump = sh("docker", "exec", CONTAINER, "sh", "-ec",
                  'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-acl', text=False)
        restored = subprocess.run(["docker", "exec", "-i", "p2a-restore", "pg_restore", "-U", "postgres", "-d", "verify",
                                   "--exit-on-error", "--no-owner", "--no-acl"], input=dump.stdout, capture_output=True, timeout=300)
        assert restored.returncode == 0, restored.stderr.decode()
        tables = "select count(*) from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'"
        live = sh("docker", "exec", "-i", CONTAINER, "sh", "-c", 'exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atq', input=tables).stdout
        copy = sh("docker", "exec", "-i", "p2a-restore", "psql", "-U", "postgres", "-d", "verify", "-Atq", input=tables).stdout
        assert live == copy and int(live) >= 80
        revision = sh("docker", "exec", "-i", "p2a-restore", "psql", "-U", "postgres", "-d", "verify", "-Atq",
                      input="select version_num from alembic_version").stdout.strip()
        assert revision == pg["head"]
    finally:
        sh("docker", "rm", "-f", "p2a-restore", check=False)


# ── apply-db-settings with a real Compose project ────────────────────────────────────────────────────────────────────


@pytest.fixture(scope="module")
def compose_project(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("p2a-compose")
    values = dict(
        POSTGRES_DB=DB, POSTGRES_USER=BOOT, POSTGRES_PASSWORD=secrets.token_hex(16),
        DB_RUNTIME_USER="sipad_app", DB_RUNTIME_PASSWORD=secrets.token_hex(16),
        DB_MIGRATOR_USER="sipad_owner", DB_MIGRATOR_PASSWORD=secrets.token_hex(16),
        IMAGE_TAG="t", APP_HOST_PORT="18080", CORS_ORIGINS='["https://x.example"]', JWT_SECRET="j" * 64,
        DOCENTE_DEFAULT_PASSWORD="Abcdefghijklmnop1", COMPOSE_PROJECT_NAME=PROJECT)
    env_file = write_env(tmp / "env", **values)
    # What production runs today: the same db service without the new command.
    (tmp / "old.yml").write_text('services:\n  db:\n    command: ["postgres"]\n')
    base = ["docker", "compose", "--env-file", str(env_file)]
    name = sh(*base, "--file", str(COMPOSE_FILE), "config", "--format", "json").stdout
    assert json.loads(name)["name"] == PROJECT  # never touches a project of the real deployment
    state = tmp / "state" / "backups"
    state.mkdir(parents=True)
    dump = state / "sipad-pre-migrate-test.dump"
    dump.write_bytes(b"not a real dump: the gate only checks the checksum and the age")
    sh("bash", "-c", f"cd {state} && sha256sum {dump.name} > {dump.name}.sha256")
    try:
        sh(*base, "--file", str(COMPOSE_FILE), "--file", str(tmp / "old.yml"), "up", "--detach", "--no-deps", "--no-build", "db")
        yield {"base": base, "env_file": env_file, "state": tmp / "state", "dump": dump, "user": BOOT}
    finally:
        sh(*base, "--file", str(COMPOSE_FILE), "--file", str(tmp / "old.yml"), "down", "--volumes", "--remove-orphans", check=False)


def container_id(project):
    return sh(*project["base"], "--file", str(COMPOSE_FILE), "ps", "-q", "db").stdout.strip()


def test_apply_db_settings_recreates_only_db_once_and_a_later_deploy_does_not(compose_project):
    project = compose_project
    wait_container_healthy(project)
    first = container_id(project)
    exec_sql = lambda sql, cid: sh("docker", "exec", "-i", cid, "sh", "-c",  # noqa: E731
                                    'exec psql -X -Atq -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1', input=sql).stdout
    exec_sql("CREATE TABLE p2a_marker AS SELECT 1 AS id", first)
    assert exec_sql("SHOW shared_preload_libraries", first).strip() == ""

    env = {"PATH": os.environ["PATH"], "HOME": os.environ.get("HOME", "/tmp"), "ENV_FILE": str(project["env_file"]),
           "STATE_DIR": str(project["state"]), "COMPOSE_FILE": str(COMPOSE_FILE)}
    refused = subprocess.run(["bash", str(OPERATOR), "apply-db-settings"], capture_output=True, text=True, env=env, timeout=300)
    assert refused.returncode == 1 and "PREMIGRATION_BACKUP_PATH" in refused.stderr
    assert container_id(project) == first  # the gate stops before anything is touched

    env.update(PREMIGRATION_BACKUP_PATH=str(project["dump"]), CONFIRM_EXTERNAL_BACKUP="YES")
    ran = subprocess.run(["bash", str(OPERATOR), "apply-db-settings"], capture_output=True, text=True, env=env, timeout=600)
    assert ran.returncode == 0, ran.stdout + ran.stderr
    assert "db.pg_stat_statements_preloaded=yes" in ran.stdout and "db.compose_config_matches_running_container=yes" in ran.stdout
    second = container_id(project)
    assert second != first  # recreated from the new compose file
    assert exec_sql("SELECT count(*) FROM p2a_marker", second).strip() == "1"  # data kept (named volume)
    assert exec_sql("SHOW shared_preload_libraries", second).strip() == "pg_stat_statements"
    assert exec_sql("SELECT count(*) FROM pg_extension WHERE extname = 'pg_stat_statements'", second).strip() == "1"

    # A release deploy runs `compose up` with this compose file and the same environment: db is not recreated.
    sh(*project["base"], "--file", str(COMPOSE_FILE), "up", "--detach", "--no-deps", "--no-build", "db")
    assert container_id(project) == second
    again = subprocess.run(["bash", str(OPERATOR), "apply-db-settings"], capture_output=True, text=True, env=env, timeout=300)
    assert again.returncode == 0 and "nothing to restart" in again.stdout
    assert container_id(project) == second
    exec_sql("DROP TABLE p2a_marker", second)


def test_empty_database_setup_lets_the_owner_role_build_the_schema(compose_project):
    """A new server: the roles exist before Alembic runs, so the migrate service can create the schema as the owner."""
    project = compose_project
    env = {"PATH": os.environ["PATH"], "HOME": os.environ.get("HOME", "/tmp"), "ENV_FILE": str(project["env_file"])}
    without_flag = subprocess.run(["bash", str(OPERATOR), "apply", "--expected-head", "0" * 12], capture_output=True,
                                  text=True, env=env, timeout=300)
    assert without_flag.returncode != 0  # no alembic_version: refused unless --empty-database says so
    ran = subprocess.run(["bash", str(OPERATOR), "apply", "--empty-database"], capture_output=True, text=True, env=env,
                         timeout=300)
    assert ran.returncode == 0, ran.stdout + ran.stderr
    values = dict(line.split("=", 1) for line in project["env_file"].read_text().splitlines())
    cid = container_id(project)

    def as_role(role, password, sql):
        return sh("docker", "exec", "-i", "-e", f"PGPASSWORD={values[password]}", cid, "psql", "-X", "-Atq", "-h", "127.0.0.1",
                  "-U", values[role], "-d", DB, "-v", "ON_ERROR_STOP=1", input=sql, check=False)

    created = as_role("DB_MIGRATOR_USER", "DB_MIGRATOR_PASSWORD", "CREATE TABLE public.p2a_new (id serial PRIMARY KEY, v text)")
    assert created.returncode == 0, created.stderr
    inserted = as_role("DB_RUNTIME_USER", "DB_RUNTIME_PASSWORD", "INSERT INTO public.p2a_new (v) VALUES ('x') RETURNING id")
    assert inserted.returncode == 0 and inserted.stdout.strip().startswith("1"), inserted.stderr
    assert as_role("DB_RUNTIME_USER", "DB_RUNTIME_PASSWORD", "CREATE TABLE public.p2a_denied (id int)").returncode != 0
    assert as_role("DB_MIGRATOR_USER", "DB_MIGRATOR_PASSWORD", "CREATE EXTENSION IF NOT EXISTS pg_trgm").returncode == 0


def wait_container_healthy(project):
    deadline = time.time() + 120
    while time.time() < deadline:
        status = sh("docker", "inspect", "--format", "{{.State.Health.Status}}", container_id(project)).stdout.strip()
        if status == "healthy":
            return
        time.sleep(2)
    raise AssertionError("compose db did not become healthy")
