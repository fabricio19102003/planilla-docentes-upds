"""Exams integration (UPDS Cobija S6/S7): continuity claims in the ticket and the signed server-to-server API the exam
system consumes: courses, roster, session status and notices that become student notifications."""
from __future__ import annotations

import hashlib
import hmac
import json
import time

import pytest

from app.config import Settings, settings
from app.models.academic_management import AcademicSubject
from app.models.academic_records import AcademicTerm, Student, StudentSubjectRecord
from app.models.activity_log import ActivityLog
from app.models.app_setting import AppSetting
from app.models.designation import Designation
from app.models.push_notifications import StudentNotification
from app.models.student_portal import StudentAccount
from app.models.teacher import Teacher
from app.services import exams_integration_service, student_i18n
from tests.test_exams_sso import (  # noqa: F401  (fixtures and helpers of the ticket tests)
    EXAMS_BASE_URL, STAFF_URL, STUDENT_URL, _decode, _staff, _staff_headers, _student, _student_headers, _ticket_from,
    configured, key_pair,
)

SECRET = "integration-secret-for-tests"
BASE = "/api/integrations/exams/v1"
PERIOD = "II/2026"
NOT_CONFIGURED = "integración no configurada"


# ── S6: continuity claims ────────────────────────────────────────────────────


def _claims(client, url, configured, headers=None, **body):
    response = client.post(url, headers=headers, **({"json": body} if body else {}))
    assert response.status_code == 200, response.text
    return _decode(_ticket_from(response.json()["url"]), configured)


def test_staff_ticket_carries_the_theme_and_language_it_is_asked_for(client, db_session, configured):
    headers = _staff_headers(_staff(db_session, "docente", ci="CLAIMS-1"))

    claims = _claims(client, STAFF_URL, configured, headers, lang="pt-BR", theme="dark")

    assert (claims["lang"], claims["theme"]) == ("pt-BR", "dark")
    assert claims["kind"] == "staff" and claims["role"] == "docente"


def test_student_ticket_carries_the_theme_and_language_it_is_asked_for(client, db_session, configured):
    headers = _student_headers(client, db_session, _student(db_session))

    claims = _claims(client, STUDENT_URL, configured, headers, lang="es", theme="light")

    assert (claims["lang"], claims["theme"]) == ("es", "light")
    assert claims["kind"] == "student"


def test_the_new_claims_are_optional_and_the_old_ticket_is_unchanged_without_them(client, db_session, configured):
    staff = _claims(client, STAFF_URL, configured, _staff_headers(_staff(db_session, "docente", ci="CLAIMS-2")))
    student = _claims(client, STUDENT_URL, configured, _student_headers(client, db_session, _student(db_session)))

    assert "lang" not in staff and "theme" not in staff
    assert "lang" not in student and "theme" not in student
    assert set(staff) == {"iss", "aud", "iat", "exp", "jti", "kind", "sub", "sipad_user_id", "ci", "name", "email", "role"}


@pytest.mark.parametrize("hints", [{"lang": "fr"}, {"theme": "sepia"}, {"lang": 5, "theme": None}, {"lang": "pt-br"}])
def test_invalid_hints_are_dropped_and_never_block_the_handoff(client, db_session, configured, hints):
    headers = _staff_headers(_staff(db_session, "docente", ci="CLAIMS-3"))

    claims = _claims(client, STAFF_URL, configured, headers, **hints)

    assert "lang" not in claims and "theme" not in claims


def test_a_valid_hint_survives_next_to_an_invalid_one(client, db_session, configured):
    headers = _staff_headers(_staff(db_session, "docente", ci="CLAIMS-4"))

    claims = _claims(client, STAFF_URL, configured, headers, lang="fr", theme="dark")

    assert claims["theme"] == "dark" and "lang" not in claims


# ── S7: the signature ────────────────────────────────────────────────────────


def _signature(secret, timestamp, method, path, body=b""):
    message = f"{timestamp}.{method}.{path}.{hashlib.sha256(body).hexdigest()}"
    return hmac.new(secret.encode(), message.encode(), hashlib.sha256).hexdigest()


