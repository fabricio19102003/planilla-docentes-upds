"""Re-enrollment windows, student requests with group capacity, and the staff inbox (S2, S4, S5, S7-S9)."""
from __future__ import annotations

from datetime import date, time

import pytest

from app.models.academic_management import (
    AcademicGroup, AcademicScheduleDraft, AcademicSchedulePublication, AcademicSchedulePublishedBlock,
)
from app.models.academic_records import CurriculumPlan
from app.database import get_db
from app.main import app
from app.models.activity_log import ActivityLog
from app.models.migration_documents import StudentMigrationSubmission
from app.models.student_portal import ReenrollmentRequest
from app.services import reenrollment
from tests.payments_support import pay, pay_document
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as, _login

# These tests start from a request Finance has in order: the plantillas are not what they check.
pytestmark = pytest.mark.usefixtures("finance_in_order")

ADMIN = "/api/admin/reenrollment"
PORTAL = "/api/student-portal"
TODAY = date(2026, 12, 10)


@pytest.fixture(autouse=True)
def frozen_today(monkeypatch):
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: TODAY)


def _cedula(db_session, student, status="aprobado"):
    """A national's cédula on file, as choosing and completing need it."""
    item = StudentMigrationSubmission(
        student_id=student.id, alternative="cedula_identidad", status=status, file_path="x/front.png",
        original_name="front.png", content_type="image/png", size_bytes=1, back_file_path="x/back.png",
        back_original_name="back.png", back_content_type="image/png", back_size_bytes=1)
    db_session.add(item)
    db_session.flush()
    return item


def _migratory(db_session, student, status="aprobado"):
    """A foreign student's migratory document on file."""
    item = StudentMigrationSubmission(
        student_id=student.id, alternative="visto_fronterizo", status=status, file_path="x/visa.png",
        original_name="visa.png", content_type="image/png", size_bytes=1)
    db_session.add(item)
    db_session.flush()
    return item


def _as_sent(db_session, request_id):
    """Put a request in Registro's inbox whatever its payment, as one sent before Registro's last import."""
    request = db_session.get(ReenrollmentRequest, request_id)
    request.status = "pendiente"
    db_session.flush()


def _student_token(client, student, paid=True, document=True):
    """A student session; the student is made al día first unless ``paid`` is false, and a national gets an approved
    cédula unless ``document`` is false (a foreign student's document is each test's own business)."""
    if document and not student.is_foreign:
        _cedula(next(app.dependency_overrides[get_db]()), student)
    if paid:
        pay_document(client, student.document_number)
    issued = client.post(f"/api/admin/academic-records/students/{student.id}/account/temporary-password").json()
    token = _login(client, student.document_number, issued["temporary_password"]).json()["access_token"]
    changed = client.put(f"{PORTAL}/auth/change-password", headers=_as(token),
                         json={"current_password": issued["temporary_password"], "new_password": "NuevaClave2026"})
    return changed.json()["access_token"]


def _assign(client, request_id, subject_code, group):
    """Registro gives a recursado or pendiente subject of the request its group."""
    detail = client.get(f"{ADMIN}/requests/{request_id}").json()
    item = next(i for i in detail["items"] if i["subject_code"] == subject_code)
    response = client.put(f"{ADMIN}/requests/{request_id}/items/{item['id']}/group", json={"group_id": group.id})
    assert response.status_code == 200, response.text
    return response.json()


def _group(db_session, semester, code, shift="M", capacity=None, period="I/2027"):
    plan = db_session.query(CurriculumPlan).one()
    group = AcademicGroup(program_id=plan.program_id, academic_period=period, semester=semester,
                          shift=shift, code=code, expected_size=capacity)
    db_session.add(group)
    db_session.flush()
    return group


