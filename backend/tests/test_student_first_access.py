"""First access of a student with the birth date as password (student-first-access F1-F7)."""
from __future__ import annotations

from datetime import date, datetime, timedelta

import pytest
from sqlalchemy import event

from app.models.academic_records import Student
from app.models.activity_log import ActivityLog
from app.models.student_portal import FirstAccessCounter, StudentAccount
from app.services import app_settings_service, first_access_rules as rules, student_accounts
from app.services.auth_service import auth_service

ADMIN = "/api/admin/academic-records"
PORTAL = "/api/student-portal"
DOC = "7485000"
RIGHT = "05032001"
NEW = "NuevaClave2026"
BIRTH = date(2001, 3, 5)
FAILED = "Documento o contraseña incorrectos"


@pytest.mark.parametrize("typed", [
    "05032001", "05/03/2001", "5/3/2001", "5-3-2001", "05-03-2001", "05.03.2001", "05 03 2001", " 05032001 ",
])
def test_usual_spellings_of_the_date_are_read_as_day_month_year(typed):
    assert rules.parse_typed_date(typed) == BIRTH


@pytest.mark.parametrize("typed", [
    "", "5032001", "532001", "050301", "05/03/01", "2001-03-05", "20010305", "31022001", "31/04/2001", "00/03/2001",
    "05/13/2001", "05/03-2001", "05//03//2001", "05032001x", "5 de marzo de 2001", "０５０３２００１", "050320011",
])
def test_other_spellings_and_impossible_dates_are_refused(typed):
    assert rules.parse_typed_date(typed) is None


@pytest.mark.parametrize("typed,birth,expected", [
    (RIGHT, BIRTH, True), ("5/3/2001", BIRTH, True), ("03052001", BIRTH, False), ("05/03/2002", BIRTH, False),
    (RIGHT, None, False), ("garbage", BIRTH, False), ("garbage", None, False),
])
def test_birth_date_matching(typed, birth, expected):
    assert rules.matches_birth_date(typed, birth) is expected


@pytest.mark.parametrize("password", [
    "05032001", "05/03/2001", "5-3-2001", "20010305", "03052001", "050301", "5deMarzo2001", "05 de Marzo de 2001",
    "5Marzo2001", "Marzo5,2001", "5/Mar/2001", "5 de Março de 2001", "I-11626046", "i11626046", "I 11.626.046",
    "11626046",
])
def test_the_date_and_the_document_cannot_be_the_password(password):
    assert rules.is_personal_data(password, BIRTH, "I-11626046") is True


@pytest.mark.parametrize("password", [
    "05032001Aa", "Ana05/03/2001", "Clave20010305", "Nac050301x", "x5deMarzo2001Y", "Aa11626046", "I-11626046Aa",
    "Clave 11.626.046",
])
def test_a_password_cannot_contain_the_whole_date_or_document(password):
    assert rules.is_personal_data(password, BIRTH, "I-11626046") is True


@pytest.mark.parametrize("password", [
    NEW, "Marzo2001x", "Clave7485000", "Clave0503x", "Ano2001Bien", "Nota5301Aa", "Aa1162604",
])
def test_other_passwords_are_not_personal_data(password):
    assert rules.is_personal_data(password, BIRTH, "I-11626046") is False


def test_five_failures_block_for_fifteen_minutes():
    now = datetime(2027, 1, 4, 8, 0)
    failures, blocked = 0, None
    for attempt in range(1, 6):
        step = rules.register_attempt(failures, blocked, False, now)
        failures, blocked = step.failures, step.blocked_until
        assert (step.admitted, step.block_started) == (False, attempt == 5)
    assert (failures, blocked) == (0, now + timedelta(minutes=15))
    during = rules.register_attempt(failures, blocked, True, blocked - timedelta(seconds=1))
    assert during == (False, 0, blocked, False)
    assert rules.register_attempt(failures, blocked, True, blocked) == (True, 0, None, False)
    assert rules.register_attempt(4, None, True, now) == (True, 0, None, False)


def _student(db, document=DOC, birth=BIRTH):
    student = Student(document_number=document, document_type="CI", first_names="Ana", last_names="Prueba",
                      birth_date=birth, is_foreign=False)
    db.add(student)
    db.flush()
    return student


