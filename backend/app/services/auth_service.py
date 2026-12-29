from __future__ import annotations

import logging
import math
import os
import secrets
from datetime import datetime, timedelta
from pathlib import Path
from typing import Optional

import anyio
import jwt
from passlib.context import CryptContext
from sqlalchemy import or_
from sqlalchemy.orm import Session
from fastapi import HTTPException, status

from app.config import settings
from app.models.user import User

logger = logging.getLogger(__name__)

# Temporary passwords are random (about 64 bits), so a lower bcrypt cost keeps bulk issuing fast without making
# them guessable; the password a person chooses uses the normal cost.
TEMPORARY_PASSWORD_ROUNDS = 8
ACCOUNT_DISABLED = "Tu cuenta ha sido deshabilitada. Contacta al administrador para más información."


def _cost(hashed: str) -> str:
    return hashed.split("$")[2]


def read_cpu_max(proc_cgroup: Path = Path("/proc/self/cgroup"), root: Path = Path("/sys/fs/cgroup")) -> Optional[str]:
    """``cpu.max`` of this process's cgroup (v2), or ``None`` where there is none to read."""
    try:
        own = proc_cgroup.read_text().strip().rpartition("::")[2]
        return (root / own.lstrip("/") / "cpu.max").read_text()
    except OSError:
        return None


def usable_cpus(cpus: int, cpu_max: Optional[str]) -> int:
    """``cpus``, capped by a CPU quota: a container limited to 1.5 CPUs still sees every core of its host."""
    quota, _, period = (cpu_max or "").strip().partition(" ")
    if not (quota.isdigit() and period.isdigit()):
        return cpus
    return min(cpus, max(1, math.ceil(int(quota) / int(period))))


_hashing: Optional[anyio.CapacityLimiter] = None


def hashing_limiter() -> anyio.CapacityLimiter:
    """The threads that may run bcrypt at once in this process: one per usable CPU, created inside the running
    event loop.

    bcrypt is CPU-bound, so more threads than CPUs only make each one slower. They are kept apart from the thread
    pool the requests' database steps use: in a burst of logins the hashing queue is long, and a step queued behind
    it would hold its pool slot all that time and make the requests behind it wait for one (the 503s).
    """
    global _hashing
    if _hashing is None:
        cpus = len(os.sched_getaffinity(0)) if hasattr(os, "sched_getaffinity") else os.cpu_count()
        _hashing = anyio.CapacityLimiter(usable_cpus(cpus or 2, read_cpu_max()))
    return _hashing


class AccountDisabled(HTTPException):
    """The password was right but the account is disabled; ``user`` is the account, for the audit log."""

    def __init__(self, user: User):
        super().__init__(status_code=status.HTTP_403_FORBIDDEN, detail=ACCOUNT_DISABLED)
        self.user = user


class AuthService:
    pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
    _dummy_hashes: dict[Optional[int], str] = {}

    # ------------------------------------------------------------------
    # Password helpers
    # ------------------------------------------------------------------

    def hash_password(self, password: str, *, rounds: Optional[int] = None) -> str:
        """Hash at the normal cost, or at ``rounds`` for the random temporary passwords."""
        if rounds is None:
            return self.pwd_context.hash(password)
        return self.pwd_context.hash(password, rounds=rounds)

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
        except jwt.PyJWTError as exc:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Token inválido o expirado",
                headers={"WWW-Authenticate": "Bearer"},
            ) from exc

    # ------------------------------------------------------------------
    # Authentication
    # ------------------------------------------------------------------

    def _dummy_hash(self, rounds: Optional[int] = None) -> str:
        """A hash of a random password at the normal cost, or at ``rounds``, for the verifications that find nothing."""
        if rounds not in self._dummy_hashes:
            self._dummy_hashes[rounds] = self.hash_password(secrets.token_urlsafe(16), rounds=rounds)
        return self._dummy_hashes[rounds]

    def _verify_at_both_costs(self, password: str, hashed: Optional[str]) -> bool:
        """Whether ``password`` matches ``hashed`` (``None``: no such account), in the same time for every outcome.

        An account hashed at the normal cost and one hashed at the temporary cost take very different times to
        verify, so every login verifies once at each cost, against a dummy hash for the cost the account does not use.
        An unknown CI, a wrong password and a right one cannot be told apart by the time.
        """
        normal, temporary = self._dummy_hash(), self._dummy_hash(TEMPORARY_PASSWORD_ROUNDS)
        target = hashed or normal
        valid = self.verify_password(password, target)
        self.verify_password(password, normal if _cost(target) == _cost(temporary) else temporary)
        return hashed is not None and valid

    def find_login_account(self, db: Session, ci: str):
        """The ``(id, password_hash)`` row of the CI, or ``None``; committed, so no connection is held after it."""
        account = db.query(User.id, User.password_hash).filter(User.ci == ci).first()
        db.commit()
        return account

    def verify_login(self, password: str, account) -> bool:
        """Whether ``password`` is the one of ``account`` (``None``: unknown CI), in the same time for every outcome.

        Needs no database; it is the slow step of a login.
        """
        return self._verify_at_both_costs(password, account.password_hash if account else None)

    def login_user(self, db: Session, account, valid: bool) -> Optional[User]:
        """The user once the password was verified: ``None`` if it was not right, ``AccountDisabled`` if disabled."""
        if not valid:
            return None
        user = db.get(User, account.id)
        if user is None:
            return None
        if not user.is_active:
            raise AccountDisabled(user)
        return user

    def authenticate_user(self, db: Session, ci: str, password: str) -> Optional[User]:
        """The user when CI and password match, ``None`` for an unknown CI or a wrong password.

        The password is always verified (against dummy hashes when the CI is unknown), so neither the answer nor
        the time tells an existing account from a missing one. Only someone who knows the right password learns that
        the account is disabled (``AccountDisabled``). The read is committed before bcrypt runs, so the connection
        is back in the pool while the CPU works instead of waiting with the request; the login endpoint also gives
        the request's slot back (``database.slot_released``) by running the three steps itself.
        """
        account = self.find_login_account(db, ci)
        return self.login_user(db, account, self.verify_login(password, account))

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