def _ready(db_session, *groups, capacity=30):
    """Make groups ready for re-enrollment: a size and a block in their program's published schedule."""
    for group in groups:
        if group.expected_size is None:
            group.expected_size = capacity
        publication = (
            db_session.query(AcademicSchedulePublication)
            .filter_by(program_id=group.program_id, academic_period=group.academic_period, sequence=1).first()
        )
        if publication is None:
            draft = AcademicScheduleDraft(
                program_id=group.program_id, academic_period=group.academic_period,
                name=f"ready-{group.academic_period}", normalized_name=f"ready-{group.academic_period}",
                status="published",
            )
            db_session.add(draft)
            db_session.flush()
            publication = AcademicSchedulePublication(
                program_id=group.program_id, academic_period=group.academic_period,
                effective_from=date(2026, 1, 1), sequence=1, content_digest="0" * 64, source_draft_id=draft.id,
            )
            db_session.add(publication)
            db_session.flush()
        db_session.add(AcademicSchedulePublishedBlock(
            publication_id=publication.id, source_block_id=900_000 + group.id, source_offering_id=1,
            source_subject_id=0, source_group_id=group.id, source_classroom_id=1, subject_code="RDY 0000",
            subject_name="Materia", group_code=group.code, semester=group.semester, classroom_code="A-1",
            classroom_name="Aula 1", activity_type="theory", weekday="monday", start_time=time(8, 0),
            end_time=time(9, 30),
        ))
    db_session.flush()


def _drop_ready(db_session, program_id, period):
    """Remove the schedule publication that ``_ready`` made for the program and term."""
    for publication in db_session.query(AcademicSchedulePublication).filter_by(
        program_id=program_id, academic_period=period, sequence=1, effective_from=date(2026, 1, 1),
    ):
        db_session.delete(publication)
    db_session.flush()


def _window(client, starts="2026-12-01", ends="2026-12-20", term="I/2027"):
    response = client.post(f"{ADMIN}/windows", json={"term_code": term, "starts_on": starts, "ends_on": ends})
    assert response.status_code == 201, response.text
    return response.json()


