"""Phase 2 hardening S4 (d), student portal: a burst of student logins is answered, none with a 503.

Same setup as ``test_phase2_login_burst``: the real app and ``get_db`` on a small pool (SQLite, bcrypt stubbed slow),
or Postgres with the production pool settings and the real bcrypt cost when ``PHASE2_POSTGRES_URL`` is set
(``PHASE2_BURST`` changes the size of the burst).
"""
from __future__ import annotations

import asyncio
import time

import httpx
import pytest
from sqlalchemy.orm import sessionmaker

from app import database
from app.main import app
from app.models.academic_records import Student
from app.models.activity_log import ActivityLog
from app.models.student_portal import StudentAccount
from app.services import student_accounts
from app.services.auth_service import auth_service
from tests.test_phase2_login_burst import (  # noqa: F401  (``pool`` and ``normal_cost`` are fixtures)
    BURST, PASSWORD, WRONG_PASSWORD, _fastest_seconds, _slow_bcrypt, _wrap_verify, normal_cost, pool,
)

LOGIN = "/api/student-portal/auth/login"


def _student(index: int, document: str) -> Student:
    return Student(document_number=document, document_type="CI", first_names=f"Estudiante {index}",
                   last_names="Prueba", is_foreign=False)


def _seed_students(engine, count: int) -> list[str]:
    documents = [f"9{index:06d}" for index in range(count)]
    with sessionmaker(bind=engine)() as db:
        hashed = auth_service.hash_password(PASSWORD)
        for index, document in enumerate(documents):
            student = _student(index, document)
            db.add(student)
            db.flush()
            db.add(StudentAccount(student_id=student.id, password_hash=hashed, must_change_password=False,
                                  is_active=True, token_version=0))
        db.commit()
    return documents


async def _burst(attempts: list[tuple[str, str]]) -> list[httpx.Response]:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test", timeout=120) as client:
        return await asyncio.gather(*(client.post(LOGIN, json={"document_number": document, "password": password})
                                      for document, password in attempts))


def test_eighty_student_logins_at_once_get_no_503(pool, monkeypatch):
    _slow_bcrypt(monkeypatch, 0.1)
    right, wrong = BURST * 3 // 4, BURST // 8
    documents = _seed_students(pool, right)
    attempts = [(document, PASSWORD) for document in documents]
    attempts += [(document, WRONG_PASSWORD) for document in documents[:wrong]]
    attempts += [(f"NOBODY{index}", PASSWORD) for index in range(BURST - len(attempts))]
    assert len(attempts) == BURST

    responses = asyncio.run(_burst(attempts))

    statuses = [response.status_code for response in responses]
    assert statuses.count(503) == 0, statuses
    assert statuses == [200] * right + [401] * (BURST - right)
    assert all(response.json()["access_token"] and response.json()["must_change_password"] is False
               for response in responses[:right])
    assert all(response.json() == {"detail": student_accounts.LOGIN_FAILED} for response in responses[right:])
    with sessionmaker(bind=pool)() as db:  # the successes are still audited and stamp last_login
        assert db.query(ActivityLog).filter_by(action="student_login").count() == right
        assert db.query(StudentAccount).filter(StudentAccount.last_login.isnot(None)).count() == right


def test_the_slot_is_free_while_the_student_login_runs_bcrypt(pool, monkeypatch):
    monkeypatch.setattr(database.settings, "DB_POOL_SIZE", 1)
    monkeypatch.setattr(database.settings, "DB_MAX_OVERFLOW", 0)
    monkeypatch.setattr(database, "_session_slots", None)
    running = {"now": 0, "peak": 0}

    def watching(real, self, plain, hashed):
        running["now"] += 1
        running["peak"] = max(running["peak"], running["now"])
        time.sleep(0.2)
        running["now"] -= 1
        return real(self, plain, hashed)

    _wrap_verify(monkeypatch, watching)
    documents = _seed_students(pool, 2)

    responses = asyncio.run(_burst([(document, PASSWORD) for document in documents]))

    assert [response.status_code for response in responses] == [200, 200]
    assert running["peak"] == 2


# ── PRESERVE: the outcomes still take the same time and keep their answers ───


def test_every_outcome_of_a_student_login_takes_about_the_same_time(client, db_session, normal_cost, monkeypatch):
    monkeypatch.setattr(student_accounts, "_DUMMY_CHOSEN", auth_service.hash_password("dummy-chosen-password"))
    temporary_hash = student_accounts._temporary_context.hash(PASSWORD)
    for index, (document, password_hash, active, must_change) in enumerate((
        ("T-CHOSEN", auth_service.hash_password(PASSWORD), True, False),
        ("T-TEMP", temporary_hash, True, True),
        ("T-OFF", auth_service.hash_password(PASSWORD), False, False),
    )):
        student = _student(index, document)
        db_session.add(student)
        db_session.flush()
        db_session.add(StudentAccount(student_id=student.id, password_hash=password_hash, is_active=active,
                                      must_change_password=must_change, token_version=0))
    db_session.flush()
    client.headers.pop("Authorization")

    outcomes = {
        "unknown": ("T-NOBODY", PASSWORD, 401),
        "wrong password": ("T-CHOSEN", WRONG_PASSWORD, 401),
        "wrong password, temporary": ("T-TEMP", WRONG_PASSWORD, 401),
        "right": ("T-CHOSEN", PASSWORD, 200),
        "right, must change": ("T-TEMP", PASSWORD, 200),
        "disabled, right password": ("T-OFF", PASSWORD, 403),
        "disabled, wrong password": ("T-OFF", WRONG_PASSWORD, 401),
    }
    for document, password, expected in outcomes.values():
        response = client.post(LOGIN, json={"document_number": document, "password": password})
        assert response.status_code == expected, (document, response.text)
        if expected == 401:
            assert response.json() == {"detail": student_accounts.LOGIN_FAILED}
        if expected == 403:
            assert response.json() == {"detail": student_accounts.ACCOUNT_DISABLED}
    assert client.post(LOGIN, json={"document_number": "T-TEMP", "password": PASSWORD}).json()[
        "must_change_password"] is True

    def fastest(document, password):
        return _fastest_seconds(client, document, password, key="document_number")

    times = {name: fastest(document, password) for name, (document, password, _) in outcomes.items()}

    assert max(times.values()) <= min(times.values()) * 1.8, times
