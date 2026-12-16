#!/usr/bin/env bash
# Integration test for backup-cron.sh and verify-restore.sh against a DISPOSABLE PostgreSQL container (never production).
#
#   SIPAD_DB_CONTAINER=sipad-qa-db deploy/scripts/test-backup-restore.sh
#
# Needs docker, gpg, an already running container that has POSTGRES_USER/POSTGRES_DB set and tables users, students,
# teachers, alembic_version with rows (the QA copy), and the postgres image that container uses available locally.
# Everything it creates lives in a fresh mktemp directory (throwaway GNUPGHOME and key included) removed at the end.
# shellcheck disable=SC2016,SC2031 # single-quoted OFFSITE_COMMAND is intentional; the retention case sources the script in a subshell
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
CONTAINER="${SIPAD_DB_CONTAINER:-sipad-qa-db}"
SCRATCH="$(mktemp -d)"
PASS=0
FAIL=0

cleanup() {
  GNUPGHOME="$SCRATCH/gpg-operator" gpgconf --kill all >/dev/null 2>&1 || true
  GNUPGHOME="$SCRATCH/gpg-vps" gpgconf --kill all >/dev/null 2>&1 || true
  [[ -n "$SCRATCH" && -d "$SCRATCH" ]] && rm -rf -- "$SCRATCH"
}
trap cleanup EXIT