def _login(client, document, password):
    authorization = client.headers.pop("Authorization", None)
    try:
        return client.post(f"{PORTAL}/auth/login", json={"document_number": document, "password": password})
    finally:
        if authorization:
            client.headers["Authorization"] = authorization


def _as(response):
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def _change(client, session, current, new=NEW):
    return client.put(f"{PORTAL}/auth/change-password", headers=_as(session),
                      json={"current_password": current, "new_password": new})


def _accounts(db):
    db.expire_all()
    return db.query(StudentAccount).count()


def _logs(db, action):
    return db.query(ActivityLog).filter_by(action=action).all()


def _switch(db, on):
    app_settings_service.set_student_birth_date_access_enabled(db, on)
    db.commit()


def test_first_access_creates_the_account_and_only_allows_choosing_a_password(client, db_session):
    student = _student(db_session)
    assert _accounts(db_session) == 0

    session = _login(client, "748-5000", "5/3/2001")

    assert session.status_code == 200, session.text
    assert session.json()["must_change_password"] is True
    account = db_session.query(StudentAccount).one()
    assert (account.student_id, account.birth_date_access, account.must_change_password) == (student.id, True, True)
    assert account.last_login is not None
    assert client.get(f"{PORTAL}/me", headers=_as(session)).json() == {
        "must_change_password": True, "first_access": True}
    for path in ("/history", "/reenrollment", "/schedule", "/notifications", "/migration-documents",
                 "/intensive-courses"):
        refused = client.get(f"{PORTAL}{path}", headers=_as(session))
        assert refused.status_code == 403, (path, refused.text)
    [log] = _logs(db_session, "student_first_access")
    assert log.details == {"student_id": student.id}
    assert "2001" not in f"{log.details}{log.description}"


def test_the_birth_date_opens_until_a_password_is_chosen_and_never_after(client, db_session):
    _student(db_session)
    first = _login(client, DOC, RIGHT)
    again = _login(client, DOC, RIGHT)
    assert (first.status_code, again.status_code, _accounts(db_session)) == (200, 200, 1)

    assert _change(client, again, "06032001").json()["detail"] == "Contraseña actual incorrecta"
    for forbidden in ("5deMarzo2001", "05 de Marzo de 2001"):
        refused = _change(client, again, RIGHT, forbidden)
        assert (refused.status_code, refused.json()["detail"]) == (
            400, CONTAINS_PERSONAL)
    changed = _change(client, again, "5-3-2001")
    assert changed.status_code == 200, changed.text

    assert client.get(f"{PORTAL}/me", headers=_as(changed)).json()["document_number"] == DOC
    assert client.get(f"{PORTAL}/me", headers=_as(first)).status_code == 401
    refused = _login(client, DOC, RIGHT)
    assert (refused.status_code, refused.json()["detail"]) == (401, FAILED)
    assert _login(client, DOC, NEW).status_code == 200


@pytest.mark.parametrize("attempt", ["06032001", "03052001", "31022001", "050301", "clave"])
def test_a_wrong_date_creates_only_the_counter(client, db_session, attempt):
    student = _student(db_session)

    assert _login(client, DOC, attempt).status_code == 401

    assert _accounts(db_session) == 0
    counter = db_session.query(FirstAccessCounter).filter_by(student_id=student.id).one()
    assert (counter.failures, counter.blocked_until) == (1, None)


def test_unknown_documents_do_not_fill_the_table(client, db_session):
    for document in ("1111", "2222", "3333"):
        assert _login(client, document, RIGHT).status_code == 401
    assert db_session.query(FirstAccessCounter).filter(FirstAccessCounter.student_id.isnot(None)).count() == 0
    assert db_session.query(FirstAccessCounter).count() == 1


def test_five_wrong_dates_close_the_access_for_fifteen_minutes(client, db_session):
    student = _student(db_session)
    for spelling in (DOC, "748-5000", "748.5000", " 7485000", "748 5000"):
        assert _login(client, spelling, "01012001").status_code == 401

    blocked = _login(client, DOC, RIGHT)

    assert (blocked.status_code, blocked.json()) == (401, {"detail": FAILED})
    assert _accounts(db_session) == 0
    [log] = _logs(db_session, "block_student_first_access")
    assert log.details == {"student_id": student.id}
    counter = db_session.query(FirstAccessCounter).filter_by(student_id=student.id).one()
    assert timedelta(minutes=14) < counter.blocked_until - datetime.utcnow() <= timedelta(minutes=15)
    counter.blocked_until = datetime.utcnow() - timedelta(seconds=1)
    db_session.commit()
    assert _login(client, DOC, RIGHT).status_code == 200


