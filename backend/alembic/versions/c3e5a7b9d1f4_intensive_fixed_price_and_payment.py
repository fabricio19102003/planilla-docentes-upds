"""intensive courses: one fixed price, payment before enrollment and coverage of the teacher's pay

Revision ID: c3e5a7b9d1f4
Revises: b2d4f6a8c0e3

enrollment-order S7-S13. The margin, price limits, minimum and capacity go away. A course gets its own price (the one
fixed at closing, else the settings price) and payment deadline; closed courses count as confirmed. Enrollments already
pendiente stay enrolled and new ones start por_pagar. Each plantilla charges one course only (S24): the upgrade stops
before changing anything when two courses share one, so that a person picks which keeps it.

The downgrade restores the old columns with safe defaults (capacity 1000, minimum 5, margin 1.10, prices 1200-1600),
takes the final price of closed courses from their price and turns por_pagar requests into pendiente, the only state
the old schema has for a request. Prices, deadlines and enrollment dates are lost.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

from app.services.payment_portal_report import plantilla_key


revision: str = "c3e5a7b9d1f4"
down_revision: Union[str, None] = "b2d4f6a8c0e3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

SETTINGS = "intensive_course_settings"
COURSES = "intensive_courses"
ENROLLMENTS = "intensive_enrollments"
EVENTS = "intensive_enrollment_events"
DEFAULT_PRICE = "1650"
PAYMENT_DAYS = 3
STATUS_CHECK = "ck_intensive_enrollment_status"
KIND_CHECK = "ck_intensive_enrollment_event_kind"
STATUSES = ("pendiente", "observada", "realizada", "anulada")
KINDS = ("submitted", "cancelled", "completed", "observed", "reopened", "assigned", "unassigned", "note")


def _in_list(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN (" + ", ".join(f"'{value}'" for value in values) + ")"


def _batch(table: str):
    # SQLite cannot alter constraints in place; "always" rebuilds the table there and PostgreSQL ALTERs directly.
    recreate = "always" if op.get_bind().dialect.name == "sqlite" else "auto"
    return op.batch_alter_table(table, recreate=recreate)


def _set_checks(statuses: tuple[str, ...], default: str, kinds: tuple[str, ...]) -> None:
    with _batch(ENROLLMENTS) as batch:
        batch.drop_constraint(STATUS_CHECK, type_="check")
        batch.create_check_constraint(STATUS_CHECK, _in_list("status", statuses))
        batch.alter_column("status", existing_type=sa.String(12), existing_nullable=False, server_default=default)
    with _batch(EVENTS) as batch:
        batch.drop_constraint(KIND_CHECK, type_="check")
        batch.create_check_constraint(KIND_CHECK, _in_list("kind", kinds))


PLANTILLA_INDEX = "uq_intensive_course_plantilla"


def _plantilla_keys() -> dict[int, str]:
    """Course id -> normalized plantilla; refuses when two courses share one."""
    rows = op.get_bind().execute(sa.text(
        f"SELECT id, payment_plantilla FROM {COURSES} WHERE payment_plantilla IS NOT NULL ORDER BY id")).all()
    keys = {course_id: plantilla_key(name) for course_id, name in rows if plantilla_key(name)}
    shared = sorted(course_id for course_id, key in keys.items() if list(keys.values()).count(key) > 1)
    if shared:
        raise RuntimeError(f"Cannot upgrade to {revision}: courses {shared} share a payment plantilla; give each "
                           "course its own plantilla (or none) and run the migration again")
    return keys


def upgrade() -> None:
    keys = _plantilla_keys()
    with _batch(SETTINGS) as batch:
        batch.drop_constraint("ck_intensive_settings_factor", type_="check")
        batch.drop_constraint("ck_intensive_settings_prices", type_="check")
        for column in ("margin_factor", "min_price", "max_price"):
            batch.drop_column(column)
        batch.add_column(sa.Column("price", sa.Numeric(10, 2), nullable=False, server_default=DEFAULT_PRICE))
        batch.add_column(sa.Column("enrollment_starts_on", sa.Date(), nullable=True))
        batch.add_column(sa.Column("enrollment_ends_on", sa.Date(), nullable=True))
        batch.add_column(sa.Column("payment_days", sa.Integer(), nullable=False, server_default=str(PAYMENT_DAYS)))
        batch.create_check_constraint("ck_intensive_settings_price", "price > 0")
        batch.create_check_constraint("ck_intensive_settings_payment_days", "payment_days BETWEEN 0 AND 60")
        batch.create_check_constraint(
            "ck_intensive_settings_dates",
            "(enrollment_starts_on IS NULL AND enrollment_ends_on IS NULL) OR "
            "(enrollment_starts_on IS NOT NULL AND enrollment_ends_on IS NOT NULL "
            "AND enrollment_ends_on >= enrollment_starts_on)")

    with _batch(COURSES) as batch:
        batch.add_column(sa.Column("price", sa.Numeric(10, 2), nullable=True))
        batch.add_column(sa.Column("payment_ends_on", sa.Date(), nullable=True))
        batch.add_column(sa.Column("covered_at", sa.DateTime(), nullable=True))
        batch.add_column(sa.Column("payment_plantilla_key", sa.Text(), nullable=True))
    for course_id, key in keys.items():
        op.execute(sa.text(f"UPDATE {COURSES} SET payment_plantilla_key = :key WHERE id = :id")
                   .bindparams(key=key, id=course_id))
    deadline = (f"date(enrollment_ends_on, '+{PAYMENT_DAYS} days')" if op.get_bind().dialect.name == "sqlite"
                else f"enrollment_ends_on + {PAYMENT_DAYS}")
    op.execute(
        f"UPDATE {COURSES} SET payment_ends_on = {deadline}, "
        f"price = COALESCE(final_price, (SELECT price FROM {SETTINGS} WHERE id = 1), {DEFAULT_PRICE}), "
        "covered_at = CASE WHEN status = 'closed' THEN COALESCE(closed_at, updated_at) END")
    with _batch(COURSES) as batch:
        batch.alter_column("price", existing_type=sa.Numeric(10, 2), nullable=False)
        batch.alter_column("payment_ends_on", existing_type=sa.Date(), nullable=False)
        for check in ("ck_intensive_course_closed_price", "ck_intensive_course_capacity",
                      "ck_intensive_course_min_enrolled"):
            batch.drop_constraint(check, type_="check")
        for column in ("capacity", "min_enrolled", "final_price"):
            batch.drop_column(column)
        batch.create_check_constraint("ck_intensive_course_closed_count",
                                      "status = 'open' OR final_enrolled IS NOT NULL")
        batch.create_check_constraint("ck_intensive_course_price", "price > 0")
        batch.create_check_constraint("ck_intensive_course_payment_date", "payment_ends_on >= enrollment_ends_on")

    op.create_index(PLANTILLA_INDEX, COURSES, ["payment_plantilla_key"], unique=True)

    _set_checks(("por_pagar", *STATUSES), "por_pagar", ("enrolled", *KINDS))


def downgrade() -> None:
    op.execute(f"UPDATE {EVENTS} SET kind = 'submitted' WHERE kind = 'enrolled'")
    op.execute(f"UPDATE {ENROLLMENTS} SET status = 'pendiente' WHERE status = 'por_pagar'")
    _set_checks(STATUSES, "pendiente", KINDS)
    op.drop_index(PLANTILLA_INDEX, table_name=COURSES)

    with _batch(COURSES) as batch:
        batch.add_column(sa.Column("capacity", sa.Integer(), nullable=False, server_default="1000"))
        batch.add_column(sa.Column("min_enrolled", sa.Integer(), nullable=False, server_default="5"))
        batch.add_column(sa.Column("final_price", sa.Integer(), nullable=True))
    op.execute(f"UPDATE {COURSES} SET final_price = CAST(ROUND(price) AS INTEGER) WHERE status <> 'open'")
    with _batch(COURSES) as batch:
        batch.alter_column("capacity", existing_type=sa.Integer(), existing_nullable=False, server_default=None)
        for check in ("ck_intensive_course_closed_count", "ck_intensive_course_price",
                      "ck_intensive_course_payment_date"):
            batch.drop_constraint(check, type_="check")
        for column in ("price", "payment_ends_on", "covered_at", "payment_plantilla_key"):
            batch.drop_column(column)
        batch.create_check_constraint(
            "ck_intensive_course_closed_price",
            "status = 'open' OR (final_enrolled IS NOT NULL AND final_price IS NOT NULL)")
        batch.create_check_constraint("ck_intensive_course_capacity", "capacity >= 1")
        batch.create_check_constraint("ck_intensive_course_min_enrolled", "min_enrolled >= 1")

    with _batch(SETTINGS) as batch:
        for check in ("ck_intensive_settings_price", "ck_intensive_settings_payment_days",
                      "ck_intensive_settings_dates"):
            batch.drop_constraint(check, type_="check")
        for column in ("price", "enrollment_starts_on", "enrollment_ends_on", "payment_days"):
            batch.drop_column(column)
        batch.add_column(sa.Column("margin_factor", sa.Numeric(6, 3), nullable=False, server_default="1.10"))
        batch.add_column(sa.Column("min_price", sa.Integer(), nullable=False, server_default="1200"))
        batch.add_column(sa.Column("max_price", sa.Integer(), nullable=False, server_default="1600"))
        batch.create_check_constraint("ck_intensive_settings_factor", "margin_factor >= 1")
        batch.create_check_constraint("ck_intensive_settings_prices", "min_price > 0 AND min_price <= max_price")
