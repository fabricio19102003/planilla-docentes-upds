#!/usr/bin/env bash
# Shared helpers for backup-cron.sh and verify-restore.sh. Sourced, never run directly.
#
# Scheduled backups run as root on the VPS host, outside Compose, and talk to the database container through
# `docker exec`. They deliberately do not use common.sh (which needs the protected deploy/.env.production) and never
# read database credentials: pg_dump runs inside the container and expands POSTGRES_USER/POSTGRES_DB there.

# Settings. Values come from the environment or from SIPAD_BACKUP_CONFIG (default /etc/sipad-backup/backup.env),
# a shell file that must be owned by the running user and not writable by group/others.
SIPAD_BACKUP_CONFIG="${SIPAD_BACKUP_CONFIG:-/etc/sipad-backup/backup.env}"

log() {
  local level="$1"
  shift
  printf '%s %s %s: %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$level" "${LOG_TAG:-sipad-backup}" "$*"
}

info() { log INFO "$@"; }
warn() { log WARN "$@" >&2; }

# Every failure is one ERROR line on stderr (cron output / log file) plus syslog, then a non-zero exit.
die() {
  log ERROR "$@" >&2
  if command -v logger >/dev/null 2>&1; then
    logger -p user.err -t "${LOG_TAG:-sipad-backup}" -- "$*" || true
  fi
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || die "Required command not found: $1"
}

load_config() {
  if [[ -e "$SIPAD_BACKUP_CONFIG" ]]; then
    local owner mode
    owner="$(stat -c '%u' "$SIPAD_BACKUP_CONFIG")"
    mode="$(stat -c '%a' "$SIPAD_BACKUP_CONFIG")"
    [[ "$owner" == "$(id -u)" ]] || die "$SIPAD_BACKUP_CONFIG must be owned by the user running the backup"
    (( (8#$mode & 8#022) == 0 )) || die "$SIPAD_BACKUP_CONFIG must not be writable by group or others"
    # shellcheck disable=SC1090
    source "$SIPAD_BACKUP_CONFIG"
  fi

  : "${SIPAD_DB_CONTAINER:=sipad-db-1}"
  : "${BACKUP_DIR:=/var/backups/sipad}"
  : "${BACKUP_ENCRYPTION:=gpg}"
  : "${BACKUP_RECIPIENT_FILE:=/etc/sipad-backup/recipient.pub}"
  : "${KEEP_DAILY:=14}"
  : "${KEEP_WEEKLY:=8}"
  : "${KEEP_MONTHLY:=6}"
  : "${OFFSITE_COMMAND:=}"
  : "${OFFSITE_TIMEOUT:=1800}"
  : "${MAX_BACKUP_AGE_HOURS:=30}"
  : "${VERIFY_TABLES:=users students teachers alembic_version}"
  : "${VERIFY_PG_IMAGE:=}"
  : "${VERIFY_TIMEOUT:=900}"

  case "$BACKUP_ENCRYPTION" in
    gpg | age) ;;
    *) die "BACKUP_ENCRYPTION must be gpg or age (got: $BACKUP_ENCRYPTION)" ;;
  esac
  local n
  for n in "$KEEP_DAILY" "$KEEP_WEEKLY" "$KEEP_MONTHLY" "$MAX_BACKUP_AGE_HOURS"; do
    [[ "$n" =~ ^[0-9]+$ && "$n" -ge 1 ]] || die "Retention and age settings must be positive integers"
  done
}

backup_extension() {
  printf '%s' "$BACKUP_ENCRYPTION"
}

# `encrypt_stream` reads a plaintext dump on stdin and writes ciphertext on stdout. Only the PUBLIC key is needed, so
# the private key never has to exist on the VPS. pg_dump -Fc is already compressed, hence no second compression.
encrypt_stream() {
  [[ -s "$BACKUP_RECIPIENT_FILE" ]] || die "Recipient public key file missing or empty: $BACKUP_RECIPIENT_FILE"
  case "$BACKUP_ENCRYPTION" in
    gpg)
      gpg --batch --yes --no-tty --quiet --trust-model always --compress-algo none \
        --recipient-file "$BACKUP_RECIPIENT_FILE" --encrypt --output -
      ;;
    age)
      age --recipients-file "$BACKUP_RECIPIENT_FILE"
      ;;
  esac
}

# Key ids (primary and subkeys) the configured recipient file can decrypt for, one per line, upper case.
recipient_key_ids() {
  case "$BACKUP_ENCRYPTION" in
    gpg)
      gpg --batch --no-tty --quiet --show-keys --with-colons "$BACKUP_RECIPIENT_FILE" |
        awk -F: '$1 == "pub" || $1 == "sub" { print toupper($5) }'
      ;;
  esac
}

# Structural check that needs no private key: the file is an encrypted container addressed to the configured recipient.
# It proves the artifact is not truncated garbage and was encrypted to the expected key; only a decrypt-and-restore with
# the private key (the operator drill) proves the content.
check_encrypted_artifact() {
  local file="$1"
  case "$BACKUP_ENCRYPTION" in
    gpg)
      local packet_ids wanted id
      packet_ids="$(gpg --batch --no-tty --list-packets "$file" 2>/dev/null |
        awk '/^:pubkey enc packet:/ { for (i = 1; i <= NF; i++) if ($i == "keyid") print toupper($(i + 1)) }')"
      [[ -n "$packet_ids" ]] || return 1
      wanted="$(recipient_key_ids)"
      for id in $packet_ids; do
        grep -Fxq "$id" <<<"$wanted" && return 0
      done
      return 1
      ;;
    age)
      [[ "$(head -c 21 "$file")" == "age-encryption.org/v1" ]]
      ;;
  esac
}

# Newest-first list of backup file names (not paths) managed by these scripts.
list_backups() {
  find "$BACKUP_DIR" -maxdepth 1 -type f -regextype posix-extended \
    -regex '.*/sipad-[0-9]{8}T[0-9]{6}Z\.dump\.(gpg|age)' -printf '%f\n' | sort -r
}

write_status() {
  # write_status <file> key=value...   (atomic replace; read by humans and monitoring)
  local target="$1"
  shift
  local tmp="$target.tmp.$$"
  {
    printf 'time=%s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')"
    printf '%s\n' "$@"
  } >"$tmp"
  mv -f -- "$tmp" "$target"
}
