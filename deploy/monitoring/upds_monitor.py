#!/usr/bin/env python3
"""UPDS host monitor: health checks for the SIPAD and exams apps with Telegram alerts.

Runs on the VPS as an unprivileged user in the docker group, once a minute (systemd user timer or crontab). Python 3
standard library only; it shells out to `docker`, `curl` and `df`. No docker socket is mounted into any container and
no data leaves the server except short alert texts to the Telegram Bot API.

    upds_monitor.py [run]            one pass: checks, state machine, alerts, daily summary when due
    upds_monitor.py status           what the last pass saw (no checks are run)
    upds_monitor.py --test-alert     send one test message
    upds_monitor.py --dry-run        run the checks and print what would be sent; sends and saves nothing
    upds_monitor.py --daily          force the daily summary now

Alert texts carry counts, container names and metrics only: never request paths, log lines, query literals or
personal data. See README.md for setup.
"""
from __future__ import annotations

import argparse
import calendar
import copy
import datetime
import fcntl
import glob
import json
import os
import re
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

OK, WARN, CRIT, SKIP = "OK", "WARN", "CRIT", "SKIP"
SEVERITY = {OK: 0, WARN: 1, CRIT: 2}
ACCESS_LOG_FORMATS = ("combined", "main")
BOLIVIA = datetime.timezone(datetime.timedelta(hours=-4))  # no DST
DAILY_HOUR = 8
MAX_MESSAGE = 3900  # Telegram caps a message at 4096 characters

DEFAULT_URLS = (
    "https://sipad.upds-cobija.cloud/health,"
    "https://sipad.upds-cobija.cloud/ready,"
    "https://examenes.upds-cobija.cloud/api/health"
)
DEFAULT_EXPECTED = (
    "sipad-db-1,sipad-backend-1,sipad-app-1,sipad-notifications_worker-1,examenes-db-1,examenes-app-1"
)

LABELS = {}  # key -> human label, filled while the checks run


# ---------------------------------------------------------------------------------------------------------------
# Results, labels and state machine
# ---------------------------------------------------------------------------------------------------------------
class Result:
    def __init__(self, key, level, detail):
        self.key, self.level, self.detail = key, level, detail


class Event:
    """kind: alert (OK -> bad), change (bad -> other bad level), recovery, reminder."""

    def __init__(self, kind, key, level, detail, duration=0):
        self.kind, self.key, self.level, self.detail, self.duration = kind, key, level, detail, duration


def label_for(key):
    if key in LABELS:
        return LABELS[key]
    head, _, rest = key.partition(":")
    if head == "http":
        host, _, endpoint = rest.partition("-")
        return "%s /%s" % (host, endpoint)
    names = {
        "container": "contenedor %s",
        "restarts": "reinicios de %s",
        "disk": "disco %s",
        "errors5xx": "errores 5xx en %s",
        "backup": "respaldo %s",
    }
    if head in names:
        return names[head] % rest
    return {"mem": "memoria", "docker": "docker"}.get(key, key)


def new_entry(now):
    return {
        "level": OK, "since": now, "pending_level": None, "pending_count": 0, "pending_since": None,
        "bad_since": None, "last_alert": 0, "detail": "", "seen": now,
    }


def _worse(a, b):
    return a if SEVERITY[a] >= SEVERITY[b] else b


def evolve(checks, results, now, fail_after=3, recover_after=2, cooldown=6 * 3600):
    """Advance the per-check state machine with one pass of results; returns the events to notify.

    A check changes its confirmed level only after `fail_after` consecutive bad passes (or `recover_after`
    consecutive OK passes); while it stays bad it re-alerts every `cooldown` seconds. SKIP results change nothing.
    """
    events = []
    for r in results:
        if r.level == SKIP:
            continue
        e = checks.get(r.key)
        if e is None:
            e = checks[r.key] = new_entry(now)
        e["detail"], e["seen"] = r.detail, now
        current = e["level"]
        if r.level == current:
            e["pending_level"], e["pending_count"], e["pending_since"] = None, 0, None
            if current != OK and now - e["last_alert"] >= cooldown:
                e["last_alert"] = now
                events.append(Event("reminder", r.key, current, r.detail, now - (e["bad_since"] or now)))
            continue
        pending = e["pending_level"]
        if pending is None:
            e["pending_level"], e["pending_count"], e["pending_since"] = r.level, 1, now
        elif pending == r.level:
            e["pending_count"] += 1
        elif current == OK and pending != OK and r.level != OK:
            e["pending_level"], e["pending_count"] = _worse(pending, r.level), e["pending_count"] + 1
        else:
            e["pending_level"], e["pending_count"], e["pending_since"] = r.level, 1, now
        target = e["pending_level"]
        if e["pending_count"] < (recover_after if target == OK else fail_after):
            continue
        started = e["pending_since"]
        e["level"], e["since"] = target, now
        e["pending_level"], e["pending_count"], e["pending_since"] = None, 0, None
        if target == OK:
            events.append(Event("recovery", r.key, OK, r.detail, now - (e["bad_since"] or started or now)))
            e["bad_since"], e["last_alert"] = None, 0
        else:
            kind = "alert" if current == OK else "change"
            if current == OK:
                e["bad_since"] = started
            e["last_alert"] = now
            events.append(Event(kind, r.key, target, r.detail, now - (e["bad_since"] or now)))
    return events


