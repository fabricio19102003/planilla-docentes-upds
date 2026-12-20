"""UX wave 1 (S1): the permanent-delete guard refuses a teacher that any stored history still refers to.

Every table or JSON snapshot keyed by a teacher is covered by one blocker below (or is listed as deliberately
not blocking); a teacher with none of them is still deletable.
"""
from __future__ import annotations

from datetime import date, time

import pytest

import app.models  # noqa: F401  (imports every model so the metadata is complete)
from app.database import Base
from app.models.academic_management import (
    AcademicSubject,
    TeacherAvailability,
)
from app.models.academic_records import AcademicTerm, Student, StudentSubjectRecord
from app.models.biometric import BiometricRecord, BiometricUpload
from app.models.billing_notification import (
    BillingMediaToken,
    BillingNotificationBatch,
    BillingNotificationJob,
    BillingWhatsAppActivationTest,
)
from app.models.billing_publication import BillingPublication, BillingPublicationRevision
from app.models.chat import ChatConversation, ChatMessage
from app.models.contract_ci_correction import ContractCiCorrection
from app.models.detail_request import DetailRequest
from app.models.notification import Notification
from app.models.planilla import PlanillaOutput
from app.models.practice_planilla import PracticePlanillaOutput
from app.models.report import Report
from app.models.teacher import Teacher
from app.models.teacher_change import TeacherChange
from app.models.teacher_ci_alias import TeacherCiAlias
from app.models.user import User
from app.models.whatsapp_preference import WhatsAppConsentRevision, WhatsAppPreference
from app.services.auth_service import auth_service

CI = "DEL-1"
NAME = "CON HISTORIAL"


def _teacher(db, ci: str = CI, name: str = NAME) -> Teacher:
    teacher = Teacher(ci=ci, full_name=name)
    db.add(teacher)
    db.flush()
    return teacher


def _docente_user(db, ci: str = CI) -> User:
    user = User(
        ci=ci, full_name="Docente", password_hash=auth_service.hash_password("x"), role="docente",
        teacher_ci=ci, is_active=True,
    )
    db.add(user)
    db.flush()
    return user


def _publication(db, snapshot=None) -> BillingPublication:
    publication = BillingPublication(month=1, year=2026, total_payment=0, billing_snapshot=snapshot)
    db.add(publication)
    db.flush()
    return publication


def _batch_and_job(db, ci: str = CI):
    publication = _publication(db)
    batch = BillingNotificationBatch(
        publication_id=publication.id, publication_version=1, digest="a" * 64, readiness_snapshot={},
    )
    db.add(batch)
    db.flush()
    job = BillingNotificationJob(batch_id=batch.id, teacher_ci=ci, channel="whatsapp")
    db.add(job)
    db.flush()
    return publication, batch, job


# ── one builder per blocker: (builder, phrase the refusal must contain) ─────────────────────────────────

def _payroll_snapshot(db, ci):
    db.add(PlanillaOutput(
        month=9, year=2026, calculation_snapshot={"designations": [{"teacher_ci": ci, "amount": "10.00"}]},
    ))


def _practice_snapshot(db, ci):
    db.add(PracticePlanillaOutput(
        month=9, year=2026, calculation_snapshot={"designations": [{"teacher_ci": ci, "amount": "10.00"}]},
    ))


def _payroll_override(db, ci):
    db.add(PlanillaOutput(month=9, year=2026, payment_overrides_json={f"{ci}:legacy:7": "10.00"}))


def _practice_override(db, ci):
    db.add(PracticePlanillaOutput(month=9, year=2026, payment_overrides_json={ci: "10.00"}))


def _billing_snapshot(db, ci):
    _publication(db, {"teacher_details": [{"teacher_ci": ci, "total": 10}]})


def _billing_revision(db, ci):
    publication = _publication(db)
    db.add(BillingPublicationRevision(
        publication_id=publication.id, version=1, calculation_digest="a" * 64, billing_digest="b" * 64,
        calculation_snapshot={"designations": [{"teacher_ci": ci}]},
        billing_snapshot={"teacher_details": [{"teacher_ci": ci}]},
    ))


