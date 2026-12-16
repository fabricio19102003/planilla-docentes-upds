#!/usr/bin/env bash
# Proves that a backup restores. Exit 0 only when pg_restore succeeds and the restored database looks like the real one.
#
#   verify-restore.sh                         weekly, on the VPS (root cron). No private key exists there, so it:
#                                             1. checks the newest encrypted backup is recent, matches its SHA-256 and is
#                                                addressed to the configured recipient key (no decryption needed), and
#                                             2. streams a FRESH pg_dump -Fc of the live database into a throwaway
#                                                PostgreSQL container and checks the result. The dump never touches disk.
#   verify-restore.sh --file BACKUP [--identity KEY]
#                                             operator drill, on a machine that holds the private key: decrypts BACKUP
#                                             (gpg uses the local keyring; age needs --identity) and restores it into a
#                                             throwaway container. This is the only check that proves the encrypted
#                                             off-VPS copy itself is recoverable.
#
# Checks: pg_restore exit 0 with --exit-on-error, the number of public tables (equal to the live database in the weekly
# mode, at least 1 in drill mode) and VERIFY_TABLES each having rows. The throwaway container has no network.
set -Eeuo pipefail

# shellcheck disable=SC2034 # read by log() in backup-common.sh
LOG_TAG="sipad-verify"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=backup-common.sh
source "$SCRIPT_DIR/backup-common.sh"

DEFAULT_PG_IMAGE="postgres:16.6-alpine3.21"
VERIFY_CONTAINER=""
STATUS_FILE=""

usage() {
  sed -n '2,16p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
  exit 2
}

on_exit() {
  local rc=$?
  if [[ -n "$VERIFY_CONTAINER" ]]; then
    docker rm -f "$VERIFY_CONTAINER" >/dev/null 2>&1 || true
  fi
  if ((rc != 0)) && [[ -n "$STATUS_FILE" ]]; then
    write_status "$STATUS_FILE" "result=failed" "exit=$rc" || true
  fi
}
trap on_exit EXIT

source_psql() {
  docker exec -i "$SIPAD_DB_CONTAINER" sh -c 'exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atq'
}

verify_psql() {
  docker exec -i "$VERIFY_CONTAINER" psql -U postgres -d verify -Atq -v ON_ERROR_STOP=1
}

TABLES_SQL="select count(*) from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'"

start_throwaway() {
  local image="$1"
  # Leftovers from a run that was killed before its trap could remove the container.
  docker ps -aq --filter label=sipad-verify=1 | xargs -r docker rm -f >/dev/null
  VERIFY_CONTAINER="sipad-verify-$$"
  docker run -d --name "$VERIFY_CONTAINER" --label sipad-verify=1 --network none --memory 1g --pids-limit 256 \
    --security-opt no-new-privileges:true --shm-size 128m --tmpfs /var/lib/postgresql/data:rw,size=2g \
    -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=verify "$image" >/dev/null
  local i
  for ((i = 1; i <= 90; i++)); do
    if docker logs "$VERIFY_CONTAINER" 2>&1 | grep -q 'PostgreSQL init process complete' &&
      docker exec "$VERIFY_CONTAINER" pg_isready -U postgres -d verify -q; then
      return 0
    fi
    sleep 1
  done
  docker logs --tail 20 "$VERIFY_CONTAINER" >&2 || true
  die "Throwaway PostgreSQL did not become ready"
}

# restore_from_stdin: reads a custom-format dump on stdin into the throwaway database.
restore_from_stdin() {
  timeout "$VERIFY_TIMEOUT" docker exec -i "$VERIFY_CONTAINER" \
    pg_restore -U postgres -d verify --exit-on-error --no-owner --no-acl
}

check_restored() {
  local expected_tables="${1:-}" tables table rows summary="" revision
  tables="$(verify_psql <<<"$TABLES_SQL")"
  if [[ -n "$expected_tables" ]]; then
    [[ "$tables" == "$expected_tables" ]] || die "Restored database has $tables tables, the live database has $expected_tables"
  fi
  ((tables >= 1)) || die "Restored database has no tables"
  for table in $VERIFY_TABLES; do
    [[ "$table" =~ ^[a-z_][a-z0-9_]*$ ]] || die "Invalid table name in VERIFY_TABLES: $table"
    rows="$(verify_psql <<<"select count(*) from public.\"$table\"")" || die "Restored database has no readable table $table"
    ((rows > 0)) || die "Restored table $table has no rows"
    summary+=" $table=$rows"
  done
  revision="$(verify_psql <<<"select string_agg(version_num, ',') from alembic_version" 2>/dev/null || true)"
  RESULT_SUMMARY="tables=$tables$summary alembic=${revision:-unknown}"
}