@pytest.fixture
def world(client, db_session):
    good = _load(db_session, "GOOD-API", [
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    failing = _load(db_session, "FAIL-API", [
        ("Inglés Técnico I LIN-0130", "Reprobado", 40, I_2026),
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    groups = {
        "M-01": _group(db_session, 3, "M-01", capacity=1),
        "N-01": _group(db_session, 3, "N-01", shift="N"),
        "S1-M-01": _group(db_session, 1, "M-01"),
        "OLD": _group(db_session, 3, "M-09", period="II/2026"),
    }
    _ready(db_session, groups["M-01"], groups["N-01"], groups["S1-M-01"])
    return {"good": good, "failing": failing, "groups": groups}


# ── Windows ──────────────────────────────────────────────────────────────────

def test_windows_are_created_validated_and_listed(client, world):
    window = _window(client)
    assert (window["term_code"], window["is_open"]) == ("I/2027", True)

    duplicate = client.post(f"{ADMIN}/windows", json={"term_code": "I/2027", "starts_on": "2027-01-01",
                                                       "ends_on": "2027-01-02"})
    assert (duplicate.status_code, duplicate.json()["detail"]) == (409, "Ya existe una ventana de rematrícula para I/2027")
    backwards = client.post(f"{ADMIN}/windows", json={"term_code": "II/2027", "starts_on": "2027-06-10",
                                                       "ends_on": "2027-06-01"})
    assert backwards.status_code == 422
    bad_term = client.post(f"{ADMIN}/windows", json={"term_code": "2027-1", "starts_on": "2027-06-01",
                                                      "ends_on": "2027-06-10"})
    assert bad_term.status_code == 422

    moved = client.put(f"{ADMIN}/windows/{window['id']}", json={"starts_on": "2026-12-11", "ends_on": "2026-12-20"})
    assert (moved.status_code, moved.json()["is_open"]) == (200, False)
    assert [w["term_code"] for w in client.get(f"{ADMIN}/windows").json()] == ["I/2027"]


def test_the_portal_shows_the_window_eligibility_and_groups(client, db_session, world):
    _window(client)
    token = _student_token(client, world["good"])

    body = client.get(f"{PORTAL}/reenrollment", headers=_as(token)).json()

    assert (body["window"]["term_code"], body["window"]["is_open"]) == ("I/2027", True)
    assert body["eligibility"]["target_semester"] == 3
    assert [(g["code"], g["capacity"], g["free"], g["is_full"]) for g in body["main_groups"]] == [
        ("M-01", 1, 1, False), ("N-01", 30, 30, False),
    ]
    assert body["request"] is None


def test_outside_the_window_the_portal_only_shows_status(client, world):
    _window(client, starts="2026-12-15", ends="2026-12-20")
    token = _student_token(client, world["good"])

    body = client.get(f"{PORTAL}/reenrollment", headers=_as(token)).json()
    assert body["window"]["is_open"] is False
    submit = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token),
                         json={"main_group_id": world["groups"]["M-01"].id, "items": []})
    assert (submit.status_code, submit.json()["detail"]) == (409, "La rematrícula no está abierta")


# ── Requests and capacity ────────────────────────────────────────────────────

def test_a_request_takes_a_place_and_a_full_group_is_blocked(client, db_session, world):
    _window(client)
    good, failing = _student_token(client, world["good"]), _student_token(client, world["failing"])
    m01 = world["groups"]["M-01"].id

    first = client.post(f"{PORTAL}/reenrollment/request", headers=_as(good), json={"main_group_id": m01, "items": []})
    assert first.status_code == 200, first.text
    assert (first.json()["status"], first.json()["main_group"]["code"]) == ("pendiente", "M-01")

    full = client.post(f"{PORTAL}/reenrollment/request", headers=_as(failing), json={"main_group_id": m01, "items": []})
    assert (full.status_code, full.json()["detail"]) == (409, "El grupo M-01 ya no tiene cupos")
    groups = client.get(f"{PORTAL}/reenrollment", headers=_as(failing)).json()["main_groups"]
    assert [(g["code"], g["free"], g["is_full"]) for g in groups] == [("M-01", 0, True), ("N-01", 30, False)]
    # Editing one's own request does not count one's own place twice.
    again = client.post(f"{PORTAL}/reenrollment/request", headers=_as(good), json={"main_group_id": m01, "items": []})
    assert again.status_code == 200
    assert db_session.query(ReenrollmentRequest).count() == 1


def test_main_group_validation_and_amounts_follow_every_offered_recursado_subject(client, world):
    _window(client)
    token = _student_token(client, world["failing"])
    groups = world["groups"]

    wrong_semester = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token),
                                 json={"main_group_id": groups["S1-M-01"].id})
    assert (wrong_semester.status_code, wrong_semester.json()["detail"]) == (
        422, "El grupo elegido no corresponde a tu semestre",
    )
    other_term = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token),
                             json={"main_group_id": groups["OLD"].id})
    assert other_term.status_code == 422

    # The student chooses only the main group: LIN 0130 is added without a group and charged.
    response = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token),
                           json={"main_group_id": groups["N-01"].id})

    assert response.status_code == 200, response.text
    body = response.json()
    assert [(i["kind"], i["subject_code"], i["semester"], i["group"]) for i in body["items"]] == [
        ("recursado", "LIN 0130", 1, None),
    ]
    assert body["snapshot"]["scholarship"]["category"] == "sin_beca"
    assert body["snapshot"]["recursado_fee"]["total"] == 1200


# ── Staff inbox ──────────────────────────────────────────────────────────────