def test_the_signature_matches_the_fixed_vector_both_sides_compare():
    path = f"{BASE}/courses/12/roster?section=A"

    expected = "362d268eab3f17e092df548ce8ca4bcf49f5fdd9576bf07cf4403a035d2eb865"

    # <unix-ts>.<METHOD>.<path with the raw query>.<sha256-hex(body)>; the empty body hashes the empty string.
    assert hashlib.sha256(b"").hexdigest() == "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    assert exams_integration_service.signature("test-secret", 1700000000, "GET", path, b"") == expected
    assert _signature("test-secret", 1700000000, "GET", path) == expected


@pytest.fixture
def secret(monkeypatch):
    monkeypatch.setattr(settings, "EXAMS_INTEGRATION_SECRET", SECRET)
    return SECRET


def _call(client, method, path, body=None, *, secret=SECRET, timestamp=None, signature=None, headers=None):
    payload = b"" if body is None else json.dumps(body).encode()
    stamp = int(time.time()) if timestamp is None else timestamp
    sent = {
        "X-Exams-Timestamp": str(stamp),
        "X-Exams-Signature": _signature(secret, stamp, method, path, payload) if signature is None else signature,
        **(headers or {}),
    }
    if body is not None:
        sent["Content-Type"] = "application/json"
    return client.request(method, path, content=payload or None, headers=sent)


def _get(client, path, **kwargs):
    return _call(client, "GET", path, **kwargs)


def test_a_signed_request_is_accepted(client, secret):
    response = _get(client, f"{BASE}/users/status?ci=NOBODY-1")

    assert response.status_code == 200, response.text
    assert response.json() == {"active": False}


def test_a_signed_request_with_the_query_in_the_message_is_accepted_and_without_it_is_not(client, secret):
    path = f"{BASE}/users/status?ci=NOBODY-1"

    assert _get(client, path).status_code == 200
    rejected = _get(client, path, signature=_signature(SECRET, int(time.time()), "GET", f"{BASE}/users/status"))
    assert rejected.status_code == 401


@pytest.mark.parametrize("case", ["missing_signature", "missing_timestamp", "bad_signature", "wrong_secret", "old", "future", "not_a_number", "wrong_method"])
def test_a_request_that_is_not_signed_correctly_is_unauthorized(client, secret, case):
    path = f"{BASE}/users/status?ci=NOBODY-1"
    now = int(time.time())
    kwargs = {
        "missing_signature": dict(signature=""),
        "missing_timestamp": dict(headers={"X-Exams-Timestamp": ""}),
        "bad_signature": dict(signature="0" * 64),
        "wrong_secret": dict(secret="another-secret"),
        "old": dict(timestamp=now - 301),
        "future": dict(timestamp=now + 301),
        "not_a_number": dict(timestamp="soon"),
        "wrong_method": dict(signature=_signature(SECRET, now, "POST", path)),
    }[case]

    response = _get(client, path, **kwargs)

    assert response.status_code == 401
    assert response.json() == {"detail": "Firma inválida"}


def test_a_request_without_any_header_is_unauthorized(client, secret):
    response = client.get(f"{BASE}/users/status?ci=NOBODY-1")

    assert (response.status_code, response.json()) == (401, {"detail": "Firma inválida"})


def test_the_window_is_plus_minus_300_seconds(client, secret):
    now = int(time.time())

    assert _get(client, f"{BASE}/users/status?ci=X-1", timestamp=now - 290).status_code == 200
    assert _get(client, f"{BASE}/users/status?ci=X-1", timestamp=now + 290).status_code == 200


def test_a_body_that_changed_after_signing_is_unauthorized(client, secret):
    body = {"event_id": "e-1", "type": "exam_assigned", "exam_title": "Parcial", "subject": "Anatomía", "recipients": []}
    signature = _signature(SECRET, int(time.time()), "POST", f"{BASE}/events", json.dumps(body).encode())

    tampered = _call(client, "POST", f"{BASE}/events", {**body, "exam_title": "Otro"}, signature=signature)

    assert tampered.status_code == 401


