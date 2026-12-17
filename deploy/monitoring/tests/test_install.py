import os
import stat
import subprocess
import unittest

import support

INSTALL = os.path.join(support.MONITOR_DIR, "install.sh")


class InstallTests(support.StubEnv):
    def setUp(self):
        super().setUp()
        os.remove(os.path.join(self.home, ".config", "upds-monitor", "telegram.env"))
        self.cron = os.path.join(self.tmp.name, "crontab.txt")
        with open(self.cron, "w") as fh:
            fh.write("0 3 * * * /usr/local/bin/other-job\n")
        support.write_exec(os.path.join(self.bin, "crontab"), r'''#!/bin/sh
if [ "$1" = "-l" ]; then cat "$CRON_FILE"; exit 0; fi
cat "$1" > "$CRON_FILE"
''')
        support.write_exec(os.path.join(self.bin, "systemctl"), "#!/bin/sh\necho \"systemctl $*\" >> \"$CRON_FILE.sysd\"\n")

    def install(self, *args):
        env = self.env(CRON_FILE=self.cron)
        env["PATH"] = self.bin + os.pathsep + "/usr/bin:/bin"
        return subprocess.run(["sh", INSTALL, *args], env=env, capture_output=True, text=True, timeout=60)

    def telegram_env(self):
        return os.path.join(self.home, ".config", "upds-monitor", "telegram.env")

    def test_files_only_install_copies_script_and_makes_private_template(self):
        proc = self.install()
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertTrue(os.access(os.path.join(self.home, "upds-monitor", "upds_monitor.py"), os.X_OK))
        self.assertEqual(stat.S_IMODE(os.stat(self.telegram_env()).st_mode), 0o600)
        with open(self.telegram_env()) as fh:
            body = fh.read()
        self.assertIn("TELEGRAM_BOT_TOKEN=\n", body)
        self.assertIn("TELEGRAM_CHAT_ID=\n", body)
        with open(self.cron) as fh:
            self.assertNotIn("upds-monitor", fh.read())  # no scheduler unless asked

    def test_existing_secret_file_is_kept_and_never_printed(self):
        self.write_telegram_env(support.TOKEN, support.CHAT_ID)
        proc = self.install()
        self.assertEqual(proc.returncode, 0, proc.stderr)
        with open(self.telegram_env()) as fh:
            self.assertIn(support.TOKEN, fh.read())
        self.assertNotIn(support.TOKEN, proc.stdout + proc.stderr)
        self.assertNotIn(support.CHAT_ID, proc.stdout + proc.stderr)

    def test_loose_permissions_on_existing_secret_are_fixed(self):
        self.write_telegram_env(support.TOKEN, support.CHAT_ID, mode=0o644)
        self.install()
        self.assertEqual(stat.S_IMODE(os.stat(self.telegram_env()).st_mode), 0o600)

    def test_cron_install_is_idempotent_and_keeps_other_entries(self):
        for _ in range(2):
            self.assertEqual(self.install("--cron").returncode, 0)
        with open(self.cron) as fh:
            lines = fh.read().splitlines()
        self.assertIn("0 3 * * * /usr/local/bin/other-job", lines)
        mine = [ln for ln in lines if "# upds-monitor" in ln]
        self.assertEqual(len(mine), 1)
        self.assertTrue(mine[0].startswith("* * * * * "))
        self.assertIn(os.path.join(self.home, "upds-monitor", "upds_monitor.py"), mine[0])

    def test_uninstall_removes_only_our_cron_line_and_the_program(self):
        self.install("--cron")
        proc = self.install("--uninstall")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        with open(self.cron) as fh:
            self.assertEqual(fh.read(), "0 3 * * * /usr/local/bin/other-job\n")
        self.assertFalse(os.path.exists(os.path.join(self.home, "upds-monitor", "upds_monitor.py")))

    def test_uninstall_keeps_secret_and_state(self):
        self.install()
        os.makedirs(os.path.join(self.home, ".local", "state", "upds-monitor"))
        self.install("--uninstall")
        self.assertTrue(os.path.exists(self.telegram_env()))
        self.assertTrue(os.path.isdir(os.path.join(self.home, ".local", "state", "upds-monitor")))

    def test_systemd_install_writes_user_units_and_enables_timer(self):
        proc = self.install("--systemd")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        unit_dir = os.path.join(self.home, ".config", "systemd", "user")
        with open(os.path.join(unit_dir, "upds-monitor.service")) as fh:
            service = fh.read()
        self.assertIn(os.path.join(self.home, "upds-monitor", "upds_monitor.py"), service)
        self.assertTrue(os.path.exists(os.path.join(unit_dir, "upds-monitor.timer")))
        with open(self.cron + ".sysd") as fh:
            calls = fh.read()
        self.assertIn("--user enable --now upds-monitor.timer", calls)

    def test_unknown_option_is_refused(self):
        self.assertEqual(self.install("--bogus").returncode, 2)


if __name__ == "__main__":
    unittest.main()