def test_every_refusal_answers_and_works_the_same(client, db_session, monkeypatch):
    """Same status, body and headers; the same bcrypt checks and the same statements once the document was looked up."""
    _student(db_session, "A1")
    chosen = _student(db_session, "B2")
    db_session.add(StudentAccount(student_id=chosen.id, password_hash=auth_service.hash_password(NEW),
                                  must_change_password=False, is_active=True, token_version=0))
    _student(db_session, "C3")
    _student(db_session, "D4", birth=None)
    db_session.flush()
    for _ in range(5):
        _login(client, "C3", "01012001")
    assert _login(client, "E5", RIGHT).status_code == 401  # the shared row of the unknown documents exists

    checks, statements = [], []
    verify = auth_service.verify_password
    monkeypatch.setattr(auth_service, "verify_password",
                        lambda plain, hashed: checks.append(hashed.split("$")[2]) or verify(plain, hashed))

    def record(conn, cursor, statement, parameters, context, executemany):
        words = statement.split()
        if words[0] in ("SELECT", "INSERT", "UPDATE", "DELETE"):
            statements.append(" ".join(words))

    event.listen(db_session.get_bind(), "before_cursor_execute", record)
    seen = {}
    try:
        for name, document, attempt in (
            ("unknown", "Z9", RIGHT), ("wrong date", "A1", "01012001"), ("has a password", "B2", RIGHT),
            ("blocked, right date", "C3", RIGHT), ("no birth date", "D4", RIGHT),
        ):
            checks.clear()
            statements.clear()
            response = _login(client, document, attempt)
            headers = {key: value for key, value in response.headers.items() if key.lower() != "x-request-id"}
            seen[name] = (response.status_code, response.content, headers, sorted(checks), list(statements))
    finally:
        event.remove(db_session.get_bind(), "before_cursor_execute", record)
    for name, outcome in seen.items():
        assert outcome == seen["unknown"], name
    assert seen["unknown"][0] == 401 and len(seen["unknown"][3]) == 2


def test_an_account_with_a_temporary_key_does_not_open_with_the_date(client, db_session):
    student = _student(db_session)
    key = client.post(f"{ADMIN}/students/{student.id}/account/temporary-password").json()["temporary_password"]
    assert _login(client, DOC, RIGHT).status_code == 401
    session = _login(client, DOC, key)
    assert session.status_code == 200
    assert client.get(f"{PORTAL}/me", headers=_as(session)).json()["document_number"] == DOC
    assert _change(client, session, key, "05 de Marzo de 2001").status_code == 400


def test_registro_resets_the_access_to_the_birth_date(client, db_session):
    student = _student(db_session)
    first = _login(client, DOC, RIGHT)
    chosen = _change(client, first, RIGHT)

    reset = client.post(f"{ADMIN}/students/{student.id}/account/reset-to-birth-date")

    assert reset.status_code == 200, reset.text
    assert (reset.json()["account"]["birth_date_access"], reset.json()["account"]["must_change_password"]) == (True, True)
    assert client.get(f"{PORTAL}/me", headers=_as(chosen)).status_code == 401
    assert _login(client, DOC, NEW).status_code == 401
    assert _login(client, DOC, RIGHT).status_code == 200
    [log] = _logs(db_session, "reset_student_access")
    assert log.details == {"student_id": student.id} and log.user_id is not None


def test_reset_lifts_the_block_without_creating_an_account(client, db_session):
    student = _student(db_session)
    for _ in range(5):
        _login(client, DOC, "01012001")

    reset = client.post(f"{ADMIN}/students/{student.id}/account/reset-to-birth-date")

    assert (reset.status_code, reset.json(), _accounts(db_session)) == (200, {"account": None}, 0)
    assert _login(client, DOC, RIGHT).status_code == 200


