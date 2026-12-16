#!/usr/bin/env bash
# Daily encrypted PostgreSQL backup for the UPDS Cobija VPS. Run as root from cron (see DEPLOYMENT.md, "Scheduled backups").
#
#   pg_dump -Fc (inside the db container)  ->  gpg/age public-key encryption  ->  BACKUP_DIR  ->  retention  ->  off-VPS copy
#
# The plaintext dump only ever exists in a pipe. Exit status is non-zero, with one ERROR line, if any step fails.
set -Eeuo pipefail

# shellcheck disable=SC2034 # read by log() in backup-common.sh
LOG_TAG="sipad-backup"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=backup-common.sh
source "$SCRIPT_DIR/backup-common.sh"

# Keep the newest backup of each of the last KEEP_DAILY days, KEEP_WEEKLY ISO weeks and KEEP_MONTHLY months; delete
# every other backup this script created (and its checksum). Files that do not match the backup naming are never touched.
apply_retention() {
  local -a files
  local -A keep seen_day seen_week seen_month
  local name stamp day week month nd=0 nw=0 nm=0 removed=0

  mapfile -t files < <(list_backups)
  for name in "${files[@]}"; do
    stamp="${name#sipad-}"
    day="${stamp:0:8}"
    month="${day:0:6}"
    week="$(date -u -d "$day" +'%G-%V')"
    if [[ -z "${seen_day[$day]:-}" ]]; then
      seen_day[$day]=1
      if ((nd < KEEP_DAILY)); then keep[$name]=1; nd=$((nd + 1)); fi
    fi
    if [[ -z "${seen_week[$week]:-}" ]]; then
      seen_week[$week]=1
      if ((nw < KEEP_WEEKLY)); then keep[$name]=1; nw=$((nw + 1)); fi
    fi
    if [[ -z "${seen_month[$month]:-}" ]]; then
      seen_month[$month]=1
      if ((nm < KEEP_MONTHLY)); then keep[$name]=1; nm=$((nm + 1)); fi
    fi
  done

  for name in "${files[@]}"; do
    [[ -n "${keep[$name]:-}" ]] && continue
    rm -f -- "$BACKUP_DIR/$name" "$BACKUP_DIR/$name.sha256"
    removed=$((removed + 1))
  done
  info "Retention ${KEEP_DAILY}d/${KEEP_WEEKLY}w/${KEEP_MONTHLY}m: kept ${#keep[@]} of ${#files[@]} backups, removed $removed"
}

# OFFSITE_COMMAND is run by bash with the encrypted file as $1 and its checksum as $2; BACKUP_DIR is exported.
offsite_copy() {
  local file="$1" checksum="$2"
  if [[ -z "$OFFSITE_COMMAND" ]]; then
    warn "OFFSITE COPY IS DISABLED: this backup lives only on this VPS and does not survive losing the server or its disk. Set OFFSITE_COMMAND in $SIPAD_BACKUP_CONFIG."
    OFFSITE_RESULT="disabled"
    return 0
  fi
  export BACKUP_DIR
  if ! timeout "$OFFSITE_TIMEOUT" bash -c "$OFFSITE_COMMAND" sipad-offsite "$file" "$checksum"; then
    OFFSITE_RESULT="failed"
    return 1
  fi
  OFFSITE_RESULT="ok"
}

on_exit() {
  local rc=$?
  [[ -z "${PARTIAL_FILE:-}" ]] || rm -f -- "$PARTIAL_FILE"
  if ((rc != 0)) && [[ -n "${STATUS_FILE:-}" ]]; then
    write_status "$STATUS_FILE" "result=failed" "exit=$rc" "offsite=${OFFSITE_RESULT:-skipped}" || true
  fi
}

main() {
  load_config
  require_command docker
  require_command sha256sum
  require_command flock
  require_command timeout
  require_command "$BACKUP_ENCRYPTION"

  umask 077
  mkdir -p -- "$BACKUP_DIR"
  chmod 700 -- "$BACKUP_DIR"
  exec 9>"$BACKUP_DIR/.lock"
  flock -n 9 || die "Another backup or verification is running (lock $BACKUP_DIR/.lock)"

  # Globals on purpose: the EXIT trap reads them whichever step (or die) ends the script.
  STATUS_FILE="$BACKUP_DIR/last_backup.status"
  OFFSITE_RESULT="skipped"
  PARTIAL_FILE=""
  trap on_exit EXIT

  docker inspect --format '{{.State.Running}}' "$SIPAD_DB_CONTAINER" 2>/dev/null | grep -qx true ||
    die "Database container is not running: $SIPAD_DB_CONTAINER"

  local timestamp name path tmp checksum bytes
  timestamp="$(date -u +'%Y%m%dT%H%M%SZ')"
  name="sipad-$timestamp.dump.$(backup_extension)"
  path="$BACKUP_DIR/$name"
  tmp="$path.partial"
  checksum="$path.sha256"
  PARTIAL_FILE="$tmp"

  info "Dumping $SIPAD_DB_CONTAINER with pg_dump -Fc and encrypting with $BACKUP_ENCRYPTION"
  # Credentials are expanded by the container's own shell (single quotes): nothing secret on this command line or in logs.
  set +e
  docker exec "$SIPAD_DB_CONTAINER" sh -ec 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-acl' |
    encrypt_stream >"$tmp"
  local -a codes=("${PIPESTATUS[@]}")
  set -e
  if ((codes[0] != 0 || codes[1] != 0)); then
    die "pg_dump or encryption failed (pg_dump exit ${codes[0]}, encrypt exit ${codes[1]}); no backup was kept"
  fi

  bytes="$(stat -c '%s' "$tmp")"
  ((bytes > 1024)) || die "Encrypted backup is implausibly small ($bytes bytes); no backup was kept"
  check_encrypted_artifact "$tmp" || die "Encrypted backup is not addressed to the configured recipient key; no backup was kept"

  mv -- "$tmp" "$path"
  (cd "$BACKUP_DIR" && sha256sum -- "$name" >"$name.sha256")
  info "Backup written: $name ($bytes bytes)"

  apply_retention

  if ! offsite_copy "$path" "$checksum"; then
    die "Off-VPS copy failed (OFFSITE_COMMAND exited non-zero); the backup exists locally as $name"
  fi
  [[ "$OFFSITE_RESULT" == ok ]] && info "Off-VPS copy completed"

  write_status "$STATUS_FILE" "result=ok" "file=$name" "bytes=$bytes" "offsite=$OFFSITE_RESULT"
  trap - EXIT
  [[ -z "$PARTIAL_FILE" ]] || rm -f -- "$PARTIAL_FILE"
  info "Backup finished: $name offsite=$OFFSITE_RESULT"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