def copy_checks(checks):
    return copy.deepcopy(checks)


def rollback_undelivered(checks, before, events, fail_after=3, recover_after=2, cooldown=6 * 3600):
    """Undo the confirmation of events that could not be delivered so they fire again on the next pass."""
    for ev in events:
        cur = checks.get(ev.key, {})
        prev = copy.deepcopy(before.get(ev.key)) or new_entry(cur.get("seen", 0))
        prev["detail"], prev["seen"] = cur.get("detail", prev["detail"]), cur.get("seen", prev["seen"])
        if ev.kind in ("alert", "change"):
            prev["pending_level"], prev["pending_count"] = ev.level, max(fail_after - 1, 0)
            prev["pending_since"] = cur.get("bad_since") or prev.get("pending_since") or prev["seen"]
        elif ev.kind == "recovery":
            prev["pending_level"], prev["pending_count"] = OK, max(recover_after - 1, 0)
        checks[ev.key] = prev


def prune(checks, now, max_age=7 * 86400):
    for key in [k for k, e in checks.items() if e["level"] == OK and e["seen"] < now - max_age]:
        del checks[key]


def bolivia_date(now):
    return datetime.datetime.fromtimestamp(now, BOLIVIA).strftime("%Y-%m-%d")


def daily_due(state, now):
    local = datetime.datetime.fromtimestamp(now, BOLIVIA)
    return local.hour >= DAILY_HOUR and state.get("last_daily") != bolivia_date(now)


# ---------------------------------------------------------------------------------------------------------------
# Redaction and message formatting
# ---------------------------------------------------------------------------------------------------------------
_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_QUOTED = re.compile(r"'(?:[^']|'')*'|\"[^\"]*\"")
_LONG_NUMBER = re.compile(r"(?<![\w$])\d{6,}(?!\w)")
_BOT_URL = re.compile(r"bot\d+:[A-Za-z0-9_-]+")
_NUMBER = re.compile(r"(?<![\w$])\d+(?:\.\d+)?(?!\w)")
_OPEN_QUOTE = re.compile(r"'[^']*$")


def redact(text, secrets=()):
    """Remove secrets, emails, quoted values and long digit runs (ids, phones) from free-form text."""
    for secret in secrets:
        if secret:
            text = text.replace(secret, "***")
    text = _BOT_URL.sub("bot***", text)
    text = _EMAIL.sub("?", text)
    text = _QUOTED.sub("?", text)
    return _LONG_NUMBER.sub("?", text)


def normalize_query(query, limit=60):
    """Mask every literal of a SQL text and keep at most `limit` characters of it."""
    text = _QUOTED.sub("?", query)
    text = _OPEN_QUOTE.sub("?", text)
    text = _EMAIL.sub("?", text)
    text = _NUMBER.sub("?", text)
    text = " ".join(text.split())
    return text[:limit].rstrip()


