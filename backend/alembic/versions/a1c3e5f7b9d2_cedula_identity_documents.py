"""cédula de identidad submissions with their back file

Revision ID: a1c3e5f7b9d2
Revises: f7a9c1e3b5d8

Additive (enrollment-order S1). ``student_migration_submissions`` gains the four nullable ``back_*`` columns, accepts
the ``cedula_identidad`` alternative and checks which rows may have a back file: a cédula must, the two-sided migratory
documents may (the ones already sent with one side stay valid) and the entry sheet may not. Existing rows need no change.
Compatible pre-existing columns and constraints are adopted. The downgrade refuses while there is any cédula or any back
file, so it never loses a document; otherwise it restores the previous schema and keeps every row.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "a1c3e5f7b9d2"
down_revision: Union[str, None] = "f7a9c1e3b5d8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLE = "student_migration_submissions"
CEDULA = "cedula_identidad"
COLUMNS = {
    "back_file_path": sa.String(500),
    "back_original_name": sa.String(255),
    "back_content_type": sa.String(100),
    "back_size_bytes": sa.BigInteger(),
}
ALTERNATIVE_CHECK = "ck_student_migration_submission_alternative"
BACK_CHECK = "ck_student_migration_submission_back_file"
IN_REVIEW_INDEX = "uq_student_migration_submission_in_review"
MIGRATORY = "'visto_fronterizo', 'documento_mercosur', 'constancia_tramite'"
TWO_SIDED = f"'visto_fronterizo', 'documento_mercosur', '{CEDULA}'"
_PRESENT = " AND ".join(f"{name} IS NOT NULL" for name in COLUMNS)
_ABSENT = " AND ".join(f"{name} IS NULL" for name in COLUMNS)
BACK_CONDITION = f"(alternative IN ({TWO_SIDED}) AND {_PRESENT}) OR (alternative <> '{CEDULA}' AND {_ABSENT})"


def _table(cedula: bool) -> sa.Table:
    """The table before (``cedula=False``) or after this revision, to rebuild it on SQLite: reflecting it there loses
    the partial index condition and garbles the column check ``f7a9c1e3b5d8`` added."""
    metadata = sa.MetaData()
    for name in ("students", "users"):
        sa.Table(name, metadata, sa.Column("id", sa.Integer(), primary_key=True))
    alternatives = f"{MIGRATORY}, '{CEDULA}'" if cedula else MIGRATORY
    extra = [sa.Column(name, type_, nullable=True) for name, type_ in COLUMNS.items()] if cedula else []
    if cedula:
        extra.append(sa.CheckConstraint(BACK_CONDITION, name=BACK_CHECK))
    table = sa.Table(
        TABLE, metadata,
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("student_id", sa.Integer(), sa.ForeignKey("students.id", ondelete="CASCADE"), nullable=False,
                  index=True),
        sa.Column("alternative", sa.String(30), nullable=False),
        sa.Column("file_path", sa.String(500), nullable=False),
        sa.Column("original_name", sa.String(255), nullable=False),
        sa.Column("content_type", sa.String(100), nullable=False),
        sa.Column("size_bytes", sa.BigInteger(), nullable=False),
        sa.Column("status", sa.String(20), nullable=False, server_default="en_revision"),
        sa.Column("rejection_reason", sa.Text(), nullable=True),
        sa.Column("expires_on", sa.Date(), nullable=True),
        sa.Column("reviewed_by", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.Column("issued_on", sa.Date(), nullable=True),
        sa.Column("decision_source", sa.String(20), nullable=True),
        sa.Column("consent_version", sa.String(20), nullable=True),
        sa.Column("consented_at", sa.DateTime(), nullable=True),
        sa.CheckConstraint(f"alternative IN ({alternatives})", name=ALTERNATIVE_CHECK),
        sa.CheckConstraint("status IN ('en_revision', 'aprobado', 'rechazado')",
                           name="ck_student_migration_submission_status"),
        sa.CheckConstraint("decision_source IN ('registro', 'automatica')",
                           name="ck_student_migration_submission_decision_source"),
        *extra,
    )
    sa.Index(IN_REVIEW_INDEX, table.c.student_id, unique=True, sqlite_where=sa.text("status = 'en_revision'"),
             postgresql_where=sa.text("status = 'en_revision'"))
    return table


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    columns = {column["name"]: column for column in inspector.get_columns(TABLE)}
    for name, type_ in COLUMNS.items():
        found = columns.get(name)
        if found is not None and (not isinstance(found["type"], type(type_)) or not found["nullable"]):
            raise RuntimeError(f"Incompatible pre-existing {TABLE}.{name} column")
    checks = {check["name"]: check["sqltext"] for check in inspector.get_check_constraints(TABLE)}
    missing = {name: type_ for name, type_ in COLUMNS.items() if name not in columns}
    accepts_cedula = CEDULA in checks.get(ALTERNATIVE_CHECK, "")

    if accepts_cedula and BACK_CHECK in checks and not missing:
        return
    if bind.dialect.name == "sqlite":
        # The rebuild copies the previous columns only, so the back columns are added (or added again, empty).
        with op.batch_alter_table(TABLE, recreate="always", copy_from=_table(cedula=False)) as batch:
            for name, type_ in COLUMNS.items():
                batch.add_column(sa.Column(name, type_, nullable=True))
            batch.drop_constraint(ALTERNATIVE_CHECK, type_="check")
            batch.create_check_constraint(ALTERNATIVE_CHECK, f"alternative IN ({MIGRATORY}, '{CEDULA}')")
            batch.create_check_constraint(BACK_CHECK, BACK_CONDITION)
        return
    for name, type_ in missing.items():
        op.add_column(TABLE, sa.Column(name, type_, nullable=True))
    if not accepts_cedula:
        op.drop_constraint(ALTERNATIVE_CHECK, TABLE, type_="check")
        op.create_check_constraint(ALTERNATIVE_CHECK, TABLE, f"alternative IN ({MIGRATORY}, '{CEDULA}')")
    if BACK_CHECK not in checks:
        op.create_check_constraint(BACK_CHECK, TABLE, BACK_CONDITION)


def downgrade() -> None:
    bind = op.get_bind()
    lost = bind.scalar(sa.text(
        f"SELECT count(*) FROM {TABLE} WHERE alternative = :cedula OR back_file_path IS NOT NULL"), {"cedula": CEDULA})
    if lost:
        raise RuntimeError(
            f"Restore an explicitly approved backup instead; {lost} cédula or two-sided submission(s) would be lost.")
    # "auto" alters the table on PostgreSQL; SQLite needs the explicit definition to rebuild it.
    sqlite = bind.dialect.name == "sqlite"
    with op.batch_alter_table(TABLE, recreate="always" if sqlite else "auto",
                              copy_from=_table(cedula=True) if sqlite else None) as batch:
        batch.drop_constraint(BACK_CHECK, type_="check")
        batch.drop_constraint(ALTERNATIVE_CHECK, type_="check")
        batch.create_check_constraint(ALTERNATIVE_CHECK, f"alternative IN ({MIGRATORY})")
        for name in reversed(list(COLUMNS)):
            batch.drop_column(name)
