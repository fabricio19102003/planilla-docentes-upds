"""Pure rules of the first access with the birth date (no database, no clock of its own)."""
from __future__ import annotations

import re
import secrets
import unicodedata
from datetime import date, datetime, timedelta
from typing import NamedTuple, Optional

MAX_FAILURES = 5
BLOCK_FOR = timedelta(minutes=15)

# Day, month and year of eight digits, or with one same separator between them; nothing else is guessed.
_TYPED_DATE = re.compile(r"([0-9]{2})([0-9]{2})([0-9]{4})|([0-9]{1,2})([/. -])([0-9]{1,2})\5([0-9]{4})")
_MONTHS = (
    ("enero", "janeiro"), ("febrero", "fevereiro"), ("marzo", "marco"), ("abril",), ("mayo", "maio"),
    ("junio", "junho"), ("julio", "julho"), ("agosto",), ("septiembre", "setiembre", "setembro"),
    ("octubre", "outubro"), ("noviembre", "novembro"), ("diciembre", "dezembro"),
)


def parse_typed_date(typed: str) -> Optional[date]:
    """The date a student typed as day, month and year, or ``None`` if it is not one."""
    found = _TYPED_DATE.fullmatch(typed.strip())
    if found is None:
        return None
    day, month, year = found.group(1, 2, 3) if found.group(1) else found.group(4, 6, 7)
    try:
        read = date(int(year), int(month), int(day))
    except ValueError:
        return None
    return read if read.year >= 1900 else None  # «20010305» is not the year 305


def _digits(value: date) -> bytes:
    return f"{value.day:02d}{value.month:02d}{value.year:04d}".encode()


def matches_birth_date(typed: str, birth_date: Optional[date]) -> bool:
    """Constant-time comparison; an unreadable text or a missing date does the same comparison and never matches."""
    parsed = parse_typed_date(typed)
    same = secrets.compare_digest(_digits(parsed or date.min), _digits(birth_date or date.max))
    return same and parsed is not None and birth_date is not None


def _plain(text: str) -> str:
    """Letters and digits only, without case or accents."""
    return "".join(ch for ch in unicodedata.normalize("NFKD", text).casefold() if ch.isalnum())


def _date_spellings(value: date) -> set[str]:
    days = {str(value.day), f"{value.day:02d}"}
    years = {f"{value.year:04d}", f"{value.year % 100:02d}"}
    numbers = {str(value.month), f"{value.month:02d}"}
    names = {name for full in _MONTHS[value.month - 1] for name in (full, full[:3])}
    spellings = set()
    for day in days:
        for year in years:
            for month in numbers:
                spellings |= {day + month + year, month + day + year, year + month + day}
            for month in names:
                spellings |= {month + day + year, year + month + day}
                spellings |= {day + of + month + then + year for of in ("", "de") for then in ("", "de", "del")}
    return spellings


def is_personal_data(password: str, birth_date: Optional[date], document_number: str) -> bool:
    """Whether the password is just the birth date or the document, however they are usually written."""
    plain = _plain(password)
    document = _plain(document_number)
    # «I-11626046» is also written without the letter of its kind.
    documents = {document, document.lstrip("abcdefghijklmnopqrstuvwxyz")} - {""}
    return plain in documents or (birth_date is not None and plain in _date_spellings(birth_date))


class Attempt(NamedTuple):
    admitted: bool
    failures: int
    blocked_until: Optional[datetime]
    block_started: bool


def register_attempt(failures: int, blocked_until: Optional[datetime], correct: bool, now: datetime) -> Attempt:
    """The counter after one attempt: while blocked even a right date is refused, and the block does not grow."""
    if blocked_until is not None and now < blocked_until:
        return Attempt(False, failures, blocked_until, False)
    if correct:
        return Attempt(True, 0, None, False)
    if failures + 1 < MAX_FAILURES:
        return Attempt(False, failures + 1, None, False)
    return Attempt(False, 0, now + BLOCK_FOR, True)
