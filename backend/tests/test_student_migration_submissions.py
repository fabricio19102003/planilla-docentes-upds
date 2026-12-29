"""Foreign students upload a migration document; Registro approves or rejects it (reenrollment-student-gates S6)."""
from __future__ import annotations

from datetime import date, timedelta

import pytest

from app.config import settings
from app.models.activity_log import ActivityLog
from app.models.migration_documents import TWO_SIDED_ALTERNATIVES, StudentMigrationSubmission
from app.models.user import User
from app.services import migration_documents as service
from app.services import reenrollment
from tests.test_migration_documents import ADMIN as DOCS, _foreign, _record, _type
from tests.test_reenrollment_api import _student_token
from tests.test_student_accounts import _as

PORTAL = "/api/student-portal/migration-submissions"
TODAY = date(2026, 12, 10)
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
PDF = b"%PDF-1.4\n" + b"0" * 64
JPG = b"\xff\xd8\xff\xe0" + b"\x00" * 64
WEBP = b"RIFF\x10\x00\x00\x00WEBPVP8 " + b"\x00" * 16


@pytest.fixture(autouse=True)
def isolated(monkeypatch, tmp_path):
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: TODAY)
    monkeypatch.setattr(settings, "UPLOAD_DIR", str(tmp_path / "uploads"))


def _upload(client, token, content=PNG, name="visto.png", alternative="visto_fronterizo", content_type="image/png"):
    files = [("file", (name, content, content_type))]
    if alternative in TWO_SIDED_ALTERNATIVES:
        files.append(("file_back", ("reverso.png", PNG, "image/png")))
    return client.post(PORTAL, headers=_as(token), data={"alternative": alternative, "consent_version": "2026-12.2"},
                       files=files)


@pytest.fixture
def foreign(client, db_session):
    student = _foreign(db_session)
    return student, _student_token(client, student)


def _status(db_session, student):
    db_session.expire_all()
    return service.status(db_session, student, TODAY)


def _approve(client, submission_id, **body):
    return client.post(f"{DOCS}/submissions/{submission_id}/approve", json=body)


def test_upload_stores_the_file_and_waits_for_review(client, db_session, foreign, tmp_path):
    student, token = foreign

    response = _upload(client, token, PNG, "../../etc/pasaporte.png")

    assert response.status_code == 201, response.text
    body = response.json()
    assert (body["status"], body["alternative"], body["content_type"], body["size_bytes"]) == (
        "en_revision", "visto_fronterizo", "image/png", len(PNG))
    assert body["alternative_label"] == "Tarjeta vecinal fronteriza (visto fronterizo)"
    row = db_session.get(StudentMigrationSubmission, body["id"])
    assert row.student_id == student.id and row.original_name == "pasaporte.png"
    stored = tmp_path / "uploads" / row.file_path
    assert row.file_path.startswith(f"migration-submissions/{student.id}/") and row.file_path.endswith(".png")
    assert "pasaporte" not in row.file_path and stored.read_bytes() == PNG
    assert db_session.query(ActivityLog).filter(ActivityLog.action == "student_upload_migration_document").count() == 1
    listing = client.get(PORTAL, headers=_as(token)).json()
    assert [item["id"] for item in listing["items"]] == [body["id"]]
    assert [a["value"] for a in listing["alternatives"]] == ["visto_fronterizo", "documento_mercosur", "constancia_tramite"]


@pytest.mark.parametrize("content,ext", [(PDF, "pdf"), (JPG, "jpg"), (WEBP, "webp")])
def test_each_allowed_type_is_detected_from_its_bytes(client, foreign, content, ext):
    _student, token = foreign
    # The client name and content type lie; the bytes decide.
    response = _upload(client, token, content, "archivo.bin", "documento_mercosur", "application/octet-stream")
    assert response.status_code == 201, response.text
    assert response.json()["content_type"] in ("application/pdf", "image/jpeg", "image/webp")


def test_a_file_whose_bytes_are_not_pdf_or_image_is_refused(client, db_session, foreign, tmp_path):
    _student, token = foreign
    response = _upload(client, token, b"MZ\x90\x00 not an image", "virus.png", content_type="image/png")
    assert response.status_code == 422
    assert db_session.query(StudentMigrationSubmission).count() == 0
    assert not (tmp_path / "uploads").exists() or not list((tmp_path / "uploads").rglob("*.*"))


