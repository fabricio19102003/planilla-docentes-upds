"""PostgreSQL: two sessions at once over the support tickets, and the migration.

Needs ``REENROLLMENT_TEST_POSTGRES_URL`` pointing at a throwaway database with «test» in its name.
"""
from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.config import Config
from fastapi import HTTPException
from sqlalchemy.orm import sessionmaker

from app.config import settings
from app.models.academic_records import Student
from app.models.push_notifications import StudentNotification
from app.models.student_portal import StudentAccount
from app.models.support import SupportCategory, SupportMessage, SupportTicket
from app.models.user import User
from app.services import support_closing, support_public, support_staff, support_student
from tests import test_support_migration as migration
from tests.test_reenrollment_postgres import _engine


@pytest.fixture
def database(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "CHAT_ATTACHMENTS_DIR", str(tmp_path / "files"))
    engine = _engine(monkeypatch)
    with sessionmaker(bind=engine).begin() as db:
        student = Student(document_number="7485000", document_type="CI", first_names="Ana", last_names="Prueba",
                          birth_date=date(2001, 3, 5), is_foreign=False)
        db.add(student)
        db.add_all(User(ci=ci, full_name=f"Persona {ci}", password_hash="x", role="admin", is_active=True)
                   for ci in ("UNO", "DOS"))
        db.flush()
        db.add(StudentAccount(student_id=student.id, password_hash="x", token_version=0, is_active=True,
                              must_change_password=False))
    yield engine
    engine.dispose()


def _session(engine):
    return sessionmaker(bind=engine, autoflush=False)()


def _at_once(engine, *actions):
    """Each action in its own session and thread, all released together. Returns their results or status codes."""
    ready = threading.Barrier(len(actions))

    def run(action):
        with _session(engine) as db:
            ready.wait(30)
            try:
                return action(db)
            except HTTPException as exc:
                return exc.status_code

    with ThreadPoolExecutor(max_workers=len(actions)) as pool:
        return list(pool.map(run, actions, timeout=60))


def _account(db):
    return db.query(StudentAccount).one()


def _user(db, ci="UNO"):
    return db.query(User).filter_by(ci=ci).one()


def _open(db, subject="s"):
    category = db.query(SupportCategory).filter_by(key="academic").one()
    return support_student.open_ticket(db, _account(db), category.id, subject, "Hola", [])


def _shown(db):
    """The newest message, as the screen that resolves would have read it."""
    return db.query(sa.func.max(SupportMessage.id)).scalar()


def _waiting(engine, days=8):
    with _session(engine) as db:
        ticket_id = _open(db)
        support_staff.answer(db, ticket_id, _user(db), "Respuesta", [], False, None)
        db.get(SupportTicket, ticket_id).waiting_since = datetime.utcnow() - timedelta(days=days)
        db.commit()
    return ticket_id


def test_the_limit_of_a_student_holds_in_parallel(database):
    outcomes = _at_once(database, *[_open] * 9)

    assert sorted(o for o in outcomes if o == 409) == [409] * 4
    with _session(database) as db:
        assert db.query(SupportTicket).count() == 5


def test_the_limit_of_a_document_holds_in_parallel(database):
    def send(db):
        return support_public.open_ticket(db, document_number="748-5000", name="n", contact=None, body="b", website="")

    outcomes = _at_once(database, *[send] * 8)

    assert sorted(o for o in outcomes if o == 429) == [429] * 5
    with _session(database) as db:
        assert db.query(SupportTicket).count() == 3