weekly_check() {
  require_command sha256sum
  [[ -d "$BACKUP_DIR" ]] || die "Backup directory not found: $BACKUP_DIR"
  STATUS_FILE="$BACKUP_DIR/last_verify.status"
  exec 9>"$BACKUP_DIR/.lock"
  flock -n 9 || die "Another backup or verification is running (lock $BACKUP_DIR/.lock)"

  docker inspect --format '{{.State.Running}}' "$SIPAD_DB_CONTAINER" 2>/dev/null | grep -qx true ||
    die "Database container is not running: $SIPAD_DB_CONTAINER"

  local latest path age_hours image expected
  latest="$(list_backups | head -n 1)"
  [[ -n "$latest" ]] || die "No backups found in $BACKUP_DIR"
  path="$BACKUP_DIR/$latest"
  age_hours=$((($(date +%s) - $(stat -c '%Y' "$path")) / 3600))
  ((age_hours <= MAX_BACKUP_AGE_HOURS)) || die "Newest backup $latest is $age_hours h old (limit $MAX_BACKUP_AGE_HOURS h): the daily backup is not running"
  (cd "$BACKUP_DIR" && sha256sum --check --status -- "$latest.sha256") || die "Checksum mismatch for $latest"
  check_encrypted_artifact "$path" || die "$latest is not an encrypted backup addressed to the configured recipient key"
  info "Newest backup $latest is ${age_hours}h old, its checksum matches and it is addressed to the recipient key"

  image="${VERIFY_PG_IMAGE:-$(docker inspect --format '{{.Config.Image}}' "$SIPAD_DB_CONTAINER")}"
  expected="$(source_psql <<<"$TABLES_SQL")"
  info "Restoring a fresh dump of $SIPAD_DB_CONTAINER into a throwaway $image container"
  start_throwaway "$image"

  set +e
  docker exec "$SIPAD_DB_CONTAINER" sh -ec 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-acl' |
    restore_from_stdin
  local -a codes=("${PIPESTATUS[@]}")
  set -e
  ((codes[0] == 0)) || die "pg_dump of the live database failed (exit ${codes[0]})"
  ((codes[1] == 0)) || die "pg_restore failed in the throwaway database (exit ${codes[1]})"

  check_restored "$expected"
  write_status "$STATUS_FILE" "result=ok" "backup=$latest" "summary=\"$RESULT_SUMMARY\""
  info "Restore verification OK: $RESULT_SUMMARY (newest backup: $latest)"
}

drill_check() {
  local file="$1" identity="$2" image
  [[ -f "$file" ]] || die "Backup file not found: $file"
  if [[ -f "$file.sha256" ]]; then
    (cd "$(dirname -- "$file")" && sha256sum --check --status -- "$(basename -- "$file").sha256") || die "Checksum mismatch for $file"
  fi
  image="${VERIFY_PG_IMAGE:-$DEFAULT_PG_IMAGE}"
  info "Decrypting $file and restoring it into a throwaway $image container"
  start_throwaway "$image"

  set +e
  case "$file" in
    *.gpg) gpg --batch --no-tty --quiet --decrypt -- "$file" ;;
    *.age)
      [[ -n "$identity" ]] || die "An .age backup needs --identity <private key file>"
      age --decrypt --identity "$identity" -- "$file"
      ;;
    *) die "Unsupported backup extension (expected .gpg or .age): $file" ;;
  esac | restore_from_stdin
  local -a codes=("${PIPESTATUS[@]}")
  set -e
  ((codes[0] == 0)) || die "Decryption failed (exit ${codes[0]}): is the private key available on this machine?"
  ((codes[1] == 0)) || die "pg_restore failed in the throwaway database (exit ${codes[1]})"

  check_restored ""
  info "Restore drill OK: $RESULT_SUMMARY (file: $(basename -- "$file"))"
}

main() {
  local file="" identity=""
  while (($#)); do
    case "$1" in
      --file) file="${2:-}"; [[ -n "$file" ]] || usage; shift 2 ;;
      --identity) identity="${2:-}"; [[ -n "$identity" ]] || usage; shift 2 ;;
      -h | --help) usage ;;
      *) usage ;;
    esac
  done

  load_config
  require_command docker
  require_command timeout
  if [[ -n "$file" ]]; then
    case "$file" in *.age) require_command age ;; *) require_command gpg ;; esac
    drill_check "$file" "$identity"
  else
    require_command flock
    require_command "$BACKUP_ENCRYPTION"
    weekly_check
  fi
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
