"""add payment portal control to re-enrollment

Revision ID: c5e7a9b1d3f6
Revises: b4d6f8a0c2e5

The cuotas reported by the university payment portal (idempotent by cuota code, a payment is never reverted), the
receipt of each report import, and the plantillas of each re-enrollment window the completion gate looks at.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "c5e7a9b1d3f6"
down_revision: Union[str, None] = "b4d6f8a0c2e5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "payment_portal_installments",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("codigo_cuota", sa.String(80), nullable=False),
        sa.Column("plantilla", sa.String(80), nullable=False, index=True),
        sa.Column("documento_normalizado", sa.String(80), nullable=False, index=True),
        sa.Column("documento_original", sa.String(80), nullable=False),
        sa.Column("monto", sa.Numeric(10, 2), nullable=False),
        sa.Column("estado_reportado", sa.String(10), nullable=False),
        sa.Column("ever_paid", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("fecha_pago", sa.DateTime(), nullable=True),
        sa.Column("first_seen_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("codigo_cuota", name="uq_payment_portal_installment_code"),
    )
    op.create_table(
        "payment_portal_imports",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("file_name", sa.String(255), nullable=True),
        sa.Column("actor_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("counts", sa.JSON(), nullable=False),
        sa.Column("imported_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
    )
    op.add_column("reenrollment_windows", sa.Column("new_plantilla", sa.String(80), nullable=True))
    op.add_column(
        "reenrollment_windows",
        sa.Column("previous_plantillas", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
    )


def downgrade() -> None:
    raise RuntimeError(
        "Restore an explicitly approved backup instead; the imported cuotas and window plantillas would be lost."
    )
