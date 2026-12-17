#!/usr/bin/env bash
# One-time database role setup and Postgres settings, run by the operator on the VPS (phase2-hardening S1 + S3).
# Roles: the bootstrap superuser (POSTGRES_USER, untouched), the owner role (DB_MIGRATOR_USER, Alembic only) and the
# runtime role (DB_RUNTIME_USER, DML only, used by the backend and every worker). See DEPLOYMENT.md, "Database roles".
#
# Usage: db-roles-setup.sh <mode> [options]
#   check                        read-only report of roles, ownership, privileges and db settings (counts only, each
#                                printed as before.<key>=N); says so when `apply` has to run (a new server, or after a
#                                database restore, which brings back no owners and no grants)
#   apply-db-settings            recreate ONLY the db service when its compose configuration changed (pg_stat_statements
#                                preload, slow query log), then CREATE EXTENSION pg_stat_statements. Needs the same fresh
#                                backup gate as migrate.sh: PREMIGRATION_BACKUP_PATH + CONFIRM_EXTERNAL_BACKUP=YES.
#   apply [--dry-run]            create the roles, move ownership of schema public to the owner role, grant the runtime
#                                role, set default privileges and role timeouts. One transaction; --dry-run rolls it back.
#                                Refuses when Alembic is not at head.
#   rollback [--dry-run] [--drop-roles]
#                                give every object back to the bootstrap role and remove all privileges of both roles
# Options:
#   --expected-head REV[,REV]    Alembic head(s) the database must be on (default: `alembic heads` of the backend image of
#                                IMAGE_TAG in the env file, started with `compose run`; that image must exist locally)
#   --empty-database             apply: a new server whose database has no tables yet; creates the roles so that Alembic
#                                (migrate service) can build the schema as the owner role. No Alembic head is needed.
#   --reset-passwords            apply: set the passwords of roles that already exist (rotation)
#   --monitor-role NAME          apply: also GRANT pg_read_all_stats to this existing role (reads pg_stat_statements)
#   --release-dir DIR            apply-db-settings: use DIR/deploy/compose.production.yml and its .env.production
# Environment: ENV_FILE (default deploy/.env.production, mode 600), SIPAD_DB_CONTAINER (default: the compose db service).
#
# Passwords are read from the env file and travel to psql on stdin only; they are never printed or put on a command
# line. Output is counts and yes/no flags.
set -Eeuo pipefail

OPERATOR_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

usage() {
  sed -n '2,/^set -Eeuo/p' "${BASH_SOURCE[0]}" | sed '/^set -Eeuo/d; /^# Passwords are read/,$d; s/^# \{0,1\}//' >&2
  exit 2
}

mode="${1:-}"
[[ -n "$mode" ]] || usage
shift
case "$mode" in
  -h | --help) usage ;;
  check | apply | apply-db-settings | rollback) ;;
  *) usage ;;
esac

dry_run=0 reset_passwords=0 drop_roles=0 allow_empty=0 expected_heads="" monitor_role="" release_dir=""
while (($#)); do
  case "$1" in
    --dry-run) dry_run=1; shift ;;
    --reset-passwords) reset_passwords=1; shift ;;
    --drop-roles) drop_roles=1; shift ;;
    --empty-database) allow_empty=1; shift ;;
    --expected-head) expected_heads="${2:-}"; [[ -n "$expected_heads" ]] || usage; shift 2 ;;
    --monitor-role) monitor_role="${2:-}"; [[ -n "$monitor_role" ]] || usage; shift 2 ;;
    --release-dir) release_dir="${2:-}"; [[ -n "$release_dir" ]] || usage; shift 2 ;;
    *) usage ;;
  esac
done

if [[ -n "$release_dir" ]]; then
  release_dir="$(realpath "$release_dir")"
  : "${COMPOSE_FILE:=$release_dir/deploy/compose.production.yml}"
  : "${ENV_FILE:=$release_dir/deploy/.env.production}"
  : "${STATE_DIR:=$release_dir/deploy/state}"
  export COMPOSE_FILE ENV_FILE STATE_DIR
fi

# shellcheck source=../scripts/common.sh
source "$OPERATOR_DIR/../scripts/common.sh"
SQL_DIR="$DEPLOY_DIR/sql"