def test_the_temporary_key_replaces_the_birth_date(client, db_session):
    student = _student(db_session)
    session = _login(client, DOC, RIGHT)
    key = client.post(f"{ADMIN}/students/{student.id}/account/temporary-password").json()["temporary_password"]
    assert client.get(f"{PORTAL}/me", headers=_as(session)).status_code == 401
    assert _login(client, DOC, RIGHT).status_code == 401
    assert _login(client, DOC, key).status_code == 200


def test_reset_is_refused_when_the_date_cannot_open(client, db_session):
    missing = _student(db_session, "D4", birth=None)
    student = _student(db_session)
    refused = client.post(f"{ADMIN}/students/{missing.id}/account/reset-to-birth-date")
    assert refused.status_code == 409 and "clave temporal" in refused.json()["detail"]
    _switch(db_session, False)
    refused = client.post(f"{ADMIN}/students/{student.id}/account/reset-to-birth-date")
    assert refused.status_code == 409 and "desactivado" in refused.json()["detail"]
    assert client.post(f"{ADMIN}/students/999999/account/reset-to-birth-date").status_code == 404
    client.headers.pop("Authorization")
    assert client.post(f"{ADMIN}/students/{student.id}/account/reset-to-birth-date").status_code == 401


def test_a_disabled_account_cannot_enter_with_the_date_or_a_key(client, db_session):
    student = _student(db_session)
    session = _login(client, DOC, RIGHT)
    assert client.post(f"{ADMIN}/students/{student.id}/account/disable").status_code == 200
    assert client.get(f"{PORTAL}/me", headers=_as(session)).status_code == 401
    assert _login(client, DOC, RIGHT).status_code == 403
    assert _login(client, DOC, "01012001").status_code == 401
    reset = client.post(f"{ADMIN}/students/{student.id}/account/reset-to-birth-date")
    assert reset.json()["account"]["is_active"] is False
    assert _login(client, DOC, RIGHT).status_code == 403


def test_the_setting_turns_the_birth_date_access_off(client, db_session):
    _student(db_session)
    session = _login(client, DOC, RIGHT)
    assert client.get("/api/admin/settings").json()["student_birth_date_access_enabled"] is True
    off = client.put("/api/admin/settings", json={"student_birth_date_access_enabled": False})
    assert off.json()["student_birth_date_access_enabled"] is False

    refused = _login(client, DOC, RIGHT)
    assert (refused.status_code, refused.json()) == (401, {"detail": FAILED})
    assert client.get(f"{PORTAL}/me", headers=_as(session)).status_code == 401
    assert _change(client, session, RIGHT).status_code == 401


def test_the_record_says_whether_the_date_opens(client, db_session):
    student = _student(db_session)
    detail = client.get(f"{ADMIN}/students/{student.id}?overview=true").json()
    assert (detail["account"], detail["birth_date_access_available"]) == (None, True)
    assert "birth_date_access_available" not in client.get(f"{ADMIN}/students/{student.id}").json()
    _switch(db_session, False)
    assert client.get(f"{ADMIN}/students/{student.id}?overview=true").json()["birth_date_access_available"] is False


# ── F9: Registro corrects the birth date ─────────────────────────────────────

CORRECTED = date(2001, 4, 5)


def _correct(client, student_id, birth_date="2001-04-05", reason="Revisada contra su cédula"):
    return client.put(f"{ADMIN}/students/{student_id}/birth-date",
                      json={"birth_date": birth_date, "reason": reason})


@pytest.mark.parametrize("before", [BIRTH, None])
def test_registro_corrects_the_birth_date_and_the_student_enters_with_it(client, db_session, before):
    student = _student(db_session, birth=before)

    corrected = _correct(client, student.id, reason="  Revisada contra su cédula  ")

    assert (corrected.status_code, corrected.json()) == (200, {"birth_date": "2001-04-05"}), corrected.text
    db_session.expire_all()
    assert db_session.get(Student, student.id).birth_date == CORRECTED
    [log] = _logs(db_session, "correct_student_birth_date")
    assert log.user_id is not None and log.details == {
        "student_id": student.id, "birth_date_before": before and before.isoformat(),
        "birth_date_after": "2001-04-05", "reason": "Revisada contra su cédula"}
    assert _login(client, DOC, RIGHT).status_code == 401
    assert _login(client, DOC, "05042001").status_code == 200