@pytest.mark.parametrize("value", [None, "", "   "])
def test_without_a_secret_the_integration_answers_503_even_to_a_perfect_signature(client, monkeypatch, value):
    monkeypatch.setattr(settings, "EXAMS_INTEGRATION_SECRET", value)

    response = _get(client, f"{BASE}/users/status?ci=NOBODY-1", secret="whatever")

    assert (response.status_code, response.json()) == (503, {"detail": NOT_CONFIGURED})


def test_the_secret_setting_is_optional_and_blank_means_unset():
    base = dict(_env_file=None, DATABASE_URL="sqlite:///t.db", ASYNC_DATABASE_URL="sqlite+aiosqlite:///t.db")

    assert Settings(**base).EXAMS_INTEGRATION_SECRET is None
    assert Settings(**base, EXAMS_INTEGRATION_SECRET="  ").EXAMS_INTEGRATION_SECRET is None


def test_the_integration_never_accepts_a_sipad_session_instead_of_a_signature(client, db_session, secret):
    headers = _staff_headers(_staff(db_session, "admin", ci="SESSION-ADM"))

    response = client.get(f"{BASE}/users/status?ci=SESSION-ADM", headers=headers)

    assert response.status_code == 401


# ── S7: courses and roster ───────────────────────────────────────────────────


@pytest.fixture
def world(db_session):
    """A teacher with three designations in the active period, a term with records of several students."""
    existing = db_session.get(AppSetting, "ACTIVE_ACADEMIC_PERIOD")
    if existing is None:
        db_session.add(AppSetting(key="ACTIVE_ACADEMIC_PERIOD", value=PERIOD, description="test"))
    else:
        existing.value = PERIOD
    db_session.add_all([Teacher(ci="EXI-T1", full_name="ANA PEREZ"), Teacher(ci="EXI-T2", full_name="BRUNO ROJAS")])
    db_session.flush()

    def designation(subject, group, ci="EXI-T1", period=PERIOD, semester="TERCERO"):
        item = Designation(
            teacher_ci=ci, subject=subject, semester=semester, group_code=group, academic_period=period,
            schedule_json=[{"dia": "lunes", "hora_inicio": "08:00", "hora_fin": "09:30", "duracion_minutos": 90, "horas_academicas": 2}],
            monthly_hours=8, weekly_hours=2, weekly_hours_calculated=2, semester_hours=40,
        )
        db_session.add(item)
        db_session.flush()
        return item

    anatomy = designation("ANATOMÍA HUMANA II", "M-1")
    other_group = designation("Anatomia  Humana II", "N-2")
    physiology = designation("Fisiología", "M-1")
    old_period = designation("Anatomía Humana II", "M-1", period="I/2026")
    other_teacher = designation("Anatomía Humana II", "M-3", ci="EXI-T2")

    term = AcademicTerm(code=PERIOD, year=2026, kind="II", name="Segundo Semestre 2026", legacy_names=[])
    old_term = AcademicTerm(code="I/2026", year=2026, kind="I", name="Primer Semestre 2026", legacy_names=[])
    subjects = {
        "anatomy": AcademicSubject(code="MRF 0200", name="Anatomía Humana II"),
        "physiology": AcademicSubject(code="FUN 0200", name="Fisiología"),
        "bio": AcademicSubject(code="FUN 0100", name="Bioquímica"),
    }
    db_session.add_all([term, old_term, *subjects.values()])
    db_session.flush()

    legacy_ids = iter(range(880000, 889999))

    def student(document, first, last, email="mail"):
        item = Student(
            document_number=document, document_type="CI", first_names=first, last_names=last, is_foreign=False,
            academic_email=f"{document.lower()}@alumnos.upds.edu.bo" if email == "mail" else email,
        )
        db_session.add(item)
        db_session.flush()
        return item

    def record(item, subject, *, group, status="pendiente", ci="EXI-T1", the_term=term, shift="M"):
        db_session.add(StudentSubjectRecord(
            legacy_registration_id=next(legacy_ids), student_id=item.id, term_id=the_term.id,
            subject_id=subjects[subject].id, group_code=group, shift=shift, teacher_ci=ci, status=status,
        ))

    zoe = student("EXI-0001", "Zoe", "Álvarez")
    bea = student("EXI-0002", "Bea", "Burgos", email=None)
    carl = student("EXI-0003", "Carl", "Cruz")
    dan = student("EXI-0004", "Dan", "Díaz")
    eve = student("EXI-0005", "Eve", "Espinoza")
    fay = student("EXI-0006", "Fay", "Fuentes")
    for item, group, status in ((zoe, "A", "pendiente"), (bea, "A", "pendiente"), (carl, "B", "pendiente"), (dan, "A", "retirado")):
        record(item, "anatomy", group=group, status=status, shift="N" if group == "B" else "M")
    record(eve, "anatomy", group="A", ci="EXI-T2")                       # same subject, another teacher
    record(fay, "anatomy", group="A", the_term=old_term)                 # same teacher, another term
    record(zoe, "physiology", group="C")
    record(eve, "bio", group="A")                                        # a subject the teacher does not give
    db_session.flush()
    return {
        "anatomy": anatomy, "other_group": other_group, "physiology": physiology, "old": old_period,
        "other_teacher": other_teacher, "students": {"zoe": zoe, "bea": bea, "carl": carl, "dan": dan, "eve": eve, "fay": fay},
    }


