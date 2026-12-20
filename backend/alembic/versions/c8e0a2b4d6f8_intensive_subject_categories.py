"""classify subjects as troncal or complementaria

Revision ID: c8e0a2b4d6f8
Revises: b7d9f1a3c5e8

Intensive courses limit what a student takes by the category of the subject. Adds the nullable ``category`` column to
``academic_subjects`` and classifies the existing subjects from the Medicina plan 510-01 list. The list is frozen here
(a migration must not depend on application code that changes later); backend/data/curricula/medicina-510-01-categories.json
is the editable source for seeding and tests/test_intensive_subject_limits.py checks that both stay equal. Only
subjects without a category are updated, so a choice an administrator already made is never overwritten, and no other
column or table is touched. The downgrade drops the column.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "c8e0a2b4d6f8"
down_revision: Union[str, None] = "b7d9f1a3c5e8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

CHECK = "ck_academic_subject_category"

TRONCALES = (
    "MRF 0100", "MRF 0110", "MRF 0120", "FUN 0100", "SCP 0100", "CBC 0100", "MRF 0200", "MRF 0210", "MRF 0220",
    "FUN 0200", "SCP 0200", "CBC 0200", "FUN 0300", "FUN 0310", "CBC 0300", "CIR 0300", "SCP 0300", "FUN 0400",
    "FUN 0410", "FUN 0420", "CBC 0400", "CIR 0400", "SCP 0400", "MED 0500", "SCP 0500", "ANP 0600", "MED 0600",
    "MED 0610", "MED 0620", "MED 0630", "MED 0640", "MED 0650", "MED 0660", "ANP 0700", "MED 0710", "MED 0720",
    "MED 0730", "MED 0740", "MED 0750", "MED 0800", "MED 0810", "SCP 0800", "MED 0950", "MED 0920", "CIR 0900",
    "MED 0910", "MED 0930", "MED 0960", "MED 0970", "CIR 0905", "SCP 1000",
)
COMPLEMENTARIAS = (
    "PSI 0135", "LIN 0130", "PSI 0200", "LIN 0230", "INF 0310", "LIN 0330", "INF 0410", "LIN 0430", "MED 0520",
    "MED 0510", "PSI 0500", "SVB 0500", "MED 0670", "MED 0760", "MED 0770", "SCP 0700", "MED 0820", "MED 0850",
    "CVB 0800", "GUA 0800", "MED 0940", "GUA 0900", "MED 0935", "SCP 0915", "SVB 0900",
)
# (system code, category) of the Medicina plan 510-01.
CATEGORIES = (
    *((code, "troncal") for code in TRONCALES),
    *((code, "complementaria") for code in COMPLEMENTARIAS),
)


def upgrade() -> None:
    with op.batch_alter_table("academic_subjects") as batch:
        batch.add_column(sa.Column("category", sa.String(20), nullable=True))
        batch.create_check_constraint(CHECK, "category IS NULL OR category IN ('troncal', 'complementaria')")
    connection = op.get_bind()
    update = sa.text("UPDATE academic_subjects SET category = :c WHERE code = :code AND category IS NULL")
    for code, category in CATEGORIES:
        connection.execute(update, {"c": category, "code": code})


def downgrade() -> None:
    with op.batch_alter_table("academic_subjects") as batch:
        batch.drop_constraint(CHECK, type_="check")
        batch.drop_column("category")
