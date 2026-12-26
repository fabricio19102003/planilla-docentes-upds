"""Builders shared by the joint-import and financial-ticket tests (synthetic data only)."""
from __future__ import annotations

from datetime import date

from app.models.academic_management import AcademicSubject
from app.models.intensive_courses import IntensiveCourse
from app.models.teacher import Teacher
from app.services import intensive_pricing
from tests.payments_support import row, xlsx

PAYMENTS = "/api/admin/payments"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
P2027 = {"year": 2027, "period": 1}
SIN, DES, CARNET, ROT = "MED SIN BECA", "MED Beca DESAFIO", "MED CARNET", "MEDICINAROT"
STANDARD = {SIN: "sin_beca", DES: "beca_desafio", CARNET: "carnet_universitario", ROT: "rotacion"}


def map_plantilla(client, plantilla, concept, period=P2027):
    """Save a concept, confirming the change when waiting requests depend on the plantilla."""
    return client.put(f"{PAYMENTS}/plantillas",
                      json={**period, "plantilla": plantilla, "concept": concept, "confirm": True})


def resolve_ticket(client, ticket_id, body):
    """As the screen does: close the ticket with the mark of what its sheet showed (S49)."""
    ticket = f"/api/admin/financial-tickets/{ticket_id}"
    return client.post(f"{ticket}/resolve", json={"seen": client.get(ticket).json().get("seen"), **body})


def map_standard(client, names=(SIN, DES, CARNET)):
    for name in names:
        response = map_plantilla(client, name, STANDARD[name])
        assert response.status_code == 200, response.text


def report(plantilla, *documents, **kw):
    """One plantilla's file: a paid cuota 1 per document."""
    return (f"{plantilla}.xlsx", xlsx([row(plantilla=plantilla, document=d, code=f"{plantilla}-{d}", **kw)
                                       for d in documents]))


def _parts(files):
    return [("files", (name, content, XLSX)) for name, content in files]


def preview(client, files, **data):
    return client.post(f"{PAYMENTS}/cuts/preview", files=_parts(files), data=data)


def confirm(client, files, digest, **data):
    return client.post(f"{PAYMENTS}/cuts/confirm", files=_parts(files), data={"digest": digest, **data})


def apply_cut(client, files, **data):
    previewed = preview(client, files, **data)
    assert previewed.status_code == 200, previewed.text
    done = confirm(client, files, previewed.json()["digest"], **data)
    assert done.status_code == 200, done.text
    return done.json()


def intensive_course(db_session, plantilla):
    subject = db_session.query(AcademicSubject).first()
    if subject is None:
        subject = AcademicSubject(code="INT 0001", name="Intensiva")
        db_session.add(subject)
    teacher = db_session.get(Teacher, "T-CUT") or Teacher(ci="T-CUT", full_name="Docente Corte")
    db_session.add(teacher)
    settings = intensive_pricing.get_settings(db_session)  # a course only exists once the rates are set
    settings.theory_hourly_rate, settings.practice_hourly_rate = 100, 60
    db_session.flush()
    course = IntensiveCourse(
        term_code="VER/2027", subject_id=subject.id, teacher_ci=teacher.ci, price=1650,
        enrollment_starts_on=date(2027, 1, 4), enrollment_ends_on=date(2027, 1, 10),
        payment_ends_on=date(2027, 1, 13), theory_hours=10,
        practice_hours=0, payment_plantilla=plantilla)
    db_session.add(course)
    db_session.flush()
    return course
