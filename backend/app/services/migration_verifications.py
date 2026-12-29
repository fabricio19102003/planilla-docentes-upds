"""Recorded automatic verifications of migration submissions and, in active mode, what they do (S5, S6).

There is no worker or provider yet: whoever reads a document hands its validated data to ``record_result``.
"""
from __future__ import annotations

from datetime import date
from typing import Any, Iterable, Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models.migration_documents import StudentMigrationSubmission, StudentMigrationVerification as Verification
from app.services import app_settings_service, migration_rules, migration_submissions, migration_tickets
from app.services.activity_logger import log_activity

SHADOW, ACTIVE = "sombra", "activa"
NOT_EVALUATED = "La cédula de identidad no se verifica automáticamente; la revisa Registro"


def record_result(db: Session, submission_id: int, extracted: migration_rules.ExtractedDocument, *, mode: str,
                  provider: str, model: str, today: date) -> Verification:
    """Evaluate and store one reading; the caller commits.

    Only an active result for a submission in review with no open ticket changes anything: once a person has to look,
    the decision is theirs.
    """
    item = migration_submissions.lock(db, submission_id)
    if migration_submissions.kind_of(item) == migration_submissions.CEDULA_KIND:
        raise HTTPException(status_code=409, detail=NOT_EVALUATED)
    policy = migration_rules.Policy(app_settings_service.get_migration_proof_validity_days(db))
    decision = migration_rules.evaluate(extracted, item.student.full_name, item.alternative, policy, today)
    row = Verification(
        submission_id=item.id, mode=mode, outcome=decision.outcome, reasons=list(decision.reasons),
        extracted=extracted.model_dump(mode="json"), provider=provider, model=model,
        rules_version=migration_rules.RULES_VERSION)
    db.add(row)
    db.flush()
    if (mode == ACTIVE and item.status == "en_revision"
            and not migration_tickets.open_by_submission(db, [item.id])):
        _act(db, item, decision, row.id)
    return row


def _act(db: Session, item: StudentMigrationSubmission, decision: migration_rules.Decision,
         verification_id: int) -> None:
    if decision.outcome == migration_rules.TICKET:
        migration_tickets.open_ticket(db, item.id, origin="verificacion", reasons=decision.reasons)
        return
    approved = decision.outcome == migration_rules.APPROVE
    migration_submissions.apply_decision(
        db, item, "aprobado" if approved else "rechazado", source="automatica", reviewer_id=None,
        issued_on=decision.issued_on if approved else None, expires_on=decision.expires_on if approved else None,
        reason=None if approved else migration_rules.student_reason(decision.reasons))
    log_activity(
        db, action=f"auto_{'approve' if approved else 'reject'}_migration_submission",
        category=migration_submissions.CATEGORY,
        description=f"La verificación automática {'aprobó' if approved else 'rechazó'} un documento migratorio",
        details={"submission_id": item.id, "student_id": item.student_id, "verification_id": verification_id,
                 "outcome": decision.outcome, "reasons": list(decision.reasons)})


def latest_active(db: Session, submission_ids: Iterable[int]) -> dict[int, Verification]:
    """The newest active verification of each submission; shadow results are never shown."""
    ids = list(submission_ids)
    if not ids:
        return {}
    query = (db.query(Verification).filter(Verification.submission_id.in_(ids), Verification.mode == ACTIVE)
             .order_by(Verification.id))
    return {row.submission_id: row for row in query}


def payload(row: Optional[Verification]) -> Optional[dict[str, Any]]:
    if row is None:
        return None
    return {"outcome": row.outcome, "reasons": migration_rules.labelled(row.reasons), "extracted": row.extracted,
            "created_at": row.created_at}
