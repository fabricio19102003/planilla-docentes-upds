"""Push notification tables: push subscriptions, student notifications, outbox, markers and notifications.url."""
from __future__ import annotations

import logging
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory

from app.config import settings

REVISION = "e2a4c6d8f013"
PREVIOUS = "d6f8a0c2e4b7"
NEW_TABLES = ("push_subscriptions", "student_notifications", "push_outbox", "notification_markers")


def _config(tmp_path, monkeypatch):
    backend = Path(__file__).parents[1]
    url = f"sqlite:///{tmp_path / 'push.sqlite'}"
    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))
    config.set_main_option("sqlalchemy.url", url)
    monkeypatch.setattr(settings, "DATABASE_URL", url)
    return sa.create_engine(url), config


def _seed(connection):
    connection.execute(sa.text(
        "INSERT INTO users (id, ci, full_name, password_hash, role, is_active, must_change_password, created_at) "
        "VALUES (1, 'MIG-1', 'Docente Migración', 'x', 'docente', 1, 0, '2026-01-01 00:00:00')"))
    connection.execute(sa.text(
        "INSERT INTO notifications (id, user_id, title, message, notification_type, is_read, reference_month, "
        "reference_year, created_at) VALUES (1, 1, 'Facturación publicada', 'Hola', 'billing_published', 0, 5, 2026, "
        "'2026-05-31 12:00:00')"))


def _at_previous(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    with engine.begin() as connection:
        _seed(connection)
    return engine, config


def _rows(connection):
    return [tuple(row) for row in connection.execute(sa.text(
        "SELECT id, user_id, title, message, notification_type, is_read, reference_month, reference_year, created_at "
        "FROM notifications ORDER BY id"))]


def test_the_revision_follows_the_production_head_and_is_an_ancestor_of_the_only_head():
    backend = Path(__file__).parents[1]
    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))
    scripts = ScriptDirectory.from_config(config)

    assert scripts.get_revision(REVISION).down_revision == PREVIOUS
    heads = scripts.get_heads()
    assert len(heads) == 1
    assert REVISION in {revision.revision for revision in scripts.walk_revisions(base="base", head=heads[0])}


def test_upgrade_creates_the_tables_and_leaves_the_existing_notifications_untouched(tmp_path, monkeypatch):
    engine, config = _at_previous(tmp_path, monkeypatch)
    with engine.connect() as connection:
        before = _rows(connection)
        assert not set(NEW_TABLES) & set(sa.inspect(connection).get_table_names())
        assert "url" not in {c["name"] for c in sa.inspect(connection).get_columns("notifications")}

    command.upgrade(config, REVISION)

    with engine.connect() as connection:
        inspector = sa.inspect(connection)
        assert set(NEW_TABLES) <= set(inspector.get_table_names())
        url = {c["name"]: c for c in inspector.get_columns("notifications")}["url"]
        assert url["nullable"] is True
        assert _rows(connection) == before
        assert connection.scalar(sa.text("SELECT url FROM notifications WHERE id = 1")) is None
        for table in NEW_TABLES:
            assert connection.scalar(sa.text(f"SELECT count(*) FROM {table}")) == 0
        assert {"audience", "user_id", "student_account_id", "endpoint", "p256dh", "auth", "language"} <= {
            c["name"] for c in inspector.get_columns("push_subscriptions")}
        assert {"student_account_id", "title", "message", "notification_type", "url", "is_read", "created_at"} <= {
            c["name"] for c in inspector.get_columns("student_notifications")}
        assert {"subscription_id", "notification_id", "student_notification_id", "status", "attempts",
                "next_attempt_at", "last_error", "created_at", "sent_at"} <= {
            c["name"] for c in inspector.get_columns("push_outbox")}
        assert {"kind", "subject_id", "created_at"} <= {c["name"] for c in inspector.get_columns("notification_markers")}
    engine.dispose()


def _insert(connection, sql, **values):
    connection.execute(sa.text(sql), values)


