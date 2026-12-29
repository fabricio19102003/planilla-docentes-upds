"""Shared world of the support ticket tests. Synthetic data only."""
from __future__ import annotations

from datetime import date

from sqlalchemy import func

from app.models.academic_records import Student
from app.models.support import SupportCategory, SupportMessage
from app.models.user import User
from app.services import student_accounts, support_catalog
from app.services.auth_service import auth_service

STUDENT = "/api/student-portal/support"
PUBLIC = "/api/public/support"
STAFF = "/api/admin/support"
PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 20
PDF = b"%PDF-1.4 synthetic"


def bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def categories(db) -> dict[str, SupportCategory]:
    support_catalog.seed_categories(db)
    db.flush()
    return {c.key: c for c in db.query(SupportCategory) if c.key}


def student(db, document="7485000", phone="70000001", names="Ana") -> Student:
    row = Student(document_number=document, document_type="CI", first_names=names, last_names="Prueba",
                  birth_date=date(2001, 3, 5), is_foreign=False, phone=phone)
    db.add(row)
    db.flush()
    return row


def session(db, who: Student) -> dict:
    """A portal session of the student with their own password already chosen."""
    student_accounts.issue_temporary_password(db, who, staff_user(db, "STAFF_ISSUER"))
    account = student_accounts.get_account(db, who)
    account.must_change_password = False
    db.flush()
    return bearer(student_accounts._token(account))


def staff_user(db, ci: str, role: str = "admin") -> User:
    user = db.query(User).filter(User.ci == ci).first()
    if user is None:
        user = User(ci=ci, full_name=f"Persona {ci}", password_hash=auth_service.hash_password("x-synthetic"),
                    role=role, is_active=True)
        db.add(user)
        db.flush()
    return user


def staff(db, ci: str, role: str = "admin") -> dict:
    user = staff_user(db, ci, role)
    return bearer(auth_service.create_access_token({"sub": str(user.id), "role": role}))


def shown(db, ticket_id: int) -> int:
    """The last message of a ticket, as a screen that just read it would send it."""
    return db.query(func.max(SupportMessage.id)).filter(SupportMessage.ticket_id == ticket_id).scalar()
