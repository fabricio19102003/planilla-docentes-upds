#!/bin/sh
# Installs the UPDS monitor for the current user. Never needs sudo.
#
#   sh install.sh               copy the program to ~/upds-monitor and create the Telegram credentials template
#   sh install.sh --cron        ... and add one line to the user's crontab (idempotent)
#   sh install.sh --systemd     ... and install + enable a systemd *user* timer
#   sh install.sh --uninstall   remove the scheduler entries and the program; keeps the credentials file and the state
#
# The credentials file (~/.config/upds-monitor/telegram.env) is created empty with mode 600 when missing and is
# never read or printed by this script.
set -eu

SRC=$(cd "$(dirname "$0")" && pwd)
TARGET="$HOME/upds-monitor"
CONFIG_DIR="$HOME/.config/upds-monitor"
CREDENTIALS="$CONFIG_DIR/telegram.env"
UNIT_DIR="$HOME/.config/systemd/user"
MARK="# upds-monitor"

usage() {
  sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'
}

mode=files
for arg in "$@"; do
  case "$arg" in
    --cron) mode=cron ;;
    --systemd) mode=systemd ;;
    --uninstall) mode=uninstall ;;
    --files-only) mode=files ;;
    -h | --help) usage; exit 0 ;;
    *) echo "Opción desconocida: $arg" >&2; usage >&2; exit 2 ;;
  esac
done

remove_cron_line() {
  command -v crontab >/dev/null 2>&1 || return 0
  current=$(crontab -l 2>/dev/null || true)
  case "$current" in *"$MARK"*) ;; *) return 0 ;; esac
  tmp=$(mktemp)
  printf '%s\n' "$current" | grep -v -F "$MARK" >"$tmp" || true
  if [ -s "$tmp" ]; then crontab "$tmp"; else crontab -r 2>/dev/null || true; fi
  rm -f "$tmp"
}

if [ "$mode" = uninstall ]; then
  remove_cron_line
  if command -v systemctl >/dev/null 2>&1 && [ -f "$UNIT_DIR/upds-monitor.timer" ]; then
    systemctl --user disable --now upds-monitor.timer || true
  fi
  rm -f "$UNIT_DIR/upds-monitor.timer" "$UNIT_DIR/upds-monitor.service"
  if command -v systemctl >/dev/null 2>&1 && [ -d "$UNIT_DIR" ]; then systemctl --user daemon-reload || true; fi
  rm -rf "$TARGET"
  echo "Desinstalado. Se conservan $CONFIG_DIR (credenciales) y ~/.local/state/upds-monitor (estado y registro)."
  exit 0
fi

command -v python3 >/dev/null 2>&1 || { echo "Falta python3." >&2; exit 1; }

mkdir -p "$TARGET/systemd" "$TARGET/sql"
cp "$SRC/upds_monitor.py" "$TARGET/upds_monitor.py"
chmod 755 "$TARGET/upds_monitor.py"
cp "$SRC"/systemd/* "$TARGET/systemd/"
cp "$SRC"/sql/* "$TARGET/sql/"
cp "$SRC/config.env.example" "$TARGET/config.env.example"

umask 077
mkdir -p "$CONFIG_DIR"
chmod 700 "$CONFIG_DIR"
if [ ! -f "$CREDENTIALS" ]; then
  cat >"$CREDENTIALS" <<'TEMPLATE'
# Credenciales del bot de Telegram. Complete los dos valores (sin comillas) y no comparta este archivo.
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
TEMPLATE
  echo "Creada la plantilla $CREDENTIALS (vacía). Complétela con su editor."
fi
chmod 600 "$CREDENTIALS"

if [ "$mode" = cron ]; then
  remove_cron_line
  tmp=$(mktemp)
  { crontab -l 2>/dev/null || true; } >"$tmp"
  printf '* * * * * %s "%s/upds_monitor.py" >/dev/null 2>&1 %s\n' "$(command -v python3)" "$TARGET" "$MARK" >>"$tmp"
  crontab "$tmp"
  rm -f "$tmp"
  echo "Tarea de cron instalada (cada minuto)."
elif [ "$mode" = systemd ]; then
  command -v systemctl >/dev/null 2>&1 || { echo "Falta systemctl." >&2; exit 1; }
  mkdir -p "$UNIT_DIR"
  for unit in upds-monitor.service upds-monitor.timer; do
    sed -e "s|@TARGET@|$TARGET|g" -e "s|@PYTHON@|$(command -v python3)|g" "$SRC/systemd/$unit" >"$UNIT_DIR/$unit"
  done
  systemctl --user daemon-reload
  systemctl --user enable --now upds-monitor.timer
  echo "Temporizador de systemd (usuario) activado. Para que siga corriendo sin sesión abierta: loginctl enable-linger $(id -un)"
fi

echo "Instalado en $TARGET. Siguiente paso: complete $CREDENTIALS y pruebe con:"
echo "  $TARGET/upds_monitor.py --test-alert"