def test_the_uniqueness_that_keeps_a_push_from_going_out_twice_is_enforced(tmp_path, monkeypatch):
    engine, config = _at_previous(tmp_path, monkeypatch)
    command.upgrade(config, REVISION)
    subscription = (
        "INSERT INTO push_subscriptions (audience, user_id, student_account_id, endpoint, p256dh, auth) "
        "VALUES (:audience, :user_id, :account_id, :endpoint, 'k', 'a')")
    outbox = (
        "INSERT INTO push_outbox (subscription_id, notification_id, student_notification_id) "
        "VALUES (:subscription_id, :notification_id, :student_notification_id)")
    with engine.begin() as connection:
        _insert(connection, subscription, audience="teacher", user_id=1, account_id=None, endpoint="https://e/1")
        # The same browser endpoint holds one teacher and one student subscription.
        _insert(connection, subscription, audience="student", user_id=None, account_id=7, endpoint="https://e/1")
        _insert(connection, outbox, subscription_id=1, notification_id=1, student_notification_id=None)
        _insert(connection, "INSERT INTO notification_markers (kind, subject_id) VALUES ('window_opened', 3)")

    duplicates = [
        (subscription, dict(audience="teacher", user_id=1, account_id=None, endpoint="https://e/1")),
        (subscription, dict(audience="student", user_id=None, account_id=8, endpoint="https://e/1")),
        (outbox, dict(subscription_id=1, notification_id=1, student_notification_id=None)),
        ("INSERT INTO notification_markers (kind, subject_id) VALUES ('window_opened', 3)", {}),
        # An owner that does not match the audience, and an outbox row for two notifications at once.
        (subscription, dict(audience="teacher", user_id=None, account_id=7, endpoint="https://e/2")),
        (subscription, dict(audience="student", user_id=1, account_id=None, endpoint="https://e/3")),
        (outbox, dict(subscription_id=2, notification_id=1, student_notification_id=1)),
        (outbox, dict(subscription_id=2, notification_id=None, student_notification_id=None)),
    ]
    for sql, values in duplicates:
        with pytest.raises(sa.exc.IntegrityError):
            with engine.begin() as connection:
                _insert(connection, sql, **values)

    with engine.connect() as connection:
        assert connection.scalar(sa.text("SELECT count(*) FROM push_subscriptions")) == 2
        assert connection.scalar(sa.text("SELECT count(*) FROM push_outbox")) == 1
        assert connection.scalar(sa.text("SELECT count(*) FROM notification_markers")) == 1
        foreign = {fk["referred_table"]: fk for fk in sa.inspect(connection).get_foreign_keys("push_outbox")}
        assert foreign["push_subscriptions"]["options"].get("ondelete") == "CASCADE"
        assert foreign["notifications"]["options"].get("ondelete") == "CASCADE"
        assert foreign["student_notifications"]["options"].get("ondelete") == "CASCADE"
    engine.dispose()


def test_downgrade_drops_the_new_tables_and_the_column_and_keeps_the_existing_rows(tmp_path, monkeypatch):
    engine, config = _at_previous(tmp_path, monkeypatch)
    with engine.connect() as connection:
        before = _rows(connection)
    command.upgrade(config, REVISION)
    with engine.begin() as connection:
        connection.execute(sa.text("UPDATE notifications SET url = '/portal/planilla' WHERE id = 1"))

    command.downgrade(config, PREVIOUS)

    with engine.connect() as connection:
        inspector = sa.inspect(connection)
        assert not set(NEW_TABLES) & set(inspector.get_table_names())
        assert "url" not in {c["name"] for c in inspector.get_columns("notifications")}
        assert _rows(connection) == before
        assert connection.scalar(sa.text("SELECT version_num FROM alembic_version")) == PREVIOUS

    command.upgrade(config, REVISION)
    with engine.connect() as connection:
        assert set(NEW_TABLES) <= set(sa.inspect(connection).get_table_names())
        assert _rows(connection) == before
    engine.dispose()


def test_running_a_migration_leaves_the_application_loggers_working(tmp_path, monkeypatch):
    _, config = _config(tmp_path, monkeypatch)
    logger = logging.getLogger("app.services.notification_scheduler")
    monkeypatch.setattr(logger, "disabled", False)

    command.upgrade(config, PREVIOUS)

    assert not logger.disabled
