"""End-to-end passes of the monitor against PATH stubs (docker, curl, df) and a fake Telegram server."""
import os
import stat
import subprocess
import sys
import unittest

import support
import upds_monitor as um

HEALTH = "https://sipad.upds-cobija.cloud/health"
NOW = 1_800_000_000.0  # 04:00 in Bolivia: the daily summary is not due
DAY = int(NOW) - (int(NOW) % 86400)
EIGHT = float(DAY + 12 * 3600)  # 08:00 in Bolivia


class MonitorRuns(support.StubEnv):
    def passes(self, n, start=NOW, step=60.0, argv=(), **extra):
        results = []
        for i in range(n):
            results.append(self.run_monitor(argv, now=start + i * step, **extra))
        return results

    def all_output(self):
        chunks = []
        state_dir = os.path.dirname(self.state_file)
        for name in os.listdir(state_dir) if os.path.isdir(state_dir) else []:
            with open(os.path.join(state_dir, name), encoding="utf-8", errors="replace") as fh:
                chunks.append(fh.read())
        return "\n".join(chunks)

    # -- healthy ----------------------------------------------------------------------------------------------
    def test_healthy_pass_is_silent_and_writes_private_state(self):
        code, out, err = self.run_monitor()
        self.assertEqual((code, out), (0, ""))
        self.assertEqual(self.telegram.messages, [])
        self.assertTrue(os.path.exists(self.state_file))
        self.assertEqual(stat.S_IMODE(os.stat(self.state_file).st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(os.stat(os.path.dirname(self.state_file)).st_mode), 0o700)

    def test_only_sipad_and_examenes_containers_are_monitored(self):
        self.run_monitor()
        status = self.run_monitor(["status"])[1]
        self.assertIn("sipad-app-1", status)
        self.assertIn("examenes-db-1", status)
        self.assertNotIn("other-app-1", status)

    # -- alerts and recovery ----------------------------------------------------------------------------------
    def test_http_failure_alerts_on_third_consecutive_run_then_recovers(self):
        self.passes(1)
        self.set_http(HEALTH, 502, 0.2)
        self.passes(2, start=NOW + 60)
        self.assertEqual(self.telegram.messages, [])
        self.passes(1, start=NOW + 180)
        self.assertEqual(len(self.telegram.messages), 1)
        msg = self.telegram.messages[0]
        self.assertEqual(msg["chat_id"], support.CHAT_ID)
        self.assertIn("/bot%s/sendMessage" % support.TOKEN, self.telegram.paths[0])
        self.assertIn("CRÍTICO", msg["text"])
        self.assertIn("sipad /health", msg["text"])
        self.assertIn("502", msg["text"])
        self.passes(1, start=NOW + 240)
        self.assertEqual(len(self.telegram.messages), 1)  # no spam while it stays down
        self.set_http(HEALTH, 200, 0.05)
        self.passes(2, start=NOW + 300)
        self.assertEqual(len(self.telegram.messages), 2)
        self.assertIn("Recuperado", self.telegram.messages[1]["text"])

    def test_slow_response_warns(self):
        self.set_http(HEALTH, 200, 2.5)
        self.passes(3)
        self.assertEqual(len(self.telegram.messages), 1)
        self.assertIn("ADVERTENCIA", self.telegram.messages[0]["text"])
        self.assertIn("lent", self.telegram.messages[0]["text"].lower())

    def test_unreachable_endpoint_is_critical(self):
        os.remove(os.path.join(self.stub, "curl", "https___sipad.upds-cobija.cloud_ready"))
        self.passes(3)
        self.assertIn("/ready", self.telegram.messages[0]["text"])
        self.assertIn("sin respuesta", self.telegram.messages[0]["text"])

    def test_unhealthy_container_alerts(self):
        spec = dict(self.containers)
        spec["sipad-backend-1"] = ("running", "unhealthy", 0, 0)
        self.set_containers(spec)
        self.passes(3)
        self.assertEqual(len(self.telegram.messages), 1)
        self.assertIn("sipad-backend-1", self.telegram.messages[0]["text"])
        self.assertIn("unhealthy", self.telegram.messages[0]["text"])

    def test_missing_expected_container_is_critical(self):
        spec = dict(self.containers)
        del spec["examenes-db-1"]
        self.set_containers(spec)
        self.passes(3)
        self.assertIn("examenes-db-1", self.telegram.messages[0]["text"])
        self.assertIn("no existe", self.telegram.messages[0]["text"])

    def test_restart_count_increase_warns_for_a_while(self):
        self.passes(1)
        self.set_restarts("sipad-app-1", 1)
        self.passes(3, start=NOW + 60)
        self.assertEqual(len(self.telegram.messages), 1)
        self.assertIn("reinici", self.telegram.messages[0]["text"])
        self.assertIn("sipad-app-1", self.telegram.messages[0]["text"])

    def test_disk_critical(self):
        self.set_df(96)
        self.passes(3)
        self.assertIn("disco", self.telegram.messages[0]["text"].lower())
        self.assertIn("96", self.telegram.messages[0]["text"])

    def test_disk_at_87_percent_is_quiet(self):
        self.passes(4)
        self.assertEqual(self.telegram.messages, [])

    def test_low_memory_warns(self):
        self.set_mem(16_000_000, 1_200_000)
        self.passes(3)
        self.assertIn("memoria", self.telegram.messages[0]["text"].lower())

    def test_5xx_burst_in_sipad_logs_alerts(self):
        self.set_logs("sipad-app-1", [support.LINE_200] * 60 + [support.LINE_503] * 20)
        self.passes(3)
        self.assertEqual(len(self.telegram.messages), 1)
        text = self.telegram.messages[0]["text"]
        self.assertIn("5xx", text)
        self.assertIn("sipad-app-1", text)
        self.assertNotIn("/api/auth/login", text)  # paths can carry ids: only counts go out

    def test_examenes_without_access_lines_is_not_an_alert(self):
        self.passes(4)
        self.assertEqual(self.telegram.messages, [])
        self.assertIn("sin líneas de acceso", self.run_monitor(["status"])[1])

    def test_host_access_log_source_for_examenes(self):
        import datetime
        log = os.path.join(self.tmp.name, "examenes.access.log")
        stamp = datetime.datetime.fromtimestamp(NOW, datetime.timezone(datetime.timedelta(hours=-4))).strftime("%d/%b/%Y:%H:%M:%S %z")
        ok = '203.0.113.7 - - [%s] "GET /api/exams HTTP/1.1" 200 5 "-" "Mozilla/5.0"' % stamp
        bad = '203.0.113.7 - - [%s] "POST /api/attempts/42/submit HTTP/1.1" 502 5 "-" "Mozilla/5.0"' % stamp
        old = '203.0.113.7 - - [01/Jan/2026:08:00:00 -0400] "GET / HTTP/1.1" 500 5 "-" "Mozilla/5.0"'
        with open(log, "w") as fh:
            fh.write("\n".join([old] * 50 + [ok] * 40 + [bad] * 20) + "\n")
        self.write_config("UPDS_MONITOR_ACCESS_LOGS=examenes-host=%s:combined\n" % log)
        self.passes(3)
        self.assertEqual(len(self.telegram.messages), 1)
        text = self.telegram.messages[0]["text"]
        self.assertIn("5xx", text)
        self.assertIn("examenes-host", text)
        self.assertNotIn("attempts", text)

    def test_unreadable_host_access_log_is_sin_datos_not_an_alert(self):
        self.write_config("UPDS_MONITOR_ACCESS_LOGS=examenes-host=%s/missing.log:combined\n" % self.tmp.name)
        self.passes(4)
        self.assertEqual(self.telegram.messages, [])
        out = self.run_monitor(["status"])[1]
        self.assertIn("examenes-host", out)
        self.assertIn("sin datos", out)

    def test_bad_access_log_format_is_a_config_error(self):
        self.write_config("UPDS_MONITOR_ACCESS_LOGS=x=/tmp/x.log:weird\n")
        code, _, err = self.run_monitor()
        self.assertEqual(code, 2)
        self.assertIn("UPDS_MONITOR_ACCESS_LOGS", err)

    # -- delivery ---------------------------------------------------------------------------------------------
    def test_undelivered_alert_is_retried_and_exit_code_says_so(self):
        self.set_http(HEALTH, 502, 0.2)
        self.telegram.status = 500
        results = self.passes(3)
        self.assertEqual(results[2][0], 1)
        self.assertNotIn(support.TOKEN, results[2][2])
        self.assertNotIn("secret-token", results[2][2])
        self.telegram.status = 200
        code = self.run_monitor(now=NOW + 180)[0]
        self.assertEqual(code, 0)
        self.assertEqual(len(self.telegram.messages), 1)

    def test_token_never_reaches_output_state_or_log(self):
        self.set_http(HEALTH, 502, 0.2)
        self.telegram.status = 500
        outs = self.passes(3, argv=["--verbose"])
        blob = self.all_output() + "".join(o[1] + o[2] for o in outs)
        self.assertNotIn(support.TOKEN, blob)
        self.assertNotIn(support.CHAT_ID, blob)

    def test_loose_permissions_on_secret_file_are_refused(self):
        self.write_telegram_env(support.TOKEN, support.CHAT_ID, mode=0o644)
        self.set_http(HEALTH, 502, 0.2)
        results = self.passes(3)
        self.assertEqual(self.telegram.messages, [])
        self.assertEqual(results[2][0], 1)
        self.assertIn("chmod 600", results[2][2])

    def test_empty_template_means_not_configured(self):
        self.write_telegram_env("", "")
        code, out, err = self.run_monitor(["--test-alert"])
        self.assertEqual(code, 2)
        self.assertIn("Telegram sin configurar", err)
        self.assertEqual(self.telegram.messages, [])

    # -- CLI ---------------------------------------------------------------------------------------------------
    def test_test_alert_sends_one_spanish_message(self):
        code, out, err = self.run_monitor(["--test-alert"])
        self.assertEqual(code, 0)
        self.assertEqual(len(self.telegram.messages), 1)
        self.assertIn("prueba", self.telegram.messages[0]["text"].lower())
        self.assertNotIn(support.TOKEN, out + err)

    def test_test_alert_failure_exits_one_without_leaking_the_token(self):
        self.telegram.status = 500
        code, out, err = self.run_monitor(["--test-alert"])
        self.assertEqual(code, 1)
        self.assertNotIn("secret-token", out + err)

    def test_dry_run_prints_without_sending_or_saving(self):
        self.set_http(HEALTH, 502, 0.2)
        self.set_df(96)
        code, out, err = self.run_monitor(["--dry-run"], UPDS_MONITOR_FAIL_AFTER="1")
        self.assertEqual(code, 0)
        self.assertIn("[dry-run]", out)
        self.assertIn("CRÍTICO", out)
        self.assertEqual(self.telegram.messages, [])
        self.assertFalse(os.path.exists(self.state_file))

    def test_dry_run_test_alert_does_not_send(self):
        code, out, _ = self.run_monitor(["--test-alert", "--dry-run"])
        self.assertEqual(code, 0)
        self.assertIn("[dry-run]", out)
        self.assertEqual(self.telegram.messages, [])

    def test_status_lists_checks_and_levels_after_a_run(self):
        self.set_df(92)
        self.passes(1)
        code, out, _ = self.run_monitor(["status"])
        self.assertEqual(code, 0)
        self.assertIn("disk:/", out)
        self.assertIn("92", out)
        self.assertIn("OK", out)
        self.assertNotIn(support.TOKEN, out)

    def test_status_before_any_run(self):
        code, out, _ = self.run_monitor(["status"])
        self.assertEqual(code, 0)
        self.assertIn("sin ejecuciones", out)

    def test_unknown_command_is_a_usage_error(self):
        self.assertEqual(self.run_monitor(["nope"])[0], 2)

    # -- daily summary ----------------------------------------------------------------------------------------
    def test_daily_summary_once_per_day_at_eight_bolivia(self):
        self.set_pg("sipad-db-1", rows=["987654321|120|812.5|SELECT * FROM students WHERE ci = $1"])
        self.set_pg("examenes-db-1", error='ERROR:  relation "pg_stat_statements" does not exist')
        self.run_monitor(now=EIGHT - 60)
        self.assertEqual(self.telegram.messages, [])
        self.run_monitor(now=EIGHT)
        self.assertEqual(len(self.telegram.messages), 1)
        text = self.telegram.messages[0]["text"]
        self.assertIn("Resumen diario", text)
        self.assertIn("987654321", text)
        self.assertIn("812", text)
        self.assertIn("examenes-db-1: pg_stat_statements no disponible", text)
        self.run_monitor(now=EIGHT + 3600)
        self.assertEqual(len(self.telegram.messages), 1)
        self.run_monitor(now=EIGHT + 86400)
        self.assertEqual(len(self.telegram.messages), 2)

    def test_slow_queries_are_never_an_alert(self):
        self.set_pg("sipad-db-1", rows=["1|500|99999.0|SELECT pg_sleep($1)"])
        self.passes(4)
        self.assertEqual(self.telegram.messages, [])

    def test_force_daily_flag(self):
        self.run_monitor(["--daily"])
        self.assertIn("Resumen diario", self.telegram.messages[0]["text"])

    def test_daily_summary_never_carries_literals(self):
        self.set_pg("sipad-db-1", rows=["5|10|300.0|SELECT 1 FROM t WHERE e = 'ana@mail.com' AND ci = 7654321"])
        self.run_monitor(now=EIGHT)
        text = self.telegram.messages[0]["text"]
        self.assertNotIn("ana@mail.com", text)
        self.assertNotIn("7654321", text)

    # -- backups ----------------------------------------------------------------------------------------------
    def test_backup_check_is_off_by_default(self):
        self.run_monitor()
        self.assertNotIn("backup", self.run_monitor(["status"])[1])

    def test_stale_backup_alerts_and_fresh_backup_is_quiet(self):
        bdir = os.path.join(self.tmp.name, "backups")
        os.makedirs(bdir)
        newest = os.path.join(bdir, "sipad-20261216T030000Z.dump.age")
        with open(newest, "w") as fh:
            fh.write("x")
        self.write_config("UPDS_MONITOR_BACKUP_GLOBS=%s/sipad-*.dump.*\nUPDS_MONITOR_FAIL_AFTER=1\n" % bdir)
        os.utime(newest, (NOW - 60, NOW - 60))
        self.run_monitor(now=NOW)
        self.assertEqual(self.telegram.messages, [])
        os.utime(newest, (NOW - 3 * 86400, NOW - 3 * 86400))
        self.run_monitor(now=NOW + 60)
        self.assertEqual(len(self.telegram.messages), 1)
        self.assertIn("respaldo", self.telegram.messages[0]["text"].lower())

    def test_backup_glob_without_files_is_critical(self):
        self.write_config("UPDS_MONITOR_BACKUP_GLOBS=%s/none-*.dump\nUPDS_MONITOR_FAIL_AFTER=1\n" % self.tmp.name)
        self.run_monitor()
        self.assertIn("sin archivos", self.telegram.messages[0]["text"])

    # -- docker down ------------------------------------------------------------------------------------------
    def test_docker_daemon_failure_is_one_alert_not_many(self):
        support.write_exec(os.path.join(self.bin, "docker"), "#!/bin/sh\necho 'Cannot connect to the Docker daemon' >&2\nexit 1\n")
        self.passes(3)
        self.assertEqual(len(self.telegram.messages), 1)
        self.assertIn("docker", self.telegram.messages[0]["text"].lower())


class CommandLine(support.StubEnv):
    def test_script_runs_as_a_program(self):
        script = os.path.join(support.MONITOR_DIR, "upds_monitor.py")
        proc = subprocess.run([sys.executable, "-I", script, "--test-alert"], env=self.env(), capture_output=True, text=True, timeout=60)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(len(self.telegram.messages), 1)


if __name__ == "__main__":
    unittest.main()
