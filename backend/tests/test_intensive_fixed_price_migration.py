"""Migration of intensive courses to one fixed price and payment before enrollment (enrollment-order S7-S13): safe
with rows, reversible."""
from __future__ import annotations

import os
from datetime import date
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.script import ScriptDirectory

from app.database import Base
from tests.test_academic_records_migration import _config
from tests.test_intensive_courses_postgres import URL_VARIABLE, _engine

REVISION = "c3e5a7b9d1f4"
# Read from the script so the revision can be chained after another one without editing this test.
PREVIOUS = ScriptDirectory(str(Path(__file__).parents[1] / "alembic")).get_revision(REVISION).down_revision


def seed(connection):
    """An open and a closed course, a pendiente and an annulled enrollment, and one event."""
    for statement in (
        "INSERT INTO students (id, document_number, document_type, first_names, last_names, is_foreign, created_at, "
        "updated_at) VALUES (1, 'D-1', 'CI', 'Ana', 'Uno', false, '2026-12-01', '2026-12-01'), "
        "(2, 'D-2', 'CI', 'Ana', 'Dos', false, '2026-12-01', '2026-12-01')",
        "INSERT INTO teachers (ci, full_name, created_at) VALUES ('T-1', 'Docente', '2026-12-01')",
        "INSERT INTO academic_subjects (id, code, name, active, created_at, updated_at) VALUES "
        "(901, 'ZZZ 1', 'Uno', true, '2026-12-01', '2026-12-01'), "
        "(902, 'ZZZ 2', 'Dos', true, '2026-12-01', '2026-12-01')",
        "INSERT INTO intensive_courses (id, term_code, subject_id, teacher_ci, capacity, min_enrolled, "
        "enrollment_starts_on, enrollment_ends_on, theory_hours, practice_hours, status, final_enrolled, final_price, "
        "closed_at, created_at, updated_at) VALUES "
        "(1, 'VER/2027', 901, 'T-1', 5, 2, '2026-12-28', '2026-12-30', 40, 0, 'open', NULL, NULL, NULL, "
        "'2026-12-01', '2026-12-01'), "
        "(2, 'VER/2027', 902, 'T-1', 5, 2, '2026-12-01', '2026-12-20', 40, 0, 'closed', 1, 1467, "
        "'2026-12-21 10:00:00', '2026-12-01', '2026-12-01')",
        "INSERT INTO intensive_enrollments (id, course_id, student_id, status, enrolled_at) VALUES "
        "(1, 1, 1, 'pendiente', '2026-12-02'), (2, 1, 2, 'anulada', '2026-12-02')",
        "INSERT INTO intensive_enrollment_events (enrollment_id, kind, actor_name, created_at) "
        "VALUES (1, 'submitted', 'Ana Uno', '2026-12-02')",
    ):
        connection.execute(sa.text(statement))


def rows(engine, sql):
    with engine.connect() as connection:
        return [tuple(row) for row in connection.execute(sa.text(sql))]


def assert_upgraded(engine):
    courses = rows(engine, "SELECT id, price, payment_ends_on, covered_at FROM intensive_courses ORDER BY id")
    assert [(c[0], float(c[1]), str(c[2])[:10]) for c in courses] == [
        (1, 1650.0, str(date(2027, 1, 2))), (2, 1467.0, "2026-12-23")]
    assert courses[0][3] is None and str(courses[1][3])[:19] == "2026-12-21 10:00:00"  # closed meant confirmed
    assert rows(engine, "SELECT id, status FROM intensive_enrollments ORDER BY id") == [
        (1, "pendiente"), (2, "anulada")]
    assert [(float(r[0]), r[1]) for r in rows(
        engine, "SELECT price, payment_days FROM intensive_course_settings")] == [(1650.0, 3)]
    columns = {c["name"] for c in sa.inspect(engine).get_columns("intensive_courses")}
    assert not columns & {"capacity", "min_enrolled", "final_price"}
    settings = {c["name"] for c in sa.inspect(engine).get_columns("intensive_course_settings")}
    assert not settings & {"margin_factor", "min_price", "max_price"}