def fmt_duration(seconds):
    seconds = int(seconds)
    if seconds >= 2 * 3600:
        return "%d h" % (seconds // 3600)
    return "%d min" % max(seconds // 60, 1)


_ICON = {CRIT: "🔴", WARN: "🟠", OK: "✅"}
_WORD = {CRIT: "CRÍTICO", WARN: "ADVERTENCIA"}


def format_event(ev):
    label, detail = label_for(ev.key), redact(ev.detail)
    since = " (desde hace %s)" % fmt_duration(ev.duration) if ev.duration >= 60 else ""
    if ev.kind == "recovery":
        return "✅ Recuperado: %s — %s (afectado %s)" % (label, detail, fmt_duration(ev.duration))
    if ev.kind == "reminder":
        return "%s Sigue en %s: %s — %s%s" % (_ICON[ev.level], _WORD[ev.level], label, detail, since)
    if ev.kind == "change":
        return "%s %s ahora en %s — %s" % (_ICON[ev.level], label, _WORD[ev.level], detail)
    return "%s %s: %s — %s%s" % (_ICON[ev.level], _WORD[ev.level], label, detail, since)


_METRIC_PREFIXES = ("http:", "disk:", "mem", "errors5xx:", "backup:", "docker")


def format_daily(host, results, slow, date_text):
    counts = {OK: 0, WARN: 0, CRIT: 0, SKIP: 0}
    for r in results:
        counts[r.level] += 1
    lines = [
        "📊 Resumen diario UPDS — %s (%s)" % (date_text, host),
        "Comprobaciones: %d OK, %d advertencias, %d críticas, %d sin datos"
        % (counts[OK], counts[WARN], counts[CRIT], counts[SKIP]),
    ]
    for r in results:
        if r.level in (WARN, CRIT):
            lines.append("%s %s: %s" % (_ICON[r.level], label_for(r.key), redact(r.detail)))
    for r in results:
        if r.level in (OK, SKIP) and r.key.startswith(_METRIC_PREFIXES):
            lines.append("• %s: %s" % (label_for(r.key), redact(r.detail)))
    if slow:
        lines.append("Consultas lentas (media, pg_stat_statements):")
        for name, rows in slow.items():
            if isinstance(rows, str):
                lines.append("• %s: %s" % (name, rows))
                continue
            lines.append("• %s:" % name if rows else "• %s: sin consultas registradas" % name)
            for row in rows:
                lines.append("   id %s · %d llamadas · %.0f ms · %s"
                             % (row["queryid"], row["calls"], row["mean_ms"], normalize_query(row["query"])))
    return "\n".join(lines)[:MAX_MESSAGE]


# ---------------------------------------------------------------------------------------------------------------
# Parsers (pure functions)
# ---------------------------------------------------------------------------------------------------------------
_ACCESS_LINE = re.compile(r'\[([^\]]+)\] "((?:[^"\\]|\\.)*)" (\d{3}) ')
_TIME_LOCAL = re.compile(r"(\d{2})/(\w{3})/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})")
_MONTHS = {m: i for i, m in enumerate(
    ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"), 1)}


def _time_local_epoch(text):
    m = _TIME_LOCAL.fullmatch(text)
    if not m or m.group(2) not in _MONTHS:
        return None
    day, year, hh, mm, ss = (int(m.group(i)) for i in (1, 3, 4, 5, 6))
    offset = (int(m.group(8)) * 3600 + int(m.group(9)) * 60) * (1 if m.group(7) == "+" else -1)
    return calendar.timegm((year, _MONTHS[m.group(2)], day, hh, mm, ss)) - offset


def parse_access_log(text, min_ts=None):
    """(requests, 5xx) from nginx `main`/`combined` access lines; other lines are ignored.

    With `min_ts`, lines stamped before it (epoch seconds) are skipped.
    """
    total = errors = 0
    for line in text.splitlines():
        m = _ACCESS_LINE.search(line)
        if not m:
            continue
        if min_ts is not None:
            stamp = _time_local_epoch(m.group(1))
            if stamp is not None and stamp < min_ts:
                continue
        total += 1
        if m.group(3).startswith("5"):
            errors += 1
    return total, errors


def parse_access_log_spec(spec):
    """'name=/path[:format],...' -> [(name, path, format)]; raises ValueError on a bad entry."""
    sources = []
    for item in filter(None, (part.strip() for part in spec.split(","))):
        name, sep, rest = item.partition("=")
        if not sep or not name.strip() or not rest.strip():
            raise ValueError("entrada inválida %r (use nombre=/ruta:formato)" % item)
        path, fmt = rest.strip(), "combined"
        if ":" in path:
            path, fmt = path.rsplit(":", 1)
        if fmt not in ACCESS_LOG_FORMATS:
            raise ValueError("formato %r no soportado (use combined o main)" % fmt)
        sources.append((name.strip(), path, fmt))
    return sources


def error_rate_level(total, errors):
    if total == 0:
        return SKIP
    rate = errors / total
    if errors >= 10 and rate >= 0.10:
        return CRIT
    if errors >= 5 and rate >= 0.02:
        return WARN
    return OK


def parse_df(text):
    for line in text.splitlines()[1:]:
        m = re.search(r"\s(\d+)%\s+/\S*\s*$", line)
        if m:
            return int(m.group(1))
    return None


def disk_level(pct, warn=90, crit=95):
    return CRIT if pct >= crit else WARN if pct >= warn else OK


def parse_meminfo(text):
    total = re.search(r"^MemTotal:\s+(\d+)\s*kB", text, re.M)
    avail = re.search(r"^MemAvailable:\s+(\d+)\s*kB", text, re.M)
    return (int(total.group(1)), int(avail.group(1))) if total and avail else None


def mem_level(total_kb, avail_kb, warn_pct=10, crit_pct=5):
    pct = avail_kb * 100.0 / total_kb
    return CRIT if pct < crit_pct else WARN if pct < warn_pct else OK


def parse_inspect(text):
    out = {}
    for line in text.splitlines():
        parts = line.strip().split("|")
        if len(parts) != 5:
            continue
        try:
            out[parts[0].lstrip("/")] = {"status": parts[1], "health": parts[2], "restarts": int(parts[3]),
                                         "exit": int(parts[4])}
        except ValueError:
            continue
    return out


def container_level(info, expected):
    status, health = info["status"], info["health"]
    if status == "running":
        if health == "unhealthy":
            return CRIT, "unhealthy"
        return OK, "en ejecución" + ("" if health in ("none", "healthy") else " (%s)" % health)
    if status == "restarting":
        return CRIT, "reiniciándose en bucle"
    if status in ("exited", "dead"):
        if expected:
            return CRIT, "detenido (código %d)" % info["exit"]
        if info["exit"] == 0:
            return OK, "terminó sin errores"
        return WARN, "terminó con código %d" % info["exit"]
    return WARN, "estado %s" % status


def parse_slow_rows(text):
    rows = []
    for line in text.splitlines():
        parts = line.split("|", 3)
        if len(parts) != 4:
            continue
        try:
            rows.append({"queryid": parts[0].strip(), "calls": int(parts[1]), "mean_ms": float(parts[2]),
                         "query": parts[3].strip()})
        except ValueError:
            continue
    return rows


def pg_stats_unavailable(stderr):
    return bool(re.search(r"pg_stat_statements.*(does not exist|must be loaded)|role \".*\" does not exist",
                          stderr, re.I | re.S))


# ---------------------------------------------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------------------------------------------
class ConfigError(Exception):
    pass


def read_env_file(path):
    values = {}
    try:
        with open(path, encoding="utf-8") as fh:
            lines = fh.read().splitlines()
    except OSError:
        return values
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
            value = value[1:-1]
        values[key.strip()] = value
    return values


class Config:
    def __init__(self, env):
        self.env = env
        home = env.get("HOME") or os.path.expanduser("~")
        self.config_dir = env.get("UPDS_MONITOR_CONFIG_DIR") or os.path.join(home, ".config", "upds-monitor")
        self.state_dir = env.get("UPDS_MONITOR_STATE_DIR") or os.path.join(home, ".local", "state", "upds-monitor")
        self.secret_path = os.path.join(self.config_dir, "telegram.env")
        self.values = read_env_file(os.path.join(self.config_dir, "config.env"))
        self.values.update({k: v for k, v in env.items() if k.startswith("UPDS_MONITOR_")})
        self.fail_after = self._int("FAIL_AFTER", 3)
        self.recover_after = self._int("RECOVER_AFTER", 2)
        self.cooldown = self._int("COOLDOWN_HOURS", 6) * 3600
        self.lat_warn_ms = self._int("LATENCY_WARN_MS", 2000)
        self.lat_crit_ms = self._int("LATENCY_CRIT_MS", 8000)
        self.restart_window = self._int("RESTART_WINDOW_MIN", 30) * 60
        self.log_window = self._int("LOG_WINDOW_MIN", 5) * 60
        self.disk_warn = self._int("DISK_WARN_PCT", 90)
        self.disk_crit = self._int("DISK_CRIT_PCT", 95)
        self.mem_warn = self._int("MEM_WARN_PCT", 10)
        self.mem_crit = self._int("MEM_CRIT_PCT", 5)
        self.backup_max_age = self._int("BACKUP_MAX_AGE_HOURS", 36) * 3600
        self.urls = self._list("URLS", DEFAULT_URLS)
        self.expected = self._list("EXPECTED_CONTAINERS", DEFAULT_EXPECTED)
        self.prefixes = tuple(self._list("CONTAINER_PREFIXES", "sipad-,examenes-"))
        self.log_containers = self._list("LOG_CONTAINERS", "sipad-app-1,examenes-app-1")
        self.pg_containers = self._list("PG_CONTAINERS", "sipad-db-1,examenes-db-1")
        self.pg_role = self.values.get("UPDS_MONITOR_PG_ROLE", "upds_monitor")
        self.disk_paths = self._list("DISK_PATHS", "/")
        self.backup_globs = self._list("BACKUP_GLOBS", "")
        self.meminfo = self.values.get("UPDS_MONITOR_MEMINFO", "/proc/meminfo")
        self.telegram_api = self.values.get("UPDS_MONITOR_TELEGRAM_API", "https://api.telegram.org")
        self.host = self.values.get("UPDS_MONITOR_HOST_LABEL") or socket.gethostname()
        try:
            self.access_logs = parse_access_log_spec(self.values.get("UPDS_MONITOR_ACCESS_LOGS", ""))
        except ValueError as exc:
            raise ConfigError("UPDS_MONITOR_ACCESS_LOGS: %s" % exc)

    def _int(self, name, default):
        raw = self.values.get("UPDS_MONITOR_" + name)
        if raw in (None, ""):
            return default
        try:
            return int(raw)
        except ValueError:
            raise ConfigError("UPDS_MONITOR_%s debe ser un número entero" % name)

    def _list(self, name, default):
        raw = self.values.get("UPDS_MONITOR_" + name, default)
        return [item.strip() for item in raw.split(",") if item.strip()]

    def telegram_credentials(self):
        """(token, chat_id); raises ConfigError with an actionable message when unusable."""
        token, chat = self.env.get("TELEGRAM_BOT_TOKEN", ""), self.env.get("TELEGRAM_CHAT_ID", "")
        if not (token and chat):
            if os.path.exists(self.secret_path) and os.stat(self.secret_path).st_mode & 0o077:
                raise ConfigError("%s tiene permisos inseguros; ejecute: chmod 600 %s"
                                  % (self.secret_path, self.secret_path))
            file_values = read_env_file(self.secret_path)
            token = token or file_values.get("TELEGRAM_BOT_TOKEN", "")
            chat = chat or file_values.get("TELEGRAM_CHAT_ID", "")
        if not (token and chat):
            raise ConfigError("Telegram sin configurar: complete TELEGRAM_BOT_TOKEN y TELEGRAM_CHAT_ID en %s"
                              % self.secret_path)
        return token, chat


# ---------------------------------------------------------------------------------------------------------------
# Checks
# ---------------------------------------------------------------------------------------------------------------
def run_cmd(cfg, argv, timeout=20, stdin=None):
    """(returncode, stdout, stderr); never raises. rc 127 = command missing, 124 = timeout."""
    try:
        p = subprocess.run(argv, env=cfg.env, input=stdin, capture_output=True, text=True, errors="replace",
                           timeout=timeout)
        return p.returncode, p.stdout, p.stderr
    except FileNotFoundError:
        return 127, "", "%s: no encontrado" % argv[0]
    except subprocess.TimeoutExpired:
        return 124, "", "tiempo de espera agotado"
    except OSError as exc:
        return 126, "", str(exc)


def _url_key(url):
    parsed = urllib.parse.urlparse(url)
    host = parsed.hostname.split(".")[0]
    key = "http:%s-%s" % (host, (parsed.path.rstrip("/").rsplit("/", 1)[-1] or "root"))
    LABELS[key] = "%s %s" % (host, parsed.path or "/")
    return key


def check_http(cfg, url):
    key = _url_key(url)
    rc, out, _ = run_cmd(cfg, ["curl", "-sS", "-o", "/dev/null", "--connect-timeout", "5", "--max-time", "10",
                               "-w", "%{http_code} %{time_total}", url], timeout=15)
    m = re.fullmatch(r"(\d{3}) ([\d.]+)", out.strip())
    code, seconds = (int(m.group(1)), float(m.group(2))) if m else (0, 0.0)
    if rc != 0 or code == 0:
        return Result(key, CRIT, "sin respuesta")
    ms = int(seconds * 1000)
    if not 200 <= code < 300:
        return Result(key, CRIT, "HTTP %d, %d ms" % (code, ms))
    if ms >= cfg.lat_crit_ms:
        return Result(key, CRIT, "respuesta muy lenta: %d ms" % ms)
    if ms >= cfg.lat_warn_ms:
        return Result(key, WARN, "respuesta lenta: %d ms" % ms)
    return Result(key, OK, "HTTP %d, %d ms" % (code, ms))


def check_containers(cfg, aux, now):
    """Container state and restart tracking for sipad-* / examenes-*; also reports the Docker daemon itself."""
    rc, out, err = run_cmd(cfg, ["docker", "ps", "-a", "--format", "{{.Names}}"])
    if rc != 0:
        return [Result("docker", CRIT, "no responde (%s)" % redact(err.strip().splitlines()[0] if err.strip() else "sin salida")[:80])], False
    found = [n for n in out.split() if n.startswith(cfg.prefixes)]
    names = sorted(set(found) | set(cfg.expected))
    present = [n for n in names if n in found]
    info = {}
    if present:
        fmt = ("{{.Name}}|{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}"
               "|{{.RestartCount}}|{{.State.ExitCode}}")
        info = parse_inspect(run_cmd(cfg, ["docker", "inspect", "--format", fmt] + present)[1])
    results = [Result("docker", OK, "responde")]
    tracker = aux.setdefault("restarts", {})
    for name in names:
        key = "container:" + name
        if name not in info:
            results.append(Result(key, CRIT if name in cfg.expected else SKIP, "no existe"))
            continue
        level, detail = container_level(info[name], name in cfg.expected)
        results.append(Result(key, level, detail))
        count = info[name]["restarts"]
        seen = tracker.get(name)
        if seen is None or count < seen["count"]:
            tracker[name] = {"count": count, "changed": None}
        elif count > seen["count"]:
            tracker[name] = {"count": count, "changed": now, "delta": count - seen["count"]}
        entry = tracker[name]
        if entry["changed"] is not None and now - entry["changed"] < cfg.restart_window:
            results.append(Result("restarts:" + name, WARN, "reinició %d vez/veces en los últimos %d min"
                                  % (entry.get("delta", 1), cfg.restart_window // 60)))
        else:
            results.append(Result("restarts:" + name, OK, "sin reinicios recientes"))
    return results, True


def check_disk(cfg, path):
    key = "disk:" + path
    rc, out, _ = run_cmd(cfg, ["df", "-P", path])
    pct = parse_df(out) if rc == 0 else None
    if pct is None:
        return Result(key, SKIP, "sin datos: df no devolvió resultado")
    return Result(key, disk_level(pct, cfg.disk_warn, cfg.disk_crit), "%d %% usado" % pct)


def check_memory(cfg):
    try:
        with open(cfg.meminfo, encoding="utf-8") as fh:
            parsed = parse_meminfo(fh.read())
    except OSError:
        parsed = None
    if parsed is None:
        return Result("mem", SKIP, "sin datos: no se pudo leer meminfo")
    total, avail = parsed
    return Result("mem", mem_level(total, avail, cfg.mem_warn, cfg.mem_crit),
                  "%d MB disponibles (%d %%)" % (avail // 1024, avail * 100 // total))


def _error_result(key, total, errors, window):
    level = error_rate_level(total, errors)
    if level == SKIP:
        return Result(key, SKIP, "sin líneas de acceso (sin datos)")
    return Result(key, level, "%d de %d peticiones con 5xx en %d min (%d %%)"
                  % (errors, total, window // 60, errors * 100 // total))


def check_container_logs(cfg, name):
    key = "errors5xx:" + name
    rc, out, err = run_cmd(cfg, ["docker", "logs", "--since", "%dm" % (cfg.log_window // 60), name], timeout=30)
    if rc != 0:
        return Result(key, SKIP, "sin datos: docker logs falló")
    total, errors = parse_access_log(out + "\n" + err)
    return _error_result(key, total, errors, cfg.log_window)


def check_access_log_file(cfg, name, path, now):
    key = "errors5xx:" + name
    try:
        with open(path, "rb") as fh:
            fh.seek(0, os.SEEK_END)
            fh.seek(max(fh.tell() - 8 * 1024 * 1024, 0))
            text = fh.read().decode("utf-8", errors="replace")
    except OSError:
        return Result(key, SKIP, "sin datos: no se puede leer %s" % os.path.basename(path))
    total, errors = parse_access_log(text, min_ts=now - cfg.log_window)
    return _error_result(key, total, errors, cfg.log_window)


def check_backup(cfg, pattern, now):
    key = "backup:" + pattern
    files = glob.glob(os.path.expanduser(pattern))
    if not files:
        return Result(key, CRIT, "sin archivos que coincidan (o sin permiso de lectura)")
    newest = 0
    for path in files:
        try:
            newest = max(newest, os.stat(path).st_mtime)
        except OSError:
            continue
    age = now - newest
    detail = "último respaldo hace %s" % fmt_duration(age)
    level = CRIT if age >= 2 * cfg.backup_max_age else WARN if age >= cfg.backup_max_age else OK
    return Result(key, level, detail)


_SLOW_SQL = (
    "SELECT queryid, calls, round(mean_exec_time::numeric, 1), "
    "left(replace(regexp_replace(query, '\\s+', ' ', 'g'), '|', ' '), 160) "
    "FROM pg_stat_statements WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database()) "
    "AND calls >= 3 ORDER BY mean_exec_time DESC LIMIT 5;"
)


def collect_slow_queries(cfg):
    """{container: rows | message}; read-only role, daily summary only (never alerts)."""
    result = {}
    for name in cfg.pg_containers:
        rc, out, err = run_cmd(cfg, [
            "docker", "exec", "-i", "-e", "PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=5000",
            name, "sh", "-c",
            'exec psql -X -q -A -t -v ON_ERROR_STOP=1 -U %s -d "$POSTGRES_DB"' % cfg.pg_role,
        ], timeout=30, stdin=_SLOW_SQL)
        if rc == 0:
            result[name] = parse_slow_rows(out)
        elif pg_stats_unavailable(err):
            result[name] = "pg_stat_statements no disponible (falta la extensión, shared_preload_libraries o el rol %s)" % cfg.pg_role
        else:
            result[name] = "no se pudo consultar pg_stat_statements (código %d)" % rc
    return result


def run_checks(cfg, aux, now):
    results = []

    def guard(key, fn):
        try:
            out = fn()
        except Exception as exc:  # one broken check must not hide the others
            return [Result(key, SKIP, "sin datos: error interno (%s)" % type(exc).__name__)]
        return out if isinstance(out, list) else [out]

    for url in cfg.urls:
        results += guard(_url_key(url), lambda url=url: check_http(cfg, url))
    containers, docker_ok = [], True
    try:
        containers, docker_ok = check_containers(cfg, aux, now)
    except Exception as exc:
        containers, docker_ok = [Result("docker", SKIP, "sin datos: error interno (%s)" % type(exc).__name__)], False
    results += containers
    for path in cfg.disk_paths:
        results += guard("disk:" + path, lambda path=path: check_disk(cfg, path))
    results += guard("mem", lambda: check_memory(cfg))
    for name in cfg.log_containers:
        if docker_ok:
            results += guard("errors5xx:" + name, lambda name=name: check_container_logs(cfg, name))
        else:
            results.append(Result("errors5xx:" + name, SKIP, "sin datos: docker no responde"))
    for name, path, _fmt in cfg.access_logs:
        results += guard("errors5xx:" + name, lambda name=name, path=path: check_access_log_file(cfg, name, path, now))
    for pattern in cfg.backup_globs:
        results += guard("backup:" + pattern, lambda pattern=pattern: check_backup(cfg, pattern, now))
    return results


# ---------------------------------------------------------------------------------------------------------------
# Telegram, state and CLI
# ---------------------------------------------------------------------------------------------------------------
class DeliveryError(Exception):
    pass


def send_telegram(cfg, text, token, chat_id):
    url = "%s/bot%s/sendMessage" % (cfg.telegram_api.rstrip("/"), token)
    data = urllib.parse.urlencode({"chat_id": chat_id, "text": text[:4000], "disable_web_page_preview": "true"})
    try:
        with urllib.request.urlopen(urllib.request.Request(url, data=data.encode("utf-8")), timeout=10):
            return
    except urllib.error.HTTPError as exc:
        reason = "HTTP %d" % exc.code
    except (urllib.error.URLError, OSError) as exc:
        reason = "sin conexión (%s)" % type(getattr(exc, "reason", exc)).__name__
    raise DeliveryError(redact("No se pudo enviar a Telegram: %s" % reason, (token, chat_id)))


class Logger:
    """Small rotating log in the state directory; stderr too with --verbose. Never receives secrets."""

    def __init__(self, cfg, verbose, secrets=(), to_file=True):
        self.path = os.path.join(cfg.state_dir, "monitor.log")
        self.verbose, self.secrets, self.to_file = verbose, secrets, to_file

    def __call__(self, message):
        message = redact(message, self.secrets)
        if self.verbose:
            print(message, file=sys.stderr)
        if not self.to_file:
            return
        try:
            if os.path.exists(self.path) and os.path.getsize(self.path) > 256 * 1024:
                os.replace(self.path, self.path + ".1")
            fd = os.open(self.path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
            with os.fdopen(fd, "a", encoding="utf-8") as fh:
                fh.write("%s %s\n" % (datetime.datetime.now(BOLIVIA).strftime("%Y-%m-%d %H:%M:%S"), message))
        except OSError:
            pass


def ensure_private_dir(path):
    os.makedirs(path, mode=0o700, exist_ok=True)
    os.chmod(path, 0o700)


def load_state(cfg):
    try:
        with open(os.path.join(cfg.state_dir, "state.json"), encoding="utf-8") as fh:
            state = json.load(fh)
        if isinstance(state, dict) and isinstance(state.get("checks"), dict):
            state.setdefault("aux", {})
            return state
    except (OSError, ValueError):
        pass
    return {"version": 1, "checks": {}, "aux": {}}


def save_state(cfg, state):
    path = os.path.join(cfg.state_dir, "state.json")
    tmp = "%s.tmp.%d" % (path, os.getpid())
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        json.dump(state, fh, indent=1, sort_keys=True)
    os.replace(tmp, path)


def print_status(cfg, now):
    state = load_state(cfg)
    last = state.get("last_results")
    if not last:
        print("UPDS monitor: sin ejecuciones registradas todavía (estado en %s)" % cfg.state_dir)
        return 0
    stamp = datetime.datetime.fromtimestamp(state.get("last_run", now), BOLIVIA).strftime("%Y-%m-%d %H:%M:%S")
    print("UPDS monitor — última ejecución: %s (hora de Bolivia)" % stamp)
    for r in last:
        confirmed = state["checks"].get(r["key"], {}).get("level", r["level"])
        note = "" if confirmed == r["level"] or r["level"] == SKIP else " (confirmado: %s)" % confirmed
        print("  %-4s %-40s %s%s" % (r["level"], r["key"], r["detail"], note))
    print("  último resumen diario: %s" % state.get("last_daily", "nunca"))
    return 0


def parse_args(argv):
    parser = argparse.ArgumentParser(prog="upds_monitor.py", description="Monitor de UPDS (SIPAD y exámenes) con alertas por Telegram.")
    parser.add_argument("command", nargs="?", default="run", choices=("run", "status"))
    parser.add_argument("--test-alert", action="store_true", help="envía un mensaje de prueba")
    parser.add_argument("--dry-run", action="store_true", help="muestra lo que enviaría; no envía ni guarda estado")
    parser.add_argument("--daily", action="store_true", help="fuerza el resumen diario")
    parser.add_argument("--verbose", action="store_true", help="registra también por stderr")
    return parser.parse_args(argv)


def main(argv=None, env=None, now=None):
    try:
        args = parse_args(sys.argv[1:] if argv is None else argv)
    except SystemExit as exc:
        return exc.code if isinstance(exc.code, int) else 2
    env = dict(os.environ if env is None else env)
    now = time.time() if now is None else now
    try:
        cfg = Config(env)
    except ConfigError as exc:
        print("Error de configuración: %s" % exc, file=sys.stderr)
        return 2
    if args.command == "status":
        return print_status(cfg, now)
    if args.test_alert:
        return send_test_alert(cfg, args, now)
    return run_pass(cfg, args, now)


def _credentials(cfg):
    try:
        return cfg.telegram_credentials(), None
    except ConfigError as exc:
        return None, str(exc)


def send_test_alert(cfg, args, now):
    text = "🧪 Prueba de alerta de UPDS monitor (%s, %s). Si ves este mensaje, las alertas por Telegram funcionan." % (
        cfg.host, datetime.datetime.fromtimestamp(now, BOLIVIA).strftime("%Y-%m-%d %H:%M"))
    if args.dry_run:
        print("[dry-run] enviaría:\n%s" % text)
        return 0
    creds, problem = _credentials(cfg)
    if problem:
        print(problem, file=sys.stderr)
        return 2
    try:
        send_telegram(cfg, text, *creds)
    except DeliveryError as exc:
        print(exc, file=sys.stderr)
        return 1
    print("Mensaje de prueba enviado.")
    return 0


def run_pass(cfg, args, now):
    dry = args.dry_run
    lock = None
    if not dry:
        ensure_private_dir(cfg.state_dir)
        lock = open(os.path.join(cfg.state_dir, "lock"), "w")
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            return 0  # the previous pass is still running
    creds, problem = _credentials(cfg)
    log = Logger(cfg, args.verbose, secrets=creds or (), to_file=not dry)
    state = load_state(cfg)
    before = copy_checks(state["checks"])
    results = run_checks(cfg, state["aux"], now)
    kw = dict(fail_after=cfg.fail_after, recover_after=cfg.recover_after, cooldown=cfg.cooldown)
    events = evolve(state["checks"], results, now, **kw)
    prune(state["checks"], now)
    for r in results:
        if r.level not in (OK, SKIP):
            log("%s %s: %s" % (r.level, r.key, r.detail))
    outgoing = []  # (kind, text)
    if events:
        outgoing.append(("events", "\n".join(format_event(e) for e in events)))
    daily = args.daily or daily_due(state, now)
    if daily:
        outgoing.append(("daily", format_daily(cfg.host, results, collect_slow_queries(cfg), bolivia_date(now))))
    failed = False
    for kind, text in outgoing:
        if dry:
            print("[dry-run] enviaría:\n%s" % text)
            continue
        try:
            if problem:
                raise DeliveryError(problem)
            send_telegram(cfg, text, *creds)
            if kind == "daily":
                state["last_daily"] = bolivia_date(now)
        except DeliveryError as exc:
            failed = True
            log(str(exc))
            print(exc, file=sys.stderr)
            if kind == "events":
                rollback_undelivered(state["checks"], before, events, **kw)
    if dry:
        bad = [r for r in results if r.level in (WARN, CRIT)]
        print("[dry-run] %d comprobaciones, %d con problemas" % (len(results), len(bad)))
        for r in bad:
            print("[dry-run]   %s %s: %s" % (r.level, label_for(r.key), r.detail))
        return 0
    state["last_run"] = now
    state["last_results"] = [{"key": r.key, "level": r.level, "detail": r.detail} for r in results]
    save_state(cfg, state)
    lock.close()
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
