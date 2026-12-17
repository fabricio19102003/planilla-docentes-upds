import unittest

import support
import upds_monitor as um


class NormalizeQueryTests(unittest.TestCase):
    def test_literals_are_masked_and_prefix_is_at_most_60_chars(self):
        q = "SELECT * FROM students WHERE email = 'juan.perez@upds.edu.bo' AND ci = 12345678 AND name = 'Juan Pérez' ORDER BY id"
        out = um.normalize_query(q)
        self.assertLessEqual(len(out), 60)
        for secret in ("juan", "12345678", "Pérez", "@"):
            self.assertNotIn(secret, out)
        self.assertIn("?", out)

    def test_whitespace_collapses_and_placeholders_survive(self):
        self.assertEqual(um.normalize_query("SELECT  a\n  FROM t\tWHERE id = $1"), "SELECT a FROM t WHERE id = $1")

    def test_prefix_cut_never_exposes_a_partial_literal(self):
        q = "SELECT x FROM t WHERE name = 'abcdefghijklmnopqrstuvwxyz0123456789 ABCDEFGHIJKLMNOPQRSTUVWXYZ'"
        out = um.normalize_query(q)
        self.assertNotIn("abcdef", out)


class RedactTests(unittest.TestCase):
    def test_emails_long_numbers_and_quoted_values_are_removed(self):
        out = um.redact("fallo para ana@mail.com ci 7654321 y 'secreto' y \"otro\"")
        for secret in ("ana@mail.com", "7654321", "secreto", "otro"):
            self.assertNotIn(secret, out)

    def test_short_numbers_used_for_metrics_survive(self):
        self.assertEqual(um.redact("HTTP 502 en 1234 ms, 87 %"), "HTTP 502 en 1234 ms, 87 %")

    def test_secrets_are_scrubbed(self):
        out = um.redact("POST https://api.telegram.org/bot%s/sendMessage failed" % support.TOKEN, secrets=[support.TOKEN, support.CHAT_ID])
        self.assertNotIn(support.TOKEN, out)
        self.assertNotIn("secret-token", out)

    def test_bot_url_is_scrubbed_even_without_knowing_the_token(self):
        out = um.redact("https://api.telegram.org/bot999:XYZ/sendMessage")
        self.assertNotIn("999:XYZ", out)


class MessageFormatTests(unittest.TestCase):
    def test_alert_is_short_spanish(self):
        e = um.Event("alert", "http:sipad-health", um.CRIT, "HTTP 502, 0.05 s", 0)
        text = um.format_event(e)
        self.assertIn("CRÍTICO", text)
        self.assertIn("sipad /health", text)
        self.assertIn("HTTP 502", text)
        self.assertLess(len(text), 300)

    def test_recovery_and_reminder_wording(self):
        rec = um.format_event(um.Event("recovery", "disk:/", um.OK, "80 %", 600))
        self.assertIn("Recuperado", rec)
        self.assertIn("10 min", rec)
        rem = um.format_event(um.Event("reminder", "disk:/", um.CRIT, "96 %", 7 * 3600))
        self.assertIn("Sigue", rem)
        self.assertIn("7 h", rem)

    def test_daily_summary_masks_query_text(self):
        slow = {"sipad-db-1": [{"queryid": "42", "calls": 9, "mean_ms": 910.4, "query": "SELECT * FROM t WHERE email = 'ana@mail.com' AND ci = 7654321"}]}
        text = um.format_daily("vps", [um.Result("disk:/", um.OK, "87 %")], slow, "17/12/2026")
        self.assertIn("42", text)
        self.assertIn("910", text)
        self.assertNotIn("ana@mail.com", text)
        self.assertNotIn("7654321", text)


if __name__ == "__main__":
    unittest.main()