def add_new_states(connection):
    connection.execute(sa.text("UPDATE intensive_enrollments SET status = 'por_pagar' WHERE id = 1"))
    connection.execute(sa.text("INSERT INTO intensive_enrollment_events (enrollment_id, kind, actor_name, created_at) "
                               "VALUES (1, 'enrolled', 'UPDS Cobija', '2026-12-10')"))


def assert_downgraded(engine):
    assert rows(engine, "SELECT id, capacity, min_enrolled, final_price, status FROM intensive_courses ORDER BY id"
                ) == [(1, 1000, 5, None, "open"), (2, 1000, 5, 1467, "closed")]
    assert rows(engine, "SELECT id, status FROM intensive_enrollments ORDER BY id") == [
        (1, "pendiente"), (2, "anulada")]
    assert {r[0] for r in rows(engine, "SELECT kind FROM intensive_enrollment_events")} == {"submitted"}
    assert [(float(r[0]), r[1], r[2]) for r in rows(
        engine, "SELECT margin_factor, min_price, max_price FROM intensive_course_settings")] == [(1.1, 1200, 1600)]


def refused(engine, sql):
    with pytest.raises(sa.exc.IntegrityError):
        with engine.begin() as connection:
            connection.execute(sa.text(sql))


def assert_constraints(engine):
    refused(engine, "UPDATE intensive_enrollments SET status = 'otra' WHERE id = 1")
    refused(engine, "UPDATE intensive_courses SET price = 0 WHERE id = 1")
    refused(engine, "UPDATE intensive_courses SET payment_ends_on = '2026-12-01' WHERE id = 1")
    refused(engine, "UPDATE intensive_courses SET status = 'closed', final_enrolled = NULL WHERE id = 1")
    refused(engine, "UPDATE intensive_course_settings SET payment_days = 61")
    refused(engine, "UPDATE intensive_course_settings SET enrollment_starts_on = '2027-01-04'")


