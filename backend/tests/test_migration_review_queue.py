"""Staff review queue of the migration documents students upload: counters, filters, order, context (qa-feedback-dec14 S9)."""
from __future__ import annotations

from datetime import date, datetime, timedelta

import pytest

from app.models.academic_management import AcademicProgram
from app.models.academic_records import CurriculumPlan, Student
from app.models.migration_documents import StudentMigrationSubmission
from app.models.student_portal import ReenrollmentRequest
from app.models.user import User
from app.services import reenrollment
from tests.payments_support import row, upload
from tests.test_migration_documents import _foreign
from tests.test_reenrollment_api import _group, _ready, _window
from tests.test_student_accounts import _as

QUEUE = "/api/admin/migration-documents/review-queue"
SUBMISSIONS = "/api/admin/migration-documents/submissions"
TODAY = date(2026, 12, 10)
BASE = datetime(2026, 12, 1, 8, 0, 0)
COUNT_KEYS = ["en_revision", "rechazado", "aprobado", "por_vencer", "vencido", "con_ticket"]
ITEM_KEYS = {
    "id", "status", "effective_status", "alternative", "alternative_label", "original_name", "content_type",
    "size_bytes", "rejection_reason", "expires_on", "created_at", "reviewed_at", "reviewed_by_name",
    "waiting_since", "student", "reenrollment", "payment", "previous_submissions",
    "issued_on", "decision_source", "ticket", "verification",
    "document_kind", "sides", "has_back", "back_original_name", "back_content_type", "back_size_bytes",
}


@pytest.fixture(autouse=True)
def frozen_today(monkeypatch):
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: TODAY)


def _student(db_session, document, first="Ana", last="Rojas", foreign=True):
    student = Student(document_number=document, document_type="CI", first_names=first, last_names=last,
                      is_foreign=foreign, nationality="Peruana")
    db_session.add(student)
    db_session.flush()
    return student


def _submission(db_session, student, status="en_revision", minutes=0, expires_on=None, reviewed_minutes=None,
                reason=None, reviewer=None):
    item = StudentMigrationSubmission(
        student_id=student.id, alternative="visto_fronterizo", file_path=f"x/{student.id}-{minutes}.png",
        original_name=f"doc-{student.document_number}.png", content_type="image/png", size_bytes=12, status=status,
        created_at=BASE + timedelta(minutes=minutes), expires_on=expires_on, rejection_reason=reason,
        reviewed_by=reviewer.id if reviewer else None,
        reviewed_at=BASE + timedelta(minutes=reviewed_minutes) if reviewed_minutes is not None else None)
    db_session.add(item)
    db_session.flush()
    return item


def _ids(response):
    assert response.status_code == 200, response.text
    return [item["id"] for item in response.json()["items"]]


def _get(client, **params):
    return client.get(QUEUE, params=params)


@pytest.fixture
def board(db_session):
    """One document per state, with the boundary dates of «por vencer» and «vencido» around TODAY (2026-12-10)."""
    docs = {}
    specs = [
        ("review_old", "en_revision", 0, None), ("review_new", "en_revision", 30, None),
        ("rej_old", "rechazado", 1, None), ("rej_new", "rechazado", 2, None),
        ("ok_forever", "aprobado", 3, None), ("ok_far", "aprobado", 4, TODAY + timedelta(days=31)),
        ("soon_edge", "aprobado", 5, TODAY + timedelta(days=30)), ("soon_today", "aprobado", 6, TODAY),
        ("soon_mid", "aprobado", 7, TODAY + timedelta(days=10)),
        ("late_edge", "aprobado", 8, TODAY - timedelta(days=1)), ("late_old", "aprobado", 9, TODAY - timedelta(days=90)),
    ]
    for index, (name, status, reviewed, expires_on) in enumerate(specs):
        student = _student(db_session, f"Q-{index:03d}", first=name.replace("_", " ").title(), last="Prueba")
        reviewed_at = None if status == "en_revision" else reviewed
        docs[name] = _submission(db_session, student, status, minutes=index, expires_on=expires_on,
                                 reviewed_minutes=reviewed_at, reason="Foto borrosa" if status == "rechazado" else None)
    return docs