ok() { PASS=$((PASS + 1)); printf 'PASS %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf 'FAIL %s\n' "$1"; }
check() { # check <description> <command...>
  local description="$1"
  shift
  if "$@"; then ok "$description"; else bad "$description"; fi
}

mkdir -p "$SCRATCH/gpg-operator" "$SCRATCH/gpg-vps" "$SCRATCH/offsite"
chmod 700 "$SCRATCH/gpg-operator" "$SCRATCH/gpg-vps"

# The operator's machine owns the key pair; the VPS only ever receives the public half.
GNUPGHOME="$SCRATCH/gpg-operator" gpg --batch --quiet --passphrase '' --quick-generate-key 'Backup Test <backup-test@example.invalid>' default default never
GNUPGHOME="$SCRATCH/gpg-operator" gpg --batch --quiet --armor --export 'backup-test@example.invalid' >"$SCRATCH/recipient.pub"
GNUPGHOME="$SCRATCH/gpg-operator" gpg --batch --quiet --quick-generate-key 'Other <other@example.invalid>' default default never
GNUPGHOME="$SCRATCH/gpg-operator" gpg --batch --quiet --armor --export 'other@example.invalid' >"$SCRATCH/other.pub"

export GNUPGHOME="$SCRATCH/gpg-vps"
export SIPAD_BACKUP_CONFIG="$SCRATCH/absent.env"
export SIPAD_DB_CONTAINER="$CONTAINER"
export BACKUP_DIR="$SCRATCH/backups"
export BACKUP_RECIPIENT_FILE="$SCRATCH/recipient.pub"
unset OFFSITE_COMMAND || true

DB_PASSWORD="$(docker exec "$CONTAINER" sh -c 'printf %s "${POSTGRES_PASSWORD:-}"')"
run() { # run <outfile> <command...>: captures stdout+stderr, returns the command's exit code
  local out="$1"
  shift
  set +e
  "$@" >"$out" 2>&1
  local rc=$?
  set -e
  return $rc
}

echo "== backup-cron.sh: daily backup, off-VPS disabled"
rc=0; run "$SCRATCH/b1.log" "$SCRIPT_DIR/backup-cron.sh" || rc=$?
check "exit 0" test "$rc" -eq 0
backup_file="$(find "$BACKUP_DIR" -maxdepth 1 -name 'sipad-*.dump.gpg' | head -n 1)"
check "one encrypted backup named sipad-<UTC>.dump.gpg" test -n "$backup_file"
check "backup file mode is 600" test "$(stat -c %a "$backup_file")" = 600
check "backup directory mode is 700" test "$(stat -c %a "$BACKUP_DIR")" = 700
check "checksum verifies" bash -c "cd '$BACKUP_DIR' && sha256sum --check --status '$(basename "$backup_file").sha256'"
check "no partial file left" test -z "$(find "$BACKUP_DIR" -name '*.partial')"
check "file is not a plaintext custom-format dump" bash -c "! head -c 5 '$backup_file' | grep -q PGDMP"
check "off-VPS disabled warning is logged" grep -q 'OFFSITE COPY IS DISABLED' "$SCRATCH/b1.log"
check "status file says ok + offsite=disabled" grep -qx 'offsite=disabled' "$BACKUP_DIR/last_backup.status"
if [[ -n "$DB_PASSWORD" ]]; then
  check "database password never appears in output" bash -c "! grep -qF -- '$DB_PASSWORD' '$SCRATCH/b1.log'"
fi
check "VPS keyring cannot decrypt (no private key there)" bash -c "! GNUPGHOME='$SCRATCH/gpg-vps' gpg --batch --quiet --decrypt '$backup_file' >/dev/null 2>&1"
check "operator key decrypts to a pg_restore-readable archive" bash -c \
  "GNUPGHOME='$SCRATCH/gpg-operator' gpg --batch --quiet --decrypt '$backup_file' 2>/dev/null | docker exec -i '$CONTAINER' pg_restore --list 2>/dev/null | grep -q 'TABLE DATA'"

echo "== backup-cron.sh: failure paths exit non-zero with an ERROR line and keep no partial backup"
before="$(find "$BACKUP_DIR" -name 'sipad-*.dump.gpg' | wc -l)"
rc=0; SIPAD_DB_CONTAINER=does-not-exist run "$SCRATCH/b2.log" "$SCRIPT_DIR/backup-cron.sh" || rc=$?
check "missing db container: exit 1" test "$rc" -eq 1
check "missing db container: ERROR line" grep -q ' ERROR sipad-backup: Database container is not running' "$SCRATCH/b2.log"
check "missing db container: status file says failed" grep -qx 'result=failed' "$BACKUP_DIR/last_backup.status"
rc=0; BACKUP_RECIPIENT_FILE="$SCRATCH/missing.pub" run "$SCRATCH/b3.log" "$SCRIPT_DIR/backup-cron.sh" || rc=$?
check "missing recipient key: exit 1 and ERROR line" bash -c "test $rc -eq 1 && grep -q ' ERROR sipad-backup: ' '$SCRATCH/b3.log'"
check "failed runs left no new backup or partial file" test "$(find "$BACKUP_DIR" -name 'sipad-*' | wc -l)" -eq "$((before * 2))"
rc=0; BACKUP_ENCRYPTION=rot13 run "$SCRATCH/b4.log" "$SCRIPT_DIR/backup-cron.sh" || rc=$?
check "unknown encryption setting is rejected" bash -c "test $rc -eq 1 && grep -q 'must be gpg or age' '$SCRATCH/b4.log'"

echo "== backup-cron.sh: off-VPS command"
sleep 1
rc=0; OFFSITE_COMMAND='cp -- "$1" "$2" "$OFFSITE_DIR"/' OFFSITE_DIR="$SCRATCH/offsite" run "$SCRATCH/b5.log" "$SCRIPT_DIR/backup-cron.sh" || rc=$?
check "offsite ok: exit 0" test "$rc" -eq 0
check "offsite ok: encrypted file and checksum arrived" test "$(find "$SCRATCH/offsite" -type f | wc -l)" -eq 2
check "offsite ok: status offsite=ok" grep -qx 'offsite=ok' "$BACKUP_DIR/last_backup.status"
check "offsite ok: no disabled warning" bash -c "! grep -q 'OFFSITE COPY IS DISABLED' '$SCRATCH/b5.log'"
sleep 1
rc=0; OFFSITE_COMMAND='exit 7' run "$SCRATCH/b6.log" "$SCRIPT_DIR/backup-cron.sh" || rc=$?
check "offsite failing: exit 1" test "$rc" -eq 1
check "offsite failing: ERROR line names the copy" grep -q ' ERROR sipad-backup: Off-VPS copy failed' "$SCRATCH/b6.log"
check "offsite failing: status offsite=failed" grep -qx 'offsite=failed' "$BACKUP_DIR/last_backup.status"

echo "== retention 14 daily / 8 weekly / 6 monthly"
mkdir -p "$SCRATCH/retention"
(
  # shellcheck source=backup-cron.sh
  source "$SCRIPT_DIR/backup-cron.sh"
  BACKUP_DIR="$SCRATCH/retention"
  load_config
  for ((i = 0; i < 400; i++)); do
    day="$(date -u -d "2026-12-15 - $i days" +%Y%m%d)"
    : >"$BACKUP_DIR/sipad-${day}T020000Z.dump.gpg"
    : >"$BACKUP_DIR/sipad-${day}T020000Z.dump.gpg.sha256"
  done
  : >"$BACKUP_DIR/sipad-20261215T010000Z.dump.gpg" # older backup of the same day: must go
  : >"$BACKUP_DIR/notes.txt"                        # not ours: must stay
  apply_retention
) >"$SCRATCH/ret.log" 2>&1
kept() { find "$SCRATCH/retention" -name 'sipad-*.dump.gpg' | wc -l; }
check "24 backups kept (14 daily + 5 extra weekly + 5 extra monthly)" test "$(kept)" -eq 24
check "last 14 days kept" bash -c "for d in 20261202 20261215 20261210; do test -e '$SCRATCH/retention/sipad-'\$d'T020000Z.dump.gpg' || exit 1; done"
check "newest file of the same day kept, older one removed" bash -c "test -e '$SCRATCH/retention/sipad-20261215T020000Z.dump.gpg' && ! test -e '$SCRATCH/retention/sipad-20261215T010000Z.dump.gpg'"
check "weekly: Sunday of week 46 kept, mid-week day removed" bash -c "test -e '$SCRATCH/retention/sipad-20261115T020000Z.dump.gpg' && ! test -e '$SCRATCH/retention/sipad-20261117T020000Z.dump.gpg'"
check "monthly: last day of Sep/Aug/Jul kept" bash -c "for d in 20260930 20260831 20260731; do test -e '$SCRATCH/retention/sipad-'\$d'T020000Z.dump.gpg' || exit 1; done"
check "older than 6 months removed" bash -c "! test -e '$SCRATCH/retention/sipad-20260630T020000Z.dump.gpg'"
check "checksums follow their backup" test "$(find "$SCRATCH/retention" -name '*.sha256' | wc -l)" -eq 24
check "unrelated file untouched" test -e "$SCRATCH/retention/notes.txt"

echo "== verify-restore.sh weekly mode"
latest_before="$(find "$BACKUP_DIR" -name 'sipad-*.dump.gpg' | wc -l)"
rc=0; run "$SCRATCH/v1.log" "$SCRIPT_DIR/verify-restore.sh" || rc=$?
check "exit 0" test "$rc" -eq 0
check "reports OK with table and row counts" grep -Eq 'Restore verification OK: tables=[0-9]+ users=[1-9][0-9]* students=[1-9][0-9]* teachers=[1-9][0-9]* alembic_version=[1-9]' "$SCRATCH/v1.log"
check "throwaway container removed" test -z "$(docker ps -aq --filter label=sipad-verify=1)"
check "status file says ok" grep -qx 'result=ok' "$BACKUP_DIR/last_verify.status"
check "verification did not add or remove backups" test "$(find "$BACKUP_DIR" -name 'sipad-*.dump.gpg' | wc -l)" -eq "$latest_before"

rc=0; VERIFY_TABLES='users no_such_table' run "$SCRATCH/v2.log" "$SCRIPT_DIR/verify-restore.sh" || rc=$?
check "missing table: exit 1 and ERROR line" bash -c "test $rc -eq 1 && grep -q ' ERROR sipad-verify: Restored database has no readable table no_such_table' '$SCRATCH/v2.log'"
check "failed verification leaves no container" test -z "$(docker ps -aq --filter label=sipad-verify=1)"
check "status file says failed" grep -qx 'result=failed' "$BACKUP_DIR/last_verify.status"

newest="$(find "$BACKUP_DIR" -name 'sipad-*.dump.gpg' -printf '%f\n' | sort -r | head -n 1)"
touch -d '3 days ago' "$BACKUP_DIR/$newest"
rc=0; run "$SCRATCH/v3.log" "$SCRIPT_DIR/verify-restore.sh" || rc=$?
check "stale newest backup: exit 1 and ERROR line" bash -c "test $rc -eq 1 && grep -q ' ERROR sipad-verify: Newest backup .* the daily backup is not running' '$SCRATCH/v3.log'"
touch "$BACKUP_DIR/$newest"
printf 'tamper' >>"$BACKUP_DIR/$newest"
rc=0; run "$SCRATCH/v4.log" "$SCRIPT_DIR/verify-restore.sh" || rc=$?
check "tampered backup: exit 1 and checksum ERROR" bash -c "test $rc -eq 1 && grep -q 'Checksum mismatch' '$SCRATCH/v4.log'"

echo "== verify-restore.sh operator drill (private key present)"
good="$(find "$SCRATCH/offsite" -name '*.dump.gpg' | head -n 1)"
rc=0; GNUPGHOME="$SCRATCH/gpg-operator" run "$SCRATCH/v5.log" "$SCRIPT_DIR/verify-restore.sh" --file "$good" || rc=$?
check "drill with the private key: exit 0 and OK line" bash -c "test $rc -eq 0 && grep -q 'Restore drill OK: tables=' '$SCRATCH/v5.log'"
rc=0; run "$SCRATCH/v6.log" "$SCRIPT_DIR/verify-restore.sh" --file "$good" || rc=$?
check "drill without the private key: exit 1 and ERROR line" bash -c "test $rc -eq 1 && grep -q ' ERROR sipad-verify: Decryption failed' '$SCRATCH/v6.log'"
check "drill failure leaves no container" test -z "$(docker ps -aq --filter label=sipad-verify=1)"

echo
echo "passed=$PASS failed=$FAIL"
((FAIL == 0))
