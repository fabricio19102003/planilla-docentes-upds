"""POST /api/admin/backup no longer runs pg_dump inside a request (audit C1): scheduled host backups replace it."""
from __future__ import annotations

import subprocess

import pytest

from app.models.activity_log import ActivityLog
from app.routers import admin as admin_router

URL = "/api/admin/backup"
LEGACY_NAME = "sipad_backup_20260101_000000.sql"


@pytest.fixture
def backup_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(admin_router, "BACKUP_DIR", tmp_path)
    return tmp_path


@pytest.fixture
def no_subprocess(monkeypatch):
    calls = []

    def fail(*args, **kwargs):
        calls.append(args)
        raise AssertionError("no process may be started by the backup endpoint")

    monkeypatch.setattr(subprocess, "run", fail)
    monkeypatch.setattr(subprocess, "Popen", fail)
    return calls


def test_create_backup_is_gone_and_points_to_scheduled_backups(client, db_session, backup_dir, no_subprocess):
    logs_before = db_session.query(ActivityLog).count()

    response = client.post(URL)

    assert response.status_code == 410
    assert response.json() == {
        "detail": (
            "Los respaldos manuales desde la aplicación ya no están disponibles. "
            "Los respaldos cifrados se programan en el servidor (ver DEPLOYMENT.md, «Scheduled backups»)."
        )
    }
    assert no_subprocess == []
    assert list(backup_dir.iterdir()) == []
    assert db_session.query(ActivityLog).count() == logs_before


def test_create_backup_still_requires_an_admin(client, backup_dir, no_subprocess):
    client.headers.pop("Authorization")

    response = client.post(URL)

    assert response.status_code in (401, 403)
    assert no_subprocess == []
    assert list(backup_dir.iterdir()) == []


def test_existing_backup_files_can_still_be_listed_downloaded_and_deleted(client, backup_dir):
    (backup_dir / LEGACY_NAME).write_bytes(b"-- legacy dump")

    listed = client.get("/api/admin/backups")
    assert listed.status_code == 200
    assert [item["filename"] for item in listed.json()] == [LEGACY_NAME]
    assert listed.json()[0]["file_size"] == len(b"-- legacy dump")

    downloaded = client.get(f"/api/admin/backups/{LEGACY_NAME}/download")
    assert downloaded.status_code == 200
    assert downloaded.content == b"-- legacy dump"

    deleted = client.delete(f"/api/admin/backups/{LEGACY_NAME}")
    assert deleted.status_code == 200
    assert deleted.json() == {"success": True}
    assert not (backup_dir / LEGACY_NAME).exists()