# ── Counters and filters ─────────────────────────────────────────────────────

def test_counts_split_the_approved_documents_by_expiry(client, board):
    body = _get(client).json()

    assert body["counts"] == {"en_revision": 2, "rechazado": 2, "aprobado": 2, "por_vencer": 3, "vencido": 2, "con_ticket": 0}
    assert list(body["counts"]) == COUNT_KEYS


def test_the_default_is_the_documents_in_review_oldest_first_with_25_per_page(client, board):
    response = _get(client)

    body = response.json()
    assert (response.status_code, body["page"], body["page_size"], body["total"]) == (200, 1, 25, 2)
    assert [i["id"] for i in body["items"]] == [board["review_old"].id, board["review_new"].id]
    assert all(i["effective_status"] == "en_revision" for i in body["items"])
    assert set(body["items"][0]) == ITEM_KEYS


def test_each_status_filter_lists_its_documents_in_its_order(client, board):
    ids = {name: item.id for name, item in board.items()}
    expected = {
        "en_revision": ["review_old", "review_new"],
        "rechazado": ["rej_new", "rej_old"],  # newest reviewed first
        "aprobado": ["ok_far", "ok_forever"],  # vigentes: no expiry, or expiring beyond 30 days; newest reviewed first
        "por_vencer": ["soon_today", "soon_mid", "soon_edge"],  # today and +30 days both count; soonest first
        "vencido": ["late_edge", "late_old"],  # most recently expired first
    }
    for status, names in expected.items():
        response = _get(client, status=status)
        assert _ids(response) == [ids[n] for n in names], status
        assert response.json()["total"] == len(names)
        assert {i["effective_status"] for i in response.json()["items"]} == {status}


def test_an_approved_document_is_por_vencer_up_to_30_days_and_vencido_after_its_date(client, board):
    items = {i["id"]: i for status in ("aprobado", "por_vencer", "vencido") for i in _get(client, status=status).json()["items"]}

    assert items[board["ok_far"].id]["effective_status"] == "aprobado"   # +31 days
    assert items[board["soon_edge"].id]["effective_status"] == "por_vencer"  # +30 days
    assert items[board["soon_today"].id]["effective_status"] == "por_vencer"  # expires today: still valid
    assert items[board["late_edge"].id]["effective_status"] == "vencido"  # yesterday
    assert items[board["late_edge"].id]["status"] == "aprobado"  # the stored status does not change


def test_an_unknown_status_is_refused(client, board):
    response = _get(client, status="otro")

    assert (response.status_code, response.json()["detail"]) == (422, "Estado desconocido")


def test_the_counters_do_not_depend_on_the_filter_nor_the_search(client, board):
    plain = _get(client).json()["counts"]

    assert _get(client, status="vencido").json()["counts"] == plain
    assert _get(client, search="review old").json()["counts"] == plain


# ── Search ───────────────────────────────────────────────────────────────────

def test_search_matches_the_student_name_or_document(client, db_session):
    ana = _submission(db_session, _student(db_session, "S-100", "Ana María", "Rojas Quispe"))
    luis = _submission(db_session, _student(db_session, "S-200", "Luis", "Pérez"), minutes=1)

    assert _ids(_get(client, search="rojas")) == [ana.id]  # case-insensitive, last name
    assert _ids(_get(client, search="  ANA ")) == [ana.id]  # trimmed
    assert _ids(_get(client, search="ana quispe")) == [ana.id]  # every word, any field
    assert _ids(_get(client, search="S-200")) == [luis.id]  # document
    assert _ids(_get(client, search="s-")) == [ana.id, luis.id]
    assert _ids(_get(client, search="nadie")) == []
    assert _ids(_get(client, search="   ")) == [ana.id, luis.id]  # blank search is no search


def test_search_does_not_treat_percent_or_underscore_as_wildcards(client, db_session):
    _submission(db_session, _student(db_session, "S-300", "Ana", "Rojas"))

    assert _ids(_get(client, search="%")) == []
    assert _ids(_get(client, search="S_300")) == []