def _billing_delivery(db, ci):
    _batch_and_job(db, ci)


def _media_token(db, ci):
    _, batch, job = _batch_and_job(db, "OTHER-1" if ci != "OTHER-1" else "OTHER-2")
    db.add(BillingMediaToken(
        job_id=job.id, batch_id=batch.id, teacher_ci=ci, token_hash="b" * 64, artifact_hash="c" * 64,
        artifact_path="artifact.pdf", artifact_size=1, expires_at=date(2027, 1, 1),
    ))


def _activation_test(db, ci):
    actor = User(ci="ADM-1", full_name="Admin", password_hash="x", role="admin", is_active=True)
    db.add(actor)
    db.flush()
    publication, batch, job = _batch_and_job(db, "OTHER-1")
    revision = BillingPublicationRevision(
        publication_id=publication.id, version=1, calculation_digest="a" * 64, billing_digest="b" * 64,
        calculation_snapshot={}, billing_snapshot={},
    )
    db.add(revision)
    db.flush()
    token = BillingMediaToken(
        job_id=job.id, batch_id=batch.id, teacher_ci="OTHER-1", token_hash="b" * 64, artifact_hash="c" * 64,
        artifact_path="artifact.pdf", artifact_size=1, expires_at=date(2027, 1, 1),
    )
    db.add(token)
    db.flush()
    db.add(BillingWhatsAppActivationTest(
        actor_user_id=actor.id, actor_ci="ADM-1", idempotency_key_hash="1" * 64, request_digest="2" * 64,
        teacher_ci_at_creation=ci, recipient_hmac="3" * 64, recipient_masked="+591***", consent_revision=1,
        publication_id=publication.id, publication_revision_id=revision.id, publication_version=1,
        billing_digest="b" * 64, content_sid="HX" + "0" * 32, batch_id=batch.id, job_id=job.id,
        media_token_id=token.id, artifact_hash="c" * 64, artifact_size=1,
    ))


def _detail_request(db, ci):
    user = _docente_user(db, "OTHER-1")
    db.add(DetailRequest(teacher_ci=ci, requested_by=user.id, month=9, year=2026, request_type="schedule_detail"))


def _chat_message(db, ci):
    conversation = ChatConversation(teacher_ci=ci)
    db.add(conversation)
    db.flush()
    db.add(ChatMessage(conversation_id=conversation.id, sender_role="docente", body="Hola"))


def _notification(db, ci):
    user = _docente_user(db, ci)
    db.add(Notification(user_id=user.id, title="Pago", message="Publicado", notification_type="billing_published"))


def _teacher_change_outgoing(db, ci):
    db.add(TeacherChange(
        academic_period="II/2026", effective_from=date(2026, 9, 1), outgoing_teacher_ci=ci,
        incoming_teacher_ci="OTHER-1", scope="teacher", reason="otro",
    ))


def _teacher_change_incoming(db, ci):
    db.add(TeacherChange(
        academic_period="II/2026", effective_from=date(2026, 9, 1), outgoing_teacher_ci="OTHER-1",
        incoming_teacher_ci=ci, scope="teacher", reason="otro",
    ))


def _ci_alias(db, ci):
    db.add(TeacherCiAlias(previous_ci="OLD-1", teacher_ci=ci))


def _ci_correction(db, ci):
    db.add(ContractCiCorrection(old_ci="OLD-1", new_ci=ci, contract_count=1))


def _biometric(db, ci):
    upload = BiometricUpload(filename="source.csv", month=9, year=2026)
    db.add(upload)
    db.flush()
    db.add(BiometricRecord(upload_id=upload.id, teacher_ci=ci, date=date(2026, 9, 7)))


