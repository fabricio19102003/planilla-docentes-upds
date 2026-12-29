"""SAADS letters per window, group and subject: resolution, Excel template and import (saads-audit S1)."""
from __future__ import annotations

from io import BytesIO

import pytest
from openpyxl import Workbook, load_workbook

from app.models.activity_log import ActivityLog
from app.services import saads_letters
from tests.test_reenrollment_api import ADMIN, _window, frozen_today, world  # noqa: F401  (fixtures)
from tests.test_saads_support import SEMESTER_3, set_letters, upload_letters

HEADERS = ["Semestre", "Grupo", "Código materia", "Materia", "Letra SAADS"]


def _letters(client, window_id):
    response = client.get(f"{ADMIN}/windows/{window_id}/saads-letters")
    assert response.status_code == 200, response.text
    return {g["group_code"] + "/" + str(g["semester"]): g for g in response.json()["groups"]}


def _sheet(response):
    assert response.status_code == 200, response.text
    return load_workbook(BytesIO(response.content)).worksheets[0]


def _table(rows):
    workbook = Workbook()
    workbook.active.append(HEADERS)
    for row in rows:
        workbook.active.append(row)
    buffer = BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def test_the_letter_table_lists_every_ready_group_with_its_regular_subjects(client, world):
    window = _window(client)

    groups = _letters(client, window["id"])

    assert sorted(groups) == ["M-01/1", "M-01/3", "N-01/3"]  # M-09 of II/2026 is another term
    group = groups["M-01/3"]
    assert (group["semester"], group["shift"], group["default_letter"]) == (3, "M", None)
    assert group["group_id"] == world["groups"]["M-01"].id
    assert [s["subject_code"] for s in group["subjects"]] == SEMESTER_3
    first = group["subjects"][0]
    assert (first["saads_code"], first["letter"], first["source"]) == ("FUN-0300", None, None)
    assert first["name"]


def test_a_group_letter_with_subject_overrides_resolves_per_subject(client, db_session, world):
    window = _window(client)
    m01 = world["groups"]["M-01"].id

    response = set_letters(client, window["id"], [
        {"group_id": m01, "subject_code": None, "letter": " d "},
        {"group_id": m01, "subject_code": "CIR 0300", "letter": "j"},
    ])

    assert response.status_code == 200, response.text
    subjects = {s["subject_code"]: s for g in response.json()["groups"] if g["group_id"] == m01 for s in g["subjects"]}
    assert (subjects["FUN 0300"]["letter"], subjects["FUN 0300"]["source"]) == ("D", "group")
    assert (subjects["CIR 0300"]["letter"], subjects["CIR 0300"]["source"]) == ("J", "subject")
    group = next(g for g in response.json()["groups"] if g["group_id"] == m01)
    assert group["default_letter"] == "D"
    assert saads_letters.LetterBook.load(db_session, window["id"]).letter(m01, "CIR 0300") == "J"
    assert saads_letters.LetterBook.load(db_session, window["id"]).letter(m01, "FUN 0300") == "D"
    assert saads_letters.LetterBook.load(db_session, window["id"]).letter(m01 + 999, "FUN 0300") is None
    log = db_session.query(ActivityLog).filter_by(action="update_saads_letters").one()
    assert (log.category, log.details["entries"]) == ("reenrollment", 2)


def test_a_null_letter_deletes_the_entry_and_replacing_a_letter_keeps_one_row(client, world):
    window = _window(client)
    m01 = world["groups"]["M-01"].id
    set_letters(client, window["id"], [{"group_id": m01, "subject_code": "CIR 0300", "letter": "J"}])
    set_letters(client, window["id"], [{"group_id": m01, "subject_code": "CIR 0300", "letter": "K"}])
    assert _letters(client, window["id"])["M-01/3"]["subjects"][2]["letter"] == "K"

    cleared = set_letters(client, window["id"], [{"group_id": m01, "subject_code": "CIR 0300", "letter": None}])

    assert cleared.status_code == 200
    assert _letters(client, window["id"])["M-01/3"]["subjects"][2]["letter"] is None


@pytest.mark.parametrize("entry,message", [
    ({"subject_code": None, "letter": "ABCD"}, "La letra debe tener de 1 a 3 letras de la A a la Z"),
    ({"subject_code": None, "letter": "A1"}, "La letra debe tener de 1 a 3 letras de la A a la Z"),
    ({"subject_code": "XXX 9999", "letter": "A"}, "La materia XXX 9999 no está en el plan del grupo"),
    ({"group_id": 999999, "subject_code": None, "letter": "A"}, "El grupo 999999 no está listo en esta ventana"),
])
def test_invalid_entries_are_refused_and_nothing_is_stored(client, world, entry, message):
    window = _window(client)
    n01 = world["groups"]["N-01"].id
    entries = [{"group_id": world["groups"]["M-01"].id, "subject_code": None, "letter": "A"},
               {"group_id": n01, **entry}]

    response = set_letters(client, window["id"], entries)

    assert (response.status_code, response.json()["detail"]) == (422, message)
    assert _letters(client, window["id"])["M-01/3"]["default_letter"] is None