def test_courses_of_a_teacher_in_the_active_period_with_sections_and_counts(client, secret, world):
    response = _get(client, f"{BASE}/teachers/EXI-T1/courses")

    assert response.status_code == 200, response.text
    courses = {item["designation_id"]: item for item in response.json()}
    assert set(courses) == {world["anatomy"].id, world["other_group"].id, world["physiology"].id}
    assert courses[world["anatomy"].id] == {
        "designation_id": world["anatomy"].id, "subject": "ANATOMÍA HUMANA II", "semester": "TERCERO",
        "group_code": "M-1", "period": PERIOD,
        "sections": [{"section": "A", "shift": "M", "students": 2}, {"section": "B", "shift": "N", "students": 1}],
    }
    assert courses[world["physiology"].id]["sections"] == [{"section": "C", "shift": "M", "students": 1}]


def test_a_subject_name_match_ignores_case_accents_and_spacing(client, secret, world):
    courses = {item["designation_id"]: item for item in _get(client, f"{BASE}/teachers/EXI-T1/courses").json()}

    assert courses[world["other_group"].id]["subject"] == "Anatomia  Humana II"
    assert courses[world["other_group"].id]["sections"] == courses[world["anatomy"].id]["sections"]


def test_retirado_records_other_teachers_and_other_terms_never_count(client, secret, world):
    sections = {item["section"]: item["students"] for item in
                next(c for c in _get(client, f"{BASE}/teachers/EXI-T1/courses").json()
                     if c["designation_id"] == world["anatomy"].id)["sections"]}

    assert sections == {"A": 2, "B": 1}  # Dan (retirado), Eve (other teacher) and Fay (old term) are out


def test_a_teacher_without_designations_has_no_courses(client, secret, world):
    response = _get(client, f"{BASE}/teachers/NOBODY-9/courses")

    assert (response.status_code, response.json()) == (200, [])


def test_designations_of_another_period_are_not_listed(client, secret, world):
    ids = {item["designation_id"] for item in _get(client, f"{BASE}/teachers/EXI-T1/courses").json()}

    assert world["old"].id not in ids


def test_roster_is_sorted_by_full_name(client, secret, world):
    names = [item["full_name"] for item in _get(client, f"{BASE}/courses/{world['anatomy'].id}/roster").json()]

    assert names == ["Bea Burgos", "Carl Cruz", "Zoe Álvarez"]


def test_roster_row_shape_and_email_fallback(client, secret, world):
    rows = {item["document_number"]: item for item in _get(client, f"{BASE}/courses/{world['anatomy'].id}/roster").json()}

    assert rows["EXI-0001"] == {
        "sipad_student_id": world["students"]["zoe"].id, "document_number": "EXI-0001", "full_name": "Zoe Álvarez",
        "email": "exi-0001@alumnos.upds.edu.bo",
    }
    assert rows["EXI-0002"]["email"] is None


