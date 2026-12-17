"""Student portal accounts: temporary passwords issued by staff, student login and sessions."""
from __future__ import annotations

import secrets
from datetime import datetime
from typing import Any, NamedTuple, Optional

from fastapi import HTTPException, status
from passlib.context import CryptContext
from sqlalchemy.orm import Session

from app.models.academic_records import Student
from app.models.student_portal import StudentAccount
from app.models.user import User
from app.services.auth_service import TEMPORARY_PASSWORD_ROUNDS, auth_service
from app.services.payment_portal_report import normalize_document

SCOPE = "student"
MAX_BULK = 100
LOGIN_FAILED = "Documento o contraseña incorrectos"
ACCOUNT_DISABLED = "Tu cuenta está deshabilitada. Acércate a Registro para habilitarla."
INVALID_SESSION = "Sesión inválida o expirada"
MUST_CHANGE_PASSWORD = "Debes cambiar tu contraseña antes de continuar"
WRONG_CURRENT_PASSWORD = "Contraseña actual incorrecta"
SAME_PASSWORD = "La nueva contraseña debe ser diferente de la actual"
# Unambiguous characters: staff read these passwords out loud or print them.
_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789"
# Temporary passwords are random (about 64 bits), so a lower bcrypt cost keeps bulk issuing fast
# without making them guessable; the password the student chooses uses the normal cost.
_temporary_context = CryptContext(schemes=["bcrypt"], bcrypt__rounds=TEMPORARY_PASSWORD_ROUNDS)
# One dummy hash per cost: every login verifies once at each cost, so an unknown document, a
# temporary password and a chosen one cost the same time and cannot be told apart.
_DUMMY_TEMPORARY = _temporary_context.hash(secrets.token_urlsafe(16))
_DUMMY_CHOSEN = auth_service.hash_password(secrets.token_urlsafe(16))


def _cost(hashed: str) -> str:
    return hashed.split("$")[2]


def _invalid_session() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=INVALID_SESSION,
        headers={"WWW-Authenticate": "Bearer"},
    )


def generate_temporary_password() -> str:
    raw = "".join(secrets.choice(_ALPHABET) for _ in range(11))
    return f"{raw[:4]}-{raw[4:8]}-{raw[8:]}"


def account_summary(account: Optional[StudentAccount]) -> Optional[dict[str, Any]]:
    if account is None:
        return None
    return {
        "is_active": account.is_active,
        "must_change_password": account.must_change_password,
        "temporary_issued_at": account.temporary_issued_at,
        "last_login": account.last_login,
    }


def get_account(db: Session, student: Student) -> Optional[StudentAccount]:
    return db.query(StudentAccount).filter(StudentAccount.student_id == student.id).one_or_none()


def issue_temporary_password(db: Session, student: Student, actor: User) -> dict[str, Any]:
    """Create or reset the account with a new temporary password; open sessions end."""
    password = generate_temporary_password()
    account = get_account(db, student)
    if account is None:
        account = StudentAccount(student_id=student.id, token_version=0, is_active=True)
        db.add(account)
    else:
        # A disabled account stays disabled until staff enable it on purpose.
        account.token_version += 1
    account.password_hash = _temporary_context.hash(password)
    account.must_change_password = True
    account.temporary_issued_at = datetime.utcnow()
    account.temporary_issued_by = actor.id
    db.flush()
    return {
        "student_id": student.id,
        "document_number": student.document_number,
        "full_name": student.full_name,
        "temporary_password": password,
    }


def set_active(db: Session, student: Student, active: bool) -> StudentAccount:
    account = get_account(db, student)
    if account is None:
        raise HTTPException(status_code=404, detail="El estudiante todavía no tiene cuenta")
    if account.is_active != active:
        account.is_active = active
        account.token_version += 1
    db.flush()
    return account


def _token(account: StudentAccount) -> str:
    return auth_service.create_access_token({"sub": str(account.id), "scope": SCOPE, "ver": account.token_version})


def _student_by_document(db: Session, document_number: str) -> Optional[Student]:
    """The student whose document is the one typed, ignoring case, hyphens, dots and spaces.

    The exact spelling wins; otherwise the normalized document must match exactly one student (two documents that
    only differ by those characters are ambiguous and never log in by the loose match).
    """
    typed = document_number.strip()
    exact = db.query(Student).filter(Student.document_number == typed).one_or_none()
    if exact is not None:
        return exact
    wanted = normalize_document(typed)
    if not wanted:
        return None
    matches = [
        student_id for student_id, document in db.query(Student.id, Student.document_number)
        if normalize_document(document or "") == wanted
    ]
    return db.get(Student, matches[0]) if len(matches) == 1 else None


class LoginTarget(NamedTuple):
    """The account a login found: all the password check needs, readable after the connection is given back."""

    id: int
    password_hash: str


def find_login_account(db: Session, document_number: str) -> Optional[LoginTarget]:
    """The account of the student who typed this document, or ``None``; committed, so no connection is held after it."""
    student = _student_by_document(db, document_number)
    account = get_account(db, student) if student else None
    target = LoginTarget(account.id, account.password_hash) if account else None
    db.commit()
    return target


def verify_login(password: str, target: Optional[LoginTarget]) -> bool:
    """Whether ``password`` is the account's (``None``: nobody), in the same time for every outcome.

    Every login verifies once at each cost (against a dummy hash for the one the account does not use). Needs no
    database; it is the slow step of a login.
    """
    hashed = target.password_hash if target else _DUMMY_CHOSEN
    valid = auth_service.verify_password(password, hashed)
    other = _DUMMY_CHOSEN if _cost(hashed) == _cost(_DUMMY_TEMPORARY) else _DUMMY_TEMPORARY
    auth_service.verify_password(password, other)
    return target is not None and valid


def finish_login(db: Session, target: Optional[LoginTarget], valid: bool) -> dict[str, Any]:
    """The session of the account once its password was verified: 401 if not right, 403 if the account is disabled."""
    account = db.get(StudentAccount, target.id) if target is not None and valid else None
    if account is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=LOGIN_FAILED)
    if not account.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=ACCOUNT_DISABLED)
    account.last_login = datetime.utcnow()
    db.flush()
    return {"access_token": _token(account), "token_type": "bearer",
            "must_change_password": account.must_change_password}


def login(db: Session, document_number: str, password: str) -> dict[str, Any]:
    target = find_login_account(db, document_number)
    return finish_login(db, target, verify_login(password, target))


def account_from_token(db: Session, token: str) -> StudentAccount:
    payload = auth_service.decode_token(token)
    subject = str(payload.get("sub") or "")
    if payload.get("scope") != SCOPE or not subject.isdigit():
        raise _invalid_session()
    account = db.get(StudentAccount, int(subject))
    if account is None or not account.is_active or payload.get("ver") != account.token_version:
        raise _invalid_session()
    return account


def change_password(db: Session, account: StudentAccount, current: str, new: str) -> dict[str, Any]:
    if not auth_service.verify_password(current, account.password_hash):
        raise HTTPException(status_code=400, detail=WRONG_CURRENT_PASSWORD)
    if auth_service.verify_password(new, account.password_hash):
        raise HTTPException(status_code=400, detail=SAME_PASSWORD)
    account.password_hash = auth_service.hash_password(new)
    account.must_change_password = False
    account.token_version += 1
    db.flush()
    return {"access_token": _token(account), "token_type": "bearer", "must_change_password": False}