def _student_record(db, ci):
    subject = AcademicSubject(code="DEL-101", name="Delete guard")
    student = Student(
        document_number="DEL-STUDENT", document_type="CARNET DE IDENTIDAD", first_names="Ana",
        last_names="Rojas", is_foreign=False,
    )
    term = AcademicTerm(code="II/2026", year=2026, kind="II", name="Segundo Semestre 2026", legacy_names=[])
    db.add_all([subject, student, term])
    db.flush()
    db.add(StudentSubjectRecord(
        legacy_registration_id=990001, student_id=student.id, term_id=term.id, subject_id=subject.id,
        teacher_ci=ci, status="aprobado", grade=80,
    ))


def _availability(db, ci):
    db.add(TeacherAvailability(
        teacher_ci=ci, academic_period="II/2026", weekday="monday", start_time=time(7), end_time=time(12),
    ))


def _consent_revision(db, ci):
    db.add(WhatsAppConsentRevision(
        teacher_ci=ci, revision=1, event_type="consent", phone_e164="+59170000000", is_verified=True,
    ))


def _whatsapp_preference(db, ci):
    db.add(WhatsAppPreference(teacher_ci=ci, phone_e164="+59170000000", is_verified=False))


def _report(db, ci):
    db.add(Report(report_type="attendance", title="Asistencia", filters={"month": 9, "teacher_ci": ci}))


BLOCKERS = [
    ("payroll_snapshot", _payroll_snapshot, "1 planilla(s) de pago guardada(s)"),
    ("practice_snapshot", _practice_snapshot, "1 planilla(s) de prácticas guardada(s)"),
    ("payroll_override", _payroll_override, "1 ajuste(s) manual(es) de pago"),
    ("practice_override", _practice_override, "1 ajuste(s) manual(es) de pago"),
    ("billing_snapshot", _billing_snapshot, "1 publicación(es) de facturación"),
    ("billing_revision", _billing_revision, "1 publicación(es) de facturación"),
    ("billing_delivery", _billing_delivery, "1 envío(s) de pago"),
    ("media_token", _media_token, "1 enlace(s) de comprobante de pago"),
    ("activation_test", _activation_test, "1 prueba(s) de activación de WhatsApp"),
    ("detail_request", _detail_request, "1 solicitud(es) de detalle"),
    ("chat_message", _chat_message, "1 mensaje(s) de chat"),
    ("notification", _notification, "1 notificación(es)"),
    ("teacher_change_outgoing", _teacher_change_outgoing, "1 cambio(s) de docente"),
    ("teacher_change_incoming", _teacher_change_incoming, "1 cambio(s) de docente"),
    ("ci_alias", _ci_alias, "1 alias de CI"),
    ("ci_correction", _ci_correction, "1 corrección(es) de CI de contratos"),
    ("biometric", _biometric, "1 registro(s) biométrico(s)"),
    ("student_record", _student_record, "1 registro(s) académico(s) de estudiantes"),
    ("availability", _availability, "1 disponibilidad(es) horaria(s)"),
    ("consent_revision", _consent_revision, "1 registro(s) de consentimiento de WhatsApp"),
    ("whatsapp_preference", _whatsapp_preference, "1 preferencia(s) de WhatsApp"),
    ("report", _report, "1 informe(s) generado(s)"),
]
IDS = [item[0] for item in BLOCKERS]


@pytest.mark.parametrize(("_name", "build", "phrase"), BLOCKERS, ids=IDS)
def test_delete_is_refused_and_names_what_blocks_it(client, db_session, _name, build, phrase):
    _teacher(db_session)
    build(db_session, CI)
    db_session.commit()

    response = client.delete(f"/api/teachers/{CI}")

    assert response.status_code == 409
    assert response.json()["detail"] == (
        f"No se puede eliminar a {NAME}: tiene {phrase}. Dalo de baja para conservar su historial."
    )
    assert db_session.get(Teacher, CI) is not None