def test_roster_of_one_section(client, secret, world):
    response = _get(client, f"{BASE}/courses/{world['anatomy'].id}/roster?section=B")

    assert [item["document_number"] for item in response.json()] == ["EXI-0003"]
    assert [item["document_number"] for item in _get(client, f"{BASE}/courses/{world['anatomy'].id}/roster?section=a").json()] == ["EXI-0002", "EXI-0001"]


def test_roster_of_an_unknown_section_is_empty(client, secret, world):
    response = _get(client, f"{BASE}/courses/{world['anatomy'].id}/roster?section=Z")

    assert (response.status_code, response.json()) == (200, [])


def test_roster_of_an_unknown_or_past_course_is_404(client, secret, world):
    for course_id in (999999, world["old"].id):
        response = _get(client, f"{BASE}/courses/{course_id}/roster")

        assert (response.status_code, response.json()) == (404, {"detail": "Curso no encontrado"})


# ── S7: session status ───────────────────────────────────────────────────────


def test_status_of_staff_by_ci(client, secret, db_session):
    _staff(db_session, "docente", ci="STATUS-ON")
    _staff(db_session, "admin", ci="STATUS-OFF", is_active=False)

    assert _get(client, f"{BASE}/users/status?ci=STATUS-ON").json() == {"active": True}
    assert _get(client, f"{BASE}/users/status?ci=STATUS-OFF").json() == {"active": False}
    assert _get(client, f"{BASE}/users/status?ci=STATUS-NONE").json() == {"active": False}


def test_status_of_students_by_id(client, secret, db_session):
    active, disabled, without_account = _student(db_session), _student(db_session, document_number="ST-2"), _student(db_session, document_number="ST-3")
    _student_headers(client, db_session, active)
    db_session.add(StudentAccount(student_id=disabled.id, password_hash="x", must_change_password=False, is_active=False))
    db_session.flush()

    assert _get(client, f"{BASE}/users/status?student_id={active.id}").json() == {"active": True}
    assert _get(client, f"{BASE}/users/status?student_id={disabled.id}").json() == {"active": False}
    assert _get(client, f"{BASE}/users/status?student_id={without_account.id}").json() == {"active": False}
    assert _get(client, f"{BASE}/users/status?student_id=999999").json() == {"active": False}


def test_status_needs_exactly_one_identity(client, secret):
    neither = _get(client, f"{BASE}/users/status")
    both = _get(client, f"{BASE}/users/status?ci=A-1&student_id=3")

    assert neither.status_code == 422 and both.status_code == 422


# ── S7: events become student notifications ─────────────────────────────────


def _event(client, body, **kwargs):
    return _call(client, "POST", f"{BASE}/events", body, **kwargs)


def _accounts(db_session, *students):
    created = []
    for student in students:
        account = StudentAccount(student_id=student.id, password_hash="x", must_change_password=False, is_active=True)
        db_session.add(account)
        created.append(account)
    db_session.flush()
    return created


def _notices(db_session, account):
    return db_session.query(StudentNotification).filter_by(student_account_id=account.id).order_by(StudentNotification.id).all()


def _assigned(student_ids, **overrides):
    return {
        "event_id": "exam-12-assigned", "type": "exam_assigned", "exam_title": "Primer parcial", "subject": "Anatomía Humana II",
        "starts_at": "2026-12-20T14:30:00Z", "recipients": [{"sipad_student_id": item} for item in student_ids], **overrides,
    }


def test_exam_assigned_notifies_each_recipient_with_neutral_copy(client, secret, db_session, world):
    zoe, bea = world["students"]["zoe"], world["students"]["bea"]
    zoe_account, bea_account = _accounts(db_session, zoe, bea)

    response = _event(client, _assigned([zoe.id, bea.id]))

    assert response.status_code == 200, response.text
    assert response.json() == {"event_id": "exam-12-assigned", "notified": 2, "ignored": 0, "duplicate": False}
    [notice] = _notices(db_session, zoe_account)
    assert len(_notices(db_session, bea_account)) == 1
    assert notice.title == "Tienes un examen asignado"
    assert notice.message == "Se te asignó el examen «Primer parcial» de Anatomía Humana II para el 20/12/2026 10:30."
    assert (notice.notification_type, notice.url, notice.is_read) == ("exam_assigned", "/estudiante/examenes", False)


