"""base of the automatic review of migratory documents: tickets, verifications, decision source and consent

Revision ID: f7a9c1e3b5d8
Revises: e6b8d0f2a4c6

Additive (ai-migratory-review S11). ``student_migration_submissions`` gains ``issued_on``, ``decision_source``,
``consent_version`` and ``consented_at``; the rows already decided were decided by Registro. Two tables start empty:
the tickets (at most one open per submission) and the append-only verifications. Columns and tables that already exist
with a compatible definition are adopted. The columns are added with ALTER TABLE, never by rebuilding the table, so the
partial unique index of the submissions is kept on SQLite too. The downgrade drops what was added, with its data.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "f7a9c1e3b5d8"
down_revision: Union[str, None] = "e6b8d0f2a4c6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

SUBMISSIONS = "student_migration_submissions"
# name -> (type class, SQL appended to ADD COLUMN; "{timestamp}" differs per database)
SUBMISSION_COLUMNS = {
    "issued_on": (sa.Date, "DATE"),
    "decision_source": (sa.String, "VARCHAR(20) CONSTRAINT ck_student_migration_submission_decision_source "
                                   "CHECK (decision_source IN ('registro', 'automatica'))"),
    "consent_version": (sa.String, "VARCHAR(20)"),
    "consented_at": (sa.DateTime, "{timestamp}"),
}


def _tables(metadata: sa.MetaData) -> list[sa.Table]:
    sa.Table(SUBMISSIONS, metadata, sa.Column("id", sa.Integer(), primary_key=True))
    sa.Table("users", metadata, sa.Column("id", sa.Integer(), primary_key=True))

    def submission_id(**kwargs):
        return sa.Column("submission_id", sa.Integer(), sa.ForeignKey(f"{SUBMISSIONS}.id", ondelete="CASCADE"),
                         nullable=False, **kwargs)

    def user(name):
        return sa.Column(name, sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True)

    tickets = sa.Table(
        "student_migration_tickets", metadata,
        sa.Column("id", sa.Integer(), primary_key=True),
        submission_id(),
        sa.Column("status", sa.String(10), nullable=False, server_default="abierto"),
        sa.Column("origin", sa.String(20), nullable=False),
        sa.Column("reasons", sa.JSON(), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        user("opened_by"),
        sa.Column("opened_at", sa.DateTime(), nullable=False),
        user("resolved_by"),
        sa.Column("resolved_at", sa.DateTime(), nullable=True),
        sa.CheckConstraint("status IN ('abierto', 'resuelto')", name="ck_student_migration_ticket_status"),
        sa.CheckConstraint("origin IN ('verificacion', 'reapertura')", name="ck_student_migration_ticket_origin"),
    )
    sa.Index("uq_student_migration_ticket_open", tickets.c.submission_id, unique=True,
             postgresql_where=sa.text("status = 'abierto'"), sqlite_where=sa.text("status = 'abierto'"))
    verifications = sa.Table(
        "student_migration_verifications", metadata,
        sa.Column("id", sa.Integer(), primary_key=True),
        submission_id(index=True),
        sa.Column("mode", sa.String(10), nullable=False),
        sa.Column("outcome", sa.String(10), nullable=False),
        sa.Column("reasons", sa.JSON(), nullable=False),
        sa.Column("extracted", sa.JSON(), nullable=False),
        sa.Column("provider", sa.String(50), nullable=False),
        sa.Column("model", sa.String(100), nullable=False),
        sa.Column("rules_version", sa.String(20), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("mode IN ('sombra', 'activa')", name="ck_student_migration_verification_mode"),
        sa.CheckConstraint("outcome IN ('aprobar', 'rechazar', 'ticket')",
                           name="ck_student_migration_verification_outcome"),
    )
    return [tickets, verifications]


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    columns = {column["name"]: column for column in inspector.get_columns(SUBMISSIONS)}
    tables = _tables(sa.MetaData())
    existing_tables = set(inspector.get_table_names())
    for name, (type_, _ddl) in SUBMISSION_COLUMNS.items():
        found = columns.get(name)
        if found is not None and (not isinstance(found["type"], type_) or not found["nullable"]):
            raise RuntimeError(f"Incompatible pre-existing {SUBMISSIONS}.{name} column")
    for table in tables:
        if table.name in existing_tables:
            found = {column["name"] for column in inspector.get_columns(table.name)}
            if found != set(table.columns.keys()):
                raise RuntimeError(f"Incompatible pre-existing table {table.name}")

    timestamp = "TIMESTAMP" if bind.dialect.name == "postgresql" else "DATETIME"
    for name, (_type, ddl) in SUBMISSION_COLUMNS.items():
        if name not in columns:
            op.execute(f"ALTER TABLE {SUBMISSIONS} ADD COLUMN {name} {ddl.format(timestamp=timestamp)}")
    for table in tables:
        if table.name not in existing_tables:
            table.create(bind)
    op.execute(f"UPDATE {SUBMISSIONS} SET decision_source = 'registro' "
               "WHERE status IN ('aprobado', 'rechazado') AND decision_source IS NULL")


def downgrade() -> None:
    for table in reversed(_tables(sa.MetaData())):
        op.drop_table(table.name)
    for name in reversed(list(SUBMISSION_COLUMNS)):
        op.drop_column(SUBMISSIONS, name)