def test_staff_observe_and_complete_requests_and_the_student_sees_it(client, db_session, world):
    _window(client)
    token = _student_token(client, world["failing"])
    request_id = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token), json={
        "main_group_id": world["groups"]["N-01"].id,
    }).json()["id"]

    inbox = client.get(f"{ADMIN}/requests", params={"status": "pendiente"}).json()
    assert [(r["id"], r["document_number"], r["main_group_code"], r["recursado_count"]) for r in inbox["items"]] == [
        (request_id, "FAIL-API", "N-01", 1),
    ]
    assert client.get(f"{ADMIN}/requests", params={"status": "realizada"}).json()["items"] == []
    detail = client.get(f"{ADMIN}/requests/{request_id}").json()
    assert detail["student"]["document_number"] == "FAIL-API"
    assert detail["items"][0]["subject_code"] == "LIN 0130"

    short = client.post(f"{ADMIN}/requests/{request_id}/observe", json={"reason": "pago_pendiente", "message": "x"})
    assert short.status_code == 422
    # Registro must choose the reason: none is assumed.
    no_reason = client.post(f"{ADMIN}/requests/{request_id}/observe", json={"message": "Falta el pago del recursado."})
    assert no_reason.status_code == 422
    assert client.get(f"{ADMIN}/requests/{request_id}").json()["status"] == "pendiente"
    observed = client.post(f"{ADMIN}/requests/{request_id}/observe", json={
        "reason": "pago_pendiente", "message": "Falta el pago del recursado de Inglés Técnico I en caja.",
    })
    assert observed.status_code == 200, observed.text
    seen = client.get(f"{PORTAL}/reenrollment", headers=_as(token)).json()["request"]
    assert (seen["status"], seen["observation_reason"], seen["observation_message"]) == (
        "observada", "pago_pendiente", "Falta el pago del recursado de Inglés Técnico I en caja.",
    )

    # Fixing it in the portal sends it back to Pendiente without the old observation.
    resubmitted = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token), json={
        "main_group_id": world["groups"]["N-01"].id,
    }).json()
    assert (resubmitted["status"], resubmitted["observation_message"]) == ("pendiente", None)

    unscheduled = client.post(f"{ADMIN}/requests/{request_id}/complete")
    assert (unscheduled.status_code, unscheduled.json()["detail"]) == (409, "Asigna grupo a: LIN 0130 Inglés Técnico I")
    _assign(client, request_id, "LIN 0130", world["groups"]["S1-M-01"])
    done = client.post(f"{ADMIN}/requests/{request_id}/complete")
    assert (done.status_code, done.json()["status"]) == (200, "realizada")
    locked = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token),
                         json={"main_group_id": world["groups"]["N-01"].id, "items": []})
    assert (locked.status_code, locked.json()["detail"]) == (409, "Tu rematrícula ya fue realizada")
    reopened = client.post(f"{ADMIN}/requests/{request_id}/reopen")
    assert reopened.json()["status"] == "pendiente"
    actions = [log.action for log in db_session.query(ActivityLog).filter(ActivityLog.category == "reenrollment")]
    assert actions == [
        "create_reenrollment_window",
        "import_reenrollment_payments",  # the student is made al día before sending
        "submit_reenrollment_request", "observe_reenrollment_request", "submit_reenrollment_request",
        "assign_reenrollment_item_group", "complete_reenrollment_request", "reopen_reenrollment_request",
    ]


@pytest.mark.parametrize("method,path", [
    ("get", "/windows"), ("post", "/windows"), ("put", "/windows/1"), ("get", "/requests"),
    ("get", "/requests/1"), ("post", "/requests/1/complete"), ("post", "/requests/1/observe"),
    ("post", "/requests/1/reopen"),
])
def test_the_inbox_is_admin_only(client, db_session, method, path):
    from app.models.user import User
    from app.services.auth_service import auth_service

    authorization = client.headers.pop("Authorization")
    try:
        assert getattr(client, method)(f"{ADMIN}{path}").status_code == 401
        docente = User(ci="INBOX-DOCENTE", full_name="Docente", role="docente", is_active=True,
                       password_hash=auth_service.hash_password("testpass123"))
        db_session.add(docente)
        db_session.flush()
        client.headers["Authorization"] = "Bearer " + auth_service.create_access_token(
            {"sub": str(docente.id), "role": "docente"})
        assert getattr(client, method)(f"{ADMIN}{path}").status_code == 403
    finally:
        client.headers["Authorization"] = authorization