def test_empty_oversized_and_unknown_alternative_are_refused(client, foreign):
    _student, token = foreign
    assert _upload(client, token, b"").status_code == 422
    assert _upload(client, token, PDF + b"0" * (10 * 1024 * 1024)).status_code == 422
    assert _upload(client, token, PNG, alternative="pasaporte").status_code == 422


def test_a_national_student_cannot_upload(client, db_session):
    student = _foreign(db_session, "NAT-1")
    student.is_foreign = False
    db_session.flush()
    token = _student_token(client, student)
    assert _upload(client, token).status_code == 422


def test_a_second_upload_while_one_is_in_review_is_refused(client, foreign):
    _student, token = foreign
    assert _upload(client, token).status_code == 201
    second = _upload(client, token)
    assert (second.status_code, second.json()["detail"]) == (409, "Ya tienes un documento en revisión")


def test_a_student_only_reads_their_own_file(client, db_session, foreign):
    _student, token = foreign
    submission_id = _upload(client, token).json()["id"]
    other = _foreign(db_session, "FOR-2")
    other_token = _student_token(client, other)

    own = client.get(f"{PORTAL}/{submission_id}/file", headers=_as(token))
    assert (own.status_code, own.content, own.headers["content-type"]) == (200, PNG, "image/png")
    assert own.headers["content-disposition"].startswith("inline")
    assert client.get(f"{PORTAL}/{submission_id}/file", headers=_as(other_token)).status_code == 404
    assert client.get(PORTAL, headers=_as(other_token)).json()["items"] == []


def test_staff_list_pending_first_and_read_the_file(client, db_session, foreign):
    student, token = foreign
    first = _upload(client, token).json()["id"]
    assert client.post(f"{DOCS}/submissions/{first}/reject", json={"reason": "Foto borrosa"}).status_code == 200
    second = _upload(client, token, PDF, "x.pdf", "constancia_tramite").json()["id"]

    rows = client.get(f"{DOCS}/submissions").json()
    assert [r["id"] for r in rows] == [second, first]
    assert rows[0]["student_document_number"] == student.document_number
    assert [r["id"] for r in client.get(f"{DOCS}/submissions", params={"status": "en_revision"}).json()] == [second]
    assert client.get(f"{DOCS}/submissions", params={"status": "otro"}).status_code == 422
    file = client.get(f"{DOCS}/submissions/{second}/file")
    assert (file.status_code, file.content, file.headers["content-type"]) == (200, PDF, "application/pdf")
    assert client.get(f"{DOCS}/submissions/9999/file").status_code == 404


def test_approving_clears_the_student_and_records_the_reviewer(client, db_session, foreign):
    student, token = foreign
    assert _status(db_session, student)["regularizado"] is False
    submission_id = _upload(client, token).json()["id"]
    assert _status(db_session, student)["regularizado"] is False  # in review does not clear

    response = _approve(client, submission_id, expires_on=(TODAY + timedelta(days=30)).isoformat())

    assert response.status_code == 200, response.text
    assert response.json()["status"] == "aprobado"
    row = db_session.get(StudentMigrationSubmission, submission_id)
    admin = db_session.query(User).filter(User.ci == "TEST_ADMIN_9999").one()
    assert (row.reviewed_by, row.reviewed_at is not None) == (admin.id, True)
    cleared = _status(db_session, student)
    assert (cleared["regularizado"], cleared["cleared_by"], len(cleared["submissions"])) == (True, "submission", 1)
    assert {"applies", "missing", "expired", "documents"} <= set(cleared)
    action = db_session.query(ActivityLog).filter(ActivityLog.action == "approve_migration_submission").one()
    assert action.user_id == admin.id


def test_an_approval_without_expiry_never_expires_and_an_expired_one_does_not_clear(client, db_session, foreign):
    student, token = foreign
    submission_id = _upload(client, token).json()["id"]
    assert _approve(client, submission_id).status_code == 200
    assert service.status(db_session, student, TODAY + timedelta(days=3650))["regularizado"] is True

    db_session.expire_all()
    row = db_session.get(StudentMigrationSubmission, submission_id)
    row.expires_on = TODAY - timedelta(days=1)
    db_session.flush()
    expired = _status(db_session, student)
    assert (expired["regularizado"], expired["cleared_by"]) == (False, None)
    row.expires_on = TODAY  # the last valid day
    db_session.flush()
    assert _status(db_session, student)["regularizado"] is True


