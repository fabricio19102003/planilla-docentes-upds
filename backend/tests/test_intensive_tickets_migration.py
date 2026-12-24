"""Migration of intensive courses to class schedules and enrollment tickets (intensive-tickets S1-S5)."""
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory

from app.database import Base
from tests.test_academic_records_migration import _config

REVISION = "d6f8a0c2e4b7"
PREVIOUS = "c5e7f9b1d3a4"
NEW_TABLES = ("intensive_course_blocks", "intensive_enrollment_events")
ALL_TABLES = ("intensive_courses", "intensive_enrollments", *NEW_TABLES)


def _seed(connection):
    connection.execute(sa.text(
        "INSERT INTO users (id, ci, full_name, password_hash, role, is_active, must_change_password, created_at) "
        "VALUES (7, 'MIG-1', 'Registro Uno', 'x', 'admin', 1, 0, '2026-12-01')"))
    for number in (1, 2):
        connection.execute(sa.text(
            "INSERT INTO students (id, document_number, document_type, first_names, last_names, is_foreign, "
            "created_at, updated_at) VALUES (:id, :doc, 'CI', 'Ana', :last, 0, '2026-12-01', '2026-12-01')"),
            {"id": number, "doc": f"D-{number}", "last": f"Perez{number}"})
    connection.execute(sa.text("INSERT INTO teachers (ci, full_name, created_at) VALUES ('T-1', 'Docente', '2026-12-01')"))
    connection.execute(sa.text("INSERT INTO academic_subjects (id, code, name, created_at, updated_at) "
                               "VALUES (1, 'LIN 0130', 'Inglés', '2026-12-01', '2026-12-01')"))
    connection.execute(sa.text(
        "INSERT INTO intensive_courses (id, term_code, subject_id, teacher_ci, capacity, enrollment_starts_on, "
        "enrollment_ends_on, theory_hours, practice_hours, status, final_enrolled, final_price, created_at, "
        "updated_at) VALUES (1, 'VER/2027', 1, 'T-1', 5, '2026-12-01', '2026-12-20', 40, 0, 'open', NULL, NULL, "
        "'2026-12-01', '2026-12-01')"))
    for number in (1, 2):
        connection.execute(sa.text(
            "INSERT INTO intensive_enrollments (id, course_id, student_id, enrolled_at) "
            "VALUES (:id, 1, :id, :at)"), {"id": number, "at": f"2026-12-0{number + 1} 10:00:00"})


def _at_previous(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    engine.dispose()
    with engine.begin() as connection:
        _seed(connection)
    engine.dispose()
    return engine, config


def _columns(connection, table):
    return {c["name"]: c for c in sa.inspect(connection).get_columns(table)}


def test_the_revision_follows_the_production_head_and_stays_in_the_single_chain():
    backend = Path(__file__).parents[1]
    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))
    scripts = ScriptDirectory.from_config(config)

    assert scripts.get_revision(REVISION).down_revision == PREVIOUS
    (head,) = scripts.get_heads()  # later revisions move the head; it stays one and this one stays in its history
    assert REVISION in {revision.revision for revision in scripts.walk_revisions(base="base", head=head)}


def test_upgrade_adds_the_schedule_the_minimum_the_plantilla_and_the_ticket_columns(tmp_path, monkeypatch):
    engine, config = _at_previous(tmp_path, monkeypatch)

    command.upgrade(config, REVISION)

    with engine.connect() as connection:
        courses = _columns(connection, "intensive_courses")
        for name in ("classes_start_on", "classes_end_on", "payment_plantilla", "cancel_reason"):
            assert courses[name]["nullable"], name
        assert not courses["min_enrolled"]["nullable"]
        enrollments = _columns(connection, "intensive_enrollments")
        assert not enrollments["status"]["nullable"]
        for name in ("observation_reason", "observation_message", "handled_by", "handled_at", "assigned_to_id"):
            assert enrollments[name]["nullable"], name
        assert set(NEW_TABLES) <= set(sa.inspect(connection).get_table_names())
        # Existing rows: minimum 5, no dates or plantilla, tickets pendiente with their submitted event.
        course = connection.execute(sa.text(
            "SELECT min_enrolled, classes_start_on, classes_end_on, payment_plantilla, cancel_reason, status "
            "FROM intensive_courses")).one()
        assert tuple(course) == (5, None, None, None, None, "open")
        assert [tuple(r) for r in connection.execute(sa.text(
            "SELECT id, status, observation_reason, handled_by, assigned_to_id FROM intensive_enrollments ORDER BY id"
        ))] == [(1, "pendiente", None, None, None), (2, "pendiente", None, None, None)]
        events = connection.execute(sa.text(
            "SELECT enrollment_id, kind, actor_user_id, actor_name, message, created_at "
            "FROM intensive_enrollment_events ORDER BY enrollment_id")).all()
        assert [(e[0], e[1], e[2], e[3], e[4], str(e[5])[:19]) for e in events] == [
            (1, "submitted", None, "Ana Perez1", None, "2026-12-02 10:00:00"),
            (2, "submitted", None, "Ana Perez2", None, "2026-12-03 10:00:00"),
        ]
        assert connection.scalar(sa.text("SELECT count(*) FROM intensive_course_blocks")) == 0
    engine.dispose()