def test_correcting_the_date_opens_a_closed_access_and_ends_the_unchosen_sessions(client, db_session):
    student = _student(db_session)
    session = _login(client, DOC, RIGHT)
    for _ in range(5):
        _login(client, DOC, "01012001")

    assert _correct(client, student.id).status_code == 200

    assert client.get(f"{PORTAL}/me", headers=_as(session)).status_code == 401
    assert _login(client, DOC, "05042001").status_code == 200


def test_correcting_the_date_leaves_a_chosen_password_as_it_was(client, db_session):
    student = _student(db_session)
    chosen = _change(client, _login(client, DOC, RIGHT), RIGHT)

    assert _correct(client, student.id).status_code == 200

    assert client.get(f"{PORTAL}/me", headers=_as(chosen)).status_code == 200
    assert _login(client, DOC, NEW).status_code == 200
    assert _login(client, DOC, "05042001").status_code == 401


@pytest.mark.parametrize("body,expected", [
    ({"birth_date": "2001-04-05", "reason": "   "}, 422),
    ({"birth_date": "2001-04-05"}, 422),
    ({"reason": "Revisada"}, 422),
    ({"birth_date": "2001-04-05", "reason": "x" * 301}, 422),
    ({"birth_date": "2001-04-05", "reason": "a\x00b"}, 422),
    ({"birth_date": "05/04/2001", "reason": "Revisada"}, 422),
    ({"birth_date": "1899-12-31", "reason": "Revisada"}, 409),
    ({"birth_date": "2999-01-01", "reason": "Revisada"}, 409),
    ({"birth_date": "2001-03-05", "reason": "Revisada"}, 409),
])
def test_a_birth_date_correction_is_refused(client, db_session, body, expected):
    student = _student(db_session)

    refused = client.put(f"{ADMIN}/students/{student.id}/birth-date", json=body)

    assert refused.status_code == expected, refused.text
    db_session.expire_all()
    assert db_session.get(Student, student.id).birth_date == BIRTH
    assert _logs(db_session, "correct_student_birth_date") == []


def test_the_correction_needs_an_existing_student_and_an_admin(client, db_session):
    student = _student(db_session)
    session = _login(client, DOC, RIGHT)
    assert _correct(client, 999999).status_code == 404
    admin = client.headers.pop("Authorization")
    assert _correct(client, student.id).status_code == 401
    client.headers.update(_as(session))  # a student token is not staff
    assert _correct(client, student.id).status_code == 401
    assert client.post(f"{ADMIN}/students/{student.id}/account/unblock-first-access").status_code == 401
    client.headers["Authorization"] = admin
    db_session.expire_all()
    assert db_session.get(Student, student.id).birth_date == BIRTH


# ── F10: the closed access is visible and Registro opens it ──────────────────

def _closed_until(client, student_id):
    return client.get(f"{ADMIN}/students/{student_id}?overview=true").json()["first_access_closed_until"]


def test_the_record_says_until_when_the_access_is_closed_and_registro_opens_it(client, db_session):
    student = _student(db_session)
    assert _closed_until(client, student.id) is None
    for _ in range(5):
        _login(client, DOC, "01012001")

    until = datetime.fromisoformat(_closed_until(client, student.id))
    assert timedelta(minutes=14) < until - datetime.utcnow() <= timedelta(minutes=15)
    opened = client.post(f"{ADMIN}/students/{student.id}/account/unblock-first-access")

    assert (opened.status_code, opened.json()) == (200, {"first_access_closed_until": None}), opened.text
    assert (_closed_until(client, student.id), _accounts(db_session)) == (None, 0)
    [log] = _logs(db_session, "unblock_student_first_access")
    assert log.details == {"student_id": student.id} and log.user_id is not None
    assert _login(client, DOC, RIGHT).status_code == 200
    assert client.post(f"{ADMIN}/students/999999/account/unblock-first-access").status_code == 404


def test_a_closed_access_is_only_reported_while_the_date_could_open(client, db_session):
    student = _student(db_session)
    for _ in range(5):
        _login(client, DOC, "01012001")
    _switch(db_session, False)
    assert _closed_until(client, student.id) is None
    _switch(db_session, True)
    assert _closed_until(client, student.id) is not None
    key = client.post(f"{ADMIN}/students/{student.id}/account/temporary-password").json()["temporary_password"]
    assert _login(client, DOC, key).status_code == 200
    assert _closed_until(client, student.id) is None


