"""The identity document of every student: nationals upload the cédula, foreigners the migratory one (enrollment-order S1)."""
from __future__ import annotations

from datetime import datetime, timedelta
from pathlib import Path

import pytest
import sqlalchemy as sa
from sqlalchemy.exc import IntegrityError

from app.models.activity_log import ActivityLog
from app.models.migration_documents import (
    StudentMigrationSubmission, StudentMigrationTicket, StudentMigrationVerification,
)
from app.models.push_notifications import StudentNotification
from app.services import migration_documents, migration_verifications, student_documents
from app.services.migration_rules import ExtractedDocument
from tests.test_migration_documents import ADMIN as DOCS, _foreign, _record, _type
from tests.test_reenrollment_api import _student_token
from tests.test_student_accounts import _as
from tests.test_student_migration_submissions import (  # noqa: F401 - fixtures
    JPG, PDF, PNG, PORTAL, TODAY, _approve, isolated,
)

CEDULA = "cedula_identidad"
CONSENT = "cedula-2026-12"
QUEUE = f"{DOCS}/review-queue"
PT = {"Accept-Language": "pt-BR"}
BASE = datetime(2026, 12, 1, 8, 0)


def _student(db_session, document, foreign):
    student = _foreign(db_session, document)
    student.is_foreign = foreign
    db_session.flush()
    return student


@pytest.fixture
def national(client, db_session):
    student = _student(db_session, "NAT-1", False)
    return student, _student_token(client, student, document=False)


@pytest.fixture
def foreign(client, db_session):
    student = _foreign(db_session)
    return student, _student_token(client, student, document=False)


def _send(client, token, front=PNG, back=JPG, alternative=CEDULA, consent=CONSENT, headers=None):
    files = [("file", ("anverso.png", front, "image/png"))]
    if back is not None:
        files.append(("file_back", ("reverso.jpg", back, "image/jpeg")))
    return client.post(PORTAL, headers={**_as(token), **(headers or {})},
                       data={"alternative": alternative, "consent_version": consent}, files=files)


def _cedula(client, token, **kwargs):
    response = _send(client, token, **kwargs)
    assert response.status_code == 201, response.text
    return response.json()


def _stored(tmp_path):
    return sorted(path.name for path in (tmp_path / "uploads").rglob("*") if path.is_file())


def _count(db_session):
    return db_session.query(StudentMigrationSubmission).count()


def _add(db_session, student, status="en_revision", expires_on=None, alternative=CEDULA, minutes=0):
    back = {} if alternative != CEDULA else {
        "back_file_path": "x/back.jpg", "back_original_name": "back.jpg", "back_content_type": "image/jpeg",
        "back_size_bytes": 2}
    item = StudentMigrationSubmission(
        student_id=student.id, alternative=alternative, file_path="x/x.png", original_name="x.png",
        content_type="image/png", size_bytes=1, status=status, expires_on=expires_on,
        created_at=BASE + timedelta(minutes=minutes), **back)
    db_session.add(item)
    db_session.flush()
    return item


# ── Upload ───────────────────────────────────────────────────────────────────

def test_a_national_uploads_both_sides_of_the_cedula(client, db_session, national, tmp_path):
    student, token = national

    body = _cedula(client, token, back=PDF)

    assert (body["status"], body["alternative"], body["alternative_label"], body["document_kind"]) == (
        "en_revision", CEDULA, "Cédula de identidad", "cedula")
    assert (body["content_type"], body["size_bytes"], body["has_back"]) == ("image/png", len(PNG), True)
    assert (body["back_content_type"], body["back_size_bytes"], body["back_original_name"]) == (
        "application/pdf", len(PDF), "reverso.jpg")
    row = db_session.get(StudentMigrationSubmission, body["id"])
    assert (row.student_id, row.consent_version) == (student.id, CONSENT)
    front, back = tmp_path / "uploads" / row.file_path, tmp_path / "uploads" / row.back_file_path
    assert (front.read_bytes(), back.read_bytes()) == (PNG, PDF)
    assert row.back_file_path.startswith(f"migration-submissions/{student.id}/") and row.back_file_path.endswith(".pdf")
    (log,) = db_session.query(ActivityLog).filter(ActivityLog.action == "student_upload_migration_document").all()
    assert log.description == "Subió su cédula de identidad"


