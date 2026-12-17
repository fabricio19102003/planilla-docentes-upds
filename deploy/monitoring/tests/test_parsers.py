import unittest

import support
import upds_monitor as um


class NginxLogTests(unittest.TestCase):
    def test_counts_real_repo_format_lines(self):
        text = "\n".join([support.LINE_200, support.LINE_304, support.LINE_429, support.LINE_502, support.LINE_503, support.LINE_ERRLOG, "garbage"])
        self.assertEqual(um.parse_access_log(text), (5, 2))

    def test_quoted_user_agent_does_not_confuse_the_status(self):
        self.assertEqual(um.parse_access_log(support.LINE_503), (1, 1))

    def test_no_access_lines_means_no_data(self):
        self.assertEqual(um.parse_access_log("  ▲ Next.js ready\nlistening on 3000"), (0, 0))

    def test_window_keeps_only_recent_lines_by_local_time_with_offset(self):
        import calendar
        # support lines are stamped 17/Dec/2026:08:01:0x -0400 == 12:01:0x UTC
        base = calendar.timegm((2026, 12, 17, 12, 1, 0))
        text = "\n".join([support.LINE_200, support.LINE_502, support.LINE_503])
        self.assertEqual(um.parse_access_log(text, min_ts=base), (3, 2))
        self.assertEqual(um.parse_access_log(text, min_ts=base + 5.5), (1, 1))
        self.assertEqual(um.parse_access_log(text, min_ts=base + 3600), (0, 0))

    def test_combined_format_without_request_time(self):
        line = '203.0.113.7 - - [17/Dec/2026:08:01:05 -0400] "GET / HTTP/2.0" 500 150 "-" "Mozilla/5.0"'
        self.assertEqual(um.parse_access_log(line), (1, 1))

    def test_access_log_spec_parsing(self):
        self.assertEqual(um.parse_access_log_spec("examenes-host=/var/log/nginx/e.log:combined"), [("examenes-host", "/var/log/nginx/e.log", "combined")])
        self.assertEqual(um.parse_access_log_spec("a=/x/a.log, b=/x/b.log:main"), [("a", "/x/a.log", "combined"), ("b", "/x/b.log", "main")])
        self.assertEqual(um.parse_access_log_spec(""), [])
        with self.assertRaises(ValueError):
            um.parse_access_log_spec("a=/x/a.log:weird")

    def test_rate_levels(self):
        self.assertEqual(um.error_rate_level(0, 0), um.SKIP)
        self.assertEqual(um.error_rate_level(1000, 4), um.OK)
        self.assertEqual(um.error_rate_level(100, 5), um.WARN)
        self.assertEqual(um.error_rate_level(10000, 100), um.OK)  # 1 %: below the rate threshold
        self.assertEqual(um.error_rate_level(100, 10), um.CRIT)
        self.assertEqual(um.error_rate_level(10, 3), um.OK)  # too few errors to call it


class SystemParsingTests(unittest.TestCase):
    DF = ("Filesystem     1024-blocks      Used Available Capacity Mounted on\n"
          "/dev/mapper/ubuntu--vg-ubuntu--lv 102626232 89000000 8000000      92% /\n")

    def test_df_percentage(self):
        self.assertEqual(um.parse_df(self.DF), 92)

    def test_df_garbage_is_none(self):
        self.assertIsNone(um.parse_df("df: cannot read\n"))

    def test_disk_levels_use_the_documented_thresholds(self):
        self.assertEqual(um.disk_level(89), um.OK)
        self.assertEqual(um.disk_level(90), um.WARN)
        self.assertEqual(um.disk_level(94), um.WARN)
        self.assertEqual(um.disk_level(95), um.CRIT)

    def test_meminfo(self):
        text = "MemTotal:       16000000 kB\nMemFree: 1 kB\nMemAvailable:   10000000 kB\n"
        self.assertEqual(um.parse_meminfo(text), (16000000, 10000000))
        self.assertIsNone(um.parse_meminfo("nothing"))

    def test_memory_levels_by_available_share(self):
        self.assertEqual(um.mem_level(16_000_000, 10_000_000), um.OK)
        self.assertEqual(um.mem_level(16_000_000, 1_500_000), um.WARN)  # < 10 %
        self.assertEqual(um.mem_level(16_000_000, 700_000), um.CRIT)  # < 5 %

    def test_inspect_line(self):
        c = um.parse_inspect("/sipad-app-1|running|healthy|2|0\n/x|exited|none|0|137\n")
        self.assertEqual(c["sipad-app-1"], {"status": "running", "health": "healthy", "restarts": 2, "exit": 0})
        self.assertEqual(c["x"]["exit"], 137)

    def test_container_level(self):
        mk = lambda s, h="none", e=0: {"status": s, "health": h, "restarts": 0, "exit": e}  # noqa: E731
        self.assertEqual(um.container_level(mk("running", "healthy"), True)[0], um.OK)
        self.assertEqual(um.container_level(mk("running", "starting"), True)[0], um.OK)
        self.assertEqual(um.container_level(mk("running", "unhealthy"), False)[0], um.CRIT)
        self.assertEqual(um.container_level(mk("restarting"), False)[0], um.CRIT)
        self.assertEqual(um.container_level(mk("exited", e=1), True)[0], um.CRIT)
        self.assertEqual(um.container_level(mk("exited", e=1), False)[0], um.WARN)
        self.assertEqual(um.container_level(mk("exited", e=0), False)[0], um.OK)


class SlowQueryParsingTests(unittest.TestCase):
    def test_rows(self):
        rows = um.parse_slow_rows("123456|40|812.5|SELECT * FROM students WHERE ci = $1\n\nbad row\n")
        self.assertEqual(rows, [{"queryid": "123456", "calls": 40, "mean_ms": 812.5, "query": "SELECT * FROM students WHERE ci = $1"}])

    def test_missing_extension_is_recognised(self):
        self.assertTrue(um.pg_stats_unavailable('ERROR:  relation "pg_stat_statements" does not exist'))
        self.assertTrue(um.pg_stats_unavailable('ERROR: pg_stat_statements must be loaded via shared_preload_libraries'))
        self.assertTrue(um.pg_stats_unavailable('FATAL:  role "upds_monitor" does not exist'))
        self.assertFalse(um.pg_stats_unavailable("connection refused"))


if __name__ == "__main__":
    unittest.main()
