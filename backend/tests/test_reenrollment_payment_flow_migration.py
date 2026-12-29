"""Migration of the choose → pay → send flow (enrollment-order S14-S20): additive, with rows, reversible."""
from __future__ import annotations

from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from alembic.script import ScriptDirectory

from app.database import Base
from tests.test_academic_records_migration import _config

REVISION = "d4f6b8c0e2a5"
# Read from the script so the revision can be chained after another one without editing this test.
PREVIOUS = ScriptDirectory(str(Path(__file__).parents[1] / "alembic")).get_revision(REVISION).down_revision
TABLES = {"reenrollment_windows", "reenrollment_requests", "reenrollment_request_events", "financial_tickets"}
STATUSES = ("pendiente", "observada", "realizada", "anulada")
AT = "'2026-12-01 10:00:00'"


def seed(connection):
    """One sent request of every status that existed, with its history and a financial ticket."""
    run = lambda statement: connection.execute(sa.text(statement))  # noqa: E731
    run("INSERT INTO academic_programs (id, code, name) VALUES (900, 'MIG', 'Medicina')")
    run("INSERT INTO academic_groups (id, program_id, academic_period, semester, shift, code) "
        "VALUES (900, 900, 'I/2027', 3, 'M', 'M-01')")
    run("INSERT INTO reenrollment_windows (id, term_code, starts_on, ends_on) "
        "VALUES (900, 'I/2027', '2026-12-01', '2026-12-20')")
    for number, status in enumerate(STATUSES, start=901):
        run("INSERT INTO students (id, document_number, document_type, first_names, last_names, is_foreign) "
            f"VALUES ({number}, 'MIG-{number}', 'CI', 'A', 'B', false)")
        run("INSERT INTO reenrollment_requests (id, student_id, window_id, target_semester, main_group_id, status, "
            f"snapshot, submitted_at) VALUES ({number}, {number}, 900, 3, 900, '{status}', '{{}}', {AT})")
    run("INSERT INTO reenrollment_request_events (id, request_id, kind, actor_name, created_at) "
        f"VALUES (900, 901, 'submitted', 'A B', {AT})")
    run("INSERT INTO financial_tickets (id, student_id, kind, reenrollment_request_id, expected, assigned, status, "
        f"opened_at, updated_at) VALUES (900, 901, 'plan_distinto', 901, '[]', '[]', 'abierto', {AT}, {AT})")


def assert_upgraded(engine):
    with engine.connect() as connection:
        assert connection.execute(sa.text(
            "SELECT status, term_started_on, term_ends_on, term_restarted, term_paused, released_at, annulled_at "
            "FROM reenrollment_requests ORDER BY id")).all() == [
                (status, None, None, False, None, None, None) for status in STATUSES]
        assert connection.execute(sa.text("SELECT seat_days, payment_days FROM reenrollment_windows")).one() == (3, 5)
        assert connection.scalar(sa.text("SELECT kind FROM reenrollment_request_events")) == "submitted"
        assert connection.scalar(sa.text("SELECT status FROM financial_tickets")) == "abierto"


