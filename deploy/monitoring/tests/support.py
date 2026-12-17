"""Shared helpers for the monitor tests: module import, PATH stubs and a fake Telegram server."""
import http.server
import os
import stat
import sys
import tempfile
import threading
import unittest
import urllib.parse

MONITOR_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if MONITOR_DIR not in sys.path:
    sys.path.insert(0, MONITOR_DIR)

import upds_monitor as um  # noqa: E402

TOKEN = "123456:ABC-secret-token-DEF"
CHAT_ID = "-1001234567890"

# Real lines in the format of deploy/nginx/app-nginx.conf (log_format main).
LINE_200 = '203.0.113.7 - - [17/Dec/2026:08:01:02 -0400] "GET /api/courses HTTP/1.1" 200 5123 "https://sipad.upds-cobija.cloud/" "Mozilla/5.0 (X11; Linux x86_64)" request_time=0.012'
LINE_304 = '203.0.113.8 - - [17/Dec/2026:08:01:03 -0400] "GET /assets/app.js HTTP/1.1" 304 0 "-" "Mozilla/5.0" request_time=0.000'
LINE_429 = '198.51.100.9 - - [17/Dec/2026:08:01:04 -0400] "POST /api/auth/login HTTP/1.1" 429 74 "-" "curl/8.5.0" request_time=0.000'
LINE_502 = '203.0.113.7 - - [17/Dec/2026:08:01:05 -0400] "GET /api/dashboard?x=1 HTTP/1.1" 502 157 "-" "Mozilla/5.0" request_time=3.002'
LINE_503 = '203.0.113.10 - - [17/Dec/2026:08:01:06 -0400] "POST /api/auth/login HTTP/1.1" 503 190 "https://sipad.upds-cobija.cloud/login" "Mozilla/5.0 \\"quoted\\"" request_time=0.120'
LINE_ERRLOG = '2026/12/17 08:01:07 [warn] 7#7: *12 limiting requests, excess: 80.500 by zone "login_staff", client: 198.51.100.9'


def write_exec(path, text):
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(text)
    os.chmod(path, os.stat(path).st_mode | stat.S_IXUSR)