def test_the_new_foreign_keys_and_constraints(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, REVISION)

    with engine.connect() as connection:
        inspector = sa.inspect(connection)

        def foreign_keys(table):
            return {(fk["constrained_columns"][0], fk["referred_table"], fk["options"].get("ondelete"))
                    for fk in inspector.get_foreign_keys(table)}

        assert foreign_keys("intensive_course_blocks") == {
            ("course_id", "intensive_courses", "CASCADE"), ("classroom_id", "classrooms", "SET NULL")}
        assert foreign_keys("intensive_enrollment_events") == {
            ("enrollment_id", "intensive_enrollments", "CASCADE"), ("actor_user_id", "users", "SET NULL")}
        assert {("handled_by", "users", "SET NULL"), ("assigned_to_id", "users", "SET NULL"),
                ("course_id", "intensive_courses", "CASCADE"), ("student_id", "students", "RESTRICT")} == foreign_keys(
            "intensive_enrollments")
        assert [u["column_names"] for u in inspector.get_unique_constraints("intensive_enrollments")] == [
            ["course_id", "student_id"]]
        enrollment_checks = {c["name"] for c in inspector.get_check_constraints("intensive_enrollments")}
        assert {"ck_intensive_enrollment_status", "ck_intensive_enrollment_reason"} <= enrollment_checks
        assert {"ck_intensive_block_weekday", "ck_intensive_block_times"} <= {
            c["name"] for c in inspector.get_check_constraints("intensive_course_blocks")}
        assert "ck_intensive_enrollment_event_kind" in {
            c["name"] for c in inspector.get_check_constraints("intensive_enrollment_events")}
    engine.dispose()


def test_the_database_enforces_the_new_rules(tmp_path, monkeypatch):
    engine, config = _at_previous(tmp_path, monkeypatch)
    command.upgrade(config, REVISION)
    insert_course = (
        "INSERT INTO intensive_courses (id, term_code, subject_id, teacher_ci, capacity, enrollment_starts_on, "
        "enrollment_ends_on, theory_hours, practice_hours, status, final_enrolled, final_price, min_enrolled, "
        "created_at, updated_at) VALUES (:id, 'INV/2027', 1, 'T-1', 5, '2026-12-01', '2026-12-20', 40, 0, :status, "
        ":final, :final, :minimum, '2026-12-01', '2026-12-01')")

    def refuses(sql, params=None):
        with pytest.raises(sa.exc.IntegrityError):
            with engine.begin() as connection:
                connection.execute(sa.text(sql), params or {})

    with engine.begin() as connection:  # a cancelled course is accepted
        connection.execute(sa.text(insert_course), {"id": 2, "status": "cancelled", "final": 0, "minimum": 1})
    refuses(insert_course, {"id": 3, "status": "archived", "final": 0, "minimum": 5})
    refuses(insert_course, {"id": 3, "status": "open", "final": None, "minimum": 0})
    refuses("INSERT INTO intensive_course_blocks (course_id, weekday, start_time, end_time) "
            "VALUES (1, 7, '08:00', '10:00')")
    refuses("INSERT INTO intensive_course_blocks (course_id, weekday, start_time, end_time) "
            "VALUES (1, 0, '08:00', '10:00')")
    refuses("INSERT INTO intensive_course_blocks (course_id, weekday, start_time, end_time) "
            "VALUES (1, 1, '10:00', '10:00')")
    refuses("UPDATE intensive_enrollments SET status = 'otra' WHERE id = 1")
    refuses("UPDATE intensive_enrollments SET observation_reason = 'otra' WHERE id = 1")
    refuses("INSERT INTO intensive_enrollment_events (enrollment_id, kind, actor_name, created_at) "
            "VALUES (1, 'otra', 'x', '2026-12-01')")
    with engine.begin() as connection:
        connection.execute(sa.text("INSERT INTO intensive_course_blocks (course_id, weekday, start_time, end_time) "
                                   "VALUES (1, 6, '08:00', '10:00')"))
        connection.execute(sa.text("UPDATE intensive_enrollments SET status = 'anulada', "
                                   "observation_reason = 'curso_cancelado' WHERE id = 1"))
    refuses("INSERT INTO intensive_enrollments (course_id, student_id, enrolled_at) VALUES (1, 1, '2026-12-05')")
    engine.dispose()