@pytest.mark.parametrize(("_name", "build", "phrase"), BLOCKERS, ids=IDS)
def test_bulk_delete_blocks_the_teacher_with_the_reason_and_deletes_the_clean_one(
    client, db_session, _name, build, phrase,
):
    _teacher(db_session)
    _teacher(db_session, "CLEAN-1", "LIMPIO")
    build(db_session, CI)
    db_session.commit()

    response = client.post("/api/teachers/bulk-delete", json={"teacher_cis": [CI, "CLEAN-1"]})

    assert response.status_code == 200
    assert response.json() == {
        "deleted": 1,
        "errors": [],
        "blocked": [{"ci": CI, "full_name": NAME, "reasons": [phrase]}],
    }
    assert {t.ci for t in db_session.query(Teacher).all()} == {CI}


def test_a_teacher_with_none_of_the_histories_is_still_deleted_for_good(client, db_session):
    _teacher(db_session)
    _teacher(db_session, "OTHER-1", "OTRO")
    # Every history belongs to the other teacher; the clean one only shares the tables.
    _payroll_snapshot(db_session, "OTHER-1")
    _billing_snapshot(db_session, "OTHER-1")
    _notification(db_session, "OTHER-1")
    _biometric(db_session, "OTHER-1")
    _report(db_session, "OTHER-1")
    db_session.commit()

    assert client.delete(f"/api/teachers/{CI}").status_code == 204
    assert db_session.get(Teacher, CI) is None
    assert client.delete("/api/teachers/OTHER-1").status_code == 409


def test_a_ci_that_only_contains_another_ci_does_not_block(client, db_session):
    _teacher(db_session, "DEL-1", "UNO")
    _teacher(db_session, "DEL-10", "DIEZ")
    db_session.add(PlanillaOutput(
        month=9, year=2026, calculation_snapshot={"designations": [{"teacher_ci": "DEL-10"}]},
        payment_overrides_json={"DEL-10:legacy:7": "5.00"},
    ))
    db_session.add(Report(report_type="attendance", title="Asistencia", filters={"teacher_ci": "DEL-10"}))
    db_session.commit()

    assert client.delete("/api/teachers/DEL-1").status_code == 204
    assert client.delete("/api/teachers/DEL-10").status_code == 409


def test_every_reason_is_listed_when_several_histories_apply(client, db_session):
    _teacher(db_session)
    _payroll_snapshot(db_session, CI)
    _billing_snapshot(db_session, CI)
    _biometric(db_session, CI)
    db_session.commit()

    detail = client.delete(f"/api/teachers/{CI}").json()["detail"]

    assert "1 registro(s) biométrico(s)" in detail
    assert "1 planilla(s) de pago guardada(s)" in detail
    assert "1 publicación(es) de facturación" in detail


def test_the_guard_counts_every_stored_row_not_only_the_first(client, db_session):
    _teacher(db_session)
    db_session.add_all([
        PlanillaOutput(month=8, year=2026, calculation_snapshot={"designations": [{"teacher_ci": CI}]}),
        PlanillaOutput(month=9, year=2026, calculation_snapshot={"designations": [{"teacher_ci": CI}]}),
    ])
    db_session.commit()

    detail = client.delete(f"/api/teachers/{CI}").json()["detail"]

    assert "2 planilla(s) de pago guardada(s)" in detail


# Foreign keys to teachers.ci that deliberately do not block: the login is removed with the teacher.
_NOT_BLOCKING = {("users", "teacher_ci")}


def test_every_foreign_key_to_teachers_is_guarded_or_listed_as_not_blocking():
    """A new table keyed by teachers.ci must be added to the guard (or to the list above) on purpose."""
    from app.services import teacher_lifecycle_service

    guarded = teacher_lifecycle_service.guarded_columns()
    missing = []
    for table in Base.metadata.tables.values():
        for column in table.columns:
            if any(fk.target_fullname == "teachers.ci" for fk in column.foreign_keys):
                if (table.name, column.name) not in guarded | _NOT_BLOCKING:
                    missing.append(f"{table.name}.{column.name}")
    assert missing == []