def test_the_template_has_every_group_and_subject_with_the_current_letters(client, world):
    window = _window(client)
    m01 = world["groups"]["M-01"].id
    set_letters(client, window["id"], [{"group_id": m01, "subject_code": None, "letter": "D"},
                                       {"group_id": m01, "subject_code": "FUN 0310", "letter": "E"}])

    sheet = _sheet(client.get(f"{ADMIN}/windows/{window['id']}/saads-letters/template.xlsx"))

    rows = list(sheet.iter_rows(values_only=True))
    assert list(rows[0]) == HEADERS
    m01_rows = [r for r in rows[1:] if r[0] == 3 and r[1] == "M-01"]
    assert [(r[2], r[4]) for r in m01_rows] == [
        (None, "D"), ("FUN 0300", None), ("FUN 0310", "E"), ("CIR 0300", None), ("SCP 0300", None),
        ("INF 0310", None), ("CBC 0300", None), ("LIN 0330", None),
    ]
    assert {r[1] for r in rows[1:]} == {"M-01", "N-01"}
    assert any(r[0] == 1 and r[1] == "M-01" for r in rows[1:])


def test_the_import_applies_every_row_or_nothing(client, db_session, world):
    window = _window(client)
    ok = _table([
        [3, "M-01", None, "Todas", "d"],
        [3, "M-01", "FUN-0300", "Anatomía", "E"],  # «MRF-0100» style codes are accepted
        [3, "N-01", "CIR 0300", "Cirugía", ""],  # blank: no change
        [3, "N-01", None, "Todas", "b"],
    ])

    response = upload_letters(client, window["id"], ok)

    assert (response.status_code, response.json()) == (200, {"applied": 3, "errors": []})
    groups = _letters(client, window["id"])
    assert groups["M-01/3"]["default_letter"] == "D"
    assert (groups["M-01/3"]["subjects"][0]["letter"], groups["M-01/3"]["subjects"][0]["source"]) == ("E", "subject")
    assert groups["N-01/3"]["default_letter"] == "B"
    log = db_session.query(ActivityLog).filter_by(action="import_saads_letters").one()
    assert (log.details["applied"], log.details["file_name"]) == (3, "letras.xlsx")

    bad = _table([
        [3, "M-01", None, "Todas", "Z"],
        [3, "M-77", None, "Todas", "A"],
        [3, "M-01", "XXX 9999", "?", "A"],
        [3, "N-01", "CIR 0300", "Cirugía", "TOOLONG"],
        [3, "N-01", "CIR 0300", "Cirugía", "A"],
        ["x", "N-01", None, "Todas", "A"],
    ])
    refused = upload_letters(client, window["id"], bad)

    assert refused.status_code == 422
    body = refused.json()
    assert body["applied"] == 0
    assert body["errors"] == [
        "Fila 3: el grupo M-77 del semestre 3 no existe en esta ventana",
        "Fila 4: la materia XXX 9999 no está en el plan del grupo",
        "Fila 5: la letra debe tener de 1 a 3 letras de la A a la Z",
        "Fila 6: el grupo y la materia se repiten en la fila 5",
        "Fila 7: el semestre debe ser un número",
    ]
    assert _letters(client, window["id"])["M-01/3"]["default_letter"] == "D"  # still the first import


def test_the_import_refuses_an_unreadable_file_and_a_missing_column(client, world):
    window = _window(client)

    garbage = upload_letters(client, window["id"], b"not an excel")
    assert (garbage.status_code, garbage.json()["errors"]) == (422, ["No se pudo leer el archivo: sube el Excel (.xlsx) de letras"])

    workbook = Workbook()
    workbook.active.append(["Semestre", "Grupo", "Código materia"])
    buffer = BytesIO()
    workbook.save(buffer)
    missing = upload_letters(client, window["id"], buffer.getvalue())
    assert missing.status_code == 422
    assert missing.json()["errors"] == ["Falta la columna «Materia»", "Falta la columna «Letra SAADS»"]


@pytest.mark.parametrize("method,path", [
    ("get", "/windows/1/saads-letters"), ("put", "/windows/1/saads-letters"),
    ("get", "/windows/1/saads-letters/template.xlsx"), ("post", "/windows/1/saads-letters/import"),
])
def test_the_letters_are_admin_only(client, db_session, method, path):
    from app.models.user import User
    from app.services.auth_service import auth_service

    authorization = client.headers.pop("Authorization")
    try:
        assert getattr(client, method)(f"{ADMIN}{path}").status_code == 401
        docente = User(ci="SAADS-DOCENTE", full_name="Docente", role="docente", is_active=True,
                       password_hash=auth_service.hash_password("testpass123"))
        db_session.add(docente)
        db_session.flush()
        client.headers["Authorization"] = "Bearer " + auth_service.create_access_token(
            {"sub": str(docente.id), "role": "docente"})
        assert getattr(client, method)(f"{ADMIN}{path}").status_code == 403
    finally:
        client.headers["Authorization"] = authorization


def test_the_window_must_exist(client, world):
    assert client.get(f"{ADMIN}/windows/9999/saads-letters").status_code == 404


def test_saads_codes_and_subject_equivalences():
    assert saads_letters.saads_code("MRF 0100") == "MRF-0100"
    assert saads_letters.normalize_code(" MRF-0100 ") == "MRF 0100"
    assert saads_letters.normalize_code("SPC-0100") == "SCP 0100"
    assert saads_letters.normalize_code("svb 0800") == "CVB 0800"