def assert_checks(engine):
    """The database refuses what the rules do not allow and accepts the new values."""
    def attempt(statement):
        with engine.connect() as connection:
            transaction = connection.begin()
            try:
                connection.execute(sa.text(statement))
                return True
            except sa.exc.IntegrityError:
                return False
            finally:
                transaction.rollback()

    refused = (
        "UPDATE reenrollment_requests SET status = 'por_pagar' WHERE id = 901",  # neither term nor pause
        "UPDATE reenrollment_requests SET term_paused = 'ticket', term_ends_on = '2026-12-13' WHERE id = 901",
        "UPDATE reenrollment_requests SET term_paused = 'otra' WHERE id = 901",
        "UPDATE reenrollment_requests SET status = 'otro' WHERE id = 901",
        "UPDATE reenrollment_windows SET seat_days = 0",
        "UPDATE reenrollment_windows SET payment_days = 61",
        "UPDATE reenrollment_request_events SET kind = 'otro'",
        # a second open ticket of the same kind: the partial index survived
        "INSERT INTO financial_tickets (student_id, kind, reenrollment_request_id, expected, assigned, status, "
        f"opened_at, updated_at) VALUES (901, 'plan_distinto', 901, '[]', '[]', 'abierto', {AT}, {AT})",
    )
    accepted = (
        "UPDATE reenrollment_requests SET status = 'por_pagar', term_ends_on = '2026-12-13' WHERE id = 901",
        "UPDATE reenrollment_requests SET observation_reason = 'cambio_materias' WHERE id = 902",
        "UPDATE reenrollment_request_events SET kind = 'plan_ticket_resolved'",
        "UPDATE reenrollment_request_events SET kind = 'annulled'",
        "UPDATE reenrollment_requests SET status = 'anulada', annulled_at = " + AT,
        "UPDATE financial_tickets SET status = 'resuelto', resolved_via = 'eleccion', resolved_at = " + AT,
        # a resolved ticket of the same kind may repeat
        "INSERT INTO financial_tickets (student_id, kind, reenrollment_request_id, expected, assigned, status, "
        f"resolved_via, resolved_at, opened_at, updated_at) VALUES (901, 'plan_distinto', 901, '[]', '[]', "
        f"'resuelto', 'reporte', {AT}, {AT}, {AT})",
    )
    # S48: only an expired term Registro closed says what it decided, until when, and only a release the money.
    def ticket(kind, decision="NULL", until="NULL", payment="NULL", via="'registro'"):
        return ("INSERT INTO financial_tickets (student_id, kind, reenrollment_request_id, expected, assigned, status, "
                "resolved_via, resolved_at, resolution_reason, decision, extended_until, payment_outcome, opened_at, "
                f"updated_at) VALUES (901, '{kind}', 901, '[]', '[]', 'resuelto', {via}, {AT}, 'Visto', {decision}, "
                f"{until}, {payment}, {AT}, {AT})")

    refused += (
        ticket("plazo_vencido"), ticket("plazo_vencido", "'otra'"), ticket("plazo_vencido", "'extend'"),
        ticket("plazo_vencido", "'release'", "'2026-12-28'"),
        ticket("plazo_vencido", "'extend'", "'2026-12-28'", "'usable'"),
        ticket("plazo_vencido", "'release'", via="'reporte'"), ticket("plan_distinto", "'release'"),
        ticket("plan_distinto", payment="'usable'"), ticket("pago_sin_inscripcion"),
    )
    accepted += (
        ticket("plazo_vencido", "'release'"), ticket("plazo_vencido", "'release'", payment="'not_usable'"),
        ticket("plazo_vencido", "'extend'", "'2026-12-28'"), ticket("plazo_vencido", via="'reporte'"),
        ticket("plazo_vencido", via="'eleccion'"), ticket("pago_sin_inscripcion", payment="'usable'"),
        "UPDATE reenrollment_request_events SET kind = 'term_extended'",
    )
    assert [statement for statement in refused if attempt(statement)] == []
    assert [statement for statement in accepted if not attempt(statement)] == []


def schema_differences(engine) -> list:
    """What autogenerate would still change in the tables of this revision."""
    with engine.connect() as connection:
        found = compare_metadata(MigrationContext.configure(connection), Base.metadata)

    def table_of(change):
        if isinstance(change, list):
            return change[0][2]
        if change[0] in ("add_column", "remove_column"):
            return change[2]
        target = change[1]
        return target.name if isinstance(target, sa.Table) else target.table.name

    return [change for change in found if table_of(change) in TABLES]


def round_trip(engine, config):
    command.upgrade(config, PREVIOUS)
    with engine.begin() as connection:
        seed(connection)
    command.upgrade(config, REVISION)
    assert_upgraded(engine)
    assert_checks(engine)
    command.downgrade(config, PREVIOUS)
    assert "seat_days" not in {c["name"] for c in sa.inspect(engine).get_columns("reenrollment_windows")}
    with engine.connect() as connection:
        assert connection.scalar(sa.text("SELECT count(*) FROM reenrollment_requests")) == len(STATUSES)
    command.upgrade(config, REVISION)
    assert_upgraded(engine)
    assert_checks(engine)


def refuses_to_lose_a_waiting_request(engine, config):
    with engine.begin() as connection:
        connection.execute(sa.text(
            "UPDATE reenrollment_requests SET status = 'por_pagar', term_ends_on = '2026-12-13' WHERE id = 901"))
    with pytest.raises(RuntimeError, match="Cannot downgrade"):
        command.downgrade(config, PREVIOUS)


def test_upgrade_keeps_the_rows_and_downgrade_refuses_to_lose_the_new_flow(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)

    round_trip(engine, config)

    refuses_to_lose_a_waiting_request(engine, config)
    engine.dispose()


def test_downgrade_refuses_to_lose_the_history_of_an_annulment(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    with engine.begin() as connection:
        seed(connection)
    command.upgrade(config, REVISION)
    with engine.begin() as connection:
        connection.execute(sa.text("UPDATE reenrollment_request_events SET kind = 'annulled'"))

    with pytest.raises(RuntimeError, match="Cannot downgrade"):
        command.downgrade(config, PREVIOUS)
    engine.dispose()
