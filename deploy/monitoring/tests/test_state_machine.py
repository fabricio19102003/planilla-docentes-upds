import unittest

import support  # noqa: F401  (puts the monitor on sys.path)
import upds_monitor as um

HOUR = 3600
KW = dict(fail_after=3, recover_after=2, cooldown=6 * HOUR)


def run(checks, level, now, key="http:sipad-health", detail="HTTP 502", **kw):
    params = dict(KW)
    params.update(kw)
    return um.evolve(checks, [um.Result(key, level, detail)], now, **params)


class EvolveTests(unittest.TestCase):
    def test_ok_on_first_sight_emits_nothing(self):
        checks = {}
        self.assertEqual(run(checks, um.OK, 1000), [])
        self.assertEqual(checks["http:sipad-health"]["level"], um.OK)

    def test_alert_only_after_consecutive_failures(self):
        checks = {}
        run(checks, um.OK, 0)
        self.assertEqual(run(checks, um.CRIT, 60), [])
        self.assertEqual(run(checks, um.CRIT, 120), [])
        events = run(checks, um.CRIT, 180)
        self.assertEqual([(e.kind, e.key, e.level) for e in events], [("alert", "http:sipad-health", um.CRIT)])
        self.assertEqual(checks["http:sipad-health"]["level"], um.CRIT)
        self.assertEqual(run(checks, um.CRIT, 240), [])

    def test_single_blip_resets_the_counter(self):
        checks = {}
        run(checks, um.OK, 0)
        run(checks, um.CRIT, 60)
        run(checks, um.CRIT, 120)
        run(checks, um.OK, 180)
        self.assertEqual(run(checks, um.CRIT, 240), [])
        self.assertEqual(run(checks, um.CRIT, 300), [])
        self.assertEqual(len(run(checks, um.CRIT, 360)), 1)

    def test_warn_and_crit_mix_counts_as_one_failure_streak_at_the_worst_level(self):
        checks = {}
        run(checks, um.OK, 0)
        run(checks, um.WARN, 60)
        run(checks, um.CRIT, 120)
        events = run(checks, um.WARN, 180)
        self.assertEqual([(e.kind, e.level) for e in events], [("alert", um.CRIT)])

    def test_recovery_after_consecutive_ok_runs_reports_duration(self):
        checks = {}
        run(checks, um.OK, 0)
        for t in (60, 120, 180):
            run(checks, um.CRIT, t)
        self.assertEqual(run(checks, um.OK, 240, detail="HTTP 200"), [])
        events = run(checks, um.OK, 300, detail="HTTP 200")
        self.assertEqual([(e.kind, e.level) for e in events], [("recovery", um.OK)])
        self.assertEqual(events[0].duration, 300 - 60)
        self.assertEqual(run(checks, um.OK, 360), [])

    def test_failed_recovery_streak_does_not_recover(self):
        checks = {}
        run(checks, um.OK, 0)
        for t in (60, 120, 180):
            run(checks, um.CRIT, t)
        run(checks, um.OK, 240)
        self.assertEqual(run(checks, um.CRIT, 300), [])
        self.assertEqual(run(checks, um.OK, 360), [])
        self.assertEqual(checks["http:sipad-health"]["level"], um.CRIT)

    def test_cooldown_reminder_every_six_hours_while_failing(self):
        checks = {}
        run(checks, um.OK, 0)
        for t in (60, 120, 180):
            run(checks, um.CRIT, t)
        self.assertEqual(run(checks, um.CRIT, 180 + 6 * HOUR - 60), [])
        events = run(checks, um.CRIT, 180 + 6 * HOUR)
        self.assertEqual([e.kind for e in events], ["reminder"])
        self.assertEqual(events[0].duration, 6 * HOUR + 120)
        self.assertEqual(run(checks, um.CRIT, 180 + 6 * HOUR + 60), [])
        self.assertEqual([e.kind for e in run(checks, um.CRIT, 180 + 12 * HOUR)], ["reminder"])

    def test_escalation_and_downgrade_are_changes_after_the_streak(self):
        checks = {}
        run(checks, um.OK, 0)
        for t in (60, 120, 180):
            run(checks, um.WARN, t)
        self.assertEqual(run(checks, um.CRIT, 240), [])
        self.assertEqual(run(checks, um.CRIT, 300), [])
        events = run(checks, um.CRIT, 360)
        self.assertEqual([(e.kind, e.level) for e in events], [("change", um.CRIT)])
        for t in (420, 480):
            self.assertEqual(run(checks, um.WARN, t), [])
        events = run(checks, um.WARN, 540)
        self.assertEqual([(e.kind, e.level) for e in events], [("change", um.WARN)])

    def test_skip_leaves_state_and_emits_nothing(self):
        checks = {}
        run(checks, um.OK, 0)
        for t in (60, 120):
            run(checks, um.CRIT, t)
        self.assertEqual(run(checks, um.SKIP, 180), [])
        self.assertEqual(len(run(checks, um.CRIT, 240)), 1)

    def test_thresholds_are_configurable(self):
        checks = {}
        run(checks, um.OK, 0, fail_after=1)
        self.assertEqual(len(run(checks, um.CRIT, 60, fail_after=1)), 1)

    def test_undelivered_events_come_back_on_the_next_run(self):
        checks = {}
        run(checks, um.OK, 0)
        run(checks, um.CRIT, 60)
        run(checks, um.CRIT, 120)
        before = um.copy_checks(checks)
        events = run(checks, um.CRIT, 180)
        um.rollback_undelivered(checks, before, events, **KW)
        self.assertEqual(checks["http:sipad-health"]["level"], um.OK)
        self.assertEqual([e.kind for e in run(checks, um.CRIT, 240)], ["alert"])

    def test_undelivered_recovery_comes_back_too(self):
        checks = {}
        run(checks, um.OK, 0)
        for t in (60, 120, 180):
            run(checks, um.CRIT, t)
        run(checks, um.OK, 240)
        before = um.copy_checks(checks)
        events = run(checks, um.OK, 300)
        um.rollback_undelivered(checks, before, events, **KW)
        self.assertEqual([e.kind for e in run(checks, um.OK, 360)], ["recovery"])

    def test_old_ok_entries_are_pruned(self):
        checks = {}
        run(checks, um.OK, 0, key="container:gone")
        run(checks, um.OK, 10 * 86400, key="other")
        um.prune(checks, 10 * 86400)
        self.assertNotIn("container:gone", checks)
        self.assertIn("other", checks)


class DailySummaryTests(unittest.TestCase):
    # Bolivia is UTC-4 all year; 08:00 local = 12:00 UTC.
    DAY = 1_800_000_000 - (1_800_000_000 % 86400)  # a UTC midnight

    def test_not_due_before_eight_local(self):
        self.assertFalse(um.daily_due({}, self.DAY + 11 * HOUR + 59 * 60))

    def test_due_from_eight_local_and_once_per_day(self):
        now = self.DAY + 12 * HOUR
        self.assertTrue(um.daily_due({}, now))
        state = {"last_daily": um.bolivia_date(now)}
        self.assertFalse(um.daily_due(state, now + 5 * HOUR))
        self.assertTrue(um.daily_due(state, now + 24 * HOUR))

    def test_local_date_uses_bolivia_offset(self):
        # 02:00 UTC is still the previous evening in Bolivia.
        self.assertNotEqual(um.bolivia_date(self.DAY + 2 * HOUR), um.bolivia_date(self.DAY + 13 * HOUR))


if __name__ == "__main__":
    unittest.main()
