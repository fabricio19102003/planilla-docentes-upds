"""Intensive courses: one troncal or up to two complementarias per term, from the subject categories
(intensive-subject-limits S1-S4)."""
from __future__ import annotations

import json
from collections import Counter
from datetime import date
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic import command

from app.models.academic_management import AcademicSubject
from app.models.activity_log import ActivityLog
from app.models.intensive_courses import IntensiveEnrollment
from app.models.user import User
from app.services import student_i18n, subject_categories
from app.services.auth_service import auth_service
from tests.test_academic_records_migration import _config
from tests.test_intensive_courses_api import (  # noqa: F401 - fixtures
    ADMIN, PORTAL, _create, _snapshot, catalog, configured, frozen_today, give_document, set_today, world,
)
from tests.test_reenrollment_api import _student_token
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as

SUBJECTS = "/api/admin/academic-management/subjects"
DATA = Path(__file__).parents[1] / "data" / "curricula"
RULE = "En un curso de invierno o verano puedes llevar una materia troncal o hasta dos complementarias."
ANATOMIA = "MRF 0100 Anatomía Humana I"
EMBRIOLOGIA = "MRF 0110 Embriología Humana I"
INGLES = "LIN 0130 Inglés Técnico I"
SALUD_MENTAL = "PSI 0135 Introducción a la Salud Mental I"
INFORMATICA = "INF 0310 Informática Biomédica I"
TWO_TRONCALES = RULE + f" Ya tienes inscrita la troncal {ANATOMIA} en VER/2027: no puedes sumar otra materia."
TRONCAL_THEN_COMPLEMENTARIA = TWO_TRONCALES
COMPLEMENTARIA_THEN_TRONCAL = (
    RULE + f" Ya tienes inscrita la complementaria {INGLES} en VER/2027: una troncal no se combina con complementarias.")
THIRD_COMPLEMENTARIA = RULE + (
    f" Ya tienes inscritas las complementarias {INGLES}, {SALUD_MENTAL} en VER/2027: el máximo es dos.")


# ── The bundled classification ───────────────────────────────────────────────

def test_the_bundled_list_has_the_pdf_counts_and_only_codes_of_the_curriculum():
    entries = subject_categories.load_entries()
    curriculum = json.loads((DATA / "medicina-510-01.json").read_text(encoding="utf-8"))
    system_codes = {s["code"] for semester in curriculum["semesters"] for s in semester["subjects"] if s["code"]}

    assert len(entries) == 76
    assert Counter(e["category"] for e in entries) == {"troncal": 51, "complementaria": 25}
    codes = [e["code"] for e in entries]
    assert len(set(codes)) == 76
    assert set(codes) <= system_codes
    aliases = {e["pdf_code"]: e["code"] for e in entries if e["pdf_code"].replace("-", " ") != e["code"]}
    assert aliases == {"SPC-0100": "SCP 0100", "SVB-0800": "CVB 0800", "SCP-0900": "SCP 1000"}
    assert {e["code"]: e["category"] for e in entries}["SCP 1000"] == "troncal"
    assert all(e["pdf_name"] for e in entries)


# ── The migration ────────────────────────────────────────────────────────────

PREVIOUS = "b7d9f1a3c5e8"
REVISION = "c8e0a2b4d6f8"


def _seed_subjects(connection):
    curriculum = json.loads((DATA / "medicina-510-01.json").read_text(encoding="utf-8"))
    codes = [s["code"] for semester in curriculum["semesters"] for s in semester["subjects"] if s["code"]]
    for number, code in enumerate(codes + ["EXT 0001"], start=1):
        connection.execute(sa.text(
            "INSERT INTO academic_subjects (id, code, name, active, created_at, updated_at) "
            "VALUES (:id, :code, :name, 1, '2026-12-01', '2026-12-01')"),
            {"id": number, "code": code, "name": f"Materia {code}"})
    return len(codes) + 1


def _categories(connection):
    return dict(connection.execute(sa.text("SELECT code, category FROM academic_subjects")).all())


