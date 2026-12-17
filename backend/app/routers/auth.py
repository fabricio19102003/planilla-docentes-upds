from __future__ import annotations

import logging
from datetime import datetime

import anyio
from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

from app.database import get_db, slot_released
from app.models.user import User
from app.schemas.auth import LoginRequest, LoginResponse, PasswordChange, UserResponse
from app.services.auth_service import AccountDisabled, auth_service, hashing_limiter
from app.services.activity_logger import log_activity
from app.utils.auth import get_current_user

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _user_response_with_avatar(user: User) -> UserResponse:
    payload = UserResponse.model_validate(user)
    teacher = getattr(user, "teacher", None)
    if teacher is not None:
        payload.avatar_url = teacher.avatar_url
    return payload


@router.post("/login", response_model=LoginResponse)
async def login(payload: LoginRequest, request: Request, db: Session = Depends(get_db)) -> LoginResponse:
    """Authenticate user and return JWT token.

    The request gives its DB slot back while bcrypt runs (twice, for the same time whatever the outcome), so a burst
    of logins does not hold every slot and answer 503 to the ones queued behind.
    """
    account = await run_in_threadpool(auth_service.find_login_account, db, payload.ci)
    async with slot_released(db):
        valid = await anyio.to_thread.run_sync(
            auth_service.verify_login, payload.password, account, limiter=hashing_limiter())
    return await run_in_threadpool(_finish_login, db, request, account, valid)


def _finish_login(db: Session, request: Request, account, valid: bool) -> LoginResponse:
    try:
        user = auth_service.login_user(db, account, valid)
    except AccountDisabled as exc:
        # Only reached with the right password; the typed CI is never stored, the account is linked instead.
        log_activity(
            db,
            "login_disabled",
            "auth",
            "Intento de login con cuenta deshabilitada",
            user=exc.user,
            status="denied",
            request=request,
        )
        db.commit()
        raise

    if user is None:
        log_activity(
            db,
            "login_failed",
            "auth",
            "Intento de login fallido",
            status="error",
            request=request,
        )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="CI o contraseña incorrectos",
            headers={"WWW-Authenticate": "Bearer"},
        )

    # Update last login
    user.last_login = datetime.utcnow()

    log_activity(db, "login", "auth", "Inicio de sesión exitoso", user=user, request=request)

    db.commit()
    db.refresh(user)

    token = auth_service.create_access_token(data={"sub": str(user.id), "role": user.role})

    return LoginResponse(
        access_token=token,
        token_type="bearer",
        user=_user_response_with_avatar(user),
        must_change_password=user.must_change_password,
    )


@router.get("/me", response_model=UserResponse)
def get_me(current_user: User = Depends(get_current_user)) -> UserResponse:
    """Get current authenticated user info."""
    return _user_response_with_avatar(current_user)


@router.put("/change-password", response_model=UserResponse)
def change_password(
    payload: PasswordChange,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserResponse:
    """Change own password (requires current password for verification)."""
    if not auth_service.verify_password(payload.current_password, current_user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Contraseña actual incorrecta",
        )

    if auth_service.verify_password(payload.new_password, current_user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="La nueva contraseña debe ser diferente de la contraseña actual",
        )

    updated = auth_service.reset_password(db=db, user_id=current_user.id, new_password=payload.new_password)
    updated.must_change_password = False  # Clear forced change flag

    log_activity(db, "change_password", "auth", "Cambio de contraseña", user=current_user, request=request)

    db.commit()
    db.refresh(updated)

    return UserResponse.model_validate(updated)
