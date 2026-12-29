"""The history a student sees has no withdrawn subjects (enrollment-changes C24); Registro keeps seeing them."""
from __future__ import annotations

from app.services import reenrollment_eligibility as eligibility
from tests.test_reenrollment_api import PORTAL, _student_token
from tests.test_reenrollment_eligibility import I_2026, II_2025, II_2026, _load
from tests.test_student_accounts import _as

SEM1 = "Anatomía Humana I MRF-0100"
SEM2 = "Anatomía Humana II MRF-0200"
SEM2B = "Bioquímica y Biología Molecular II FUN-0200"


def _records(payload) -> dict:
    return {item["term"]["code"]: sorted((r["subject_code"], r["status"]) for r in item["records"])
            for item in payload["history"]}


def test_the_student_history_leaves_withdrawn_subjects_and_their_empty_terms_out(client, db_session):
    student = _load(db_session, "HW-1", [
        (SEM1, "Retirado", 0, II_2025),  # the only subject of its period: the period disappears
        (SEM2, "Aprobado", 80, I_2026), (SEM2B, "Retirado", 0, I_2026), (SEM2B, "Pendiente", 0, II_2026),
    ])
    token = _student_token(client, student, paid=False)

    response = client.get(f"{PORTAL}/history", headers=_as(token))

    assert response.status_code == 200, response.text
    body = response.json()
    assert _records(body) == {"II/2026": [("FUN 0200", "pendiente")], "I/2026": [("MRF 0200", "aprobado")]}
    assert body["period_average"] == {"term_code": "I/2026", "average": 80.0, "subjects": 1}
    assert [item["studied_semester"] for item in body["history"]] == [2, 2]

    staff = client.get(f"/api/admin/academic-records/students/{student.id}")
    assert staff.status_code == 200, staff.text
    assert _records(staff.json()) == {
        "II/2025": [("MRF 0100", "retirado")], "II/2026": [("FUN 0200", "pendiente")],
        "I/2026": [("FUN 0200", "retirado"), ("MRF 0200", "aprobado")],
    }
    # Re-enrollment reads the whole record as before: the withdrawn subject of an earlier semester is still pending.
    assert "MRF 0100" in [p["code"] for p in eligibility.evaluate(db_session, student)["pending"]]


def test_a_history_with_only_withdrawn_subjects_is_empty_for_the_student(client, db_session):
    student = _load(db_session, "HW-2", [(SEM1, "Retirado", 0, I_2026)])
    token = _student_token(client, student, paid=False)

    body = client.get(f"{PORTAL}/history", headers=_as(token)).json()

    assert body == {"history": [], "period_average": None}