@pytest.mark.parametrize("kind,kwargs,detail,translated", [
    ("national", {"back": None}, "Falta el reverso de tu cédula de identidad; sube el anverso y el reverso",
     "Falta o verso da sua cédula de identidade; envie a frente e o verso"),
    ("national", {"alternative": "visto_fronterizo", "back": None},
     "Solo los estudiantes extranjeros presentan documentos migratorios; sube tu cédula de identidad",
     "Somente estudantes estrangeiros apresentam documentos migratórios; envie sua cédula de identidade"),
    ("national", {"alternative": "documento_mercosur"},
     "Solo los estudiantes extranjeros presentan documentos migratorios; sube tu cédula de identidad",
     "Somente estudantes estrangeiros apresentam documentos migratórios; envie sua cédula de identidade"),
    ("national", {"alternative": "constancia_tramite", "back": None},
     "Solo los estudiantes extranjeros presentan documentos migratorios; sube tu cédula de identidad",
     "Somente estudantes estrangeiros apresentam documentos migratórios; envie sua cédula de identidade"),
    ("national", {"consent": "2026-12.2"},
     "Para enviar tu documento tienes que aceptar el uso de tus datos; recarga la página e inténtalo de nuevo",
     "Para enviar seu documento, você precisa aceitar o uso dos seus dados; recarregue a página e tente novamente"),
    ("foreign", {}, "La cédula de identidad es solo para estudiantes nacionales; sube tu documento migratorio",
     "A cédula de identidade é somente para estudantes nacionais; envie seu documento migratório"),
    ("foreign", {"alternative": "constancia_tramite", "consent": "2026-12.2"},
     "Este documento se sube en un solo archivo", "Este documento é enviado em um único arquivo"),
    ("foreign", {"alternative": "visto_fronterizo", "back": None, "consent": CONSENT},
     "Para enviar tu documento tienes que aceptar el uso de tus datos; recarga la página e inténtalo de nuevo",
     "Para enviar seu documento, você precisa aceitar o uso dos seus dados; recarregue a página e tente novamente"),
])
def test_a_wrong_kind_of_document_stores_nothing(client, db_session, request, tmp_path, kind, kwargs, detail,
                                                 translated):
    _student_, token = request.getfixturevalue(kind)

    for headers, expected in (({}, detail), (PT, translated)):
        response = _send(client, token, headers=headers, **kwargs)
        assert (response.status_code, response.json()["detail"]) == (422, expected)

    assert _count(db_session) == 0 and _stored(tmp_path) == []


@pytest.mark.parametrize("side,content,reason,translated", [
    ("front", b"MZ not an image", "El archivo debe ser un PDF o una foto JPG, PNG o WebP válida",
     "O arquivo deve ser um PDF ou uma foto JPG, PNG ou WebP válida"),
    ("back", b"MZ not an image", "El archivo debe ser un PDF o una foto JPG, PNG o WebP válida",
     "O arquivo deve ser um PDF ou uma foto JPG, PNG ou WebP válida"),
    ("back", b"", "El archivo está vacío", "O arquivo está vazio"),
    ("back", PDF + b"0" * (10 * 1024 * 1024), "El archivo supera el tamaño máximo de 10 MB",
     "O arquivo excede o tamanho máximo de 10 MB"),
], ids=["bad-front", "bad-back", "empty-back", "large-back"])
def test_an_invalid_side_is_named_and_neither_file_is_stored(client, db_session, national, tmp_path, side, content,
                                                             reason, translated):
    _student_, token = national
    spanish, portuguese = {"front": ("Anverso", "Frente"), "back": ("Reverso", "Verso")}[side]

    for headers, expected in (({}, f"{spanish}: {reason}"), (PT, f"{portuguese}: {translated}")):
        response = _send(client, token, headers=headers, **{side: content})
        assert (response.status_code, response.json()["detail"]) == (422, expected)

    assert _count(db_session) == 0 and _stored(tmp_path) == []