def test_exam_assigned_without_a_date_says_no_date(client, secret, db_session, world):
    [account] = _accounts(db_session, world["students"]["zoe"])
    body = _assigned([world["students"]["zoe"].id])
    del body["starts_at"]

    _event(client, body)

    assert _notices(db_session, account)[0].message == "Se te asignó el examen «Primer parcial» de Anatomía Humana II."


def test_exam_result_says_the_score_when_it_comes(client, secret, db_session, world):
    zoe = world["students"]["zoe"]
    [account] = _accounts(db_session, zoe)

    response = _event(client, {
        "event_id": "exam-12-result", "type": "exam_result", "exam_title": "Primer parcial", "subject": "Anatomía Humana II",
        "score": 78.5, "max_score": 100, "recipients": [{"sipad_student_id": zoe.id}],
    })

    assert response.status_code == 200, response.text
    [notice] = _notices(db_session, account)
    assert notice.title == "Ya está tu resultado del examen"
    assert notice.message == "Ya puedes ver tu resultado de «Primer parcial» de Anatomía Humana II: 78,5 de 100."
    assert (notice.notification_type, notice.url) == ("exam_result", "/estudiante/examenes")


def test_exam_result_without_a_score_just_says_it_is_ready(client, secret, db_session, world):
    zoe = world["students"]["zoe"]
    [account] = _accounts(db_session, zoe)

    _event(client, {
        "event_id": "exam-13-result", "type": "exam_result", "exam_title": "Segundo parcial", "subject": "Fisiología",
        "recipients": [{"sipad_student_id": zoe.id}],
    })

    assert _notices(db_session, account)[0].message == "Ya puedes ver tu resultado de «Segundo parcial» de Fisiología."


def test_the_copy_is_translated_to_portuguese_for_the_portal(client, secret, db_session, world):
    zoe = world["students"]["zoe"]
    [account] = _accounts(db_session, zoe)
    _event(client, _assigned([zoe.id]))
    _event(client, {
        "event_id": "exam-12-result", "type": "exam_result", "exam_title": "Primer parcial", "subject": "Anatomía Humana II",
        "score": 78.5, "max_score": 100, "recipients": [{"sipad_student_id": zoe.id}],
    })
    assigned, result = _notices(db_session, account)

    assert student_i18n.translate(assigned.title, "pt-BR") == "Você tem uma prova atribuída"
    assert student_i18n.translate(assigned.message, "pt-BR") == (
        "A prova «Primer parcial» de Anatomía Humana II foi atribuída a você para 20/12/2026 10:30."
    )
    assert student_i18n.translate(result.title, "pt-BR") == "Seu resultado da prova já está disponível"
    assert student_i18n.translate(result.message, "pt-BR") == (
        "Você já pode ver seu resultado de «Primer parcial» de Anatomía Humana II: 78,5 de 100."
    )


def test_the_student_portal_shows_the_notice_in_the_portal_language(client, secret, db_session, world):
    zoe = world["students"]["zoe"]
    headers = _student_headers(client, db_session, zoe)
    _event(client, _assigned([zoe.id]))

    spanish = client.get("/api/student-portal/notifications", headers=headers).json()[0]
    portuguese = client.get("/api/student-portal/notifications", headers={**headers, "Accept-Language": "pt-BR"}).json()[0]

    assert spanish["title"] == "Tienes un examen asignado" and spanish["url"] == "/estudiante/examenes"
    assert portuguese["title"] == "Você tem uma prova atribuída"