def test_search_applies_to_the_status_filter_and_the_total(client, board):
    response = _get(client, status="vencido", search="late old")

    assert _ids(response) == [board["late_old"].id]
    assert response.json()["total"] == 1
    assert _ids(_get(client, status="vencido", search="review")) == []


# ── Pagination ───────────────────────────────────────────────────────────────

def test_pagination_pages_the_filtered_list_and_keeps_the_total(client, db_session):
    items = [_submission(db_session, _student(db_session, f"P-{n:03d}"), minutes=n) for n in range(5)]

    first = _get(client, page_size=2, page=1).json()
    second = _get(client, page_size=2, page=2).json()
    last = _get(client, page_size=2, page=3).json()
    beyond = _get(client, page_size=2, page=4).json()

    assert [i["id"] for i in first["items"]] == [items[0].id, items[1].id]
    assert [i["id"] for i in second["items"]] == [items[2].id, items[3].id]
    assert [i["id"] for i in last["items"]] == [items[4].id]
    assert beyond["items"] == []
    for body, page in ((first, 1), (second, 2), (last, 3), (beyond, 4)):
        assert (body["total"], body["page"], body["page_size"]) == (5, page, 2)
        assert body["counts"]["en_revision"] == 5


def test_the_page_size_goes_up_to_100_and_no_further(client, db_session):
    _submission(db_session, _student(db_session, "C-1"))

    assert _get(client, page_size=100).status_code == 200
    assert _get(client, page_size=100).json()["page_size"] == 100
    for params in ({"page_size": 101}, {"page_size": 0}, {"page": 0}, {"page": "x"}):
        assert _get(client, **params).status_code == 422, params


# ── Student context ──────────────────────────────────────────────────────────

def test_each_item_carries_the_student_and_the_review_data(client, db_session):
    student = _foreign(db_session, "CTX-1")
    student.first_names, student.last_names, student.nationality = "Carla", "Mendoza", "Brasileña"
    student.program_id = db_session.query(CurriculumPlan).one().program_id
    reviewer = db_session.query(User).filter_by(ci="TEST_ADMIN_9999").one()
    item = _submission(db_session, student, "rechazado", minutes=5, reviewed_minutes=90, reason="Foto borrosa",
                       reviewer=reviewer)

    body = _get(client, status="rechazado").json()["items"][0]

    assert body["id"] == item.id
    assert (body["status"], body["effective_status"], body["alternative"]) == ("rechazado", "rechazado", "visto_fronterizo")
    assert body["alternative_label"] == "Tarjeta vecinal fronteriza (visto fronterizo)"
    assert (body["original_name"], body["content_type"], body["size_bytes"]) == ("doc-CTX-1.png", "image/png", 12)
    assert (body["rejection_reason"], body["expires_on"]) == ("Foto borrosa", None)
    assert (body["created_at"], body["waiting_since"]) == ("2026-12-01T08:05:00",) * 2
    assert (body["reviewed_at"], body["reviewed_by_name"]) == ("2026-12-01T09:30:00", "Test Admin")
    assert body["student"]["id"] == student.id
    assert (body["student"]["full_name"], body["student"]["document_number"], body["student"]["nationality"]) == (
        "Carla Mendoza", "CTX-1", "Brasileña")
    assert body["student"]["career"] == db_session.get(AcademicProgram, student.program_id).name
    assert body["student"]["semester"] == 2  # no request: the semester studied last (Anatomía Humana II)


def test_a_document_in_review_has_no_reviewer_and_waits_since_it_was_uploaded(client, db_session):
    item = _submission(db_session, _student(db_session, "W-1"), minutes=45)

    body = _get(client).json()["items"][0]

    assert (body["id"], body["waiting_since"], body["reviewed_at"], body["reviewed_by_name"]) == (
        item.id, "2026-12-01T08:45:00", None, None)
    assert body["student"]["career"] is None and body["student"]["semester"] is None


def _open_window(client, db_session, code="M-01", semester=3):
    """An open window with one ready group; the curriculum plan comes with the imported history of a foreign student."""
    if db_session.query(CurriculumPlan).first() is None:
        _foreign(db_session, "PLAN-SEED")
    group = _group(db_session, semester, code)
    _ready(db_session, group)
    return group, _window(client)


