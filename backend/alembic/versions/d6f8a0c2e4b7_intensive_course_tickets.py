"""intensive courses with class schedule, minimum enrollment, payment plantilla and enrollment tickets

Revision ID: d6f8a0c2e4b7
Revises: c5e7f9b1d3a4

Courses get class dates, a weekly schedule (``intensive_course_blocks``), a minimum of enrolled students (5 for
existing courses), the payment-portal plantilla that pays them and the ``cancelled`` status with its reason. Each
enrollment becomes a ticket like a re-enrollment request: status, observation, handler, assignee and a history table.
Existing enrollments become ``pendiente`` tickets with a «submitted» event at ``enrolled_at``; existing courses keep
no class dates and no plantilla (staff fill them in).

(course, student) stays unique: a student who enrolls again after cancelling reactivates the same row.

The downgrade is lossy by nature: schedules, tickets' history and annulled enrollments (which did not exist before:
cancelling used to delete the row) are dropped and cancelled courses go back to ``closed``.
"""
from datetime import datetime
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "d6f8a0c2e4b7"
down_revision: Union[str, None] = "c5e7f9b1d3a4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

COURSES = "intensive_courses"
ENROLLMENTS = "intensive_enrollments"
BLOCKS = "intensive_course_blocks"
EVENTS = "intensive_enrollment_events"
COURSE_STATUS = "ck_intensive_course_status"
ENROLLMENT_STATUSES = ("pendiente", "observada", "realizada", "anulada")
OBSERVATION_REASONS = ("documentos", "pago_pendiente", "otro", "curso_cancelado")
EVENT_KINDS = ("submitted", "cancelled", "completed", "observed", "reopened", "assigned", "unassigned", "note")