def test_an_expired_block_is_not_reported(client, db_session):
    student = _student(db_session)
    for _ in range(5):
        _login(client, DOC, "01012001")
    db_session.query(FirstAccessCounter).filter_by(student_id=student.id).update(
        {"blocked_until": datetime.utcnow() - timedelta(seconds=1)})
    db_session.commit()
    assert _closed_until(client, student.id) is None


# ── F11: what the login screen may know without a session ────────────────────

def test_the_login_screen_learns_only_whether_the_birth_date_opens(client, db_session):
    client.headers.pop("Authorization")
    on = client.get(f"{PORTAL}/auth/options")
    assert (on.status_code, on.json()) == (200, {"birth_date_access": True})
    assert on.headers["cache-control"] == "public, max-age=60"
    _switch(db_session, False)
    assert client.get(f"{PORTAL}/auth/options").json() == {"birth_date_access": False}


# ── F13: the same database work whatever is typed ────────────────────────────

def test_a_login_reads_the_students_once_whatever_is_typed(client, db_session):
    _student(db_session)
    _student(db_session, "I-11626046")
    reads = []

    def record(conn, cursor, statement, parameters, context, executemany):
        if statement.lstrip().startswith("SELECT") and "FROM students" in statement:
            reads.append(statement)

    event.listen(db_session.get_bind(), "before_cursor_execute", record)
    try:
        counts = {}
        for name, document in (("exact", DOC), ("loose", "i 11.626.046"), ("unknown", "99999999"),
                               ("no letters", "..--")):
            reads.clear()
            assert _login(client, document, "01012001").status_code == 401
            counts[name] = len(reads)
    finally:
        event.remove(db_session.get_bind(), "before_cursor_execute", record)
    assert counts == {"exact": 1, "loose": 1, "unknown": 1, "no letters": 1}


def test_the_exact_spelling_wins_and_an_ambiguous_loose_one_never_logs_in(client, db_session):
    _student(db_session, "AB-1", birth=date(2000, 1, 1))
    _student(db_session, "AB1", birth=date(2000, 2, 2))
    assert _login(client, "AB-1", "01012000").status_code == 200
    assert _login(client, "AB1", "02022000").status_code == 200
    assert _login(client, "ab 1", "01012000").status_code == 401


# ── Lows ─────────────────────────────────────────────────────────────────────

def test_the_block_entry_carries_the_address(client, db_session):
    _student(db_session)
    for _ in range(5):
        _login(client, DOC, "01012001")
    [log] = _logs(db_session, "block_student_first_access")
    assert log.ip_address == "testclient"


@pytest.mark.parametrize("document,password", [(f"{DOC}\x00", RIGHT), (DOC, f"{RIGHT}\x00"), ("\x00", "\x00")])
def test_a_nul_character_answers_like_a_wrong_login(client, db_session, document, password):
    _student(db_session)

    refused = _login(client, document, password)

    assert refused.status_code in (401, 422), refused.text
    assert _accounts(db_session) == 0


@pytest.mark.parametrize("field", ["current_password", "new_password"])
def test_a_nul_character_is_refused_when_choosing_a_password(client, db_session, field):
    _student(db_session)
    session = _login(client, DOC, RIGHT)
    body = {"current_password": RIGHT, "new_password": NEW}
    body[field] += "\x00"

    refused = client.put(f"{PORTAL}/auth/change-password", headers=_as(session), json=body)

    assert refused.status_code == 422, refused.text
    assert _login(client, DOC, RIGHT).status_code == 200


def test_a_password_that_contains_the_date_or_document_is_refused_with_its_reason(client, db_session):
    _student(db_session)
    session = _login(client, DOC, RIGHT)
    for password in ("Aa05032001", f"Clave{DOC}"):
        refused = _change(client, session, RIGHT, password)
        assert (refused.status_code, refused.json()["detail"]) == (400, CONTAINS_PERSONAL), password
    assert _login(client, DOC, RIGHT).status_code == 200


CONTAINS_PERSONAL = "Tu contraseña no puede contener tu fecha de nacimiento ni tu número de documento"
