"""Student portal accounts: temporary passwords issued by staff, student login and sessions."""
from __future__ import annotations

import secrets
from datetime import date, datetime
from typing import Any, NamedTuple, Optional

from fastapi import HTTPException, Request, status
from passlib.context import CryptContext
from sqlalchemy import func, or_
from sqlalchemy.dialects.postgresql import insert as postgresql_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.models.academic_records import Student
from app.models.student_portal import FirstAccessCounter, StudentAccount
from app.models.user import User
from app.services import app_settings_service, first_access_rules
from app.services.activity_logger import log_activity
from app.services.auth_service import TEMPORARY_PASSWORD_ROUNDS, auth_service
from app.services.payment_portal_report import normalize_document

SCOPE = "student"
CATEGORY = "student_portal"
MAX_BULK = 100
LOGIN_FAILED = "Documento o contraseña incorrectos"
ACCOUNT_DISABLED = "Tu cuenta está deshabilitada. Acércate a Registro para habilitarla."
INVALID_SESSION = "Sesión inválida o expirada"
MUST_CHANGE_PASSWORD = "Debes cambiar tu contraseña antes de continuar"
WRONG_CURRENT_PASSWORD = "Contraseña actual incorrecta"
SAME_PASSWORD = "La nueva contraseña debe ser diferente de la actual"
PERSONAL_PASSWORD = "Tu contraseña no puede contener tu fecha de nacimiento ni tu número de documento"
NO_BIRTH_DATE = "El estudiante no tiene fecha de nacimiento registrada: genera una clave temporal."
BIRTH_ACCESS_OFF = "El acceso con la fecha de nacimiento está desactivado: genera una clave temporal."
IMPLAUSIBLE_BIRTH_DATE = "La fecha de nacimiento no puede ser anterior a 1900 ni posterior a hoy."
SAME_BIRTH_DATE = "Esa ya es la fecha de nacimiento registrada."
# The counter row of the attempts that concern no first access (see ``FirstAccessCounter``).
_NOBODY = 0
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
        # Only said when it is so: the other accounts answer as they always did.
        **({"birth_date_access": True} if account.birth_date_access else {}),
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
    account.birth_date_access = False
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


def birth_date_access_available(db: Session, student: Student) -> bool:
    return student.birth_date is not None and app_settings_service.get_student_birth_date_access_enabled(db)


def _locked_counter(db: Session, key: int) -> FirstAccessCounter:
    """The counter row ``key``, created if missing and locked until the commit: it puts one student's first accesses
    and resets in line, so two at once neither lose a failure nor create two accounts."""
    insert = postgresql_insert if db.get_bind().dialect.name == "postgresql" else sqlite_insert
    db.execute(insert(FirstAccessCounter).values(
        id=key, student_id=key or None, failures=0, updated_at=datetime.utcnow()).on_conflict_do_nothing())
    return db.query(FirstAccessCounter).filter(FirstAccessCounter.id == key).with_for_update().populate_existing().one()


def _write_counter(db: Session, key: int, failures: int, blocked_until: Optional[datetime], now: datetime) -> None:
    """Every column, even unchanged ones: a refusal while blocked writes what any other refusal writes."""
    db.query(FirstAccessCounter).filter(FirstAccessCounter.id == key).update(
        {"failures": failures, "blocked_until": blocked_until, "updated_at": now})


def _locked_account(db: Session, student_id: int) -> Optional[StudentAccount]:
    return (db.query(StudentAccount).filter(StudentAccount.student_id == student_id)
            .with_for_update().populate_existing().one_or_none())


def first_access_closed_until(
    db: Session, student: Student, account: Optional[StudentAccount]
) -> Optional[datetime]:
    """Until when failed attempts keep the birth date from opening; ``None`` if it opens or could not anyway."""
    if not birth_date_access_available(db, student) or (account is not None and not account.birth_date_access):
        return None
    blocked = db.query(FirstAccessCounter.blocked_until).filter(FirstAccessCounter.id == student.id).scalar()
    return first_access_rules.closed_until(blocked, datetime.utcnow())


def open_first_access(db: Session, student: Student) -> None:
    """Forget the wrong attempts and lift the block."""
    _locked_counter(db, student.id)
    _write_counter(db, student.id, 0, None, datetime.utcnow())


