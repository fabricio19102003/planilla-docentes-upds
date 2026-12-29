"""Which alternatives have two sides, and what the server does with them (enrollment-changes C19)."""
from __future__ import annotations

import pytest
from sqlalchemy.exc import IntegrityError

from app.models.migration_documents import TWO_SIDED_ALTERNATIVES, StudentMigrationSubmission
from tests.test_identity_documents import (  # noqa: F401 - fixtures
    DOCS, PT, QUEUE, _count, _send, _stored, _student, foreign, national,
)
from tests.test_reenrollment_api import _student_token
from tests.test_student_accounts import _as
from tests.test_student_migration_submissions import JPG, PDF, PNG, PORTAL, isolated  # noqa: F401 - fixture

CONSENT = "2026-12.2"
TWO = ("visto_fronterizo", "documento_mercosur")
ONE = "constancia_tramite"
NO_BACK = "Falta el reverso de tu documento; sube el anverso y el reverso"
NO_BACK_PT = "Falta o verso do seu documento; envie a frente e o verso"


def _migratory(client, token, alternative, **kwargs):
    return _send(client, token, alternative=alternative, consent=CONSENT, **kwargs)


def _old_one_sided(db_session, student, tmp_path, alternative, status="en_revision"):
    """A submission sent before the back was asked for: one file, no back columns."""
    relative = f"migration-submissions/{student.id}/old-{alternative}-{status}.png"
    target = tmp_path / "uploads" / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(PNG)
    item = StudentMigrationSubmission(
        student_id=student.id, alternative=alternative, status=status, file_path=relative, original_name="v.png",
        content_type="image/png", size_bytes=len(PNG))
    db_session.add(item)
    db_session.flush()
    return item


def test_one_constant_names_the_two_sided_alternatives():
    assert TWO_SIDED_ALTERNATIVES == (*TWO, "cedula_identidad")


@pytest.mark.parametrize("kind,sides", [
    ("foreign", {"visto_fronterizo": 2, "documento_mercosur": 2, "constancia_tramite": 1}),
    ("national", {"cedula_identidad": 2}),
])
def test_the_student_payload_tells_the_sides_of_each_alternative(client, request, kind, sides):
    _student_, token = request.getfixturevalue(kind)

    listing = client.get(PORTAL, headers=_as(token)).json()

    assert {a["value"]: a["sides"] for a in listing["alternatives"]} == sides


@pytest.mark.parametrize("alternative", TWO)
def test_both_sides_are_stored_served_and_private(client, db_session, foreign, tmp_path, alternative):
    _student_, token = foreign

    response = _migratory(client, token, alternative, back=PDF)

    assert response.status_code == 201, response.text
    body = response.json()
    assert (body["has_back"], body["sides"], body["back_content_type"], body["back_size_bytes"]) == (
        True, 2, "application/pdf", len(PDF))
    assert len(_stored(tmp_path)) == 2
    other = _student_token(client, _student(db_session, "F-OTHER", True), document=False)
    own, staff = f"{PORTAL}/{body['id']}/file", f"{DOCS}/submissions/{body['id']}/file"
    for url, headers in ((own, _as(token)), (staff, {})):
        front = client.get(url, headers=headers)
        back = client.get(url, params={"side": "back"}, headers=headers)
        assert (front.status_code, front.content, back.status_code, back.content) == (200, PNG, 200, PDF)
        assert front.headers["content-disposition"] == f'inline; filename="documento-migratorio-{body["id"]}-anverso.png"'
        assert back.headers["content-disposition"] == f'inline; filename="documento-migratorio-{body["id"]}-reverso.pdf"'
    for side in ("front", "back"):
        assert client.get(own, params={"side": side}, headers=_as(other)).status_code == 404
    (row,) = client.get(QUEUE).json()["items"]
    assert (row["has_back"], row["sides"], row["alternative"]) == (True, 2, alternative)


@pytest.mark.parametrize("alternative", TWO)
def test_a_new_two_sided_upload_without_its_back_is_refused_naming_it(client, db_session, foreign, tmp_path,
                                                                      alternative):
    _student_, token = foreign

    for headers, detail in (({}, NO_BACK), (PT, NO_BACK_PT)):
        response = _migratory(client, token, alternative, back=None, headers=headers)
        assert (response.status_code, response.json()["detail"]) == (422, detail)

    assert _count(db_session) == 0 and _stored(tmp_path) == []


