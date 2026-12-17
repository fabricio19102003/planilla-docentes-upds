from __future__ import annotations

import csv
import io
import re
from typing import TypedDict

from sqlalchemy.orm import Query, Session

from app.models.user import User
from app.services.auth_service import TEMPORARY_PASSWORD_ROUNDS, auth_service
from app.services.student_accounts import generate_temporary_password

CSV_HEADER = ["CI", "Nombre", "Clave temporal"]
CSV_FILENAME = "claves-temporales-docentes.csv"
# A leading = + - @ (or a tab or CR before one) makes spreadsheets evaluate the cell as a formula.
_FORMULA_START = re.compile(r"^[=+\-@\t\r]")


class TeacherCredential(TypedDict):
    ci: str
    full_name: str
    temporary_password: str


def _awaiting_first_login(db: Session) -> Query:
    """Active teacher accounts that never logged in and still must change the password they were given."""
    return db.query(User).filter(
        User.role == "docente",
        User.is_active.is_(True),
        User.last_login.is_(None),
        User.must_change_password.is_(True),
    )


def count_awaiting_first_login(db: Session) -> int:
    return _awaiting_first_login(db).count()


def reset_awaiting_first_login(db: Session) -> list[TeacherCredential]:
    """Give each of those teachers a new, different temporary password; the shared one stops working for them.

    Flushes only: the caller commits together with the audit row, so a failure leaves every password as it was.
    Only the hash is stored; the plain passwords exist in the returned list and nowhere else.
    """
    credentials: list[TeacherCredential] = []
    issued: set[str] = set()
    for user in _awaiting_first_login(db).order_by(User.full_name.asc(), User.id.asc()).all():
        password = generate_temporary_password()
        while password in issued:
            password = generate_temporary_password()
        issued.add(password)
        user.password_hash = auth_service.hash_password(password, rounds=TEMPORARY_PASSWORD_ROUNDS)
        user.must_change_password = True
        credentials.append({"ci": user.ci, "full_name": user.full_name, "temporary_password": password})
    db.flush()
    return credentials


def _csv_cell(value: str) -> str:
    return f"'{value}" if _FORMULA_START.match(value) else value


def credentials_csv(credentials: list[TeacherCredential]) -> str:
    """Same layout as the CSV the designation import dialog offers (BOM for Excel, CRLF line ends)."""
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\r\n")
    writer.writerow(CSV_HEADER)
    for item in credentials:
        writer.writerow([_csv_cell(item["ci"]), _csv_cell(item["full_name"]), _csv_cell(item["temporary_password"])])
    return "\ufeff" + buffer.getvalue()