def test_an_expiry_in_the_past_cannot_be_approved(client, foreign):
    _student, token = foreign
    submission_id = _upload(client, token).json()["id"]
    assert _approve(client, submission_id, expires_on=(TODAY - timedelta(days=1)).isoformat()).status_code == 422


def test_rejecting_needs_a_reason_keeps_the_student_blocked_and_allows_a_new_upload(client, db_session, foreign):
    student, token = foreign
    submission_id = _upload(client, token).json()["id"]
    for reason in ("", "abc", "x" * 501):
        assert client.post(f"{DOCS}/submissions/{submission_id}/reject", json={"reason": reason}).status_code == 422

    response = client.post(f"{DOCS}/submissions/{submission_id}/reject", json={"reason": "  La foto está cortada  "})

    assert response.status_code == 200, response.text
    assert (response.json()["status"], response.json()["rejection_reason"]) == ("rechazado", "La foto está cortada")
    assert _status(db_session, student)["regularizado"] is False
    assert _upload(client, token).status_code == 201
    assert db_session.query(ActivityLog).filter(ActivityLog.action == "reject_migration_submission").count() == 1


def test_only_a_submission_in_review_can_be_reviewed(client, foreign):
    _student, token = foreign
    submission_id = _upload(client, token).json()["id"]
    assert _approve(client, submission_id).status_code == 200
    assert _approve(client, submission_id).status_code == 409
    assert client.post(f"{DOCS}/submissions/{submission_id}/reject", json={"reason": "Ya no sirve"}).status_code == 409
    assert _approve(client, 9999).status_code == 404


def test_the_legacy_staff_recorded_documents_still_clear_the_student(client, db_session, foreign):
    student, _token = foreign
    doc = _type(client, "Pasaporte")
    assert _status(db_session, student)["cleared_by"] is None
    assert _record(client, student, doc["id"]).status_code == 200
    legacy = _status(db_session, student)
    assert (legacy["regularizado"], legacy["cleared_by"], legacy["submissions"]) == (True, "legacy", [])


def test_a_student_without_configured_documents_is_not_cleared_by_default(db_session, foreign):
    student, _token = foreign
    assert _status(db_session, student)["regularizado"] is False


def test_a_national_student_is_never_blocked(db_session):
    student = _foreign(db_session, "NAT-2")
    student.is_foreign = False
    db_session.flush()
    result = _status(db_session, student)
    assert (result["regularizado"], result["cleared_by"], result["submissions"]) == (True, None, [])


def test_a_path_outside_the_storage_directory_is_never_served(client, db_session, foreign, tmp_path):
    _student, token = foreign
    submission_id = _upload(client, token).json()["id"]
    secret = tmp_path / "secret.txt"
    secret.write_bytes(b"secret")
    row = db_session.get(StudentMigrationSubmission, submission_id)
    row.file_path = "../../secret.txt"
    db_session.flush()
    assert client.get(f"{DOCS}/submissions/{submission_id}/file").status_code == 404
    assert client.get(f"{PORTAL}/{submission_id}/file", headers=_as(token)).status_code == 404


def test_the_database_keeps_at_most_one_document_in_review_per_student(db_session):
    # Two uploads at once pass the service check together; the partial unique index keeps only one.
    import sqlalchemy.exc
    from app.models.migration_documents import StudentMigrationSubmission
    student = _foreign(db_session)
    make = lambda status: StudentMigrationSubmission(  # noqa: E731
        student_id=student.id, alternative="visto_fronterizo", file_path=f"x/{status}.pdf", original_name="d.pdf",
        content_type="application/pdf", size_bytes=1, status=status)
    db_session.add_all([make("aprobado"), make("en_revision")])
    db_session.flush()
    db_session.add(make("en_revision"))
    with pytest.raises(sqlalchemy.exc.IntegrityError):
        db_session.flush()
    db_session.rollback()
