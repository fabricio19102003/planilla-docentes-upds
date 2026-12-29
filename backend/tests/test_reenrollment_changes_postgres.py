"""PostgreSQL: changes of a completed re-enrollment under concurrency, their migration and the query counts.

Needs ``REENROLLMENT_TEST_POSTGRES_URL`` pointing at a throwaway database with «test» in its name.
"""
from __future__ import annotations

import time
from datetime import timedelta
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.config import Config
from fastapi import HTTPException

from app.config import settings
from app.models.academic_management import AcademicGroup
from app.models.reenrollment_changes import ReenrollmentChange
from app.models.student_portal import ReenrollmentRequest, ReenrollmentWindow, StudentAccount
from app.models.user import User
from app.services import payment_cuts, reenrollment, reenrollment_change_rules as rules, reenrollment_changes
from tests import test_reenrollment_changes_migration as changes_migration
from tests.payments_support import row, xlsx
from tests.test_reenrollment_api import _ready
from tests.test_reenrollment_payment_flow_postgres import (  # noqa: F401  (``database`` is a fixture)
    CARNET, FUND, _both, _choose, _confirm, _cut_files, _setup, database,
)


def _completed(engine):
    """Two students whose re-enrollment is completed, in groups of one place, and a third group of one place."""
    Session, first, second, accounts, staff_id = _setup(engine)
    requests = []
    for account_id, group_id in zip(accounts, (first, second)):
        with Session.begin() as db:
            _confirm(db, _cut_files(db, account_id, paid=True), staff_id)
        requests.append(_choose(Session, account_id, group_id))
        with Session.begin() as db:
            reenrollment.handle(db, db.get(ReenrollmentRequest, requests[-1]), db.get(User, staff_id), "realizada")
    with Session.begin() as db:
        window = db.query(ReenrollmentWindow).one()
        window.group_changes_until = window.withdrawals_until = reenrollment.bolivia_today() + timedelta(days=5)
        program_id = db.query(AcademicGroup.program_id).first()[0]
        last = AcademicGroup(program_id=program_id, academic_period="I/2027", semester=3, shift="T", code="T-01",
                             expected_size=1)
        db.add(last)
        db.flush()
        _ready(db, last)
        last_id = last.id
    return Session, requests, accounts, staff_id, last_id


def _ask(db, request_id, group_id, account_id=None, staff_id=None):
    try:
        return reenrollment_changes.create(
            db, request_id, kind="cambio_grupo", reason="Trabajo de día", target={"scope": "main", "group_id": group_id},
            account=db.get(StudentAccount, account_id) if account_id else None,
            staff=db.get(User, staff_id) if staff_id else None).id
    except HTTPException as exc:
        return exc.detail


def _outcome(step, db):
    try:
        step(db)
        return "ok"
    except HTTPException as exc:
        return exc.detail


def test_two_students_never_reserve_the_last_place(database):
    Session, (first, second), accounts, _staff_id, last = _completed(database)

    results = _both(lambda db: _ask(db, first, last, accounts[0]),
                    lambda db: _ask(db, second, last, accounts[1]))(Session)

    assert results[1] == "El grupo T-01 ya no tiene cupos"
    with Session() as db:
        assert db.query(ReenrollmentChange).count() == 1
        assert reenrollment._taken(db, [last]) == {last: 1}


def test_two_changes_asked_at_once_leave_one(database):
    Session, (first, _second), accounts, staff_id, last = _completed(database)

    results = _both(lambda db: _ask(db, first, last, accounts[0]),
                    lambda db: _ask(db, first, last, staff_id=staff_id))(Session)

    assert results[1] == rules.PENDING_EXISTS
    with Session() as db:
        assert db.query(ReenrollmentChange).count() == 1


@pytest.mark.parametrize("first_step", ["complete", "cancel"])
def test_completing_against_cancelling_resolves_the_change_once(database, first_step):
    Session, (request_id, _other), accounts, staff_id, last = _completed(database)
    with Session.begin() as db:
        change_id = _ask(db, request_id, last, accounts[0])
    steps = {
        "complete": lambda db: reenrollment_changes.complete(db, change_id, db.get(User, staff_id), True),
        "cancel": lambda db: reenrollment_changes.cancel(db, db.get(StudentAccount, accounts[0]), change_id),
    }
    order = [first_step, "cancel" if first_step == "complete" else "complete"]

    results = _both(*(lambda db, step=steps[name]: _outcome(step, db) for name in order))(Session)

    assert results == ["ok", reenrollment_changes.ALREADY_RESOLVED]
    with Session() as db:
        change, request = db.get(ReenrollmentChange, change_id), db.get(ReenrollmentRequest, request_id)
        done = first_step == "complete"
        assert (change.status, request.main_group_id == last) == ("realizado" if done else "cancelado", done)


@pytest.mark.parametrize("first_step", ["cut", "complete"])
def test_completing_while_a_cut_is_confirmed_never_reads_half_a_cut(database, first_step):
    Session, (request_id, _other), accounts, staff_id, _last = _completed(database)
    with Session.begin() as db:
        request = db.get(ReenrollmentRequest, request_id)
        code = next(s["code"] for s in request.snapshot["regular"] if s["code"])
        change_id = reenrollment_changes.create(
            db, request_id, kind="retiro_materia", reason="Trabajo de día", subject_codes=[code],
            account=db.get(StudentAccount, accounts[0])).id
    with Session() as db:
        document = db.get(StudentAccount, accounts[0]).student.document_number
    paid_at = f"{reenrollment.bolivia_today():%d/%m/%Y} 10:00:00 a. m."
    files = payment_cuts.read_files([
        (f"{name}.xlsx", xlsx([row(plantilla=name, document=document, code=f"{name}-{cuota}", cuota=cuota,
                                   paid_at=paid_at) for cuota in ("Cuota 1", "Cuota 2")]))
        for name in (FUND, CARNET)])
    steps = {
        "cut": lambda db: _confirm(db, files, staff_id),
        "complete": lambda db: reenrollment_changes.complete(db, change_id, db.get(User, staff_id), True).amounts,
    }
    order = [first_step, "complete" if first_step == "cut" else "cut"]

    started = time.monotonic()
    results = _both(*(steps[name] for name in order))(Session)

    assert time.monotonic() - started >= 1.5  # the second waited for the first
    amounts = results[order.index("complete")]
    assert amounts["paid"] == (450 if first_step == "cut" else 150)  # the earlier cuota plus the two of the cut
    with Session() as db:
        assert db.get(ReenrollmentChange, change_id).status == "realizado"
        assert db.get(ReenrollmentRequest, request_id).status == "realizada"


def test_the_migration_round_trip_with_rows(monkeypatch, database):
    with database.begin() as connection:
        connection.execute(sa.text("DROP SCHEMA public CASCADE"))
        connection.execute(sa.text("CREATE SCHEMA public"))
        connection.execute(sa.text("CREATE EXTENSION IF NOT EXISTS pg_trgm"))
    url = database.url.render_as_string(hide_password=False)
    backend = Path(__file__).parents[1]
    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))
    config.set_main_option("sqlalchemy.url", url)
    monkeypatch.setattr(settings, "DATABASE_URL", url)

    changes_migration.round_trip(database, config)

    assert changes_migration.schema_differences(database) == []
    changes_migration.refuses_to_lose_history(database, config)