def test_a_failed_write_of_the_back_leaves_no_file(client, db_session, national, tmp_path, monkeypatch):
    _student_, token = national
    original, written = Path.write_bytes, []

    def write(path, data):
        written.append(path)
        if len(written) == 2:
            original(path, data[:2])
            raise OSError("disk full")
        return original(path, data)

    monkeypatch.setattr(Path, "write_bytes", write)

    with pytest.raises(OSError):
        _send(client, token)

    assert len(written) == 2 and _count(db_session) == 0 and _stored(tmp_path) == []


def test_a_concurrent_upload_keeps_only_the_files_of_the_first(client, db_session, national, tmp_path, monkeypatch):
    from app.services import migration_submissions

    _student_, token = national
    _cedula(client, token)
    before = _stored(tmp_path)
    monkeypatch.setattr(migration_submissions, "_in_review", lambda *_args: False)

    response = _send(client, token)

    assert (response.status_code, response.json()["detail"]) == (409, "Ya tienes un documento en revisión")
    assert _stored(tmp_path) == before and len(before) == 2


def test_a_commit_that_fails_leaves_no_file(client, db_session, national, tmp_path, monkeypatch):
    _student_, token = national

    def fail():
        raise RuntimeError("commit failed")

    monkeypatch.setattr(db_session, "commit", fail)

    with pytest.raises(RuntimeError, match="commit failed"):
        _send(client, token)

    assert _stored(tmp_path) == []


def test_the_cedula_counts_as_one_upload_of_the_daily_limit(client, db_session, national, tmp_path):
    _student_, token = national
    assert client.put(f"{DOCS}/settings", json={"proof_validity_days": 90, "daily_upload_limit": 2}).status_code == 200
    for _ in range(2):
        item = _cedula(client, token)
        assert client.post(f"{DOCS}/submissions/{item['id']}/reject", json={"reason": "Foto borrosa"}).status_code == 200

    response = _send(client, token)

    assert response.status_code == 429
    assert _count(db_session) == 2 and len(_stored(tmp_path)) == 4


@pytest.mark.parametrize("alternative,back", [
    (CEDULA, None), ("constancia_tramite", "x/back.jpg"),
])
def test_the_database_keeps_the_back_file_only_on_two_sided_documents(db_session, alternative, back):
    student = _student(db_session, "DB-1", alternative != CEDULA)
    values = {} if back is None else {"back_file_path": back, "back_original_name": "b.jpg",
                                      "back_content_type": "image/jpeg", "back_size_bytes": 1}
    db_session.add(StudentMigrationSubmission(
        student_id=student.id, alternative=alternative, file_path="x/x.png", original_name="x.png",
        content_type="image/png", size_bytes=1, **values))

    with pytest.raises(IntegrityError, match="ck_student_migration_submission_back_file"):
        db_session.flush()
    db_session.rollback()


# ── Files ────────────────────────────────────────────────────────────────────

def test_both_sides_are_served_to_their_owner_and_to_staff(client, db_session, national):
    _student_, token = national
    submission_id = _cedula(client, token)["id"]
    other = _student_token(client, _student(db_session, "NAT-2", False), document=False)
    own = f"{PORTAL}/{submission_id}/file"
    staff = f"{DOCS}/submissions/{submission_id}/file"

    for url, headers in ((own, _as(token)), (staff, {})):
        front = client.get(url, headers=headers)
        back = client.get(url, params={"side": "back"}, headers=headers)
        assert (front.status_code, front.content, front.headers["content-type"]) == (200, PNG, "image/png")
        assert (back.status_code, back.content, back.headers["content-type"]) == (200, JPG, "image/jpeg")
        assert front.headers["content-disposition"] == f'inline; filename="cedula-identidad-{submission_id}-anverso.png"'
        assert back.headers["content-disposition"] == f'inline; filename="cedula-identidad-{submission_id}-reverso.jpg"'
        assert back.headers["x-content-type-options"] == "nosniff"
        assert client.get(url, params={"side": "otro"}, headers=headers).status_code == 422
    for side in ("front", "back"):
        assert client.get(own, params={"side": side}, headers=_as(other)).status_code == 404


def test_a_one_file_document_has_no_back(client, foreign):
    _student_, token = foreign
    item = _cedula(client, token, alternative="constancia_tramite", consent="2026-12.2", back=None)

    assert (item["has_back"], item["document_kind"], item["back_content_type"]) == (False, "migratorio", None)
    for url, headers in ((f"{PORTAL}/{item['id']}/file", _as(token)), (f"{DOCS}/submissions/{item['id']}/file", {})):
        response = client.get(url, params={"side": "back"}, headers=headers)
        assert (response.status_code, response.json()["detail"]) == (404, "Documento no encontrado")