def _open_window_with_request(client, db_session, student, status="pendiente", target_semester=3):
    group, window = _open_window(client, db_session, "M-01", target_semester)
    request = ReenrollmentRequest(student_id=student.id, window_id=window["id"], target_semester=target_semester,
                                  main_group_id=group.id, status=status, snapshot={}, submitted_at=BASE)
    db_session.add(request)
    db_session.flush()
    return request


def test_the_semester_is_the_target_of_the_request_in_the_current_window(client, db_session):
    student = _foreign(db_session, "REQ-1")
    _submission(db_session, student)
    _open_window_with_request(client, db_session, student, target_semester=3)

    body = _get(client).json()["items"][0]

    assert body["student"]["semester"] == 3
    assert body["reenrollment"] == {"request_status": "pendiente", "blocked_by_migration": True}


@pytest.mark.parametrize("status,blocked", [("pendiente", True), ("observada", True), ("realizada", False), ("anulada", False)])
def test_blocked_by_migration_follows_the_request_status(client, db_session, status, blocked):
    student = _foreign(db_session, "REQ-2")
    _submission(db_session, student)
    _open_window_with_request(client, db_session, student, status=status)

    reenrollment_context = _get(client).json()["items"][0]["reenrollment"]

    assert reenrollment_context == {"request_status": status, "blocked_by_migration": blocked}


def test_without_a_request_the_student_is_blocked_only_while_a_window_exists_and_the_document_is_not_approved(client, db_session):
    student = _foreign(db_session, "REQ-3")
    _submission(db_session, student, "rechazado", reviewed_minutes=5, reason="Foto borrosa")
    assert _get(client, status="rechazado").json()["items"][0]["reenrollment"] == {
        "request_status": None, "blocked_by_migration": False}  # no window: nothing to block

    _open_window(client, db_session, "M-02")

    assert _get(client, status="rechazado").json()["items"][0]["reenrollment"] == {
        "request_status": None, "blocked_by_migration": True}


def test_an_approved_valid_document_does_not_block_the_re_enrollment(client, db_session):
    student = _foreign(db_session, "REQ-4")
    _submission(db_session, student, "aprobado", reviewed_minutes=5)
    _open_window(client, db_session, "M-03")

    assert _get(client, status="aprobado").json()["items"][0]["reenrollment"]["blocked_by_migration"] is False


def test_a_student_who_is_not_foreign_is_never_blocked(client, db_session):
    student = _student(db_session, "NAT-9", foreign=False)
    _submission(db_session, student)
    _open_window(client, db_session, "M-04")

    assert _get(client).json()["items"][0]["reenrollment"]["blocked_by_migration"] is False


def test_the_payment_status_of_the_current_window_is_reported(client, db_session):
    paid = _student(db_session, "PAY-1", "Pagado", "Al Dia")
    owing = _student(db_session, "PAY-2", "Debe", "Cuota")
    unknown = _student(db_session, "PAY-3", "Sin", "Control")
    for index, student in enumerate((paid, owing, unknown)):
        _submission(db_session, student, minutes=index)
    _open_window(client, db_session, "M-05")
    assert upload(client, _xlsx([row(document="PAY-1"), row(document="PAY-2", estado="PENDIENTE", code="C-2")])).status_code == 200

    items = {i["student"]["document_number"]: i for i in _get(client).json()["items"]}

    assert items["PAY-1"]["payment"] == {"status": "al_dia"}
    assert items["PAY-2"]["payment"] == {"status": "no_al_dia"}
    assert items["PAY-3"]["payment"] == {"status": "no_al_dia"}  # imported, but with no cuotas for the period


def test_the_payment_is_sin_configurar_before_the_payment_report_is_loaded(client, db_session):
    _submission(db_session, _student(db_session, "PAY-4"))

    assert _get(client).json()["items"][0]["payment"] == {"status": "sin_configurar"}
    _open_window(client, db_session, "M-06")
    assert _get(client).json()["items"][0]["payment"] == {"status": "sin_configurar"}


