"""convert generated-but-untouched «absent» practice logs into «pending»

Revision ID: e6b8d0f2a4c6
Revises: d4f6a8c0e2b4

Until the UX wave 1 release the «generate» action of the practice attendance page created every log as ``absent``;
since then it creates them as ``pending`` (not taken yet, priced exactly like ``absent`` by the practice payroll, so no
pay changes). This data migration converts the logs the old code created that nobody has touched since, so the page does
not show them as red absences. A log is converted only when ALL of these hold (the rule run read-only on production,
2026-11: 136 «generated_untouched», 0 «marked_or_edited», 0 «other_origin»):

* its status is ``absent``;
* it came from a generate run: an ``activity_logs`` row with action ``generate_practice_attendance``, by the same user
  as the log's ``registered_by``, created less than one second from the log's ``created_at``;
* no audited edit: there is no ``update_practice_attendance`` activity row whose ``details.entry_id`` is the log's id;
* no row edit: ``actual_start``, ``actual_end`` and ``observation`` are all NULL and ``updated_at`` is not after
  ``created_at``.

Only ``status`` is written: ``updated_at`` is not bumped (the ORM ``onupdate`` does not fire for this SQL and there is
no database trigger on the table), so a converted row still looks untouched. PostgreSQL uses the production query's
JSON and timestamp operators; SQLite (tests and local runs) uses the equivalent ``json_extract``/``julianday`` form,
comparing the distance in whole milliseconds. The downgrade turns EVERY ``pending`` log back into ``absent`` because the
previous code does not know ``pending``: a log an administrator had deliberately set back to pending is also restored
as absent, which is the state the old code would have shown for it.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "e6b8d0f2a4c6"
down_revision: Union[str, None] = "d4f6a8c0e2b4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_POSTGRESQL_UPGRADE = """
UPDATE practice_attendance_logs AS l SET status = 'pending'
WHERE l.status = 'absent'
  AND NOT EXISTS (
    SELECT 1 FROM activity_logs a
    WHERE a.action = 'update_practice_attendance' AND a.details->>'entry_id' = l.id::text
  )
  AND NOT (l.actual_start IS NOT NULL OR l.actual_end IS NOT NULL OR l.observation IS NOT NULL
           OR l.updated_at > l.created_at)
  AND EXISTS (
    SELECT 1 FROM activity_logs g
    WHERE g.action = 'generate_practice_attendance' AND g.user_ci = l.registered_by
      AND abs(extract(epoch FROM (l.created_at - g.created_at))) < 1
  )
"""

_SQLITE_UPGRADE = """
UPDATE practice_attendance_logs SET status = 'pending'
WHERE status = 'absent'
  AND NOT EXISTS (
    SELECT 1 FROM activity_logs a
    WHERE a.action = 'update_practice_attendance'
      AND CAST(json_extract(a.details, '$.entry_id') AS TEXT) = CAST(practice_attendance_logs.id AS TEXT)
  )
  AND NOT (actual_start IS NOT NULL OR actual_end IS NOT NULL OR observation IS NOT NULL
           OR updated_at > created_at)
  AND EXISTS (
    SELECT 1 FROM activity_logs g
    WHERE g.action = 'generate_practice_attendance' AND g.user_ci = practice_attendance_logs.registered_by
      AND abs(round((julianday(practice_attendance_logs.created_at) - julianday(g.created_at)) * 86400000)) < 1000
  )
"""


def upgrade() -> None:
    bind = op.get_bind()
    statement = _POSTGRESQL_UPGRADE if bind.dialect.name == "postgresql" else _SQLITE_UPGRADE
    bind.execute(sa.text(statement))


def downgrade() -> None:
    op.get_bind().execute(sa.text("UPDATE practice_attendance_logs SET status = 'absent' WHERE status = 'pending'"))