# ── Student listing ──────────────────────────────────────────────────────────

def test_the_listing_offers_each_student_only_their_document(client, national, foreign):
    _national, token = national
    body = client.get(PORTAL, headers=_as(token)).json()
    assert [(a["value"], a["label"]) for a in body["alternatives"]] == [(CEDULA, "Cédula de identidad")]
    assert (body["document_kind"], body["consent_version"], body["document_status"]) == (
        "cedula", CONSENT, {"status": "sin_documento", "expires_on": None})

    _foreigner, other = foreign
    body = client.get(PORTAL, headers=_as(other)).json()
    assert [a["value"] for a in body["alternatives"]] == [
        "visto_fronterizo", "documento_mercosur", "constancia_tramite"]
    assert (body["document_kind"], body["consent_version"]) == ("migratorio", "2026-12.2")

    _cedula(client, token)
    listing = client.get(PORTAL, headers={**_as(token), **PT}).json()
    assert listing["document_status"] == {"status": "en_revision", "expires_on": None}
    assert listing["items"][0]["alternative_label"] == "Cédula de identidade"


# ── One status for any student ───────────────────────────────────────────────

YESTERDAY, TOMORROW = TODAY - timedelta(days=1), TODAY + timedelta(days=1)


@pytest.mark.parametrize("uploads,status,expires_on", [
    ([], "sin_documento", None),
    ([("en_revision", None)], "en_revision", None),
    ([("aprobado", None)], "aprobado", None),
    ([("aprobado", TODAY)], "aprobado", TODAY),
    ([("aprobado", YESTERDAY)], "vencido", YESTERDAY),
    ([("rechazado", None)], "rechazado", None),
    # Newest first: a valid approval wins over a newer upload, otherwise what is in review, otherwise the newest.
    ([("en_revision", None), ("aprobado", TOMORROW)], "aprobado", TOMORROW),
    ([("rechazado", None), ("aprobado", None), ("aprobado", TOMORROW)], "aprobado", None),
    ([("en_revision", None), ("aprobado", YESTERDAY)], "en_revision", None),
    ([("rechazado", None), ("aprobado", YESTERDAY)], "rechazado", None),
    ([("aprobado", YESTERDAY), ("rechazado", None)], "vencido", YESTERDAY),
])
@pytest.mark.parametrize("kind", ["national", "foreign"])
def test_the_status_follows_the_uploads_of_the_student(db_session, kind, uploads, status, expires_on):
    student = _student(db_session, "ST-1", kind == "foreign")
    alternative = "visto_fronterizo" if kind == "foreign" else CEDULA
    for index, (state, expiry) in enumerate(uploads):
        _add(db_session, student, state, expiry, alternative, minutes=-index)

    result = student_documents.status(db_session, student, TODAY)

    assert (result.status, result.expires_on) == (status, expires_on)


def test_the_documents_staff_recorded_still_approve_a_foreign_student(client, db_session):
    student = _foreign(db_session)
    visa, passport = _type(client, "Visa", True), _type(client, "Pasaporte")

    def status(today=TODAY):
        result = student_documents.status(db_session, student, today)
        return result.status, result.expires_on

    assert status() == ("sin_documento", None)
    assert _record(client, student, visa["id"], TODAY.isoformat()).status_code == 200
    assert status() == ("sin_documento", None)  # the passport is still missing
    assert _record(client, student, passport["id"]).status_code == 200
    assert status() == ("aprobado", TODAY)
    assert status(TOMORROW) == ("vencido", TODAY)
    _add(db_session, student, "en_revision", alternative="visto_fronterizo")
    assert status() == ("aprobado", TODAY)
    assert status(TOMORROW) == ("en_revision", None)