def test_the_same_event_id_is_idempotent(client, secret, db_session, world):
    zoe = world["students"]["zoe"]
    [account] = _accounts(db_session, zoe)

    first = _event(client, _assigned([zoe.id]))
    again = _event(client, _assigned([zoe.id]))
    changed = _event(client, _assigned([zoe.id], exam_title="Otro título"))

    assert first.json() == {"event_id": "exam-12-assigned", "notified": 1, "ignored": 0, "duplicate": False}
    assert again.status_code == 200 and again.json() == {"event_id": "exam-12-assigned", "notified": 1, "ignored": 0, "duplicate": True}
    assert changed.json()["duplicate"] is True
    assert len(_notices(db_session, account)) == 1


def test_another_event_id_notifies_again(client, secret, db_session, world):
    zoe = world["students"]["zoe"]
    [account] = _accounts(db_session, zoe)

    _event(client, _assigned([zoe.id]))
    _event(client, _assigned([zoe.id], event_id="exam-12-assigned-again"))

    assert len(_notices(db_session, account)) == 2


def test_unknown_students_and_students_without_an_account_are_ignored(client, secret, db_session, world):
    zoe, bea = world["students"]["zoe"], world["students"]["bea"]
    [zoe_account] = _accounts(db_session, zoe)

    response = _event(client, _assigned([zoe.id, bea.id, 999999, zoe.id]))

    assert response.status_code == 200, response.text
    assert response.json() == {"event_id": "exam-12-assigned", "notified": 1, "ignored": 2, "duplicate": False}
    assert len(_notices(db_session, zoe_account)) == 1
    assert db_session.query(StudentNotification).count() == 1


def test_a_disabled_account_is_ignored(client, secret, db_session, world):
    zoe = world["students"]["zoe"]
    [account] = _accounts(db_session, zoe)
    account.is_active = False
    db_session.flush()

    response = _event(client, _assigned([zoe.id]))

    assert response.json()["notified"] == 0 and response.json()["ignored"] == 1
    assert db_session.query(StudentNotification).count() == 0


def test_at_most_500_recipients_per_call(client, secret, db_session, world):
    zoe = world["students"]["zoe"]
    [account] = _accounts(db_session, zoe)

    accepted = _event(client, _assigned([zoe.id] + list(range(900000, 900499)), event_id="cap-ok"))
    rejected = _event(client, _assigned([zoe.id] + list(range(900000, 900500)), event_id="cap-too-many"))

    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["notified"] == 1 and accepted.json()["ignored"] == 499
    assert rejected.status_code == 422
    assert len(_notices(db_session, account)) == 1
    assert db_session.query(ActivityLog).filter(ActivityLog.action == "exams_integration_event", ActivityLog.description.like("%cap-too-many%")).count() == 0


@pytest.mark.parametrize("patch", [
    {"type": "exam_deleted"}, {"event_id": ""}, {"exam_title": ""}, {"subject": ""}, {"recipients": "all"},
    {"recipients": [{"student": 1}]}, {"starts_at": "tomorrow"}, {"score": "high"},
])
def test_a_malformed_event_is_rejected_and_stores_nothing(client, secret, db_session, world, patch):
    zoe = world["students"]["zoe"]
    _accounts(db_session, zoe)

    response = _event(client, _assigned([zoe.id], **patch))

    assert response.status_code == 422
    assert db_session.query(StudentNotification).count() == 0


def test_the_event_endpoint_needs_the_signature_and_stores_nothing_without_it(client, secret, db_session, world):
    zoe = world["students"]["zoe"]
    _accounts(db_session, zoe)

    response = _event(client, _assigned([zoe.id]), signature="0" * 64)

    assert response.status_code == 401
    assert db_session.query(StudentNotification).count() == 0


def test_an_event_is_recorded_in_the_activity_log_without_personal_data(client, secret, db_session, world):
    zoe = world["students"]["zoe"]
    _accounts(db_session, zoe)

    _event(client, _assigned([zoe.id]))

    [entry] = db_session.query(ActivityLog).filter(ActivityLog.action == "exams_integration_event").all()
    assert entry.category == "integrations" and "exam-12-assigned" in entry.description
    assert SECRET not in f"{entry.description} {entry.details}" and zoe.document_number not in f"{entry.description} {entry.details}"
