from __future__ import annotations

import logging
import os
from datetime import datetime, timedelta
from typing import Optional

from jose import JWTError, jwt
from passlib.context import CryptContext
from sqlalchemy import or_
from sqlalchemy.orm import Session
from fastapi import HTTPException, status

from app.config import settings
from app.models.user import User

logger = logging.getLogger(__name__)


class AuthService:
    pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")

    # ------------------------------------------------------------------
    # Password helpers
    # ------------------------------------------------------------------

    def hash_password(self, password: str) -> str:
        return self.pwd_context.hash(password)

    def verify_password(self, plain: str, hashed: str) -> bool:
        return self.pwd_context.verify(plain, hashed)

    # ------------------------------------------------------------------
    # JWT helpers
    # ------------------------------------------------------------------

    def create_access_token(self, data: dict, expires_delta: timedelta | None = None) -> str:
        to_encode = data.copy()
        expire = datetime.utcnow() + (
            expires_delta if expires_delta else timedelta(minutes=settings.JWT_EXPIRE_MINUTES)
        )
        to_encode.update({"exp": expire})
        return jwt.encode(to_encode, settings.JWT_SECRET, algorithm=settings.JWT_ALGORITHM)

    def decode_token(self, token: str) -> dict:
        try:
            payload = jwt.decode(token, settings.JWT_SECRET, algorithms=[settings.JWT_ALGORITHM])
            return payload
        except JWTError as exc:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Token inválido o expirado",
                headers={"WWW-Authenticate": "Bearer"},
            ) from exc

    # ------------------------------------------------------------------
    # Authentication
    # ------------------------------------------------------------------

    def authenticate_user(self, db: Session, ci: str, password: str) -> Optional[User]:
        """Authenticate user. Raises HTTPException with specific detail for disabled accounts."""
        # First check if user exists (active or not)
        user = db.query(User).filter(User.ci == ci).first()
        if user is None:
            return None  # User not found

        if not user.is_active:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Tu cuenta ha sido deshabilitada. Contactá al administrador para más información.",
            )

        if not self.verify_password(password, user.password_hash):
            return None  # Wrong password

        return user

    def get_current_user(self, token: str, db: Session) -> User:
        payload = self.decode_token(token)
        user_id: Optional[int] = payload.get("sub")
        # Student portal tokens carry a scope; their subject is a student account id, never a user id.
        if payload.get("scope") is not None or not str(user_id or "").isdigit():
            user_id = None
        if user_id is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Token inválido — falta subject",
                headers={"WWW-Authenticate": "Bearer"},
            )
        user = db.query(User).filter(User.id == int(user_id), User.is_active == True).first()  # noqa: E712
        if user is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Usuario no encontrado o inactivo",
                headers={"WWW-Authenticate": "Bearer"},
            )
        return user

    # ------------------------------------------------------------------
    # User management
    # ------------------------------------------------------------------

    def create_user(
        self,
        db: Session,
        ci: str,
        full_name: str,
        password: str,
        role: str,
        teacher_ci: Optional[str] = None,
        created_by: Optional[int] = None,
    ) -> User:
        existing = db.query(User).filter(User.ci == ci).first()
        if existing:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Ya existe un usuario con CI '{ci}'",
            )

        user = User(
            ci=ci,
            full_name=full_name,
            password_hash=self.hash_password(password),
            role=role,
            teacher_ci=teacher_ci,
            created_by=created_by,
            is_active=True,
        )
        db.add(user)
        db.flush()  # get id without committing
        return user

    def update_user(self, db: Session, user_id: int, **kwargs) -> User:
        user = db.query(User).filter(User.id == user_id).first()
        if user is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Usuario no encontrado")

        allowed_fields = {"full_name", "email", "is_active", "role", "teacher_ci"}
        for field, value in kwargs.items():
            if field in allowed_fields and value is not None:
                setattr(user, field, value)

        db.flush()
        return user

    def deactivate_user(self, db: Session, user_id: int) -> User:
        user = db.query(User).filter(User.id == user_id).first()
        if user is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Usuario no encontrado")
        user.is_active = False
        db.flush()
        return user

    def reset_password(self, db: Session, user_id: int, new_password: str) -> User:
        user = db.query(User).filter(User.id == user_id).first()
        if user is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Usuario no encontrado")
        user.password_hash = self.hash_password(new_password)
        user.must_change_password = True  # Force change on next login
        db.flush()
        return user

    def list_users(
        self,
        db: Session,
        *,
        search: Optional[str] = None,
        role: Optional[str] = None,
        active: Optional[bool] = None,
        page: int = 1,
        per_page: int = 25,
    ) -> tuple[list[User], int]:
        query = db.query(User)
        if search and search.strip():
            term = f"%{search.strip()}%"
            query = query.filter(
                or_(
                    User.full_name.ilike(term),
                    User.ci.ilike(term),
                    User.email.ilike(term),
                    User.teacher_ci.ilike(term),
                )
            )
        if role:
            query = query.filter(User.role == role)
        if active is not None:
            query = query.filter(User.is_active.is_(active))

        total = query.count()
        users = (
            query.order_by(User.full_name.asc(), User.id.asc())
            .offset((page - 1) * per_page)
            .limit(per_page)
            .all()
        )
        return users, total

    def user_summary(self, db: Session) -> dict[str, int]:
        return {
            "total": db.query(User).count(),
            "admins": db.query(User).filter(User.role == "admin").count(),
            "docentes": db.query(User).filter(User.role == "docente").count(),
            "active": db.query(User).filter(User.is_active.is_(True)).count(),
        }

    # ------------------------------------------------------------------
    # Default admin bootstrap
    # ------------------------------------------------------------------

    # Default admin accounts created on first startup (seed)
    _DEFAULT_ADMINS = [
        {"ci": "admin", "full_name": "Administrador UPDS Cobija"},
        {"ci": "daniel", "full_name": "Daniel (Admin)"},
        {"ci": "pedro", "full_name": "Pedro (Admin)"},
    ]

    def create_default_admin(self, db: Session) -> list[User]:
        """
        Create default admin users if no admin exists yet.

        Creates all accounts defined in ``_DEFAULT_ADMINS`` using the
        password from the ``ADMIN_DEFAULT_PASSWORD`` environment variable.

        If the variable is absent, bootstrap is skipped and a warning is
        logged so the deployment is not silently left without credentials.

        Password must meet strength requirements: 8+ chars, upper, lower, digit.
        Sets must_change_password=True to force a password change on first login.

        Returns the list of newly created admin users (empty if skipped).
        """
        admin_exists = db.query(User).filter(User.role == "admin").first()
        if admin_exists:
            return []

        admin_password = settings.ADMIN_DEFAULT_PASSWORD
        if not admin_password:
            logger.warning(
                "No ADMIN_DEFAULT_PASSWORD env var set — skipping default admin creation. "
                "Set ADMIN_DEFAULT_PASSWORD to bootstrap the first admin account."
            )
            return []

        # Validate password strength
        if (
            len(admin_password) < 8
            or not any(c.isupper() for c in admin_password)
            or not any(c.islower() for c in admin_password)
            or not any(c.isdigit() for c in admin_password)
        ):
            logger.warning(
                "ADMIN_DEFAULT_PASSWORD does not meet strength requirements "
                "(8+ chars, at least one uppercase, one lowercase, one digit) — skipping admin creation."
            )
            return []

        created: list[User] = []
        hashed = self.hash_password(admin_password)

        for acct in self._DEFAULT_ADMINS:
            # Skip if a user with the same CI already exists (safety guard)
            if db.query(User).filter(User.ci == acct["ci"]).first():
                logger.info("User with CI '%s' already exists — skipping", acct["ci"])
                continue

            logger.info("Creating default admin user (CI: %s)", acct["ci"])
            user = User(
                ci=acct["ci"],
                full_name=acct["full_name"],
                password_hash=hashed,
                role="admin",
                is_active=True,
                must_change_password=True,  # Force change on first login
            )
            db.add(user)
            db.flush()
            created.append(user)

        if created:
            db.commit()
            logger.info(
                "Created %d default admin(s): %s (must change password on first login)",
                len(created),
                ", ".join(u.ci for u in created),
            )

        return created


auth_service = AuthService()