def test_a_document_of_the_other_kind_never_counts(db_session):
    now_national, now_foreign = _student(db_session, "K-1", False), _student(db_session, "K-2", True)
    _add(db_session, now_national, "aprobado", alternative="visto_fronterizo")
    _add(db_session, now_foreign, "aprobado")

    assert [student_documents.status(db_session, s, TODAY).status for s in (now_national, now_foreign)] == [
        "sin_documento", "sin_documento"]
    foreign_status = migration_documents.status(db_session, now_foreign, TODAY)
    assert (foreign_status["regularizado"], foreign_status["submissions"]) == (False, [])


def test_a_national_stays_regularizado_whatever_the_cedula_says(db_session):
    student = _student(db_session, "N-1", False)
    _add(db_session, student, "rechazado")

    result = migration_documents.status(db_session, student, TODAY)

    assert (result["applies"], result["regularizado"], result["submissions"]) == (False, True, [])


def test_many_students_are_read_with_a_fixed_number_of_queries(client, db_session):
    _type(client, "Pasaporte")

    def add(n):
        national, foreigner = _student(db_session, f"BN-{n}", False), _student(db_session, f"BF-{n}", True)
        _add(db_session, national, "aprobado")
        _add(db_session, foreigner, alternative="visto_fronterizo")
        return [national, foreigner]

    def run(students):
        for student in students:
            db_session.refresh(student)
        statements = []
        engine = db_session.get_bind()

        def count(_conn, _cursor, statement, *_args):
            statements.append(statement)

        sa.event.listen(engine, "before_cursor_execute", count)
        try:
            result = student_documents.statuses(db_session, students, TODAY)
        finally:
            sa.event.remove(engine, "before_cursor_execute", count)
        assert [result[s.id].status for s in students] == ["aprobado", "en_revision"] * (len(students) // 2)
        return len(statements)

    students = add(1)
    small = run(students)
    for n in range(2, 7):
        students += add(n)

    assert run(students) == small == 4
    assert student_documents.statuses(db_session, [], TODAY) == {}


# ── Decisions ────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("body,expiry", [({}, None), ({"expires_on": TODAY.isoformat()}, TODAY),
                                         ({"issued_on": "2020-01-01"}, None)])
def test_the_expiry_of_a_cedula_is_optional_and_never_computed(client, db_session, national, body, expiry):
    student, token = national
    submission_id = _cedula(client, token)["id"]

    response = _approve(client, submission_id, **body)

    assert response.status_code == 200, response.text
    assert response.json()["expires_on"] == (expiry.isoformat() if expiry else None)
    db_session.expire_all()
    result = student_documents.status(db_session, student, TODAY)
    assert (result.status, result.expires_on) == ("aprobado", expiry)
    (log,) = db_session.query(ActivityLog).filter(ActivityLog.action == "approve_migration_submission").all()
    assert log.description == "Aprobó la cédula de identidad del estudiante NAT-1"


def test_a_cedula_cannot_be_approved_already_expired(client, national):
    _student_, token = national
    submission_id = _cedula(client, token)["id"]

    assert _approve(client, submission_id, expires_on=YESTERDAY.isoformat()).status_code == 422


def test_the_notifications_of_a_cedula_name_it(client, db_session, national):
    _student_, token = national
    submission_id = _cedula(client, token)["id"]
    assert _approve(client, submission_id).status_code == 200
    assert client.post(f"{DOCS}/submissions/{submission_id}/reopen",
                       json={"reason": "Revisar de nuevo"}).status_code == 200
    assert client.post(f"{DOCS}/submissions/{submission_id}/reject",
                       json={"reason": "Foto borrosa"}).status_code == 200

    rows = db_session.query(StudentNotification).order_by(StudentNotification.id).all()
    assert [(n.title, n.message, n.notification_type) for n in rows] == [
        ("Tu cédula de identidad fue aprobada", "Registro aprobó tu cédula de identidad.",
         "migration_document_approved"),
        ("Tu cédula de identidad volvió a revisión",
         "Tu cédula de identidad está nuevamente en revisión. Te avisaremos cuando haya una respuesta.",
         "migration_document_reopened"),
        ("Tu cédula de identidad fue rechazada", "Registro rechazó tu cédula de identidad. Motivo: Foto borrosa",
         "migration_document_rejected"),
    ]
    portuguese = client.get("/api/student-portal/notifications", headers={**_as(token), **PT}).json()
    assert sorted((n["title"], n["message"]) for n in portuguese) == sorted([
        ("Sua cédula de identidade foi aprovada", "O Registro aprovou sua cédula de identidade."),
        ("Sua cédula de identidade voltou para análise",
         "Sua cédula de identidade está novamente em análise. Avisaremos quando houver uma resposta."),
        ("Sua cédula de identidade foi rejeitada",
         "O Registro rejeitou sua cédula de identidade. Motivo: Foto borrosa"),
    ])
    descriptions = [log.description for log in db_session.query(ActivityLog).filter(
        ActivityLog.action.in_(("reject_migration_submission", "reopen_migration_submission")))]
    assert sorted(descriptions) == ["Reabrió la cédula de identidad del estudiante NAT-1",
                                    "Rechazó la cédula de identidad del estudiante NAT-1"]