require_file "$ENV_FILE"
ensure_private_env
case "$mode" in check | apply | rollback) validate_db_role_settings ;; esac
require_command docker

db_container() {
  if [[ -n "${SIPAD_DB_CONTAINER:-}" ]]; then
    printf '%s' "$SIPAD_DB_CONTAINER"
  else
    compose ps -q db
  fi
}

require_running_db() {
  container="$(db_container)"
  [[ -n "$container" ]] || die "The db container does not exist; start it first (compose up -d db)"
  docker inspect --format '{{.State.Running}}' "$container" 2>/dev/null | grep -qx true || die "The db container is not running"
}

# psql runs inside the db container as the bootstrap superuser; everything arrives on stdin.
run_psql() {
  docker exec -i "$container" sh -c 'exec psql -X -q -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1'
}

# \set lines for the SQL files. Role names and passwords were validated as [a-z0-9_] / URI-safe, so single quotes are safe.
psql_variables() {
  printf '\\set owner_role %s\n' "'$(env_value DB_MIGRATOR_USER)'"
  printf '\\set runtime_role %s\n' "'$(env_value DB_RUNTIME_USER)'"
  printf '\\set owner_password %s\n' "'$(env_value DB_MIGRATOR_PASSWORD)'"
  printf '\\set runtime_password %s\n' "'$(env_value DB_RUNTIME_PASSWORD)'"
  printf '\\set expected_heads %s\n' "'$expected_heads'"
  printf '\\set reset_passwords %s\n' "$reset_passwords"
  printf '\\set drop_roles %s\n' "$drop_roles"
  printf '\\set allow_empty %s\n' "$allow_empty"
  printf '\\set changes %s\n' "$changes"
  printf '\\set finish %s\n' "$finish"
  if [[ -n "$monitor_role" ]]; then
    printf '\\set monitor_role %s\n' "'$monitor_role'"
  fi
}

run_sql_file() {
  local file="$1"
  { psql_variables; cat "$file"; } | run_psql || die "$(basename "$file") failed; the transaction was rolled back and nothing was changed"
}

# Reads the `check` report on stdin: succeeds when the owner/runtime setup is not (completely) in place.
check_needs_apply() {
  awk -F= '
    /^before\.[a-z_]+_not_owned_by_owner=/ || /^before\.runtime_(tables_missing_dml|tables_extra_privileges|sequences_missing_privileges|alembic_version_not_read_only)=/ { if ($2 > 0) bad = 1 }
    /^before\.(owner_role_present|runtime_role_present)=0$/ { bad = 1 }
    /^before\.default_privileges_ok=/ { if ($2 != 3) bad = 1 }
    END { exit !bad }'
}

resolve_expected_heads() {
  if ((allow_empty)); then
    expected_heads="none"
    return
  fi
  [[ -z "$expected_heads" ]] || { [[ "$expected_heads" =~ ^[0-9a-f,]+$ ]] || die "--expected-head must be revision ids separated by commas"; return; }
  info "Reading the packaged Alembic head(s) from the backend image"
  expected_heads="$(compose run --rm --no-deps -T backend alembic heads 2>/dev/null | awk '/\(head\)/ { print $1 }' | paste -sd, -)"
  [[ "$expected_heads" =~ ^[0-9a-f,]+$ ]] || die "Could not read the Alembic head from the backend image; pass --expected-head"
}