def test_a_student_token_never_opens_the_inbox(client, world):
    token = _student_token(client, world["good"])
    assert client.get(f"{ADMIN}/requests", headers=_as(token)).status_code == 401


@pytest.mark.parametrize("action", ["reopen", "complete"])
def test_an_observed_request_keeps_its_place_so_staff_actions_never_overbook(client, db_session, world, action):
    _window(client)
    good, failing = _student_token(client, world["good"]), _student_token(client, world["failing"])
    m01 = world["groups"]["M-01"]  # capacity 1
    request_id = client.post(f"{PORTAL}/reenrollment/request", headers=_as(good),
                             json={"main_group_id": m01.id, "items": []}).json()["id"]
    pay(client, request_id)
    client.post(f"{ADMIN}/requests/{request_id}/observe", json={"reason": "pago_pendiente", "message": "Falta pago en caja"})

    second = client.post(f"{PORTAL}/reenrollment/request", headers=_as(failing),
                         json={"main_group_id": m01.id, "items": []})
    response = client.post(f"{ADMIN}/requests/{request_id}/{action}")

    assert (second.status_code, second.json()["detail"]) == (409, "El grupo M-01 ya no tiene cupos")
    assert response.status_code == 200, response.text
    assert reenrollment._taken(db_session, [m01.id])[m01.id] == 1


def test_a_student_takes_one_place_per_group_even_with_a_retake_there(client, db_session):
    # Semester 2 is primary (2 subjects vs 1), so semester 3 is next and its failed FUN 0300 is a retake.
    student = _load(db_session, "SAME-GROUP", [
        ("Anatomía Humana II MRF-0200", "Aprobado", 70, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
        ("Farmacología I FUN-0300", "Reprobado", 30, I_2026),
    ])
    group = _group(db_session, 3, "M-01", capacity=1)
    _ready(db_session, group)
    _window(client)
    token = _student_token(client, student)

    response = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token), json={"main_group_id": group.id})
    assert response.status_code == 200, response.text
    _assign(client, response.json()["id"], "FUN 0300", group)

    assert reenrollment._taken(db_session, [group.id]) == {group.id: 1}


def test_four_recursado_subjects_are_charged_for_three(client, db_session):
    student = _load(db_session, "FAIL-4", [(name, "Reprobado", 30, I_2026) for name in (
        "Inglés Técnico I LIN-0130", "Anatomía Humana I MRF-0100", "Embriología Humana I MRF-0110",
        "Caso Básico Clínico I CBC-0100")] + [(name, "Aprobado", 75, I_2026) for name in (
        "Anatomía Humana II MRF-0200", "Bioquímica II FUN-0200", "Embriología Humana II MRF-0210")])
    main, retakes = _group(db_session, 2, "N-01"), _group(db_session, 1, "M-01")
    _ready(db_session, main, retakes)
    _window(client)
    token = _student_token(client, student)

    response = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token), json={"main_group_id": main.id})

    assert response.json()["snapshot"]["recursado_fee"] == {
        "per_subject": 1200, "subjects": 4, "charged_subjects": 3, "total": 3600,
    }


def test_the_inbox_group_filter_includes_retake_groups(client, world):
    _window(client)
    token = _student_token(client, world["failing"])
    sent = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token), json={
        "main_group_id": world["groups"]["N-01"].id,
    })
    _assign(client, sent.json()["id"], "LIN 0130", world["groups"]["S1-M-01"])

    by_retake_group = client.get(f"{ADMIN}/requests", params={"group_id": world["groups"]["S1-M-01"].id}).json()
    assert [row["document_number"] for row in by_retake_group["items"]] == ["FAIL-API"]