def test_the_cedula_is_never_verified_automatically(client, db_session, national):
    from fastapi import HTTPException

    student, token = national
    submission_id = _cedula(client, token)["id"]
    extracted = ExtractedDocument(document_type="otro", holder_name=student.full_name, legible=False, blurry=False,
                                  damaged=False)

    with pytest.raises(HTTPException) as refused:
        migration_verifications.record_result(db_session, submission_id, extracted, mode="activa", provider="fake",
                                              model="fake-1", today=TODAY)

    assert (refused.value.status_code, refused.value.detail) == (
        409, "La cédula de identidad no se verifica automáticamente; la revisa Registro")
    assert db_session.query(StudentMigrationVerification).count() == 0
    assert db_session.query(StudentMigrationTicket).count() == 0
    assert db_session.get(StudentMigrationSubmission, submission_id).status == "en_revision"


def test_a_reading_cannot_claim_a_cedula():
    with pytest.raises(ValueError):
        ExtractedDocument(document_type=CEDULA, legible=True, blurry=False, damaged=False)


# ── Review queue ─────────────────────────────────────────────────────────────

def test_the_queue_lists_cedulas_and_filters_by_kind(client, db_session):
    national, foreigner = _student(db_session, "QN-1", False), _student(db_session, "QF-1", True)
    approved = _student(db_session, "QN-2", False)
    cedula = _add(db_session, national)
    migratory = _add(db_session, foreigner, alternative="visto_fronterizo", minutes=1)
    _add(db_session, approved, "aprobado")

    def queue(**params):
        response = client.get(QUEUE, params=params)
        assert response.status_code == 200, response.text
        body = response.json()
        counts = body["counts"]
        return [item["id"] for item in body["items"]], (counts["en_revision"], counts["aprobado"]), body

    ids, counts, body = queue()
    assert (ids, counts) == ([cedula.id, migratory.id], (2, 1))
    first, second = body["items"]
    assert (first["alternative_label"], first["document_kind"], first["has_back"], first["back_content_type"]) == (
        "Cédula de identidad", "cedula", True, "image/jpeg")
    assert (second["document_kind"], second["has_back"]) == ("migratorio", False)
    assert first["reenrollment"]["blocked_by_migration"] is False
    assert queue(kind="all")[:2] == ([cedula.id, migratory.id], (2, 1))
    assert queue(kind="cedula")[:2] == ([cedula.id], (1, 1))
    assert queue(kind="migratorio")[:2] == ([migratory.id], (1, 0))
    unknown = client.get(QUEUE, params={"kind": "pasaporte"})
    assert (unknown.status_code, unknown.json()["detail"]) == (422, "Tipo de documento desconocido")


def test_the_queue_of_both_kinds_reads_a_constant_number_of_queries(client, db_session):
    def add(n):
        _add(db_session, _student(db_session, f"CN-{n}", False), minutes=n)
        _add(db_session, _student(db_session, f"CF-{n}", True), alternative="visto_fronterizo", minutes=n)

    def run():
        db_session.expire_all()
        statements = []
        engine = db_session.get_bind()

        def count(_conn, _cursor, statement, *_args):
            statements.append(statement)

        sa.event.listen(engine, "before_cursor_execute", count)
        try:
            assert client.get(QUEUE, params={"page_size": 100}).status_code == 200
        finally:
            sa.event.remove(engine, "before_cursor_execute", count)
        return len(statements)

    add(1)
    small = run()
    for n in range(2, 8):
        add(n)

    assert run() == small