def test_previous_submissions_are_the_earlier_uploads_of_the_same_student_newest_first(client, db_session):
    student = _student(db_session, "HIS-1")
    other = _student(db_session, "HIS-2")
    first = _submission(db_session, student, "rechazado", minutes=0, reviewed_minutes=1, reason="Imagen borrosa")
    second = _submission(db_session, student, "aprobado", minutes=10, reviewed_minutes=11, expires_on=TODAY - timedelta(days=1))
    current = _submission(db_session, student, "en_revision", minutes=20)
    _submission(db_session, other, "rechazado", minutes=5, reviewed_minutes=6, reason="Ajeno ajeno")

    queued = _get(client).json()["items"]
    vencidos = _get(client, status="vencido").json()["items"]
    rejected = _get(client, status="rechazado").json()["items"]
    by_student = {i["student"]["document_number"]: i for i in rejected}

    assert [i["id"] for i in queued] == [current.id]
    assert queued[0]["previous_submissions"] == [
        {"id": second.id, "status": "aprobado", "created_at": "2026-12-01T08:10:00", "rejection_reason": None},
        {"id": first.id, "status": "rechazado", "created_at": "2026-12-01T08:00:00", "rejection_reason": "Imagen borrosa"},
    ]
    assert vencidos[0]["previous_submissions"] == [
        {"id": first.id, "status": "rechazado", "created_at": "2026-12-01T08:00:00", "rejection_reason": "Imagen borrosa"}]
    assert by_student["HIS-1"]["previous_submissions"] == []
    assert by_student["HIS-2"]["previous_submissions"] == []


def test_the_queue_reads_with_a_bounded_number_of_queries(client, db_session):
    from sqlalchemy import event

    def run():
        statements = []
        engine = db_session.get_bind()

        def count(_conn, _cursor, statement, *_args):
            statements.append(statement)

        event.listen(engine, "before_cursor_execute", count)
        try:
            assert _get(client, page_size=100).status_code == 200
        finally:
            event.remove(engine, "before_cursor_execute", count)
        return len(statements)

    for n in range(2):
        _submission(db_session, _student(db_session, f"Q1-{n}"), minutes=n)
    small = run()
    for n in range(2, 12):
        _submission(db_session, _student(db_session, f"Q1-{n}"), minutes=n)

    assert run() == small


def test_reading_the_queue_changes_nothing(client, db_session, board):
    before = [(i.id, i.status, i.expires_on, i.reviewed_at) for i in db_session.query(StudentMigrationSubmission).order_by(
        StudentMigrationSubmission.id)]

    for status in COUNT_KEYS:
        assert _get(client, status=status).status_code == 200

    db_session.expire_all()
    assert before == [(i.id, i.status, i.expires_on, i.reviewed_at) for i in db_session.query(
        StudentMigrationSubmission).order_by(StudentMigrationSubmission.id)]


def test_the_existing_submissions_list_is_unchanged(client, board):
    rows = client.get(SUBMISSIONS).json()

    assert len(rows) == 11
    assert {"student_name", "student_document_number", "status", "alternative_label"} <= set(rows[0])
    assert "effective_status" not in rows[0]
    assert [r["status"] for r in rows[:2]] == ["en_revision", "en_revision"]


# ── Access ───────────────────────────────────────────────────────────────────

def test_the_queue_is_admin_only(client, db_session):
    from app.services.auth_service import auth_service
    from tests.test_reenrollment_api import _student_token

    token = _student_token(client, _foreign(db_session, "ACC-1"))
    authorization = client.headers.pop("Authorization")
    try:
        assert client.get(QUEUE).status_code == 401
        assert client.get(QUEUE, headers=_as(token)).status_code == 401
        docente = User(ci="MRQ-DOCENTE", full_name="Docente", role="docente", is_active=True,
                       password_hash=auth_service.hash_password("testpass123"))
        db_session.add(docente)
        db_session.flush()
        client.headers["Authorization"] = "Bearer " + auth_service.create_access_token(
            {"sub": str(docente.id), "role": "docente"})
        assert client.get(QUEUE).status_code == 403
    finally:
        client.headers["Authorization"] = authorization


def _xlsx(rows):
    from tests.payments_support import xlsx

    return xlsx(rows)
