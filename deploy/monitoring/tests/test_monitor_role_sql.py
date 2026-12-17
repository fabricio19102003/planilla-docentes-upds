import pathlib
import re
import unittest

SQL = pathlib.Path(__file__).resolve().parents[1] / "sql" / "monitor-role.sql"


class MonitorRoleSql(unittest.TestCase):
    def test_the_role_inherits_pg_read_all_stats(self):
        text = SQL.read_text()
        self.assertNotRegex(text, r"\bNOINHERIT\b")
        self.assertRegex(text, r"GRANT pg_read_all_stats TO upds_monitor WITH INHERIT TRUE;")

    def test_a_rerun_repairs_a_role_created_with_noinherit(self):
        text = re.sub(r"--[^\n]*", "", SQL.read_text())
        self.assertRegex(text, r"ALTER ROLE upds_monitor INHERIT;")


if __name__ == "__main__":
    unittest.main()
