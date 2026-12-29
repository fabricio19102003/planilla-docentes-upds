"""payment concepts per period, plantilla mapping, joint cuts and financial tickets

Revision ID: b2d4f6a8c0e3
Revises: a1c3e5f7b9d2

Additive (enrollment-order S2-S5). Four new tables start empty (the concepts of a period are seeded by the
application when it is first needed) and ``payment_portal_imports`` gains nullable columns: the receipts already there
keep their data and are not cuts of any period. The downgrade drops what was added, with its data.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "b2d4f6a8c0e3"
down_revision: Union[str, None] = "a1c3e5f7b9d2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

IMPORTS = "payment_portal_imports"
IMPORT_COLUMNS = (
    ("report_date", sa.DateTime()), ("digest", sa.String(64)), ("files_digest", sa.String(64)),
    ("files", sa.JSON()), ("summary", sa.JSON()),
)
DIGEST_INDEX = "uq_payment_portal_import_digest"
NEW_TABLES = ("payment_concepts", "payment_plantilla_mappings", "payment_portal_cut_periods", "financial_tickets")

BY_REGISTRO = "resolved_via IS NOT NULL AND resolved_via = 'registro'"
ASKS_PAYMENT = f"{BY_REGISTRO} AND kind IN ('pago_fuera_de_plazo', 'curso_no_abierto', 'pago_sin_inscripcion')"
MAY_SAY_PAYMENT = f"({ASKS_PAYMENT}) OR (decision IS NOT NULL AND decision = 'release')"
PLAN_CODES = ("'sin_beca', 'beca_desafio', 'beca_fundador', 'dif_20', 'dif_50', "
              "'reprobada_1', 'reprobada_2', 'reprobada_3'")


def _timestamps():
    return [sa.Column(name, sa.DateTime(), server_default=sa.func.now(), nullable=False)
            for name in ("created_at", "updated_at")]


def _user(name):
    return sa.Column(name, sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True)


def _period(nullable=False):
    return [sa.Column(name, sa.Integer(), nullable=nullable) for name in ("payment_year", "payment_period")]


def upgrade() -> None:
    for name, type_ in IMPORT_COLUMNS:
        op.add_column(IMPORTS, sa.Column(name, type_, nullable=True))
    op.create_index(DIGEST_INDEX, IMPORTS, ["digest"], unique=True)

    op.create_table(
        "payment_concepts",
        sa.Column("id", sa.Integer(), primary_key=True),
        *_period(),
        sa.Column("code", sa.String(30), nullable=False),
        sa.Column("amount", sa.Numeric(10, 2), nullable=False),
        sa.Column("cuotas", sa.Integer(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("applies_to", sa.String(10), nullable=False),
        *_timestamps(),
        sa.UniqueConstraint("payment_year", "payment_period", "code", name="uq_payment_concept_period_code"),
        sa.CheckConstraint("payment_year BETWEEN 2000 AND 2100 AND payment_period BETWEEN 1 AND 9",
                           name="ck_payment_concept_period"),
        sa.CheckConstraint(f"code IN ({PLAN_CODES}, 'carnet_universitario', 'rotacion', 'otro')",
                           name="ck_payment_concept_code"),
        sa.CheckConstraint("amount > 0 OR code = 'otro'", name="ck_payment_concept_amount"),
        sa.CheckConstraint("cuotas BETWEEN 1 AND 12", name="ck_payment_concept_cuotas"),
        sa.CheckConstraint("applies_to IN ('plan', 'todos', 'asignados')", name="ck_payment_concept_applies_to"),
        sa.CheckConstraint(f"(code IN ({PLAN_CODES})) = (applies_to = 'plan')",
                           name="ck_payment_concept_plan_applies"),
    )
    op.create_table(
        "payment_plantilla_mappings",
        sa.Column("id", sa.Integer(), primary_key=True),
        *_period(),
        sa.Column("plantilla_key", sa.String(80), nullable=False),
        sa.Column("plantilla", sa.String(80), nullable=False),
        sa.Column("concept_code", sa.String(30), nullable=False),
        _user("updated_by"),
        *_timestamps(),
        sa.UniqueConstraint("payment_year", "payment_period", "plantilla_key", name="uq_payment_plantilla_mapping"),
        sa.ForeignKeyConstraint(
            ["payment_year", "payment_period", "concept_code"],
            ["payment_concepts.payment_year", "payment_concepts.payment_period", "payment_concepts.code"],
            name="fk_payment_plantilla_mapping_concept", ondelete="RESTRICT"),
    )
    op.create_table(
        "payment_portal_cut_periods",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("import_id", sa.Integer(), sa.ForeignKey(f"{IMPORTS}.id", ondelete="CASCADE"), nullable=False),
        *_period(),
        sa.Column("is_complete", sa.Boolean(), nullable=False),
        sa.UniqueConstraint("import_id", "payment_year", "payment_period", name="uq_payment_portal_cut_period"),
    )
    op.create_index("ix_payment_portal_cut_periods_complete", "payment_portal_cut_periods",
                    ["payment_year", "payment_period", "is_complete", "import_id"])
    op.create_table(
        "financial_tickets",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("student_id", sa.Integer(), sa.ForeignKey("students.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("reenrollment_request_id", sa.Integer(),
                  sa.ForeignKey("reenrollment_requests.id", ondelete="CASCADE"), nullable=True),
        sa.Column("intensive_enrollment_id", sa.Integer(),
                  sa.ForeignKey("intensive_enrollments.id", ondelete="CASCADE"), nullable=True),
        sa.Column("intensive_course_id", sa.Integer(),
                  sa.ForeignKey("intensive_courses.id", ondelete="CASCADE"), nullable=True),
        *_period(nullable=True),
        sa.Column("expected", sa.JSON(), nullable=False),
        sa.Column("assigned", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(10), nullable=False),
        sa.Column("resolved_via", sa.String(10), nullable=True),
        _user("resolved_by_id"),
        sa.Column("resolution_reason", sa.String(500), nullable=True),
        sa.Column("payment_outcome", sa.String(10), nullable=True),
        sa.Column("covered_payments", sa.JSON(), nullable=True),
        sa.Column("accepted", sa.JSON(), nullable=True),
        sa.Column("outcome_history", sa.JSON(), nullable=True),
        sa.Column("decision", sa.String(10), nullable=True),
        sa.Column("extended_until", sa.Date(), nullable=True),
        sa.Column("resolved_at", sa.DateTime(), nullable=True),
        _user("assigned_to_id"),
        sa.Column("opened_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint("kind IN ('plan_distinto', 'cobro_faltante', 'pago_fuera_de_plazo', 'curso_no_abierto', "
                           "'pago_sin_inscripcion', 'plazo_vencido')", name="ck_financial_ticket_kind"),
        sa.CheckConstraint("status IN ('abierto', 'resuelto')", name="ck_financial_ticket_status"),
        sa.CheckConstraint(
            "(CASE WHEN reenrollment_request_id IS NULL THEN 0 ELSE 1 END) + "
            "(CASE WHEN intensive_enrollment_id IS NULL THEN 0 ELSE 1 END) + "
            "(CASE WHEN intensive_course_id IS NULL THEN 0 ELSE 1 END) = 1", name="ck_financial_ticket_source"),
        sa.CheckConstraint(
            "(status = 'abierto' AND resolved_via IS NULL AND resolved_at IS NULL) OR "
            "(status = 'resuelto' AND resolved_via IS NOT NULL AND resolved_at IS NOT NULL AND "
            "resolved_via IN ('reporte', 'registro'))", name="ck_financial_ticket_resolution"),
        sa.CheckConstraint("resolved_via IS NULL OR resolved_via <> 'registro' OR resolution_reason IS NOT NULL",
                           name="ck_financial_ticket_reason"),
        sa.CheckConstraint(
            f"(payment_outcome IS NULL AND NOT ({ASKS_PAYMENT})) OR (payment_outcome IS NOT NULL AND "
            f"payment_outcome IN ('usable', 'not_usable') AND ({MAY_SAY_PAYMENT}))",
            name="ck_financial_ticket_payment"),
        sa.CheckConstraint(
            f"CASE WHEN kind = 'plazo_vencido' AND {BY_REGISTRO} THEN decision IS NOT NULL AND "
            "decision IN ('release', 'extend') ELSE decision IS NULL END", name="ck_financial_ticket_decision"),
        sa.CheckConstraint("(extended_until IS NOT NULL) = (decision IS NOT NULL AND decision = 'extend')",
                           name="ck_financial_ticket_extension"),
    )
    open_only = sa.text("status = 'abierto'")
    for name, columns in (("uq_financial_ticket_open_request", ["reenrollment_request_id", "kind"]),
                          ("uq_financial_ticket_open_enrollment", ["intensive_enrollment_id", "kind"]),
                          ("uq_financial_ticket_open_course", ["intensive_course_id", "student_id", "kind"])):
        op.create_index(name, "financial_tickets", columns, unique=True,
                        sqlite_where=open_only, postgresql_where=open_only)
    op.create_index("ix_financial_tickets_status_opened", "financial_tickets", ["status", "opened_at", "id"])
    for column in ("reenrollment_request_id", "intensive_enrollment_id"):
        op.create_index(f"ix_financial_tickets_{column}", "financial_tickets", [column])
    op.create_index("ix_financial_tickets_student_id", "financial_tickets", ["student_id"])
    op.create_index("ix_financial_tickets_intensive_course_id", "financial_tickets", ["intensive_course_id"])
    op.create_index("ix_financial_tickets_assigned_to_id", "financial_tickets", ["assigned_to_id"])


def downgrade() -> None:
    for table in reversed(NEW_TABLES):
        op.drop_table(table)
    op.drop_index(DIGEST_INDEX, table_name=IMPORTS)
    for name, _type in reversed(IMPORT_COLUMNS):
        op.drop_column(IMPORTS, name)