class StubEnv(unittest.TestCase):
    """A temp HOME, fake docker/curl/df on PATH and a fake Telegram server."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = self.tmp.name
        self.home = os.path.join(root, "home")
        self.stub = os.path.join(root, "stub")
        self.bin = os.path.join(root, "bin")
        for d in (self.home, self.bin, *(os.path.join(self.stub, s) for s in ("curl", "inspect", "logs", "pg"))):
            os.makedirs(d)
        self._install_stubs()
        self.meminfo = os.path.join(root, "meminfo")
        self.set_mem(total_kb=16_000_000, avail_kb=10_000_000)
        self.set_df(87)
        self.set_containers({
            "sipad-app-1": ("running", "healthy", 0, 0),
            "sipad-db-1": ("running", "healthy", 0, 0),
            "sipad-backend-1": ("running", "healthy", 0, 0),
            "sipad-notifications_worker-1": ("running", "healthy", 0, 0),
            "examenes-app-1": ("running", "healthy", 0, 0),
            "examenes-db-1": ("running", "healthy", 0, 0),
            "other-app-1": ("exited", "none", 9, 1),
        })
        for url in (
            "https://sipad.upds-cobija.cloud/health",
            "https://sipad.upds-cobija.cloud/ready",
            "https://examenes.upds-cobija.cloud/api/health",
        ):
            self.set_http(url, 200, 0.05)
        self.set_logs("sipad-app-1", [LINE_200, LINE_304])
        self.set_logs("examenes-app-1", ["  ▲ Next.js 15 ready in 120ms"])
        self.telegram = FakeTelegram()
        self.addCleanup(self.telegram.close)
        self.write_telegram_env(TOKEN, CHAT_ID)

    # -- scenario setters -------------------------------------------------------------------------------------
    def _w(self, rel, text):
        with open(os.path.join(self.stub, rel), "w", encoding="utf-8") as fh:
            fh.write(text)

    def set_http(self, url, code, seconds):
        self._w("curl/" + url.replace("/", "_").replace(":", "_"), "%03d %s" % (code, seconds))

    def set_containers(self, spec):
        self.containers = dict(spec)
        self._w("docker_ps.txt", "\n".join(spec) + "\n")
        for name, (status, health, restarts, exit_code) in spec.items():
            self._w("inspect/" + name, "/%s|%s|%s|%d|%d\n" % (name, status, health, restarts, exit_code))

    def set_restarts(self, name, count):
        status, health, _, exit_code = self.containers[name]
        self.containers[name] = (status, health, count, exit_code)
        self.set_containers(self.containers)

    def set_logs(self, name, lines):
        self._w("logs/" + name, "\n".join(lines) + "\n")

    def set_pg(self, name, rows=None, error=None):
        self._w("pg/" + name, "\n".join(rows or []) + ("\n" if rows else ""))
        self._w("pg/%s.err" % name, error or "")
        self._w("pg/%s.rc" % name, "1" if error else "0")

    def set_df(self, pct):
        self._w("df.txt", "Filesystem     1024-blocks      Used Available Capacity Mounted on\n"
                          "/dev/sda1        100000000  %d  %d %d%% /\n" % (pct * 1_000_000, (100 - pct) * 1_000_000, pct))

    def set_mem(self, total_kb, avail_kb):
        with open(self.meminfo, "w", encoding="utf-8") as fh:
            fh.write("MemTotal:       %d kB\nMemFree:         100000 kB\nMemAvailable:   %d kB\nBuffers: 1 kB\n" % (total_kb, avail_kb))

    def write_telegram_env(self, token, chat_id, mode=0o600):
        cfg = os.path.join(self.home, ".config", "upds-monitor")
        os.makedirs(cfg, exist_ok=True)
        path = os.path.join(cfg, "telegram.env")
        with open(path, "w", encoding="utf-8") as fh:
            fh.write("TELEGRAM_BOT_TOKEN=%s\nTELEGRAM_CHAT_ID=%s\n" % (token, chat_id))
        os.chmod(path, mode)
        return path

    def write_config(self, text):
        cfg = os.path.join(self.home, ".config", "upds-monitor")
        os.makedirs(cfg, exist_ok=True)
        with open(os.path.join(cfg, "config.env"), "w", encoding="utf-8") as fh:
            fh.write(text)

    # -- runtime ----------------------------------------------------------------------------------------------
    @property
    def state_file(self):
        return os.path.join(self.home, ".local", "state", "upds-monitor", "state.json")

    def env(self, **extra):
        env = {
            "HOME": self.home,
            "PATH": self.bin + os.pathsep + os.environ.get("PATH", "/usr/bin:/bin"),
            "STUB": self.stub,
            "UPDS_MONITOR_MEMINFO": self.meminfo,
            "UPDS_MONITOR_TELEGRAM_API": self.telegram.url,
        }
        env.update(extra)
        return env

    def run_monitor(self, argv=(), now=1_800_000_000.0, **extra):
        """Run one monitor pass in-process; returns (exit code, stdout, stderr)."""
        import contextlib
        import io

        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = um.main(list(argv), env=self.env(**extra), now=now)
        return code, out.getvalue(), err.getvalue()

    def _install_stubs(self):
        write_exec(os.path.join(self.bin, "curl"), r'''#!/bin/sh
for last; do :; done
f="$STUB/curl/$(printf '%s' "$last" | tr '/:' '__')"
if [ -f "$f" ]; then cat "$f"; exit 0; fi
printf '000 0.000'; exit 7
''')
        write_exec(os.path.join(self.bin, "df"), "#!/bin/sh\ncat \"$STUB/df.txt\"\n")
        write_exec(os.path.join(self.bin, "docker"), r'''#!/bin/sh
cmd="$1"; shift
case "$cmd" in
  ps) cat "$STUB/docker_ps.txt" ;;
  inspect)
    while [ "$1" = "--format" ]; do shift 2; done
    for n; do [ -f "$STUB/inspect/$n" ] && cat "$STUB/inspect/$n"; done ;;
  logs)
    while [ "$1" = "--since" ]; do shift 2; done
    if [ -f "$STUB/logs/$1" ]; then cat "$STUB/logs/$1"; else echo "Error: No such container: $1" >&2; exit 1; fi ;;
  exec)
    while [ "${1#-}" != "$1" ]; do if [ "$1" = "-e" ]; then shift 2; else shift; fi; done
    name="$1"; cat >/dev/null
    if [ ! -f "$STUB/pg/$name" ]; then echo "Error: No such container: $name" >&2; exit 1; fi
    rc=$(cat "$STUB/pg/$name.rc"); cat "$STUB/pg/$name"; cat "$STUB/pg/$name.err" >&2; exit "$rc" ;;
  *) echo "stub docker: unsupported $cmd" >&2; exit 2 ;;
esac
''')


class FakeTelegram:
    """Localhost HTTP server that records sendMessage calls; set .status to simulate failures."""

    def __init__(self):
        self.messages = []
        self.paths = []
        self.status = 200
        outer = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                form = urllib.parse.parse_qs(self.rfile.read(length).decode("utf-8"))
                if outer.status == 200:
                    outer.paths.append(self.path)
                    outer.messages.append({k: v[0] for k, v in form.items()})
                body = b'{"ok":true}' if outer.status == 200 else b'{"ok":false}'
                self.send_response(outer.status)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        self.server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
        self.url = "http://127.0.0.1:%d" % self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def texts(self):
        return [m["text"] for m in self.messages]

    def close(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)
