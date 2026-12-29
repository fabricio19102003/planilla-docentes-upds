"""Pure rules of the support tickets: statuses, limits, the tracking code and what text is kept."""
from __future__ import annotations

import hashlib
import secrets
import unicodedata
from datetime import datetime, timedelta
from typing import Optional

NEW, IN_PROGRESS, WAITING, RESOLVED = "nuevo", "en_atencion", "esperando", "resuelto"
DROP_TARGETS = (NEW, IN_PROGRESS)  # the other two need something for the student to read
ACCESS_KEY = "access"

STUDENT_OPEN_LIMIT = 5
DOCUMENT_OPEN_LIMIT = 3
DOCUMENT_WINDOW = timedelta(hours=24)  # whoever fills somebody else's document blocks it one day at most
PUBLIC_UNATTENDED_LIMIT = 500  # new public tickets nobody took: beyond it, it is a flood
PUBLIC_MESSAGES_UNANSWERED = 10
CLOSE_AFTER = timedelta(days=7)
REOPEN_FOR = timedelta(days=30)
IDENTITY_VALID_FOR = timedelta(hours=24)
BULK_RESOLVE_LIMIT = 100

SUBJECT_MAX = 120
NAME_MAX = 120
CONTACT_MAX = 120
DOCUMENT_MAX = 30

CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"  # no I, L, O or U: it is copied by hand
CODE_LENGTH = 20  # 100 bits
_CODE_LOOKALIKES = str.maketrans("OIL", "011")
# Letters and symbols that draw nothing (Hangul fillers, the empty braille cell, invisible joiners).
_INVISIBLE = frozenset("\u034f\u115f\u1160\u17b4\u17b5\u2800\u3164\uffa0")


def after_student_answer(has_assignee: bool) -> str:
    return IN_PROGRESS if has_assignee else NEW


def after_staff_answer(resolve: bool) -> str:
    return RESOLVED if resolve else WAITING


def after_assignment(status: str, has_assignee: bool) -> str:
    """A new ticket is nobody's: taking it starts the work, freeing one in progress makes it new again."""
    if status in (NEW, IN_PROGRESS):
        return IN_PROGRESS if has_assignee else NEW
    return status


def can_reopen(status: str, resolved_at: Optional[datetime], now: datetime) -> bool:
    return status == RESOLVED and resolved_at is not None and now < resolved_at + REOPEN_FOR


def can_reply(status: str, resolved_at: Optional[datetime], now: datetime) -> bool:
    return status != RESOLVED or can_reopen(status, resolved_at, now)


def identity_holds(confirmed_at: Optional[datetime], status: str, now: datetime) -> bool:
    """A call proves who somebody is for one day, and never for a resolved ticket; the reset spends it."""
    return status != RESOLVED and confirmed_at is not None and now < confirmed_at + IDENTITY_VALID_FOR


def waiting_cutoff(now: datetime) -> datetime:
    """What has waited since this moment or longer closes by itself."""
    return now - CLOSE_AFTER


def new_code() -> str:
    raw = "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))
    return "-".join(raw[i:i + 5] for i in range(0, CODE_LENGTH, 5))


def code_hash(typed: str) -> str:
    """The code is random and long, so one SHA-256 is enough; read ignoring case, separators and look-alikes."""
    normalized = "".join(ch for ch in typed.upper() if ch.isascii() and ch.isalnum()).translate(_CODE_LOOKALIKES)
    return hashlib.sha256(normalized.encode()).hexdigest()


def clean_text(value: str) -> str:
    """Plain text as it is stored: no control, format, surrogate or invisible characters; line breaks and tabs stay."""
    text = value.replace("\r\n", "\n")
    return "".join(
        ch for ch in text
        if ch in "\n\t" or (ch not in _INVISIBLE and unicodedata.category(ch) not in ("Cc", "Cf", "Cs"))).strip()