def test_downgrade_restores_the_previous_schema_and_keeps_the_live_enrollments(tmp_path, monkeypatch):
    engine, config = _at_previous(tmp_path, monkeypatch)
    command.upgrade(config, REVISION)
    with engine.begin() as connection:
        connection.execute(sa.text("UPDATE intensive_enrollments SET status = 'anulada' WHERE id = 2"))
        connection.execute(sa.text("UPDATE intensive_courses SET status = 'cancelled', final_enrolled = 1, "
                                   "final_price = 1600 WHERE id = 1"))
        connection.execute(sa.text("INSERT INTO intensive_course_blocks (course_id, weekday, start_time, end_time) "
                                   "VALUES (1, 1, '08:00', '10:00')"))
    engine.dispose()

    command.downgrade(config, PREVIOUS)

    with engine.connect() as connection:
        inspector = sa.inspect(connection)
        assert not set(NEW_TABLES) & set(inspector.get_table_names())
        assert set(_columns(connection, "intensive_courses")) == {
            "id", "term_code", "subject_id", "teacher_ci", "capacity", "enrollment_starts_on", "enrollment_ends_on",
            "theory_hours", "practice_hours", "status", "final_enrolled", "final_price", "closed_at", "closed_by",
            "created_by", "created_at", "updated_at"}
        assert set(_columns(connection, "intensive_enrollments")) == {"id", "course_id", "student_id", "enrolled_at"}
        # A cancelled course goes back to closed; annulled tickets did not exist before and are dropped.
        assert tuple(connection.execute(sa.text("SELECT status, final_enrolled, final_price FROM intensive_courses")
                                        ).one()) == ("closed", 1, 1600)
        assert [r[0] for r in connection.execute(sa.text("SELECT id FROM intensive_enrollments"))] == [1]
        assert connection.scalar(sa.text("SELECT version_num FROM alembic_version")) == PREVIOUS
    with pytest.raises(sa.exc.IntegrityError):
        with engine.begin() as connection:
            connection.execute(sa.text("UPDATE intensive_courses SET status = 'cancelled'"))
    engine.dispose()

    command.upgrade(config, REVISION)  # and it upgrades again cleanly
    with engine.connect() as connection:
        assert connection.scalar(sa.text("SELECT version_num FROM alembic_version")) == REVISION
        assert connection.scalar(sa.text("SELECT status FROM intensive_enrollments WHERE id = 1")) == "pendiente"
        assert connection.scalar(sa.text("SELECT count(*) FROM intensive_enrollment_events")) == 1
    engine.dispose()


def test_the_migrated_schema_matches_the_orm_models(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, "head")  # the fixed price revision changes these tables again

    with engine.connect() as connection:
        inspector = sa.inspect(connection)
        for name in ("intensive_course_settings", *ALL_TABLES):
            orm = Base.metadata.tables[name]
            migrated = {c["name"]: c for c in inspector.get_columns(name)}
            assert set(migrated) == set(orm.columns.keys()), name
            for column in orm.columns:
                assert migrated[column.name]["nullable"] is column.nullable, (name, column.name)
            assert {c["name"] for c in inspector.get_check_constraints(name)} == {
                c.name for c in orm.constraints if isinstance(c, sa.CheckConstraint)}, name
    engine.dispose()
