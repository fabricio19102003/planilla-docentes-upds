"""payment control by period

Revision ID: e7a9c1d3f5b8
Revises: c5e7a9b1d3f6

The payment portal reports one plantilla per scholarship category and puts the period in «Año» / «Periodo», so the
completion gate looks at every plantilla of the window's period instead of a configured plantilla name
(payment-plantillas-by-period S1, S2). Cuotas keep their period and number; windows keep their payment period, filled
from their term. The plantilla names configured before are dropped; the upgrade refuses if any window had one.
"""
import re
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "e7a9c1d3f5b8"
down_revision: Union[str, None] = "c5e7a9b1d3f6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TERM = re.compile(r"\s*(I|II)/([0-9]{4})\s*", re.IGNORECASE)


def _configured(value) -> bool:
    return value not in (None, "", "[]", [])


def upgrade() -> None:
    connection = op.get_bind()
    windows = connection.execute(sa.text(
        "SELECT id, term_code, new_plantilla, previous_plantillas FROM reenrollment_windows")).all()
    configured = [w.id for w in windows if _configured(w.new_plantilla) or _configured(w.previous_plantillas)]
    if configured:
        raise RuntimeError(
            f"Re-enrollment windows {configured} have configured payment plantillas; clear them before this upgrade."
        )

    with op.batch_alter_table("payment_portal_installments") as batch:
        batch.add_column(sa.Column("anio", sa.Integer(), nullable=True))
        batch.add_column(sa.Column("periodo", sa.Integer(), nullable=True))
        batch.add_column(sa.Column("numero_cuota", sa.Integer(), nullable=True))
    with op.batch_alter_table("reenrollment_windows") as batch:
        batch.add_column(sa.Column("payment_year", sa.Integer(), nullable=True))
        batch.add_column(sa.Column("payment_period", sa.Integer(), nullable=True))
        batch.drop_column("new_plantilla")
        batch.drop_column("previous_plantillas")

    for window in windows:
        match = TERM.fullmatch(window.term_code or "")
        if match:
            connection.execute(
                sa.text("UPDATE reenrollment_windows SET payment_year = :year, payment_period = :period WHERE id = :id"),
                {"year": int(match.group(2)), "period": 1 if match.group(1).upper() == "I" else 2, "id": window.id},
            )


def downgrade() -> None:
    raise RuntimeError(
        "Restore an explicitly approved backup instead; the cuota periods and window payment periods would be lost."
    )
