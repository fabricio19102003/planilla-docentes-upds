from __future__ import annotations

import re
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User
from app.services.activity_logger import log_activity
from app.utils.auth import require_admin

router = APIRouter(prefix="/api/admin", tags=["admin"])

BACKUP_DIR = Path(__file__).resolve().parents[2] / "data" / "backups"
BACKUP_DIR.mkdir(parents=True, exist_ok=True)


def _validate_backup_filename(filename: str) -> Path:
    """Validate backup filename to prevent path traversal attacks.

    Only filenames matching our canonical format are accepted:
        sipad_backup_YYYYMMDD_HHMMSS.sql
    The resolved path is also checked to be inside BACKUP_DIR.
    """
    if not re.match(r'^sipad_backup_\d{8}_\d{6}\.sql$', filename):
        raise HTTPException(status_code=400, detail="Nombre de archivo inválido")

    filepath = (BACKUP_DIR / filename).resolve()

    # Ensure the resolved path stays inside BACKUP_DIR (defense-in-depth)
    if not str(filepath).startswith(str(BACKUP_DIR.resolve())):
        raise HTTPException(status_code=400, detail="Acceso denegado")

    if not filepath.exists():
        raise HTTPException(status_code=404, detail="Backup no encontrado")

    return filepath


@router.post("/backup")
def create_backup(_: User = Depends(require_admin)):
    """Gone: dumps are no longer produced inside a request (audit C1).

    The host runs an encrypted, off-VPS, restore-verified schedule instead (deploy/scripts/backup-cron.sh).
    """
    raise HTTPException(
        status_code=410,
        detail=(
            "Los respaldos manuales desde la aplicación ya no están disponibles. "
            "Los respaldos cifrados se programan en el servidor (ver DEPLOYMENT.md, «Scheduled backups»)."
        ),
    )


@router.get("/backups")
def list_backups(
    _: User = Depends(require_admin),
):
    """List available database backups."""
    backups = []
    for f in sorted(BACKUP_DIR.glob("sipad_backup_*.sql"), reverse=True):
        backups.append({
            "filename": f.name,
            "file_size": f.stat().st_size,
            "created_at": datetime.fromtimestamp(f.stat().st_mtime).isoformat(),
        })
    return backups


@router.get("/backups/{filename}/download")
def download_backup(
    filename: str,
    _: User = Depends(require_admin),
):
    """Download a backup file."""
    filepath = _validate_backup_filename(filename)

    return FileResponse(
        path=filepath,
        filename=filename,
        media_type="application/sql",
    )


@router.delete("/backups/{filename}")
def delete_backup(
    request: Request,
    filename: str,
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    """Delete a backup file."""
    filepath = _validate_backup_filename(filename)

    filepath.unlink()

    log_activity(
        db,
        "delete_backup",
        "admin",
        f"Backup eliminado: {filename}",
        user=current_user,
        request=request,
    )
    db.commit()

    return {"success": True}