def test_the_student_answers_while_staff_resolve(database):
    with _session(database) as db:
        ticket_id = _open(db)
    for _ in range(5):
        with _session(database) as db:
            shown = _shown(db)
        outcomes = _at_once(
            database,
            lambda db: support_student.reply(db, _account(db), ticket_id, "Sigo", []),
            lambda db: support_staff.answer(db, ticket_id, _user(db), "Listo", [], True, None, shown),
        )
        # Either staff closed before the student wrote, or what the student wrote stops the closing.
        assert outcomes in ([None, None], [None, 409])
        with _session(database) as db:
            ticket = db.get(SupportTicket, ticket_id)
            last = db.query(SupportMessage).order_by(SupportMessage.id.desc()).first()
            # Whoever went second decides, and the status agrees with the last message.
            expected = "resuelto" if last.sender == "staff" else "en_atencion"
            assert (ticket.status, ticket.resolved_at is not None) == (expected, expected == "resuelto")
            assert db.query(StudentNotification).filter_by(is_read=False).count() <= 1


def test_two_staff_take_one_ticket(database):
    for _ in range(5):
        with _session(database) as db:
            ticket_id = _open(db)
            one, two = _user(db, "UNO").id, _user(db, "DOS").id

        outcomes = _at_once(
            database,
            lambda db: support_staff.assign(db, ticket_id, _user(db, "UNO"), one, (None,), None),
            lambda db: support_staff.assign(db, ticket_id, _user(db, "DOS"), two, (None,), None),
        )

        assert sorted(outcomes, key=str) == [409, None]
        with _session(database) as db:
            ticket = db.get(SupportTicket, ticket_id)
            assert ticket.status == "en_atencion" and ticket.assigned_to_id == (one if outcomes[0] is None else two)
            support_staff.answer(db, ticket_id, _user(db), "Listo", [], True, None, _shown(db))


def test_the_job_while_the_student_answers(database):
    for _ in range(5):
        ticket_id = _waiting(database)

        closed, replied = _at_once(
            database,
            lambda db: support_closing.close_waiting(db, datetime.utcnow()),
            lambda db: support_student.reply(db, _account(db), ticket_id, "Aquí estoy", []),
        )

        assert replied is None and closed in (0, 1)
        with _session(database) as db:
            ticket = db.get(SupportTicket, ticket_id)
            senders = [m.sender for m in db.query(SupportMessage).filter_by(ticket_id=ticket_id)
                       .order_by(SupportMessage.id)]
            # Either the answer came first and nothing closed, or it reopened what had just closed.
            assert ticket.status == "en_atencion"
            assert senders == (["student", "staff", "system", "student"] if closed else
                               ["student", "staff", "student"])
            support_staff.answer(db, ticket_id, _user(db), "Listo", [], True, None, _shown(db))


def test_two_runs_of_the_job_close_once(database):
    _waiting(database)

    outcomes = _at_once(database, *[lambda db: support_closing.close_waiting(db, datetime.utcnow())] * 2)

    assert sorted(outcomes) == [0, 1]
    with _session(database) as db:
        assert db.query(SupportMessage).filter_by(sender="system").count() == 1


def test_the_migration_on_postgres(monkeypatch):
    engine = _engine(monkeypatch)
    with engine.begin() as connection:
        connection.execute(sa.text("DROP SCHEMA public CASCADE"))
        connection.execute(sa.text("CREATE SCHEMA public"))
    backend = Path(__file__).parents[1]
    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))
    url = engine.url.render_as_string(hide_password=False)
    monkeypatch.setattr(settings, "DATABASE_URL", url)
    migration.round_trip(engine, config)
    engine.dispose()


def test_the_longest_names_fit_and_the_board_searches_on_postgres(database):
    with _session(database) as db:
        student = db.query(Student).one()
        student.first_names, student.last_names = "N" * 120, "A" * 120
        db.commit()
        ticket_id = _open(db, "100% de beca_1")
        support_staff.answer(db, ticket_id, _user(db), "Listo", [], True, None, _shown(db))

        def found(term):
            page = support_staff.list_tickets(db, status=None, category_id=None, assignee=None, source=None,
                                              search=term, page=1, page_size=25)
            return [row["id"] for row in page["items"]]

        assert found("100% de beca_") == found("nnn aaa") == [ticket_id]
        assert found("100x de") == found("\\") == []
        assert support_staff.detail(db, ticket_id)["status"] == "resuelto"
