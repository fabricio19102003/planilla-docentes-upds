"""changes after a completed re-enrollment: group change and subject withdrawal

Revision ID: e5a7c9d1f3b6
Revises: d4f6b8c0e2a5

enrollment-changes C1-C13. New tables for the changes and their history, two window dates, and the financial ticket
kind ``ajuste_por_cambio`` with the amount Registro decides. C18: the kind ``documento_vencido``, which document lapsed
and the resolution source ``documento``. Additive: stored rows are not touched. Tables and columns
created at startup are adopted. The downgrade refuses while anything new is in use, so it never loses history.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "e5a7c9d1f3b6"
down_revision: Union[str, None] = "d4f6b8c0e2a5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

WINDOWS, TICKETS = "reenrollment_windows", "financial_tickets"
CHANGES, EVENTS = "reenrollment_changes", "reenrollment_change_events"
ADJUSTMENT = "ajuste_por_cambio"
LAPSED = "documento_vencido"
WINDOW_DATES = ("group_changes_until", "withdrawals_until")
TICKET_COLUMNS = ("reenrollment_change_id", "amount_choice", "lapsed_document")
CHANGE_INDEX = "ix_financial_tickets_reenrollment_change_id"
CHANGE_FK = "fk_financial_tickets_reenrollment_change"
KIND_CHECK, AMOUNT_CHECK = "ck_financial_ticket_kind", "ck_financial_ticket_amount"
RESOLUTION_CHECK, LAPSED_CHECK = "ck_financial_ticket_resolution", "ck_financial_ticket_lapsed"
_OLD_KINDS = ("'plan_distinto', 'cobro_faltante', 'pago_fuera_de_plazo', 'curso_no_abierto', "
              "'pago_sin_inscripcion', 'plazo_vencido'")
_AMOUNT = (f"CASE WHEN kind = '{ADJUSTMENT}' AND resolved_via IS NOT NULL AND resolved_via = 'registro' THEN "
           "amount_choice IS NOT NULL AND amount_choice IN ('nuevo', 'anterior') ELSE amount_choice IS NULL END")
_PENDING = sa.text("status = 'pendiente'")
_OLD_SOURCES = "'reporte', 'registro', 'eleccion'"


def _resolution(sources: str) -> str:
    return ("(status = 'abierto' AND resolved_via IS NULL AND resolved_at IS NULL) OR (status = 'resuelto' AND "
            f"resolved_via IS NOT NULL AND resolved_at IS NOT NULL AND resolved_via IN ({sources}))")


def _user(name: str) -> sa.Column:
    return sa.Column(name, sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True)


def _group(name: str) -> sa.Column:
    return sa.Column(name, sa.Integer(), sa.ForeignKey("academic_groups.id", ondelete="RESTRICT"), nullable=True)


def _create_tables(existing: set[str]) -> None:
    if CHANGES not in existing:
        op.create_table(
            CHANGES,
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("request_id", sa.Integer(),
                      sa.ForeignKey("reenrollment_requests.id", ondelete="CASCADE"), nullable=False),
            sa.Column("kind", sa.String(20), nullable=False),
            sa.Column("status", sa.String(10), nullable=False),
            sa.Column("reason", sa.String(500), nullable=False),
            sa.Column("scope", sa.String(4), nullable=True),
            sa.Column("item_id", sa.Integer(),
                      sa.ForeignKey("reenrollment_request_items.id", ondelete="SET NULL"), nullable=True),
            _group("from_group_id"), _group("to_group_id"),
            sa.Column("subject_codes", sa.JSON(), nullable=True),
            sa.Column("before", sa.JSON(), nullable=False),
            sa.Column("after", sa.JSON(), nullable=False),
            sa.Column("amounts", sa.JSON(), nullable=True),
            sa.Column("plan_change", sa.JSON(), nullable=True),
            sa.Column("created_by_staff", sa.Boolean(), nullable=False),
            _user("created_by_id"),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("resolution_reason", sa.String(500), nullable=True),
            _user("resolved_by_id"),
            sa.Column("resolved_at", sa.DateTime(), nullable=True),
            _user("assigned_to_id"),
            sa.CheckConstraint("kind IN ('cambio_grupo', 'retiro_materia')", name="ck_reenrollment_change_kind"),
            sa.CheckConstraint("status IN ('pendiente', 'realizado', 'rechazado', 'cancelado')",
                               name="ck_reenrollment_change_status"),
            sa.CheckConstraint("(status = 'pendiente') = (resolved_at IS NULL)",
                               name="ck_reenrollment_change_resolution"),
            sa.CheckConstraint("status <> 'rechazado' OR resolution_reason IS NOT NULL",
                               name="ck_reenrollment_change_rejection"),
            sa.CheckConstraint(
                "(kind = 'cambio_grupo' AND scope IS NOT NULL AND scope IN ('main', 'item') AND to_group_id IS NOT "
                "NULL) OR (kind = 'retiro_materia' AND scope IS NULL AND to_group_id IS NULL)",
                name="ck_reenrollment_change_target"),
        )
        op.create_index("uq_reenrollment_change_pending", CHANGES, ["request_id"], unique=True,
                        sqlite_where=_PENDING, postgresql_where=_PENDING)
        op.create_index("ix_reenrollment_changes_status_created", CHANGES, ["status", "created_at", "id"])
        for column in ("request_id", "item_id", "from_group_id", "to_group_id", "created_by_id", "resolved_by_id",
                       "assigned_to_id"):
            op.create_index(f"ix_{CHANGES}_{column}", CHANGES, [column])
    if EVENTS not in existing:
        op.create_table(
            EVENTS,
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("change_id", sa.Integer(), sa.ForeignKey(f"{CHANGES}.id", ondelete="CASCADE"), nullable=False),
            sa.Column("kind", sa.String(20), nullable=False),
            _user("actor_user_id"),
            sa.Column("actor_name", sa.String(200), nullable=False),
            sa.Column("message", sa.Text(), nullable=True),
            sa.Column("details", sa.JSON(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.CheckConstraint("kind IN ('created', 'completed', 'rejected', 'cancelled', 'assigned', 'unassigned', "
                               "'note', 'amount_decided')", name="ck_reenrollment_change_event_kind"),
        )
        for column in ("change_id", "actor_user_id"):
            op.create_index(f"ix_{EVENTS}_{column}", EVENTS, [column])


def _ticket_partial_indexes() -> None:
    """SQLite rebuilds a table to change a check and loses the condition of its partial unique indexes."""
    open_only = sa.text("status = 'abierto'")
    for name, columns in (
        ("uq_financial_ticket_open_request", ["reenrollment_request_id", "kind"]),
        ("uq_financial_ticket_open_enrollment", ["intensive_enrollment_id", "kind"]),
        ("uq_financial_ticket_open_course", ["intensive_course_id", "student_id", "kind"]),
    ):
        op.drop_index(name, table_name=TICKETS)
        op.create_index(name, TICKETS, columns, unique=True, sqlite_where=open_only, postgresql_where=open_only)


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    _create_tables(set(inspector.get_table_names()))
    present = {column["name"] for column in inspector.get_columns(WINDOWS)}
    for name in WINDOW_DATES:
        if name not in present:
            op.add_column(WINDOWS, sa.Column(name, sa.Date(), nullable=True))

    columns = {column["name"] for column in inspector.get_columns(TICKETS)}
    checks = {check["name"] for check in inspector.get_check_constraints(TICKETS)}
    links_change = any(fk["referred_table"] == CHANGES for fk in inspector.get_foreign_keys(TICKETS))
    with op.batch_alter_table(TICKETS) as batch:
        if "reenrollment_change_id" not in columns:
            batch.add_column(sa.Column("reenrollment_change_id", sa.Integer(), nullable=True))
        if "amount_choice" not in columns:
            batch.add_column(sa.Column("amount_choice", sa.String(10), nullable=True))
        if "lapsed_document" not in columns:
            batch.add_column(sa.Column("lapsed_document", sa.JSON(), nullable=True))
        if not links_change:
            batch.create_foreign_key(CHANGE_FK, CHANGES, ["reenrollment_change_id"], ["id"], ondelete="CASCADE")
        if KIND_CHECK in checks:
            batch.drop_constraint(KIND_CHECK, type_="check")
        batch.create_check_constraint(KIND_CHECK, f"kind IN ({_OLD_KINDS}, '{ADJUSTMENT}', '{LAPSED}')")
        if RESOLUTION_CHECK in checks:
            batch.drop_constraint(RESOLUTION_CHECK, type_="check")
        batch.create_check_constraint(RESOLUTION_CHECK, _resolution(f"{_OLD_SOURCES}, 'documento'"))
        if AMOUNT_CHECK not in checks:
            batch.create_check_constraint(AMOUNT_CHECK, _AMOUNT)
        if LAPSED_CHECK not in checks:
            batch.create_check_constraint(LAPSED_CHECK, f"(lapsed_document IS NOT NULL) = (kind = '{LAPSED}')")
    if CHANGE_INDEX not in {index["name"] for index in sa.inspect(op.get_bind()).get_indexes(TICKETS)}:
        op.create_index(CHANGE_INDEX, TICKETS, ["reenrollment_change_id"])
    if op.get_bind().dialect.name == "sqlite":
        _ticket_partial_indexes()


def downgrade() -> None:
    bind = op.get_bind()
    used = bind.scalar(sa.text(
        f"SELECT (SELECT count(*) FROM {CHANGES}) + (SELECT count(*) FROM {TICKETS} WHERE kind IN ('{ADJUSTMENT}', '{LAPSED}'))"
        f" + (SELECT count(*) FROM {WINDOWS} WHERE group_changes_until IS NOT NULL OR withdrawals_until IS NOT NULL)"))
    if used:
        raise RuntimeError(f"Cannot downgrade {revision}: {used} rows use the changes after re-enrollment")
    op.drop_index(CHANGE_INDEX, table_name=TICKETS)
    links = [fk["name"] for fk in sa.inspect(bind).get_foreign_keys(TICKETS) if fk["referred_table"] == CHANGES]
    with op.batch_alter_table(TICKETS) as batch:
        batch.drop_constraint(LAPSED_CHECK, type_="check")
        batch.drop_constraint(AMOUNT_CHECK, type_="check")
        batch.drop_constraint(KIND_CHECK, type_="check")
        batch.create_check_constraint(KIND_CHECK, f"kind IN ({_OLD_KINDS})")
        batch.drop_constraint(RESOLUTION_CHECK, type_="check")
        batch.create_check_constraint(RESOLUTION_CHECK, _resolution(_OLD_SOURCES))
        for name in links:
            if name:
                batch.drop_constraint(name, type_="foreignkey")
        for name in TICKET_COLUMNS:
            batch.drop_column(name)
    if bind.dialect.name == "sqlite":
        _ticket_partial_indexes()
    op.drop_table(EVENTS)
    op.drop_table(CHANGES)
    with op.batch_alter_table(WINDOWS) as batch:
        for name in WINDOW_DATES:
            batch.drop_column(name)