def correct_birth_date(db: Session, student: Student, birth_date: date, today: date) -> Optional[date]:
    """Set the right birth date and return the one before. A first access closed by the wrong one opens, and the
    sessions that still had to choose a password end."""
    if not first_access_rules.is_plausible_birth_date(birth_date, today):
        raise HTTPException(status_code=409, detail=IMPLAUSIBLE_BIRTH_DATE)
    _locked_counter(db, student.id)  # first, as a first access does: they wait for each other
    db.refresh(student, with_for_update=True)
    before = student.birth_date
    if before == birth_date:
        raise HTTPException(status_code=409, detail=SAME_BIRTH_DATE)
    student.birth_date = birth_date
    open_first_access(db, student)
    account = _locked_account(db, student.id)
    if account is not None and account.birth_date_access:
        account.token_version += 1
    db.flush()
    return before


def reset_to_birth_date(db: Session, student: Student) -> Optional[StudentAccount]:
    """Registro gives the access back to the birth date: the block is lifted and open sessions end. A student without
    an account still has none."""
    if not app_settings_service.get_student_birth_date_access_enabled(db):
        raise HTTPException(status_code=409, detail=BIRTH_ACCESS_OFF)
    if student.birth_date is None:
        raise HTTPException(status_code=409, detail=NO_BIRTH_DATE)
    open_first_access(db, student)
    account = _locked_account(db, student.id)
    if account is not None:
        # A disabled account stays disabled.
        account.password_hash = _DUMMY_TEMPORARY
        account.must_change_password = True
        account.birth_date_access = True
        account.temporary_issued_at = None
        account.temporary_issued_by = None
        account.token_version += 1
    db.flush()
    return account


def _token(account: StudentAccount) -> str:
    return auth_service.create_access_token({"sub": str(account.id), "scope": SCOPE, "ver": account.token_version})


class _Found(NamedTuple):
    id: int
    birth_date: Optional[date]


def _student_by_document(db: Session, document_number: str) -> Optional[_Found]:
    """The student whose document is the one typed, ignoring case, hyphens, dots and spaces.

    The exact spelling wins; otherwise the normalized document must match exactly one student (two documents that
    only differ by those characters are ambiguous and never log in by the loose match). One query, the same for a
    known, a loosely typed or an unknown document, so the work does not tell them apart; the database compares, not
    this process, whose CPU a queue of logins needs.
    """
    typed = document_number.strip()
    key = func.lower(Student.document_number)
    for separator in ("-", ".", " "):
        key = func.replace(key, separator, "")
    rows = db.query(Student.id, Student.document_number, Student.birth_date).filter(
        or_(Student.document_number == typed, key == normalize_document(typed).lower())).all()
    matches = [row for row in rows if row.document_number == typed] or rows
    return _Found(matches[0].id, matches[0].birth_date) if len(matches) == 1 else None


class LoginTarget(NamedTuple):
    """What a login found: all its checks need, readable after the connection is given back."""

    id: Optional[int]  # of the account
    password_hash: Optional[str]
    student_id: Optional[int]
    birth_date: Optional[date]


class Verified(NamedTuple):
    password: bool
    birth_date: bool


class Entry(NamedTuple):
    result: dict[str, Any]
    student_id: int
    first_access: bool  # the first time the student ever entered, with the birth date


def find_login_account(db: Session, document_number: str) -> LoginTarget:
    """The student who typed this document and their account, if any; committed, so no connection is held after it."""
    student = _student_by_document(db, document_number)
    account = db.query(StudentAccount).filter(
        StudentAccount.student_id == (student.id if student else _NOBODY)).one_or_none()
    target = LoginTarget(account.id if account else None, account.password_hash if account else None,
                         student.id if student else None, student.birth_date if student else None)
    db.commit()
    return target


def verify_login(password: str, target: LoginTarget) -> Verified:
    """Whether ``password`` is the account's and whether it is the birth date, in the same time for every outcome.

    Every login verifies once at each cost (against a dummy hash for the one the account does not use). Needs no
    database; it is the slow step of a login.
    """
    hashed = target.password_hash or _DUMMY_CHOSEN
    valid = auth_service.verify_password(password, hashed)
    other = _DUMMY_CHOSEN if _cost(hashed) == _cost(_DUMMY_TEMPORARY) else _DUMMY_TEMPORARY
    auth_service.verify_password(password, other)
    return Verified(target.password_hash is not None and valid,
                    first_access_rules.matches_birth_date(password, target.birth_date))