def test_upgrade_keeps_the_rows_and_downgrade_restores_safe_defaults(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    with engine.begin() as connection:
        seed(connection)
    engine.dispose()

    command.upgrade(config, REVISION)
    assert_upgraded(engine)
    assert_constraints(engine)
    with engine.begin() as connection:
        add_new_states(connection)
    engine.dispose()
    command.downgrade(config, PREVIOUS)
    assert_downgraded(engine)
    engine.dispose()
    command.upgrade(config, REVISION)
    assert rows(engine, "SELECT count(*) FROM intensive_enrollments") == [(2,)]
    engine.dispose()


def test_the_round_trip_on_postgresql_with_rows_and_the_models_match_it(monkeypatch):
    url = os.getenv(URL_VARIABLE)
    if not url:
        pytest.skip(f"{URL_VARIABLE} is not configured")
    engine = _engine(monkeypatch)  # validates the target and builds the schema at head
    config = Config(str(Path(__file__).parents[1] / "alembic.ini"))
    config.set_main_option("script_location", str(Path(__file__).parents[1] / "alembic"))
    config.set_main_option("sqlalchemy.url", url)
    with engine.connect() as connection:
        found = compare_metadata(MigrationContext.configure(connection), Base.metadata)
    assert [change for change in found if "intensive" in str(change)] == []
    command.downgrade(config, PREVIOUS)
    with engine.begin() as connection:
        seed(connection)

    command.upgrade(config, REVISION)
    assert_upgraded(engine)
    assert_constraints(engine)
    with engine.begin() as connection:
        add_new_states(connection)
    command.downgrade(config, PREVIOUS)
    assert_downgraded(engine)
    command.upgrade(config, REVISION)
    assert rows(engine, "SELECT count(*) FROM intensive_enrollments") == [(2,)]
    engine.dispose()


# ── S24 · one plantilla per course and the ticket of a course never requested ────────────────────────────────────

TICKET = ("INSERT INTO financial_tickets (student_id, kind, intensive_course_id, expected, assigned, status, "
          "opened_at, updated_at) VALUES (1, 'pago_sin_inscripcion', 1, '[]', '[]', 'abierto', '2026-12-24', "
          "'2026-12-24')")
NAMES = "UPDATE intensive_courses SET payment_plantilla = CASE id WHEN 1 THEN ' Verano  MÉD ' ELSE 'Invierno' END"


def plantillas_and_course_tickets(engine, config):
    """From ``PREVIOUS`` with two courses seeded: the names are normalized and unique, and a ticket of a course stays
    one per student while open, also after the later revisions rebuild the table."""
    with engine.begin() as connection:
        connection.execute(sa.text(NAMES))
    command.upgrade(config, "head")

    assert rows(engine, "SELECT id, payment_plantilla_key FROM intensive_courses ORDER BY id") == [
        (1, "verano med"), (2, "invierno")]
    refused(engine, "UPDATE intensive_courses SET payment_plantilla_key = 'verano med' WHERE id = 2")
    with engine.begin() as connection:
        connection.execute(sa.text(TICKET))
    refused(engine, TICKET)
    refused(engine, TICKET.replace("intensive_course_id,", "").replace("'pago_sin_inscripcion', 1,",
                                                                       "'pago_sin_inscripcion',"))
    refused(engine, "UPDATE financial_tickets SET intensive_enrollment_id = 1")
    with engine.begin() as connection:
        connection.execute(sa.text(
            "UPDATE financial_tickets SET status = 'resuelto', resolved_via = 'eleccion', resolved_at = '2026-12-24'"))
        connection.execute(sa.text(TICKET))  # only the open one is unique
        connection.execute(sa.text("DELETE FROM financial_tickets WHERE status = 'resuelto'"))
    command.downgrade(config, PREVIOUS)
    assert rows(engine, "SELECT kind, intensive_course_id FROM financial_tickets") == [("pago_sin_inscripcion", 1)]
    command.upgrade(config, "head")
    assert rows(engine, "SELECT payment_plantilla_key FROM intensive_courses WHERE id = 1") == [("verano med",)]
    refused(engine, TICKET)


def shared_plantilla_is_refused(engine, config):
    with engine.begin() as connection:
        connection.execute(sa.text("UPDATE intensive_courses SET payment_plantilla = "
                                   "CASE id WHEN 1 THEN 'VERANO' ELSE ' verano ' END"))

    with pytest.raises(RuntimeError, match=r"courses \[1, 2\] share a payment plantilla"):
        command.upgrade(config, REVISION)

    columns = {c["name"] for c in sa.inspect(engine).get_columns("intensive_courses")}
    assert "capacity" in columns and "price" not in columns  # nothing changed


def test_plantillas_are_normalized_and_course_tickets_are_guarded(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    with engine.begin() as connection:
        seed(connection)

    plantillas_and_course_tickets(engine, config)
    engine.dispose()


def test_upgrade_stops_when_two_courses_share_a_plantilla(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    with engine.begin() as connection:
        seed(connection)

    shared_plantilla_is_refused(engine, config)
    engine.dispose()


@pytest.mark.parametrize("check", [plantillas_and_course_tickets, shared_plantilla_is_refused])
def test_the_new_guards_on_postgresql(monkeypatch, check):
    if not os.getenv(URL_VARIABLE):
        pytest.skip(f"{URL_VARIABLE} is not configured")
    engine = _engine(monkeypatch)
    config = Config(str(Path(__file__).parents[1] / "alembic.ini"))
    config.set_main_option("script_location", str(Path(__file__).parents[1] / "alembic"))
    config.set_main_option("sqlalchemy.url", os.getenv(URL_VARIABLE))
    command.downgrade(config, PREVIOUS)
    with engine.begin() as connection:
        seed(connection)

    check(engine, config)
    engine.dispose()