@pytest.mark.parametrize("content,reason", [
    (b"MZ no", "El archivo debe ser un PDF o una foto JPG, PNG o WebP válida"),
    (b"", "El archivo está vacío"),
    (PDF + b"0" * (10 * 1024 * 1024), "El archivo supera el tamaño máximo de 10 MB"),
], ids=["type", "empty", "size"])
def test_the_back_of_a_migratory_document_has_the_same_limits(client, db_session, foreign, tmp_path, content, reason):
    _student_, token = foreign

    response = _migratory(client, token, "visto_fronterizo", back=content)

    assert (response.status_code, response.json()["detail"]) == (422, f"Reverso: {reason}")
    assert _count(db_session) == 0 and _stored(tmp_path) == []


def test_the_entry_sheet_is_one_file(client, db_session, foreign, tmp_path):
    _student_, token = foreign

    refused = _migratory(client, token, ONE, back=JPG)
    assert (refused.status_code, refused.json()["detail"]) == (422, "Este documento se sube en un solo archivo")
    assert _count(db_session) == 0 and _stored(tmp_path) == []

    sent = _migratory(client, token, ONE, back=None)
    assert (sent.status_code, sent.json()["has_back"], sent.json()["sides"]) == (201, False, 1)
    served = client.get(f"{PORTAL}/{sent.json()['id']}/file", headers=_as(token))
    assert served.headers["content-disposition"] == f'inline; filename="documento-migratorio-{sent.json()["id"]}.png"'


@pytest.mark.parametrize("status", ["en_revision", "aprobado", "rechazado"])
@pytest.mark.parametrize("alternative", TWO)
def test_a_document_sent_with_one_side_stays_valid_and_readable(client, db_session, foreign, tmp_path, alternative,
                                                                status):
    student, token = foreign
    item = _old_one_sided(db_session, student, tmp_path, alternative, status)

    (own,) = client.get(PORTAL, headers=_as(token)).json()["items"]
    assert (own["status"], own["has_back"], own["sides"]) == (status, False, 2)
    (row,) = client.get(QUEUE, params={"status": status}).json()["items"]
    assert (row["has_back"], row["sides"]) == (False, 2)
    served = client.get(f"{DOCS}/submissions/{item.id}/file")
    assert served.headers["content-disposition"] == f'inline; filename="documento-migratorio-{item.id}.png"'
    assert client.get(f"{DOCS}/submissions/{item.id}/file", params={"side": "back"}).status_code == 404


def test_a_one_sided_document_in_review_is_still_approved(client, db_session, foreign, tmp_path):
    student, _token = foreign
    item = _old_one_sided(db_session, student, tmp_path, "visto_fronterizo")

    response = client.post(f"{DOCS}/submissions/{item.id}/approve", json={"expires_on": "2030-01-01"})

    assert (response.status_code, response.json()["status"]) == (200, "aprobado")


BACK = {"back_file_path": "x/b.png", "back_original_name": "b.png", "back_content_type": "image/png",
        "back_size_bytes": 1}


@pytest.mark.parametrize("alternative,back,accepted", [
    ("visto_fronterizo", {}, True), ("visto_fronterizo", BACK, True), ("documento_mercosur", {}, True),
    ("documento_mercosur", BACK, True), (ONE, {}, True), (ONE, BACK, False),
    ("visto_fronterizo", {"back_file_path": "x/b.png"}, False), ("cedula_identidad", BACK, True),
    ("cedula_identidad", {}, False),
])
def test_the_database_rule(db_session, alternative, back, accepted):
    student = _student(db_session, "DB-2", alternative != "cedula_identidad")
    db_session.add(StudentMigrationSubmission(
        student_id=student.id, alternative=alternative, file_path="x/x.png", original_name="x.png",
        content_type="image/png", size_bytes=1, **back))

    if accepted:
        db_session.flush()
        return
    with pytest.raises(IntegrityError, match="ck_student_migration_submission_back_file"):
        db_session.flush()
    db_session.rollback()