# Same gate as deploy/scripts/migrate.sh: the database is about to be restarted, so a fresh backup must exist and have been copied.
require_fresh_backup() {
  local backup_path="${PREMIGRATION_BACKUP_PATH:-}" backup_root age
  [[ -n "$backup_path" ]] || die "Set PREMIGRATION_BACKUP_PATH to the fresh backup produced by deploy/scripts/backup.sh"
  backup_path="$(realpath -m "$backup_path")"
  backup_root="$(realpath -m "$STATE_DIR/backups")"
  [[ "$backup_path" == "$backup_root"/* ]] || die "PREMIGRATION_BACKUP_PATH must be inside $backup_root"
  require_file "$backup_path"
  require_file "$backup_path.sha256"
  [[ "${CONFIRM_EXTERNAL_BACKUP:-}" == "YES" ]] ||
    die "Set CONFIRM_EXTERNAL_BACKUP=YES after this exact backup and checksum are copied to approved external storage"
  (cd "$(dirname "$backup_path")" && sha256sum --check --status "$(basename "$backup_path").sha256") || die "Backup checksum mismatch"
  age=$(( $(date +%s) - $(stat -c '%Y' "$backup_path") ))
  (( age <= 86400 )) || die "The backup is older than 24 hours; create and externally copy a fresh one"
}

db_config_state() {
  local want have
  want="$(compose config --hash db 2>/dev/null | awk '{ print $NF }')" || want=""
  have="$(docker inspect --format '{{ index .Config.Labels "com.docker.compose.config-hash" }}' "$container" 2>/dev/null)" || have=""
  if [[ -z "$want" || -z "$have" ]]; then
    printf 'unknown'
  elif [[ "$want" == "$have" ]]; then
    printf 'yes'
  else
    printf 'no'
  fi
}

report_db_settings() {
  local preload
  preload="$(printf 'SHOW shared_preload_libraries;\n' | docker exec -i "$container" sh -c 'exec psql -X -Atq -U "$POSTGRES_USER" -d "$POSTGRES_DB"')"
  if [[ ",${preload// /}," == *",pg_stat_statements,"* ]]; then
    printf 'db.pg_stat_statements_preloaded=yes\n'
  else
    printf 'db.pg_stat_statements_preloaded=no\n'
  fi
  printf 'db.compose_config_matches_running_container=%s\n' "$(db_config_state)"
}

apply_db_settings() {
  require_fresh_backup
  container="$(db_container)"
  local before after
  before="${container:-}"
  info "Database settings (pg_stat_statements preload, slow query log): only the db service is touched"
  if [[ -n "$container" && "$(db_config_state)" == "yes" ]]; then
    info "The running db container already matches the compose configuration; nothing to restart"
  else
    info "Recreating the db service from $COMPOSE_FILE (the database is unavailable for about 20-40 seconds)"
    compose up --detach --no-build --no-deps db
    wait_for_healthy db 90
    container="$(db_container)"
    [[ "$container" != "$before" ]] && info "db was recreated" || info "db was restarted in place"
  fi
  require_running_db
  after="$(db_config_state)"
  printf 'db.compose_config_matches_running_container=%s\n' "$after"
  [[ "$after" != "no" ]] || die "The db container still differs from the compose configuration"
  docker exec -i "$container" sh -c 'exec psql -X -Atq -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' >/dev/null <<'SQL' ||
SET client_min_messages = warning;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA public;
SELECT count(*) FROM pg_stat_statements;
SQL
    die "pg_stat_statements is not usable: shared_preload_libraries does not include it"
  report_db_settings
  info "Database settings applied. A release deploy that uses this compose file will not recreate db"
}

case "$mode" in
  check)
    require_running_db
    changes=0 finish=ROLLBACK
    resolve_expected_heads
    info "Read-only report (nothing is changed)"
    report="$(run_sql_file "$SQL_DIR/db-roles-setup.sql")"
    printf '%s\n' "$report"
    report_db_settings
    if check_needs_apply <<<"$report"; then
      info "The roles are not (fully) in place: owners or grants are missing. On a new server, or after a restore (pg_restore --no-owner --no-acl brings back neither), run deploy/operators/db-roles-setup.sh apply (add --expected-head REV when the backend image is not the one to read it from) before starting the backend; until then the runtime role gets permission denied"
    fi
    ;;
  apply)
    require_running_db
    changes=1 finish=COMMIT
    ((dry_run == 0)) || finish=ROLLBACK
    resolve_expected_heads
    if ((dry_run)); then info "Dry run: everything is applied inside one transaction and rolled back"; else info "Applying the database roles in one transaction"; fi
    run_sql_file "$SQL_DIR/db-roles-setup.sql"
    if ((dry_run)); then info "Dry run finished; nothing was changed"; else info "Database roles applied; deploy the release that uses DB_RUNTIME_USER / DB_MIGRATOR_USER next"; fi
    ;;
  apply-db-settings)
    apply_db_settings
    ;;
  rollback)
    require_running_db
    changes=1 finish=COMMIT
    ((dry_run == 0)) || finish=ROLLBACK
    expected_heads=""
    info "Giving the objects of the owner role back to the bootstrap role (the application must already use the bootstrap credentials)"
    run_sql_file "$SQL_DIR/db-roles-rollback.sql"
    ;;
esac