def test_the_migration_classifies_the_curriculum_and_touches_nothing_else(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    with engine.begin() as connection:
        total = _seed_subjects(connection)
        before = connection.execute(sa.text(
            "SELECT id, code, name, description, active, created_at FROM academic_subjects ORDER BY id")).all()
    engine.dispose()

    command.upgrade(config, REVISION)

    with engine.connect() as connection:
        columns = {c["name"]: c for c in sa.inspect(connection).get_columns("academic_subjects")}
        assert columns["category"]["nullable"] is True
        assert connection.execute(sa.text(
            "SELECT id, code, name, description, active, created_at FROM academic_subjects ORDER BY id")).all() == before
        stored = _categories(connection)
    expected = {e["code"]: e["category"] for e in subject_categories.load_entries()}
    assert len(stored) == total
    assert {code: category for code, category in stored.items() if category} == expected
    assert stored["EXT 0001"] is None
    assert Counter(c for c in stored.values() if c) == {"troncal": 51, "complementaria": 25}
    engine.dispose()


def test_classifying_again_never_overwrites_an_administrators_choice(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    with engine.begin() as connection:
        _seed_subjects(connection)
    engine.dispose()
    command.upgrade(config, REVISION)
    with engine.begin() as connection:
        connection.execute(sa.text("UPDATE academic_subjects SET category = 'troncal' WHERE code = 'LIN 0130'"))
        connection.execute(sa.text("UPDATE academic_subjects SET category = NULL WHERE code = 'MRF 0100'"))
        connection.execute(sa.text("UPDATE academic_subjects SET category = 'complementaria' WHERE code = 'EXT 0001'"))

        changed = subject_categories.fill_missing(connection)

        stored = _categories(connection)
    assert changed == 1
    assert (stored["LIN 0130"], stored["MRF 0100"], stored["EXT 0001"]) == ("troncal", "troncal", "complementaria")
    engine.dispose()


def test_the_migration_rejects_other_categories_and_the_downgrade_drops_the_column(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    with engine.begin() as connection:
        total = _seed_subjects(connection)
    engine.dispose()
    command.upgrade(config, REVISION)
    with engine.begin() as connection:
        with pytest.raises(sa.exc.IntegrityError):
            connection.execute(sa.text("UPDATE academic_subjects SET category = 'optativa' WHERE code = 'EXT 0001'"))
    engine.dispose()

    command.downgrade(config, PREVIOUS)

    with engine.connect() as connection:
        columns = {c["name"] for c in sa.inspect(connection).get_columns("academic_subjects")}
        assert "category" not in columns
        assert connection.scalar(sa.text("SELECT count(*) FROM academic_subjects")) == total
    engine.dispose()


# ── Admin editing (S3) ───────────────────────────────────────────────────────

def _subject(db_session, code):
    db_session.expire_all()
    return db_session.query(AcademicSubject).filter_by(code=code).one()


def _put(client, subject, **changes):
    body = {"code": subject.code, "name": subject.name, "description": subject.description, **changes}
    return client.put(f"{SUBJECTS}/{subject.id}", json=body)


def _logs(db_session, action):
    return db_session.query(ActivityLog).filter(ActivityLog.action == action).order_by(ActivityLog.id).all()


def test_the_subject_list_shows_the_category(client, catalog):
    rows = {row["code"]: row for row in client.get(SUBJECTS).json()}

    assert rows["LIN 0130"]["category"] == "complementaria"
    assert rows["MRF 0100"]["category"] == "troncal"


def test_an_administrator_changes_a_category_and_the_change_is_audited_with_both_values(client, db_session, catalog):
    subject = _subject(db_session, "LIN 0130")

    response = _put(client, subject, category="troncal")

    assert response.status_code == 200, response.text
    assert response.json()["category"] == "troncal"
    assert _subject(db_session, "LIN 0130").category == "troncal"
    log = _logs(db_session, "update_academic_subject")[-1]
    assert log.category == "academic_management"
    assert log.details == {"entity_id": subject.id, "category_before": "complementaria", "category_after": "troncal"}

    cleared = _put(client, subject, category=None)
    assert cleared.status_code == 200 and cleared.json()["category"] is None
    assert _logs(db_session, "update_academic_subject")[-1].details == {
        "entity_id": subject.id, "category_before": "troncal", "category_after": None}


def test_an_update_without_a_category_keeps_it_and_logs_only_the_entity(client, db_session, catalog):
    subject = _subject(db_session, "LIN 0130")
    body = {"code": subject.code, "name": "Inglés Técnico Uno", "description": None}  # an older client

    response = client.put(f"{SUBJECTS}/{subject.id}", json=body)

    assert response.status_code == 200, response.text
    assert response.json()["category"] == "complementaria"
    assert _subject(db_session, "LIN 0130").category == "complementaria"
    assert _logs(db_session, "update_academic_subject")[-1].details == {"entity_id": subject.id}
    same = _put(client, _subject(db_session, "LIN 0130"), category="complementaria")  # explicit but unchanged
    assert same.status_code == 200
    assert _logs(db_session, "update_academic_subject")[-1].details == {"entity_id": subject.id}


def test_the_other_catalogs_keep_logging_only_the_entity(client, db_session, catalog):
    created = client.post("/api/admin/academic-management/programs", json={"code": "prg 1", "name": "Programa"})
    assert created.status_code == 201, created.text
    program = created.json()
    updated = client.put(f"/api/admin/academic-management/programs/{program['id']}",
                         json={"code": "PRG 1", "name": "Programa Uno"})
    assert updated.status_code == 200 and "category" not in updated.json()

    assert [log.details for log in _logs(db_session, "create_academic_program")] == [{"entity_id": program["id"]}]
    assert [log.details for log in _logs(db_session, "update_academic_program")] == [{"entity_id": program["id"]}]


def test_an_invalid_category_is_rejected_and_changes_nothing(client, db_session, catalog):
    subject = _subject(db_session, "LIN 0130")
    logs = len(_logs(db_session, "update_academic_subject"))

    response = _put(client, subject, category="optativa")

    assert response.status_code == 422
    assert _subject(db_session, "LIN 0130").category == "complementaria"
    assert len(_logs(db_session, "update_academic_subject")) == logs


def test_a_new_subject_can_be_created_with_or_without_a_category(client, db_session, catalog):
    classified = client.post(SUBJECTS, json={"code": "nue 0001", "name": "Nueva", "category": "troncal"})
    plain = client.post(SUBJECTS, json={"code": "NUE 0002", "name": "Sin clasificar"})

    assert (classified.status_code, classified.json()["category"]) == (201, "troncal")
    assert (plain.status_code, plain.json()["category"]) == (201, None)
    first, second = _logs(db_session, "create_academic_subject")[-2:]
    assert first.details == {"entity_id": classified.json()["id"], "category_before": None,
                             "category_after": "troncal"}
    assert second.details == {"entity_id": plain.json()["id"]}


def test_only_administrators_change_a_category(client, db_session, catalog):
    subject = _subject(db_session, "LIN 0130")
    authorization = client.headers.pop("Authorization")
    try:
        assert _put(client, subject, category="troncal").status_code == 401
        docente = User(ci="LIM-DOCENTE", full_name="Docente", role="docente", is_active=True,
                       password_hash=auth_service.hash_password("testpass123"))
        db_session.add(docente)
        db_session.flush()
        client.headers["Authorization"] = "Bearer " + auth_service.create_access_token(
            {"sub": str(docente.id), "role": "docente"})
        assert _put(client, subject, category="troncal").status_code == 403
    finally:
        client.headers["Authorization"] = authorization
    assert _subject(db_session, "LIN 0130").category == "complementaria"
    assert _logs(db_session, "update_academic_subject") == []


# ── Opening a course needs a category (S4) ───────────────────────────────────

UNCLASSIFIED_COURSE = ("Falta clasificar la materia LIN 0130 como troncal o complementaria en Gestión académica "
                       "antes de abrir su curso intensivo")
UNCLASSIFIED_ENROLL = ("La materia LIN 0130 aún no está clasificada como troncal o complementaria; podrás "
                       "inscribirte cuando Registro la clasifique")


def _unclassify(db_session, code):
    db_session.query(AcademicSubject).filter_by(code=code).update({"category": None})
    db_session.flush()
    db_session.expire_all()


def test_a_subject_without_a_category_cannot_be_opened_as_a_course(client, db_session, configured):
    _unclassify(db_session, "LIN 0130")

    response = client.post(ADMIN, json={
        "term_code": "VER/2027", "subject_code": "LIN 0130", "teacher_ci": "T-100", "capacity": 2,
        "enrollment_starts_on": "2026-12-01", "enrollment_ends_on": "2026-12-20"})

    assert (response.status_code, response.json()["detail"]) == (409, UNCLASSIFIED_COURSE)
    assert _snapshot(db_session) == ([], [])
    assert _logs(db_session, "create_intensive_course") == []
    subject = _subject(db_session, "LIN 0130")
    assert _put(client, subject, category="complementaria").status_code == 200
    assert _create(client)["subject"]["code"] == "LIN 0130"  # classified: now it opens


def test_the_course_and_the_student_view_show_the_category(client, world):
    course = _create(client)
    token = _student_token(client, world["failing"])

    assert course["subject"]["category"] == "complementaria"
    row = client.get(PORTAL, headers=_as(token)).json()["courses"][0]
    assert row["subject"]["category"] == "complementaria"


def test_a_course_whose_subject_lost_its_category_refuses_enrollment(client, db_session, world):
    course = _create(client)
    token = _student_token(client, world["failing"])
    _unclassify(db_session, "LIN 0130")
    before = _snapshot(db_session)

    shown = client.get(PORTAL, headers=_as(token)).json()["courses"][0]
    refused = client.post(f"{PORTAL}/{course['id']}/enroll", headers=_as(token))

    assert (shown["limit_blocked"], shown["limit_reason"]) == (True, UNCLASSIFIED_ENROLL)
    assert (refused.status_code, refused.json()["detail"]) == (409, UNCLASSIFIED_ENROLL)
    assert _snapshot(db_session) == before
    assert _logs(db_session, "enroll_intensive_course") == []
    portuguese = client.post(f"{PORTAL}/{course['id']}/enroll", headers={**_as(token), "Accept-Language": "pt-BR"})
    assert portuguese.status_code == 409
    assert portuguese.json()["detail"] == (
        "A disciplina LIN 0130 ainda não está classificada como troncal ou complementar; você poderá se inscrever "
        "quando o Registro a classificar")


# ── The limit when enrolling (S1, S2) ────────────────────────────────────────

@pytest.fixture
def student(client, db_session, configured):
    """Failed three troncales and three complementarias of the first semesters; the student can enroll in any."""
    rows = [(f"{name} {code.replace(' ', '-')}", "Reprobado", 30, I_2026) for code, name in (
        ("MRF 0100", "Anatomía Humana I"), ("MRF 0110", "Embriología Humana I"),
        ("MRF 0120", "Histología y Biología Celular I"), ("LIN 0130", "Inglés Técnico I"),
        ("PSI 0135", "Introducción a la Salud Mental I"), ("INF 0310", "Informática Biomédica I"))]
    record = _load(db_session, "LIM-1", rows)
    db_session.flush()
    give_document(db_session, record)
    return _student_token(client, record), record


def _courses(client, *codes, term="VER/2027"):
    return {code: _create(client, subject_code=code, term_code=term)["id"] for code in codes}


def _enroll(client, token, course_id):
    return client.post(f"{PORTAL}/{course_id}/enroll", headers=_as(token))


def _cancel(client, token, course_id):
    return client.post(f"{PORTAL}/{course_id}/cancel", headers=_as(token))


def _held(db_session, record):
    db_session.expire_all()
    return sorted((e.course_id, e.status) for e in db_session.query(IntensiveEnrollment).filter_by(
        student_id=record.id))


def _refused(response, status, detail):
    assert (response.status_code, response.json()["detail"]) == (status, detail)


def test_one_troncal_alone_is_allowed(client, db_session, student):
    token, record = student
    courses = _courses(client, "MRF 0100")

    response = _enroll(client, token, courses["MRF 0100"])

    assert response.status_code == 200, response.text
    assert _held(db_session, record) == [(courses["MRF 0100"], "por_pagar")]


def test_a_second_troncal_is_refused_and_nothing_changes(client, db_session, student):
    token, record = student
    courses = _courses(client, "MRF 0100", "MRF 0110")
    assert _enroll(client, token, courses["MRF 0100"]).status_code == 200
    before = _snapshot(db_session)
    logs = len(_logs(db_session, "enroll_intensive_course"))

    refused = _enroll(client, token, courses["MRF 0110"])

    _refused(refused, 409, TWO_TRONCALES)
    assert _snapshot(db_session) == before
    assert len(_logs(db_session, "enroll_intensive_course")) == logs


def test_a_troncal_never_combines_with_a_complementaria_in_either_order(client, db_session, student):
    token, record = student
    courses = _courses(client, "MRF 0100", "LIN 0130")
    assert _enroll(client, token, courses["MRF 0100"]).status_code == 200
    before = _snapshot(db_session)

    _refused(_enroll(client, token, courses["LIN 0130"]), 409, TRONCAL_THEN_COMPLEMENTARIA)
    assert _snapshot(db_session) == before

    assert _cancel(client, token, courses["MRF 0100"]).status_code == 200
    assert _enroll(client, token, courses["LIN 0130"]).status_code == 200
    before = _snapshot(db_session)
    _refused(_enroll(client, token, courses["MRF 0100"]), 409, COMPLEMENTARIA_THEN_TRONCAL)
    assert _snapshot(db_session) == before


def test_two_complementarias_are_allowed_and_a_third_is_refused(client, db_session, student):
    token, record = student
    courses = _courses(client, "LIN 0130", "PSI 0135", "INF 0310")
    assert _enroll(client, token, courses["LIN 0130"]).status_code == 200
    assert _enroll(client, token, courses["PSI 0135"]).status_code == 200
    before = _snapshot(db_session)

    _refused(_enroll(client, token, courses["INF 0310"]), 409, THIRD_COMPLEMENTARIA)

    assert _snapshot(db_session) == before
    assert len([h for h in _held(db_session, record) if h[1] != "anulada"]) == 2


def test_a_cancelled_enrollment_frees_the_slot_and_reactivating_it_counts_once(client, db_session, student):
    token, record = student
    courses = _courses(client, "MRF 0100", "MRF 0110", "LIN 0130", "PSI 0135", "INF 0310")
    assert _enroll(client, token, courses["MRF 0100"]).status_code == 200
    _refused(_enroll(client, token, courses["MRF 0110"]), 409, TWO_TRONCALES)
    assert _cancel(client, token, courses["MRF 0100"]).status_code == 200

    assert _enroll(client, token, courses["MRF 0110"]).status_code == 200      # the freed slot goes to another troncal
    assert _cancel(client, token, courses["MRF 0110"]).status_code == 200
    assert _enroll(client, token, courses["LIN 0130"]).status_code == 200
    assert _enroll(client, token, courses["PSI 0135"]).status_code == 200
    assert _cancel(client, token, courses["LIN 0130"]).status_code == 200      # anulada, the row stays
    assert _enroll(client, token, courses["INF 0310"]).status_code == 200      # PSI + INF = two
    before = _snapshot(db_session)
    _refused(_enroll(client, token, courses["LIN 0130"]), 409,                  # reactivating would make three
             RULE + f" Ya tienes inscritas las complementarias {SALUD_MENTAL}, {INFORMATICA} en VER/2027: "
                    "el máximo es dos.")
    assert _snapshot(db_session) == before

    assert _cancel(client, token, courses["INF 0310"]).status_code == 200
    reactivated = _enroll(client, token, courses["LIN 0130"])                   # PSI + LIN = two: the row comes back
    assert reactivated.status_code == 200, reactivated.text
    states = {course: status for course, status in _held(db_session, record)}
    assert states[courses["LIN 0130"]] == "por_pagar" and states[courses["INF 0310"]] == "anulada"
    assert len(states) == 5  # one row per course, reactivated rows included
    assert sum(1 for _, status in _held(db_session, record) if status != "anulada") == 2


def test_each_term_has_its_own_limit(client, db_session, student):
    token, record = student
    summer = _courses(client, "MRF 0100", "LIN 0130")
    winter = _courses(client, "MRF 0110", "MRF 0120", "PSI 0135", "INF 0310", term="INV/2027")
    assert _enroll(client, token, summer["MRF 0100"]).status_code == 200
    assert _enroll(client, token, winter["MRF 0110"]).status_code == 200       # another term: its own troncal
    _refused(_enroll(client, token, winter["MRF 0120"]), 409,
             RULE + f" Ya tienes inscrita la troncal {EMBRIOLOGIA} en INV/2027: no puedes sumar otra materia.")

    assert _cancel(client, token, winter["MRF 0110"]).status_code == 200
    assert _enroll(client, token, winter["PSI 0135"]).status_code == 200       # a troncal in summer, two comps in winter
    assert _enroll(client, token, winter["INF 0310"]).status_code == 200
    _refused(_enroll(client, token, summer["LIN 0130"]), 409, TRONCAL_THEN_COMPLEMENTARIA)
    assert sorted(h for h in _held(db_session, record) if h[1] != "anulada") == sorted([
        (summer["MRF 0100"], "por_pagar"), (winter["PSI 0135"], "por_pagar"), (winter["INF 0310"], "por_pagar")])


def test_the_student_view_says_which_courses_the_limit_blocks_and_what_is_held(client, db_session, student):
    token, record = student
    courses = _courses(client, "MRF 0100", "MRF 0110", "LIN 0130")
    _courses(client, "PSI 0135", term="INV/2027")
    assert _enroll(client, token, courses["MRF 0100"]).status_code == 200

    body = client.get(PORTAL, headers=_as(token)).json()

    rows = {row["subject"]["code"]: row for row in body["courses"]}
    assert set(rows) == {"MRF 0110", "LIN 0130", "PSI 0135"}
    assert (rows["MRF 0110"]["limit_blocked"], rows["MRF 0110"]["limit_reason"]) == (True, TWO_TRONCALES)
    assert (rows["LIN 0130"]["limit_blocked"], rows["LIN 0130"]["limit_reason"]) == (True, TRONCAL_THEN_COMPLEMENTARIA)
    assert (rows["PSI 0135"]["limit_blocked"], rows["PSI 0135"]["limit_reason"]) == (False, None)
    assert body["holdings"] == [{"term_code": "VER/2027", "subjects": [
        {"code": "MRF 0100", "name": "Anatomía Humana I", "category": "troncal"}]}]
    portuguese = client.get(PORTAL, headers={**_as(token), "Accept-Language": "pt-BR"}).json()
    reason = {row["subject"]["code"]: row["limit_reason"] for row in portuguese["courses"]}["MRF 0110"]
    assert reason == ("Em um curso de inverno ou verão você pode cursar uma disciplina troncal ou até duas "
                      f"complementares. Você já está inscrito na troncal {ANATOMIA} em VER/2027: não pode "
                      "adicionar outra disciplina.")


def test_the_limit_messages_are_translated_for_the_portal():
    portal = student_i18n.translate
    one = RULE + f" Ya tienes inscrita la complementaria {INGLES} en VER/2027: una troncal no se combina con complementarias."
    assert portal(one, "pt-BR").endswith(
        f"Você já está inscrito na complementar {INGLES} em VER/2027: uma troncal não se combina com complementares.")
    assert portal(THIRD_COMPLEMENTARIA, "pt-BR") == (
        "Em um curso de inverno ou verão você pode cursar uma disciplina troncal ou até duas complementares. "
        f"Você já está inscrito nas complementares {INGLES}, {SALUD_MENTAL} em VER/2027: o máximo é duas.")
    assert portal(THIRD_COMPLEMENTARIA, "es") == THIRD_COMPLEMENTARIA


# ── A category cannot change under students who hold the subject ─────────────

def _blocked(count, term, code="LIN 0130"):
    noun = "inscripción activa" if count == 1 else "inscripciones activas"
    return (f"No se puede cambiar la categoría de {code}: tiene {count} {noun} en {term}. "
            "Cámbiala cuando esas inscripciones se anulen o el curso cierre.")


def test_a_category_cannot_change_while_a_student_holds_the_subject(client, db_session, student):
    token, record = student
    course = _courses(client, "LIN 0130")["LIN 0130"]
    assert _enroll(client, token, course).status_code == 200
    subject = _subject(db_session, "LIN 0130")
    logs = len(_logs(db_session, "update_academic_subject"))
    before = _snapshot(db_session)

    for category in ("troncal", None):  # to the other category and to «Sin clasificar»
        refused = _put(client, subject, category=category, name="Otro nombre")
        _refused(refused, 409, _blocked(1, "VER/2027"))

    stored = _subject(db_session, "LIN 0130")
    assert (stored.category, stored.name) == ("complementaria", "Inglés Técnico I")  # nothing else saved either
    assert len(_logs(db_session, "update_academic_subject")) == logs
    assert _snapshot(db_session) == before
    same = _put(client, subject, category="complementaria")  # not a change: still fine
    assert same.status_code == 200
    renamed = client.put(f"{SUBJECTS}/{subject.id}", json={"code": subject.code, "name": "Inglés Uno"})  # no category
    assert renamed.status_code == 200 and renamed.json()["category"] == "complementaria"


def test_the_refusal_counts_the_active_enrollments_per_term(client, db_session, student):
    token, record = student
    summer = _courses(client, "LIN 0130")["LIN 0130"]
    winter = _courses(client, "LIN 0130", term="INV/2027")["LIN 0130"]
    other = _load(db_session, "LIM-2", [("Inglés Técnico I LIN-0130", "Reprobado", 30, I_2026)])
    give_document(db_session, other)
    other_token = _student_token(client, other)
    for who, course in ((token, summer), (other_token, summer), (token, winter)):
        assert _enroll(client, who, course).status_code == 200

    refused = _put(client, _subject(db_session, "LIN 0130"), category="troncal")

    _refused(refused, 409, "No se puede cambiar la categoría de LIN 0130: tiene 2 inscripciones activas en VER/2027 "
                           "y 1 inscripción activa en INV/2027. Cámbiala cuando esas inscripciones se anulen o el "
                           "curso cierre.")


def test_a_category_changes_once_the_enrollment_is_annulled(client, db_session, student):
    token, record = student
    course = _courses(client, "LIN 0130")["LIN 0130"]
    assert _enroll(client, token, course).status_code == 200
    _refused(_put(client, _subject(db_session, "LIN 0130"), category="troncal"), 409, _blocked(1, "VER/2027"))
    assert _cancel(client, token, course).status_code == 200

    changed = _put(client, _subject(db_session, "LIN 0130"), category="troncal")

    assert changed.status_code == 200, changed.text
    assert _subject(db_session, "LIN 0130").category == "troncal"
    assert _logs(db_session, "update_academic_subject")[-1].details["category_after"] == "troncal"
    assert _put(client, _subject(db_session, "LIN 0130"), category=None).status_code == 200


def test_a_category_changes_when_the_course_is_closed(client, db_session, student):
    token, record = student
    course = _courses(client, "LIN 0130")["LIN 0130"]
    assert _enroll(client, token, course).status_code == 200
    assert client.put(f"{ADMIN}/{course}", json={"payment_plantilla": "VERANO"}).status_code == 200
    set_today(date(2026, 12, 24))  # the payment deadline has passed
    closed = client.post(f"{ADMIN}/{course}/close", json={"decision": "confirm"})
    assert closed.status_code == 200, closed.text

    changed = _put(client, _subject(db_session, "LIN 0130"), category="troncal")

    assert changed.status_code == 200, changed.text
    assert _subject(db_session, "LIN 0130").category == "troncal"
    assert _held(db_session, record) == [(course, "por_pagar")]  # the closed course keeps its request


def test_a_category_changes_when_no_student_holds_the_subject(client, db_session, student):
    _courses(client, "LIN 0130")  # an open course without enrollments

    assert _put(client, _subject(db_session, "LIN 0130"), category="troncal").status_code == 200


# ── The migration carries its own copy of the list ───────────────────────────

def _migration_module():
    import importlib.util

    path = next((Path(__file__).parents[1] / "alembic/versions").glob(f"{REVISION}_*.py"))
    spec = importlib.util.spec_from_file_location("subject_categories_migration", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return path, module


def test_the_migration_list_equals_the_bundled_json_and_it_imports_no_app_code():
    import ast

    path, module = _migration_module()

    assert dict(module.CATEGORIES) == {e["code"]: e["category"] for e in subject_categories.load_entries()}
    assert len(module.CATEGORIES) == 76 and len({code for code, _ in module.CATEGORIES}) == 76
    imported = set()
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        if isinstance(node, ast.Import):
            imported |= {alias.name.split(".")[0] for alias in node.names}
        elif isinstance(node, ast.ImportFrom):
            imported.add((node.module or "").split(".")[0])
    assert "app" not in imported
