"""UX wave 1 (T4, L6): data migration turning generated-but-untouched «absent» practice logs into «pending».

The rule (L3/L6): a practice log is converted only when its status is ``absent`` AND it came from a «generate» run
(an activity row ``generate_practice_attendance`` by the same user within one second of the log's creation) AND it was
never edited (no ``update_practice_attendance`` activity row for its id; no actual times, no observation, and
``updated_at`` not after ``created_at``). Pay must be identical before and after because payroll prices pending like
absent. Runs on SQLite (portable SQL branch) and on the repo-style throwaway PostgreSQL test database.
"""
from __future__ import annotations

import os
import time as time_module
from datetime import date, datetime, time, timedelta
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy.orm import Session

from app.config import settings
from app.models.activity_log import ActivityLog
from app.models.app_setting import AppSetting
from app.models.designation import Designation
from app.models.practice_attendance import PracticeAttendanceLog
from app.models.teacher import Teacher
from app.models.user import User
from app.services.practice_planilla_generator import PracticePlanillaGenerator

REVISION = "e6b8d0f2a4c6"
PREDECESSOR = "d4f6a8c0e2b4"
POSTGRES_URL_VARIABLE = "UX_WAVE1_PENDING_TEST_POSTGRES_URL"
POSTGRES_LOCK_KEY = 7461002  # the PostgreSQL variants reset the shared test database: one at a time under xdist

GENERATED_AT = datetime(2026, 11, 2, 9, 0, 0, 123456)
CONVERTED_IDS = {1, 2, 14}
EXPECTED_STAYS_ABSENT = {3, 4, 5, 6, 7, 8, 9}

# The classification query run read-only against production (2026-11: 136 generated_untouched, 0 marked_or_edited,
# 0 other_origin), verbatim apart from the closing SELECT. The migration's WHERE must select its generated_untouched bucket.
PRODUCTION_CLASSIFICATION = """
WITH gen AS (
  SELECT created_at AS ts, user_ci FROM activity_logs WHERE action = 'generate_practice_attendance'
), absent AS (
  SELECT l.id, l.date,
    EXISTS (SELECT 1 FROM activity_logs a WHERE a.action = 'update_practice_attendance'
            AND a.details->>'entry_id' = l.id::text) AS audited_edit,
    (l.actual_start IS NOT NULL OR l.actual_end IS NOT NULL OR l.observation IS NOT NULL
      OR l.updated_at > l.created_at) AS row_edited,
    EXISTS (SELECT 1 FROM gen g WHERE g.user_ci = l.registered_by
            AND abs(extract(epoch FROM (l.created_at - g.ts))) < 1) AS from_generate_run
  FROM practice_attendance_logs l WHERE l.status = 'absent'
)
"""
PRODUCTION_BUCKETS = PRODUCTION_CLASSIFICATION + """
SELECT to_char(date_trunc('month', date), 'YYYY-MM') AS month,
  count(*) FILTER (WHERE from_generate_run AND NOT audited_edit AND NOT row_edited) AS generated_untouched,
  count(*) FILTER (WHERE audited_edit OR row_edited) AS marked_or_edited,
  count(*) FILTER (WHERE NOT from_generate_run AND NOT audited_edit AND NOT row_edited) AS other_origin,
  count(*) AS total_absent
FROM absent GROUP BY 1 ORDER BY 1
"""
PRODUCTION_UNTOUCHED_IDS = PRODUCTION_CLASSIFICATION + """
SELECT id FROM absent WHERE from_generate_run AND NOT audited_edit AND NOT row_edited
"""


@pytest.fixture(params=["sqlite", "postgres"])
def database(request, tmp_path, monkeypatch):
    backend = Path(__file__).parents[1]
    lock = None
    if request.param == "sqlite":
        url = f"sqlite:///{tmp_path / 'pending.sqlite3'}"
        engine = sa.create_engine(url)
    else:
        url = os.getenv(POSTGRES_URL_VARIABLE)
        if not url:
            pytest.skip(f"{POSTGRES_URL_VARIABLE} is not configured")
        parsed = sa.engine.make_url(url)
        if parsed.get_backend_name() != "postgresql" or "test" not in (parsed.database or ""):
            pytest.fail(f"{POSTGRES_URL_VARIABLE} must target a dedicated PostgreSQL test database")
        engine = sa.create_engine(url)
    try:
        if request.param == "postgres":
            lock = engine.connect().execution_options(isolation_level="AUTOCOMMIT")
            # Poll instead of blocking: a waiting statement would hold back the migrations' CREATE INDEX CONCURRENTLY.
            while not lock.execute(sa.text("SELECT pg_try_advisory_lock(:key)"), {"key": POSTGRES_LOCK_KEY}).scalar():
                time_module.sleep(0.2)
            with engine.begin() as connection:
                connection.execute(sa.text("DROP SCHEMA public CASCADE"))
                connection.execute(sa.text("CREATE SCHEMA public"))
        config = Config(str(backend / "alembic.ini"))
        config.set_main_option("script_location", str(backend / "alembic"))
        config.set_main_option("sqlalchemy.url", url)
        monkeypatch.setattr(settings, "DATABASE_URL", url)
        command.upgrade(config, PREDECESSOR)
        yield engine, config, request.param
    finally:
        if lock is not None:
            lock.close()
        engine.dispose()