def _first_access(db: Session, target: LoginTarget, right_date: bool) -> tuple[Optional[StudentAccount], bool]:
    """The account the birth date opens (created now if there was none) or ``None``, and whether a block started.

    Every refusal writes one counter row: the student's while the date could open their account, else nobody's.
    """
    student_id = target.student_id or _NOBODY
    enabled = app_settings_service.get_student_birth_date_access_enabled(db)
    # Read before the lock to choose the row, and again under it to decide.
    found = db.query(StudentAccount.birth_date_access).filter(StudentAccount.student_id == student_id).one_or_none()
    open_to_date = (enabled and target.birth_date is not None and target.student_id is not None
                    and (found is None or found.birth_date_access))
    counter = _locked_counter(db, student_id if open_to_date else _NOBODY)
    account = _locked_account(db, student_id)
    now = datetime.utcnow()
    attempt = first_access_rules.register_attempt(counter.failures, counter.blocked_until, right_date, now)
    _write_counter(db, counter.id, attempt.failures, attempt.blocked_until, now)
    if not open_to_date:
        return None, False
    if not attempt.admitted or (account is not None and not account.birth_date_access):
        return None, attempt.block_started
    if account is None:
        # Nobody knows the password behind the dummy hash: only the birth date opens this account.
        account = StudentAccount(student_id=student_id, password_hash=_DUMMY_TEMPORARY, token_version=0,
                                 is_active=True, must_change_password=True, birth_date_access=True)
        db.add(account)
        db.flush()
    return account, False


def finish_login(db: Session, target: LoginTarget, verified: Verified, request: Optional[Request] = None) -> Entry:
    """The session once the checks ran: 401 if not right, 403 if the account is disabled.

    A refusal is committed here, so that the counter and the block stay; the caller commits a session.
    """
    account = db.get(StudentAccount, target.id) if target.id is not None and verified.password else None
    by_birth_date = account is None
    if account is None:
        account, block_started = _first_access(db, target, verified.birth_date)
        if account is None:
            if block_started:
                log_activity(db, action="block_student_first_access", category=CATEGORY,
                             description="Bloqueó 15 minutos el primer ingreso de un estudiante por intentos errados",
                             details={"student_id": target.student_id}, status="warning", request=request)
            db.commit()
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=LOGIN_FAILED)
    if not account.is_active:
        db.commit()
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=ACCOUNT_DISABLED)
    first_access = by_birth_date and account.last_login is None
    account.last_login = datetime.utcnow()
    db.flush()
    result = {"access_token": _token(account), "token_type": "bearer",
              "must_change_password": account.must_change_password}
    return Entry(result, account.student_id, first_access)


def account_from_token(db: Session, token: str) -> StudentAccount:
    payload = auth_service.decode_token(token)
    subject = str(payload.get("sub") or "")
    if payload.get("scope") != SCOPE or not subject.isdigit():
        raise _invalid_session()
    account = db.get(StudentAccount, int(subject))
    if account is None or not account.is_active or payload.get("ver") != account.token_version:
        raise _invalid_session()
    # Turning the birth date access off also ends the sessions it opened.
    if account.birth_date_access and not app_settings_service.get_student_birth_date_access_enabled(db):
        raise _invalid_session()
    return account


def change_password(db: Session, account: StudentAccount, current: str, new: str) -> dict[str, Any]:
    session_version = account.token_version
    db.refresh(account, with_for_update=True)
    if account.token_version != session_version:
        raise _invalid_session()
    student = account.student
    if account.birth_date_access:
        right_current = first_access_rules.matches_birth_date(current, student.birth_date)
    else:
        right_current = auth_service.verify_password(current, account.password_hash)
    if not right_current:
        raise HTTPException(status_code=400, detail=WRONG_CURRENT_PASSWORD)
    if first_access_rules.is_personal_data(new, student.birth_date, student.document_number):
        raise HTTPException(status_code=400, detail=PERSONAL_PASSWORD)
    if auth_service.verify_password(new, account.password_hash):
        raise HTTPException(status_code=400, detail=SAME_PASSWORD)
    account.password_hash = auth_service.hash_password(new)
    account.must_change_password = False
    account.birth_date_access = False
    account.token_version += 1
    db.flush()
    return {"access_token": _token(account), "token_type": "bearer", "must_change_password": False}
