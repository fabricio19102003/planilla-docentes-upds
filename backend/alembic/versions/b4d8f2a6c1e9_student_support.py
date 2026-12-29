"""Support tickets of students, with the four first categories.

Revision ID: b4d8f2a6c1e9
Revises: a9c3e7f1b4d8
Create Date: 2026-12-29
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "b4d8f2a6c1e9"
down_revision: Union[str, None] = "a9c3e7f1b4d8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_CATEGORIES = (
    ("access", "Acceso y contraseña", "Acesso e senha"),
    ("documents", "Documentos y migración", "Documentos e migração"),
    ("academic", "Consultas académicas", "Dúvidas acadêmicas"),
    ("payments", "Pagos y becas", "Pagamentos e bolsas"),
)


def _fk(column: str, target: str, ondelete: str) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint([column], [target], ondelete=ondelete)


def _partial(name: str, column: str, where: str) -> None:
    op.create_index(name, "support_tickets", [column], postgresql_where=sa.text(where), sqlite_where=sa.text(where))


def upgrade() -> None:
    categories = op.create_table(
        "support_categories",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("key", sa.String(20), nullable=True),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("name_pt", sa.String(80), nullable=True),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.UniqueConstraint("key", name="uq_support_category_key"),
    )
    op.bulk_insert(categories, [
        {"key": key, "name": name, "name_pt": name_pt, "sort_order": position, "is_active": True}
        for position, (key, name, name_pt) in enumerate(_CATEGORIES, start=1)
    ])
    op.create_table(
        "support_answers",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("category_id", sa.Integer(), nullable=False),
        sa.Column("question", sa.String(300), nullable=False),
        sa.Column("answer", sa.Text(), nullable=False),
        sa.Column("question_pt", sa.String(300), nullable=True),
        sa.Column("answer_pt", sa.Text(), nullable=True),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        _fk("category_id", "support_categories.id", "RESTRICT"),
    )
    op.create_index("ix_support_answers_category_id", "support_answers", ["category_id"])
    op.create_table(
        "support_tickets",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("category_id", sa.Integer(), nullable=False),
        sa.Column("source", sa.String(10), nullable=False),
        sa.Column("student_id", sa.Integer(), nullable=True),
        sa.Column("public_document", sa.String(30), nullable=True),
        sa.Column("document_key", sa.String(30), nullable=True),
        sa.Column("public_name", sa.String(120), nullable=True),
        sa.Column("public_contact", sa.String(120), nullable=True),
        sa.Column("code_hash", sa.String(64), nullable=True),
        sa.Column("subject", sa.String(120), nullable=False),
        sa.Column("status", sa.String(12), nullable=False),
        sa.Column("assigned_to_id", sa.Integer(), nullable=True),
        sa.Column("last_reply_message_id", sa.Integer(), nullable=True),
        sa.Column("student_read_message_id", sa.Integer(), nullable=True),
        sa.Column("waiting_since", sa.DateTime(), nullable=True),
        sa.Column("resolved_at", sa.DateTime(), nullable=True),
        sa.Column("identity_confirmed_by", sa.Integer(), nullable=True),
        sa.Column("identity_confirmed_name", sa.String(250), nullable=True),
        sa.Column("identity_confirmed_student_id", sa.Integer(), nullable=True),
        sa.Column("identity_confirmed_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint("status IN ('nuevo', 'en_atencion', 'esperando', 'resuelto')",
                           name="ck_support_ticket_status"),
        sa.CheckConstraint(
            "(source = 'portal' AND student_id IS NOT NULL AND code_hash IS NULL AND document_key IS NULL "
            "AND public_document IS NULL AND public_name IS NULL AND public_contact IS NULL) OR "
            "(source = 'public' AND student_id IS NULL AND code_hash IS NOT NULL AND document_key IS NOT NULL "
            "AND public_document IS NOT NULL AND public_name IS NOT NULL)", name="ck_support_ticket_source"),
        sa.CheckConstraint("(status = 'esperando') = (waiting_since IS NOT NULL)", name="ck_support_ticket_waiting"),
        sa.CheckConstraint("(status = 'resuelto') = (resolved_at IS NOT NULL)", name="ck_support_ticket_resolved"),
        sa.UniqueConstraint("code_hash", name="uq_support_ticket_code"),
        _fk("category_id", "support_categories.id", "RESTRICT"),
        _fk("student_id", "students.id", "RESTRICT"),
        _fk("assigned_to_id", "users.id", "SET NULL"),
        _fk("identity_confirmed_by", "users.id", "SET NULL"),
        _fk("identity_confirmed_student_id", "students.id", "SET NULL"),
    )
    op.create_index("ix_support_tickets_category_id", "support_tickets", ["category_id"])
    op.create_index("ix_support_ticket_board", "support_tickets", ["status", "updated_at"])
    op.create_index("ix_support_ticket_student", "support_tickets", ["student_id", "updated_at"])
    _partial("ix_support_ticket_unread", "student_id", "last_reply_message_id > coalesce(student_read_message_id, 0)")
    _partial("ix_support_ticket_waiting", "waiting_since", "status = 'esperando'")
    _partial("ix_support_ticket_document", "document_key", "status <> 'resuelto'")
    op.create_table(
        "support_messages",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("ticket_id", sa.Integer(), nullable=False),
        sa.Column("sender", sa.String(10), nullable=False),
        sa.Column("sender_user_id", sa.Integer(), nullable=True),
        sa.Column("author_name", sa.String(250), nullable=True),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.CheckConstraint("sender IN ('student', 'staff', 'system')", name="ck_support_message_sender"),
        _fk("ticket_id", "support_tickets.id", "CASCADE"),
        _fk("sender_user_id", "users.id", "SET NULL"),
    )
    op.create_index("ix_support_messages_ticket_id", "support_messages", ["ticket_id"])
    op.create_table(
        "support_attachments",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("message_id", sa.Integer(), nullable=False),
        sa.Column("stored_filename", sa.String(100), nullable=False),
        sa.Column("original_filename", sa.String(255), nullable=False),
        sa.Column("content_type", sa.String(100), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.UniqueConstraint("stored_filename", name="uq_support_attachment_file"),
        _fk("message_id", "support_messages.id", "CASCADE"),
    )
    op.create_index("ix_support_attachments_message_id", "support_attachments", ["message_id"])
    op.create_table(
        "support_events",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("ticket_id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(30), nullable=False),
        sa.Column("actor_user_id", sa.Integer(), nullable=True),
        sa.Column("actor_name", sa.String(250), nullable=False),
        sa.Column("message", sa.Text(), nullable=True),
        sa.Column("details", sa.JSON(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        _fk("ticket_id", "support_tickets.id", "CASCADE"),
        _fk("actor_user_id", "users.id", "SET NULL"),
    )
    op.create_index("ix_support_events_ticket_id", "support_events", ["ticket_id"])


def downgrade() -> None:
    if op.get_bind().execute(sa.text("SELECT 1 FROM support_tickets LIMIT 1")).first() is not None:
        raise RuntimeError("Hay tickets de soporte: bajar esta revisión los borraría")
    for table in ("support_events", "support_attachments", "support_messages", "support_tickets", "support_answers",
                  "support_categories"):
        op.drop_table(table)