def _log(log_id, day, status="absent", *, created_at=GENERATED_AT, registered_by="ADM-A", **overrides):
    values = dict(
        id=log_id, teacher_ci="PEND-T", designation_id=1, date=day, scheduled_start=time(8), scheduled_end=time(10),
        academic_hours=2, status=status, registered_by=registered_by, created_at=created_at, updated_at=created_at,
    )
    values.update(overrides)
    return PracticeAttendanceLog(**values)


def _seed(engine):
    """A full November of logs (every weekday slot) covering every branch of the rule; ids 1, 2 and 14 convert."""
    days = [date(2026, 11, 2) + timedelta(days=offset) for offset in range(29) if (offset % 7) < 5]  # 21 weekdays
    with Session(engine) as db:
        for key, value in (("HOURLY_RATE", "70"), ("PRACTICE_HOURLY_RATE", "50"), ("ACTIVE_ACADEMIC_PERIOD", "II/2026")):
            db.add(AppSetting(key=key, value=value, description="test"))
        db.add(Teacher(ci="PEND-T", full_name="DOCENTE PEND", invoice_retention=None))
        for ci in ("ADM-A", "ADM-B"):
            db.add(User(ci=ci, full_name=f"Admin {ci}", password_hash="x", role="admin", is_active=True))
        db.flush()
        db.add(Designation(
            id=1, teacher_ci="PEND-T", subject="Materia", semester="1", group_code="A", academic_period="II/2026",
            designation_type="practice", monthly_hours=40, weekly_hours=10,
            schedule_json=[
                {"dia": day, "hora_inicio": "08:00", "hora_fin": "10:00", "horas_academicas": 2}
                for day in ("lunes", "martes", "miercoles", "jueves", "viernes")
            ],
        ))
        db.flush()
        second = timedelta(seconds=1)
        db.add_all([
            _log(1, days[0]),                                                     # generated, untouched
            _log(2, days[1], created_at=GENERATED_AT + second / 2),               # generated 0.5 s after the run
            _log(3, days[2]),                                                     # audited edit (marked, back to absent)
            _log(4, days[3], observation="Llegó tarde"),                          # row edited: observation
            _log(5, days[4], actual_start=time(8, 5)),                            # row edited: actual time
            _log(6, days[5], updated_at=GENERATED_AT + timedelta(hours=1)),       # row edited: updated after creation
            _log(7, days[6], created_at=GENERATED_AT + timedelta(days=1)),        # no generate run near it
            _log(8, days[7], registered_by="ADM-B"),                              # generated by another user's run
            _log(9, days[8], created_at=GENERATED_AT + second),                   # exactly one second away: not within
            _log(10, days[9], "attended"),
            _log(11, days[10], "late"),
            _log(12, days[11], "justified"),
            _log(13, days[12], "pending"),
            _log(14, days[13]),                                                   # an audit row of another id (140)
            *[_log(15 + index, day, "attended") for index, day in enumerate(days[14:])],  # the rest of the month
        ])

        def activity(action, created_at, user_ci="ADM-A", details=None):
            db.add(ActivityLog(
                user_ci=user_ci, action=action, category="practice_attendance", description=action, details=details,
                created_at=created_at,
            ))

        activity("generate_practice_attendance", GENERATED_AT, details={"month": 11, "year": 2026, "created": 14})
        activity("update_practice_attendance", GENERATED_AT + timedelta(hours=2),
                 details={"entry_id": 3, "old_status": "absent", "new_status": "attended"})
        activity("update_practice_attendance", GENERATED_AT + timedelta(hours=3),
                 details={"entry_id": 140, "old_status": "absent", "new_status": "attended"})
        db.commit()


def _table(engine):
    with engine.connect() as connection:
        rows = connection.execute(sa.text("SELECT * FROM practice_attendance_logs ORDER BY id")).mappings().all()
    return {row["id"]: dict(row) for row in rows}


def _statuses(engine):
    return {row_id: row["status"] for row_id, row in _table(engine).items()}


def _pay(engine, mode):
    with Session(engine) as db:
        rows = PracticePlanillaGenerator()._build_planilla_data(db, 11, 2026, discount_mode=mode)[0]
        return [
            tuple(getattr(row, field, None) for field in (
                "designation_id", "base_monthly_hours", "absent_hours", "payable_hours", "final_payment",
                "discount_amount",
            ))
            for row in rows
        ]