def _in_list(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN (" + ", ".join(f"'{value}'" for value in values) + ")"


def _batch(table: str):
    # SQLite cannot alter constraints in place; "always" rebuilds the table there and PostgreSQL ALTERs directly.
    recreate = "always" if op.get_bind().dialect.name == "sqlite" else "auto"
    return op.batch_alter_table(table, recreate=recreate)


def upgrade() -> None:
    with _batch(COURSES) as batch:
        batch.add_column(sa.Column("classes_start_on", sa.Date(), nullable=True))
        batch.add_column(sa.Column("classes_end_on", sa.Date(), nullable=True))
        batch.add_column(sa.Column("min_enrolled", sa.Integer(), nullable=False, server_default="5"))
        batch.add_column(sa.Column("payment_plantilla", sa.String(length=80), nullable=True))
        batch.add_column(sa.Column("cancel_reason", sa.String(length=200), nullable=True))
        batch.drop_constraint(COURSE_STATUS, type_="check")
        batch.create_check_constraint(COURSE_STATUS, _in_list("status", ("open", "closed", "cancelled")))
        batch.create_check_constraint("ck_intensive_course_min_enrolled", "min_enrolled >= 1")
        batch.create_check_constraint(
            "ck_intensive_course_class_dates",
            "classes_start_on IS NULL OR classes_end_on IS NULL OR classes_end_on >= classes_start_on")

    op.create_table(
        BLOCKS,
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("course_id", sa.Integer(), sa.ForeignKey("intensive_courses.id", ondelete="CASCADE"),
                  nullable=False),
        sa.Column("weekday", sa.Integer(), nullable=False),
        sa.Column("start_time", sa.Time(), nullable=False),
        sa.Column("end_time", sa.Time(), nullable=False),
        sa.Column("classroom_id", sa.Integer(), sa.ForeignKey("classrooms.id", ondelete="SET NULL"), nullable=True),
        sa.CheckConstraint("weekday >= 1 AND weekday <= 6", name="ck_intensive_block_weekday"),
        sa.CheckConstraint("start_time < end_time", name="ck_intensive_block_times"),
    )
    op.create_index("ix_intensive_course_blocks_course_id", BLOCKS, ["course_id"])

    with _batch(ENROLLMENTS) as batch:
        batch.add_column(sa.Column("status", sa.String(length=12), nullable=False, server_default="pendiente"))
        batch.add_column(sa.Column("observation_reason", sa.String(length=30), nullable=True))
        batch.add_column(sa.Column("observation_message", sa.Text(), nullable=True))
        batch.add_column(sa.Column("handled_by", sa.Integer(), nullable=True))
        batch.add_column(sa.Column("handled_at", sa.DateTime(), nullable=True))
        batch.add_column(sa.Column("assigned_to_id", sa.Integer(), nullable=True))
        batch.create_foreign_key("fk_intensive_enrollments_handled_by", "users", ["handled_by"], ["id"],
                                 ondelete="SET NULL")
        batch.create_foreign_key("fk_intensive_enrollments_assigned_to", "users", ["assigned_to_id"], ["id"],
                                 ondelete="SET NULL")
        batch.create_check_constraint("ck_intensive_enrollment_status", _in_list("status", ENROLLMENT_STATUSES))
        batch.create_check_constraint(
            "ck_intensive_enrollment_reason",
            "observation_reason IS NULL OR " + _in_list("observation_reason", OBSERVATION_REASONS))
        batch.create_index("ix_intensive_enrollments_status", ["status"])
        batch.create_index("ix_intensive_enrollments_assigned_to_id", ["assigned_to_id"])

    events = op.create_table(
        EVENTS,
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("enrollment_id", sa.Integer(), sa.ForeignKey("intensive_enrollments.id", ondelete="CASCADE"),
                  nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("actor_user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("actor_name", sa.String(length=200), nullable=False),
        sa.Column("message", sa.Text(), nullable=True),
        sa.Column("details", sa.JSON(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint(_in_list("kind", EVENT_KINDS), name="ck_intensive_enrollment_event_kind"),
    )
    op.create_index("ix_intensive_enrollment_events_enrollment_id", EVENTS, ["enrollment_id"])

    rows = op.get_bind().execute(sa.text(
        "SELECT e.id, e.enrolled_at, s.first_names, s.last_names FROM intensive_enrollments e "
        "JOIN students s ON s.id = e.student_id ORDER BY e.id")).all()
    if rows:
        op.bulk_insert(events, [
            {"enrollment_id": r.id, "kind": "submitted", "actor_user_id": None,
             "actor_name": f"{r.first_names} {r.last_names}".strip(), "message": None, "details": None,
             # Raw text queries return strings on SQLite and datetimes elsewhere.
             "created_at": datetime.fromisoformat(r.enrolled_at) if isinstance(r.enrolled_at, str) else r.enrolled_at}
            for r in rows
        ])


def downgrade() -> None:
    bind = op.get_bind()
    op.drop_table(EVENTS)  # its index goes with it
    op.drop_table(BLOCKS)
    # Cancelled courses keep the figures they were cancelled with, so the old closed-price check holds.
    bind.execute(sa.text("UPDATE intensive_courses SET status = 'closed' WHERE status = 'cancelled'"))
    bind.execute(sa.text("DELETE FROM intensive_enrollments WHERE status = 'anulada'"))

    with _batch(ENROLLMENTS) as batch:
        batch.drop_index("ix_intensive_enrollments_assigned_to_id")
        batch.drop_index("ix_intensive_enrollments_status")
        batch.drop_constraint("ck_intensive_enrollment_reason", type_="check")
        batch.drop_constraint("ck_intensive_enrollment_status", type_="check")
        batch.drop_constraint("fk_intensive_enrollments_assigned_to", type_="foreignkey")
        batch.drop_constraint("fk_intensive_enrollments_handled_by", type_="foreignkey")
        for column in ("assigned_to_id", "handled_at", "handled_by", "observation_message", "observation_reason",
                       "status"):
            batch.drop_column(column)

    with _batch(COURSES) as batch:
        batch.drop_constraint("ck_intensive_course_class_dates", type_="check")
        batch.drop_constraint("ck_intensive_course_min_enrolled", type_="check")
        batch.drop_constraint(COURSE_STATUS, type_="check")
        batch.create_check_constraint(COURSE_STATUS, "status IN ('open', 'closed')")
        for column in ("cancel_reason", "payment_plantilla", "min_enrolled", "classes_end_on", "classes_start_on"):
            batch.drop_column(column)
