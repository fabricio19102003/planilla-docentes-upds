"""re-enrollment: choose first, pay, then the request reaches Registro

Revision ID: d4f6b8c0e2a5
Revises: c3e5a7b9d1f4

enrollment-order S14-S20 and S25. Windows gain the seat and payment days; requests gain the seat term, the release and annulment times, the
``por_pagar`` status and the ``cambio_materias`` reason; events and financial tickets accept the new values. Existing
rows keep their status and seats. Compatible columns created at startup are adopted. The downgrade refuses while a
request or a ticket uses a new value, so it never rewrites history.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "d4f6b8c0e2a5"
down_revision: Union[str, None] = "c3e5a7b9d1f4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

WINDOWS, REQUESTS = "reenrollment_windows", "reenrollment_requests"
EVENTS, TICKETS = "reenrollment_request_events", "financial_tickets"


def _window_columns():
    return [sa.Column("seat_days", sa.Integer(), nullable=False, server_default="3"),
            sa.Column("payment_days", sa.Integer(), nullable=False, server_default="5")]


def _request_columns():
    return [sa.Column("term_started_on", sa.Date(), nullable=True),
            sa.Column("term_ends_on", sa.Date(), nullable=True),
            sa.Column("term_restarted", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("term_paused", sa.String(10), nullable=True),
            sa.Column("term_held_until", sa.Date(), nullable=True),
            sa.Column("mapping_review", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("reclassified_money", sa.JSON(), nullable=True),
            sa.Column("released_at", sa.DateTime(), nullable=True),
            sa.Column("annulled_at", sa.DateTime(), nullable=True)]


STATUS_CHECK = "ck_reenrollment_request_status"
REASON_CHECK = "ck_reenrollment_request_reason"
EVENT_CHECK = "ck_reenrollment_event_kind"
RESOLUTION_CHECK = "ck_financial_ticket_resolution"
NEW_CHECKS = {
    WINDOWS: {
        "ck_reenrollment_window_seat_days": "seat_days BETWEEN 1 AND 30",
        "ck_reenrollment_window_payment_days": "payment_days BETWEEN 0 AND 60",
    },
    REQUESTS: {
        "ck_reenrollment_request_pause":
            "term_paused IS NULL OR (term_paused IN ('ticket', 'documento', 'mapeo') AND term_ends_on IS NULL)",
        "ck_reenrollment_request_term":
            "status <> 'por_pagar' OR term_ends_on IS NOT NULL OR term_paused IS NOT NULL",
    },
}

_OLD_EVENTS = ("'submitted', 'resubmitted', 'cancelled', 'completed', 'observed', 'reopened', 'assigned', "
               "'unassigned', 'note', 'scheduled'")
_NEW_EVENTS = f"{_OLD_EVENTS}, 'chosen', 'expired', 'payment_validated', 'plan_ticket_opened', 'plan_ticket_resolved', 'annulled', 'term_extended'"


def _resolution(sources: str) -> str:
    return ("(status = 'abierto' AND resolved_via IS NULL AND resolved_at IS NULL) OR "
            "(status = 'resuelto' AND resolved_via IS NOT NULL AND resolved_at IS NOT NULL AND "
            f"resolved_via IN ({sources}))")


def _replaced(new: bool) -> dict[str, dict[str, str]]:
    """Table -> the checks whose condition changes, as they are after (``new``) or before this revision."""
    statuses = "'pendiente', 'realizada', 'observada', 'anulada'"
    reasons = "'documentos_migracion', 'pago_pendiente', 'otro'"
    return {
        REQUESTS: {
            STATUS_CHECK: f"status IN ({chr(39) + 'por_pagar' + chr(39) + ', ' if new else ''}{statuses})",
            REASON_CHECK: ("observation_reason IS NULL OR observation_reason IN "
                           f"({reasons}{', ' + chr(39) + 'cambio_materias' + chr(39) if new else ''})"),
        },
        EVENTS: {EVENT_CHECK: f"kind IN ({_NEW_EVENTS if new else _OLD_EVENTS})"},
        TICKETS: {RESOLUTION_CHECK: _resolution("'reporte', 'registro', 'eleccion'" if new else "'reporte', 'registro'")},
    }


def _ticket_indexes() -> None:
    """SQLite rebuilds a table to change a check and loses the condition of its partial unique indexes."""
    open_only = sa.text("status = 'abierto'")
    for name, column in (("uq_financial_ticket_open_request", "reenrollment_request_id"),
                         ("uq_financial_ticket_open_enrollment", "intensive_enrollment_id")):
        op.drop_index(name, table_name=TICKETS)
        op.create_index(name, TICKETS, [column, "kind"], unique=True, sqlite_where=open_only,
                        postgresql_where=open_only)


def _change_checks(table: str, replaced: dict[str, str], added: dict[str, str], dropped: Sequence[str]) -> None:
    inspector = sa.inspect(op.get_bind())
    existing = {check["name"] for check in inspector.get_check_constraints(table)}
    with op.batch_alter_table(table) as batch:
        for name, condition in replaced.items():
            if name in existing:
                batch.drop_constraint(name, type_="check")
            batch.create_check_constraint(name, condition)
        for name in dropped:
            if name in existing:
                batch.drop_constraint(name, type_="check")
        for name, condition in added.items():
            if name not in existing:
                batch.create_check_constraint(name, condition)


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    for table, columns in ((WINDOWS, _window_columns()), (REQUESTS, _request_columns())):
        present = {column["name"] for column in inspector.get_columns(table)}
        for column in columns:
            if column.name not in present:
                op.add_column(table, column)
    replaced = _replaced(new=True)
    for table in (WINDOWS, REQUESTS, EVENTS, TICKETS):
        _change_checks(table, replaced.get(table, {}), NEW_CHECKS.get(table, {}), ())
    if op.get_bind().dialect.name == "sqlite":
        _ticket_indexes()


def downgrade() -> None:
    bind = op.get_bind()
    used = bind.scalar(sa.text(
        f"SELECT (SELECT count(*) FROM {REQUESTS} WHERE status = 'por_pagar' OR observation_reason = 'cambio_materias')"
        f" + (SELECT count(*) FROM {EVENTS} WHERE kind IN ('chosen', 'expired', 'payment_validated', "
        "'plan_ticket_opened', 'plan_ticket_resolved', 'annulled', 'term_extended'))"
        f" + (SELECT count(*) FROM {TICKETS} WHERE resolved_via = 'eleccion')"))
    if used:
        raise RuntimeError(f"Cannot downgrade {revision}: {used} rows use the pay-before-sending flow")
    replaced = _replaced(new=False)
    for table in (TICKETS, EVENTS, REQUESTS, WINDOWS):
        _change_checks(table, replaced.get(table, {}), {}, tuple(NEW_CHECKS.get(table, {})))
    if bind.dialect.name == "sqlite":
        _ticket_indexes()
    for table, columns in ((REQUESTS, _request_columns()), (WINDOWS, _window_columns())):
        with op.batch_alter_table(table) as batch:
            for column in reversed(columns):
                batch.drop_column(column.name)
