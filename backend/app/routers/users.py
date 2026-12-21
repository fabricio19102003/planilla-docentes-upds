from __future__ import annotations

import logging
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.user import User
from app.schemas.auth import (
    SharedPasswordPreview,
    PaginatedUsersResponse,
    PasswordReset,
    UserCreate,
    UserListSummary,
    UserResponse,
    UserUpdate,
)
from app.services.auth_service import auth_service
from app.services.activity_logger import log_activity
from app.services import teacher_access_service
from app.utils.auth import require_admin

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/users", tags=["users"])


@router.get("", response_model=PaginatedUsersResponse)
def list_users(
    search: str | None = Query(default=None),
    role: Literal["admin", "docente"] | None = Query(default=None),
    active: bool | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    per_page: int = Query(default=25, ge=1, le=200),
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> PaginatedUsersResponse:
    """List users with server-side search, filters, and pagination (admin only)."""
    users, total = auth_service.list_users(
        db=db,
        search=search,
        role=role,
        active=active,
        page=page,
        per_page=per_page,
    )
    return PaginatedUsersResponse(
        items=[UserResponse.model_validate(user) for user in users],
        total=total,
        page=page,
        per_page=per_page,
        summary=UserListSummary(**auth_service.user_summary(db)),
    )


@router.post("", response_model=UserResponse, status_code=status.HTTP_201_CREATED)
def create_user(
    payload: UserCreate,
    request: Request,
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> UserResponse:
    """Create a new user (admin only)."""
    if payload.role == "docente" and not payload.teacher_ci:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Se requiere teacher_ci para usuarios con rol 'docente'",
        )

    try:
        user = auth_service.create_user(
            db=db,
            ci=payload.ci,
            full_name=payload.full_name,
            password=payload.password,
            role=payload.role,
            teacher_ci=payload.teacher_ci,
            created_by=current_user.id,
        )
        log_activity(
            db,
            "create_user",
            "users",
            f"Usuario creado: {payload.full_name} (CI: {payload.ci}, rol: {payload.role})",
            user=current_user,
            details={"created_ci": payload.ci, "created_name": payload.full_name, "role": payload.role},
            request=request,
        )
        db.commit()
        db.refresh(user)
        return UserResponse.model_validate(user)
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        logger.exception("Failed to create user: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="No se pudo crear el usuario",
        ) from exc


@router.get("/teacher-access/shared-password/preview", response_model=SharedPasswordPreview)
def preview_shared_password_reset(
    response: Response,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> SharedPasswordPreview:
    """How many teachers the shared-password reset would give a new temporary password (admin only)."""
    response.headers["Cache-Control"] = "no-store"
    return SharedPasswordPreview(count=teacher_access_service.count_awaiting_first_login(db))


@router.post("/teacher-access/shared-password/reset")
def reset_shared_passwords(
    request: Request,
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Response:
    """Give every teacher who never logged in a new temporary password; answer with them as a CSV, once (admin only)."""
    try:
        credentials = teacher_access_service.reset_awaiting_first_login(db)
        log_activity(
            db,
            "reset_shared_passwords",
            "users",
            f"Contraseñas temporales nuevas para {len(credentials)} docentes que aún no ingresaron",
            user=current_user,
            details={"count": len(credentials)},
            request=request,
        )
        db.commit()
    except Exception as exc:
        db.rollback()
        logger.error("Failed to reset the shared teacher passwords: %s", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="No se pudieron generar las contraseñas temporales",
        ) from exc
    return Response(
        content=teacher_access_service.credentials_csv(credentials),
        media_type="text/csv; charset=utf-8",
        headers={
            "Cache-Control": "no-store",
            "Content-Disposition": f'attachment; filename="{teacher_access_service.CSV_FILENAME}"',
            "X-Reset-Count": str(len(credentials)),
        },
    )


@router.get("/{user_id}", response_model=UserResponse)
def get_user(
    user_id: int,
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> UserResponse:
    """Get user detail by ID (admin only)."""
    user = db.query(User).filter(User.id == user_id).first()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Usuario no encontrado")
    return UserResponse.model_validate(user)


@router.put("/{user_id}", response_model=UserResponse)
def update_user(
    user_id: int,
    payload: UserUpdate,
    request: Request,
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> UserResponse:
    """Update user data (admin only)."""
    try:
        update_data = payload.model_dump(exclude_none=True)
        user = auth_service.update_user(db=db, user_id=user_id, **update_data)
        log_activity(
            db,
            "update_user",
            "users",
            f"Usuario actualizado: {user.full_name} (ID: {user_id})",
            user=current_user,
            details={"target_user_id": user_id, "updated_fields": list(update_data.keys())},
            request=request,
        )
        db.commit()
        db.refresh(user)
        return UserResponse.model_validate(user)
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        logger.exception("Failed to update user %d: %s", user_id, exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="No se pudo actualizar el usuario",
        ) from exc


@router.delete("/{user_id}", response_model=UserResponse)
def deactivate_user(
    user_id: int,
    request: Request,
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> UserResponse:
    """Soft-delete a user by deactivating them (admin only)."""
    if user_id == current_user.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No puedes desactivar tu propio usuario",
        )

    try:
        user = auth_service.deactivate_user(db=db, user_id=user_id)
        log_activity(
            db,
            "deactivate_user",
            "users",
            f"Usuario desactivado: {user.full_name} (ID: {user_id})",
            user=current_user,
            details={"target_user_id": user_id, "target_name": user.full_name},
            request=request,
        )
        db.commit()
        db.refresh(user)
        return UserResponse.model_validate(user)
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        logger.exception("Failed to deactivate user %d: %s", user_id, exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="No se pudo desactivar el usuario",
        ) from exc


@router.post("/{user_id}/reset-password", response_model=UserResponse)
def reset_user_password(
    user_id: int,
    payload: PasswordReset,
    request: Request,
    current_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> UserResponse:
    """Reset a user's password (admin only)."""
    try:
        user = auth_service.reset_password(db=db, user_id=user_id, new_password=payload.new_password)
        log_activity(
            db,
            "reset_password",
            "users",
            f"Contraseña reseteada para: {user.full_name} (ID: {user_id})",
            user=current_user,
            details={"target_user_id": user_id, "target_name": user.full_name},
            request=request,
        )
        db.commit()
        db.refresh(user)
        return UserResponse.model_validate(user)
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        logger.exception("Failed to reset password for user %d: %s", user_id, exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="No se pudo resetear la contraseña",
        ) from exc