def test_the_revision_is_on_top_of_the_teacher_active_revision_in_the_single_head():
    backend = Path(__file__).parents[1]
    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))
    script = ScriptDirectory.from_config(config)
    (head,) = script.get_heads()  # later revisions move the head; this one stays in its history
    assert REVISION in {item.revision for item in script.walk_revisions(base="base", head=head)}
    assert script.get_revision(REVISION).down_revision == PREDECESSOR


def test_upgrade_converts_exactly_the_generated_untouched_absent_logs(database):
    engine, config, _ = database
    _seed(engine)
    before = _table(engine)

    command.upgrade(config, REVISION)

    after = _table(engine)
    statuses = _statuses(engine)
    assert {row_id for row_id, status in statuses.items() if status == "pending"} == CONVERTED_IDS | {13}
    assert {row_id for row_id in EXPECTED_STAYS_ABSENT if statuses[row_id] == "absent"} == EXPECTED_STAYS_ABSENT
    assert {statuses[10], statuses[11], statuses[12]} == {"attended", "late", "justified"}
    # Only the status of the converted rows changed: no other column, so updated_at is not bumped and nothing is lost.
    for row_id, row in before.items():
        expected = dict(row, status="pending") if row_id in CONVERTED_IDS else row
        assert after[row_id] == expected
    with engine.connect() as connection:
        assert connection.execute(sa.text("SELECT count(*) FROM activity_logs")).scalar() == 3


def test_upgrade_selects_the_generated_untouched_bucket_of_the_production_classification(database):
    engine, config, dialect = database
    if dialect != "postgres":
        pytest.skip("the production classification query is PostgreSQL syntax")
    _seed(engine)
    with engine.connect() as connection:
        buckets = connection.execute(sa.text(PRODUCTION_BUCKETS)).mappings().all()
        untouched = {row[0] for row in connection.execute(sa.text(PRODUCTION_UNTOUCHED_IDS))}
    assert [dict(bucket) for bucket in buckets] == [{
        "month": "2026-11", "generated_untouched": 3, "marked_or_edited": 4, "other_origin": 3, "total_absent": 10,
    }]
    assert untouched == CONVERTED_IDS

    command.upgrade(config, REVISION)

    assert {row_id for row_id, status in _statuses(engine).items() if status == "pending"} == untouched | {13}


def test_no_database_trigger_touches_updated_at_on_the_logs_table(database):
    engine, config, dialect = database
    command.upgrade(config, REVISION)
    with engine.connect() as connection:
        if dialect == "postgres":
            triggers = connection.execute(sa.text(
                "SELECT tgname FROM pg_trigger WHERE tgrelid = 'practice_attendance_logs'::regclass "
                "AND NOT tgisinternal"
            )).fetchall()
        else:
            triggers = connection.execute(sa.text(
                "SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'practice_attendance_logs'"
            )).fetchall()
    assert triggers == []


def test_a_second_upgrade_pass_changes_nothing_and_an_empty_table_is_fine(database):
    engine, config, _ = database
    command.upgrade(config, REVISION)  # empty table
    command.downgrade(config, PREDECESSOR)
    _seed(engine)
    command.upgrade(config, REVISION)
    once = _table(engine)
    command.downgrade(config, PREDECESSOR)
    command.upgrade(config, REVISION)
    assert _table(engine) == once


@pytest.mark.parametrize("mode", ["attendance", "full"])
def test_practice_pay_for_the_month_is_identical_before_and_after_the_upgrade_and_the_downgrade(database, mode):
    engine, config, _ = database
    _seed(engine)
    before = _pay(engine, mode)
    assert before
    if mode == "attendance":
        assert any(row[2] > 0 for row in before)  # absent hours deduct, so a pay change would show

    command.upgrade(config, REVISION)
    assert _pay(engine, mode) == before

    command.downgrade(config, PREDECESSOR)
    assert _pay(engine, mode) == before


def test_downgrade_turns_every_pending_log_back_into_absent_and_touches_nothing_else(database):
    engine, config, _ = database
    _seed(engine)
    original = _table(engine)
    command.upgrade(config, REVISION)
    upgraded = _table(engine)

    command.downgrade(config, PREDECESSOR)

    restored = _table(engine)
    assert not [row for row in restored.values() if row["status"] == "pending"]
    for row_id, row in original.items():
        expected = dict(row, status="absent") if row_id == 13 else row  # the old code does not know «pending»
        assert restored[row_id] == expected
        assert {key: value for key, value in restored[row_id].items() if key != "status"} == {
            key: value for key, value in upgraded[row_id].items() if key != "status"
        }
