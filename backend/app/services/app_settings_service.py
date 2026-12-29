"""
Service: App Settings

Provides read/write access to the ``app_settings`` key/value table.

Design
------
- Settings are read from the database on demand. Production runs multiple
  workers, so process-local caching would make authorization flags stale after
  an update handled by another worker.
- Typed getters (``get_active_academic_period``, ``get_hourly_rate`` …) wrap
  the raw ``get_setting`` call and apply safe defaults so callers don't have
  to know about the storage format.
"""
from __future__ import annotations

import logging
from typing import Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.app_setting import AppSetting

logger = logging.getLogger(__name__)

# Well-known setting keys.  Keep in sync with the seed in ``main.py``.
KEY_ACTIVE_ACADEMIC_PERIOD = "ACTIVE_ACADEMIC_PERIOD"
KEY_COMPANY_NAME = "COMPANY_NAME"
KEY_COMPANY_NIT = "COMPANY_NIT"
KEY_HOURLY_RATE = "HOURLY_RATE"
KEY_PRACTICE_HOURLY_RATE = "PRACTICE_HOURLY_RATE"
KEY_DOCENTE_CAN_EDIT_PROFILE = "DOCENTE_CAN_EDIT_PROFILE"
KEY_DOCENTE_CAN_EDIT_PHOTO = "DOCENTE_CAN_EDIT_PHOTO"
KEY_MEDICINE_SCHEDULE_ASSISTANT_ENABLED = "MEDICINE_SCHEDULE_ASSISTANT_ENABLED"
KEY_BILLING_WHATSAPP_DELIVERY_ENABLED = "BILLING_WHATSAPP_DELIVERY_ENABLED"
KEY_ACADEMIC_HOUR_MINUTES = "ACADEMIC_HOUR_MINUTES"
KEY_DEFAULT_GROUP_SIZE = "DEFAULT_GROUP_SIZE"
KEY_MIGRATION_PROOF_VALIDITY_DAYS = "MIGRATION_PROOF_VALIDITY_DAYS"
KEY_MIGRATION_DAILY_UPLOAD_LIMIT = "MIGRATION_DAILY_UPLOAD_LIMIT"
KEY_CONTRACT_REPRESENTATIVE_NAME = "CONTRACT_REPRESENTATIVE_NAME"
KEY_CONTRACT_REPRESENTATIVE_CI = "CONTRACT_REPRESENTATIVE_CI"
KEY_CONTRACT_POWER_NUMBER = "CONTRACT_POWER_NUMBER"
KEY_CONTRACT_POWER_DATE = "CONTRACT_POWER_DATE"
KEY_CONTRACT_NOTARY_OFFICE = "CONTRACT_NOTARY_OFFICE"
KEY_CONTRACT_NOTARY_NAME = "CONTRACT_NOTARY_NAME"
KEY_CONTRACT_CITY = "CONTRACT_CITY"
KEY_STUDENT_BIRTH_DATE_ACCESS_ENABLED = "STUDENT_BIRTH_DATE_ACCESS_ENABLED"

# Contract comitente fields: settings key -> snapshot field, in render order.
CONTRACT_COMITENTE_KEYS: dict[str, str] = {
    KEY_CONTRACT_REPRESENTATIVE_NAME: "representative_name",
    KEY_CONTRACT_REPRESENTATIVE_CI: "representative_ci",
    KEY_CONTRACT_POWER_NUMBER: "power_number",
    KEY_CONTRACT_POWER_DATE: "power_date",
    KEY_CONTRACT_NOTARY_OFFICE: "notary_office",
    KEY_CONTRACT_NOTARY_NAME: "notary_name",
    KEY_CONTRACT_CITY: "city",
}

# Safe defaults used when the row is missing (e.g. cache hit before seed, or
# a brand-new key introduced after the first deploy).
_DEFAULTS: dict[str, str] = {
    KEY_ACTIVE_ACADEMIC_PERIOD: "I/2026",
    KEY_COMPANY_NAME: "UNIPANDO S.R.L.",
    KEY_COMPANY_NIT: "456850023",
    KEY_HOURLY_RATE: "70.0",
    KEY_PRACTICE_HOURLY_RATE: "50.0",
    KEY_DOCENTE_CAN_EDIT_PROFILE: "false",
    KEY_DOCENTE_CAN_EDIT_PHOTO: "false",
    KEY_MEDICINE_SCHEDULE_ASSISTANT_ENABLED: "false",
    KEY_BILLING_WHATSAPP_DELIVERY_ENABLED: "false",
    KEY_ACADEMIC_HOUR_MINUTES: "45",
    KEY_DEFAULT_GROUP_SIZE: "40",
    KEY_MIGRATION_PROOF_VALIDITY_DAYS: "90",
    KEY_MIGRATION_DAILY_UPLOAD_LIMIT: "5",
    KEY_CONTRACT_REPRESENTATIVE_NAME: "Luis Michel Bravo Alencar",
    KEY_CONTRACT_REPRESENTATIVE_CI: "1750986 Pando",
    KEY_CONTRACT_POWER_NUMBER: "1818/2024",
    KEY_CONTRACT_POWER_DATE: "2024-09-04",
    KEY_CONTRACT_NOTARY_OFFICE: "10",
    KEY_CONTRACT_NOTARY_NAME: "Jaime David Canedo Encinas",
    KEY_CONTRACT_CITY: "Cobija",
    KEY_STUDENT_BIRTH_DATE_ACCESS_ENABLED: "true",
}

# ── Generic accessors ──────────────────────────────────────────────────────


def get_setting(db: Session, key: str, default: str = "") -> str:
    """Return the raw string value for ``key`` or ``default`` if missing."""
    try:
        row = db.query(AppSetting).filter(AppSetting.key == key).one_or_none()
    except Exception as exc:  # pragma: no cover - startup before table creation
        logger.warning("Could not read app setting %s: %s", key, exc)
        row = None
    if row is not None:
        return row.value
    return _DEFAULTS.get(key, default)


def get_all_settings(db: Session) -> dict[str, str]:
    """Return all current settings merged over safe defaults."""
    try:
        rows = db.query(AppSetting).all()
    except Exception as exc:  # pragma: no cover - startup before table creation
        logger.warning("Could not read app settings: %s", exc)
        rows = []
    # Merge defaults first so consumers always see all well-known keys.
    merged = dict(_DEFAULTS)
    merged.update({row.key: row.value for row in rows})
    return merged


def update_setting(
    db: Session,
    key: str,
    value: str,
    description: Optional[str] = None,
) -> AppSetting:
    """Upsert a single setting.  The caller is responsible for ``db.commit()``
    We flush so the value is visible within the same transaction.
    """
    row = db.query(AppSetting).filter(AppSetting.key == key).first()
    if row:
        row.value = value
        if description is not None:
            row.description = description
    else:
        row = AppSetting(key=key, value=value, description=description)
        db.add(row)
    db.flush()
    return row


# ── Typed convenience getters ──────────────────────────────────────────────


def get_active_academic_period(db: Session) -> str:
    return get_setting(db, KEY_ACTIVE_ACADEMIC_PERIOD, _DEFAULTS[KEY_ACTIVE_ACADEMIC_PERIOD])


def get_company_name(db: Session) -> str:
    return get_setting(db, KEY_COMPANY_NAME, _DEFAULTS[KEY_COMPANY_NAME])


def get_company_nit(db: Session) -> str:
    return get_setting(db, KEY_COMPANY_NIT, _DEFAULTS[KEY_COMPANY_NIT])


def default_contract_comitente() -> dict[str, str]:
    """Comitente data the contract template has always stated."""
    return {field: _DEFAULTS[key] for key, field in CONTRACT_COMITENTE_KEYS.items()}


def get_contract_comitente(db: Session) -> dict[str, str]:
    """Current comitente data (representative, power of attorney, notary, city)."""
    return {
        field: get_setting(db, key, _DEFAULTS[key])
        for key, field in CONTRACT_COMITENTE_KEYS.items()
    }


def get_hourly_rate(db: Session) -> float:
    raw = get_setting(db, KEY_HOURLY_RATE, _DEFAULTS[KEY_HOURLY_RATE])
    try:
        return float(raw)
    except (TypeError, ValueError):
        logger.warning("Invalid HOURLY_RATE value in DB: %r — falling back to default", raw)
        return float(_DEFAULTS[KEY_HOURLY_RATE])


def get_practice_hourly_rate(db: Session) -> float:
    """Tarifa por hora académica para docentes asistenciales (prácticas internas)."""
    raw = get_setting(db, KEY_PRACTICE_HOURLY_RATE, _DEFAULTS[KEY_PRACTICE_HOURLY_RATE])
    try:
        return float(raw)
    except (TypeError, ValueError):
        logger.warning("Invalid PRACTICE_HOURLY_RATE value in DB: %r — falling back to default", raw)
        return float(_DEFAULTS[KEY_PRACTICE_HOURLY_RATE])


def get_academic_hour_minutes(db: Session) -> int:
    """Length of one academic hour in minutes, used to prefill block hours (5..120)."""
    raw = get_setting(db, KEY_ACADEMIC_HOUR_MINUTES, _DEFAULTS[KEY_ACADEMIC_HOUR_MINUTES])
    try:
        value = int(raw)
    except (TypeError, ValueError):
        value = 0
    if not 5 <= value <= 120:
        logger.warning("Invalid ACADEMIC_HOUR_MINUTES value in DB: %r — falling back to default", raw)
        return int(_DEFAULTS[KEY_ACADEMIC_HOUR_MINUTES])
    return value


def get_default_group_size(db: Session) -> int:
    """Students per group used to suggest how many groups to open (1..200)."""
    raw = get_setting(db, KEY_DEFAULT_GROUP_SIZE, _DEFAULTS[KEY_DEFAULT_GROUP_SIZE])
    try:
        value = int(raw)
    except (TypeError, ValueError):
        value = 0
    if not 1 <= value <= 200:
        logger.warning("Invalid DEFAULT_GROUP_SIZE value in DB: %r — falling back to default", raw)
        return int(_DEFAULTS[KEY_DEFAULT_GROUP_SIZE])
    return value


MIGRATION_PROOF_VALIDITY_RANGE = (1, 365)
MIGRATION_DAILY_UPLOAD_RANGE = (1, 20)


def _get_int_between(db: Session, key: str, bounds: tuple[int, int]) -> int:
    raw = get_setting(db, key, _DEFAULTS[key])
    try:
        value = int(raw)
    except (TypeError, ValueError):
        value = None
    if value is None or not bounds[0] <= value <= bounds[1]:
        logger.warning("Invalid %s value in DB: %r — falling back to default", key, raw)
        return int(_DEFAULTS[key])
    return value


def get_migration_proof_validity_days(db: Session) -> int:
    """Days a proof of a migration procedure without a printed expiry is valid from its issue date."""
    return _get_int_between(db, KEY_MIGRATION_PROOF_VALIDITY_DAYS, MIGRATION_PROOF_VALIDITY_RANGE)


def get_migration_daily_upload_limit(db: Session) -> int:
    """Migration documents a student may upload in 24 hours."""
    return _get_int_between(db, KEY_MIGRATION_DAILY_UPLOAD_LIMIT, MIGRATION_DAILY_UPLOAD_RANGE)


def _parse_bool(raw: str, default: bool = False) -> bool:
    value = (raw or "").strip().lower()
    if value in {"true", "1", "yes", "y", "on"}:
        return True
    if value in {"false", "0", "no", "n", "off"}:
        return False
    logger.warning("Invalid boolean app setting value: %r — falling back to %s", raw, default)
    return default


def _format_bool(value: bool) -> str:
    return "true" if value else "false"


def get_docente_can_edit_profile(db: Session) -> bool:
    raw = get_setting(db, KEY_DOCENTE_CAN_EDIT_PROFILE, _DEFAULTS[KEY_DOCENTE_CAN_EDIT_PROFILE])
    return _parse_bool(raw, default=False)


def get_docente_can_edit_photo(db: Session) -> bool:
    raw = get_setting(db, KEY_DOCENTE_CAN_EDIT_PHOTO, _DEFAULTS[KEY_DOCENTE_CAN_EDIT_PHOTO])
    return _parse_bool(raw, default=False)


def get_medicine_schedule_assistant_enabled(db: Session) -> bool:
    raw = get_setting(db, KEY_MEDICINE_SCHEDULE_ASSISTANT_ENABLED,
                      _DEFAULTS[KEY_MEDICINE_SCHEDULE_ASSISTANT_ENABLED])
    return _parse_bool(raw, default=False)


def set_docente_can_edit_profile(db: Session, value: bool) -> AppSetting:
    return update_setting(db, KEY_DOCENTE_CAN_EDIT_PROFILE, _format_bool(value))


def set_docente_can_edit_photo(db: Session, value: bool) -> AppSetting:
    return update_setting(db, KEY_DOCENTE_CAN_EDIT_PHOTO, _format_bool(value))


def set_medicine_schedule_assistant_enabled(db: Session, value: bool) -> AppSetting:
    return update_setting(db, KEY_MEDICINE_SCHEDULE_ASSISTANT_ENABLED, _format_bool(value))


def set_billing_whatsapp_delivery_enabled(db: Session, value: bool) -> AppSetting:
    return update_setting(db, KEY_BILLING_WHATSAPP_DELIVERY_ENABLED, _format_bool(value))


def get_student_birth_date_access_enabled(db: Session) -> bool:
    """Whether a student may enter for the first time with the birth date."""
    return _parse_bool(get_setting(db, KEY_STUDENT_BIRTH_DATE_ACCESS_ENABLED,
                                   _DEFAULTS[KEY_STUDENT_BIRTH_DATE_ACCESS_ENABLED]))


def set_student_birth_date_access_enabled(db: Session, value: bool) -> AppSetting:
    return update_setting(db, KEY_STUDENT_BIRTH_DATE_ACCESS_ENABLED, _format_bool(value))


def _existing_keys(db: Session) -> set[str]:
    return {key for (key,) in db.query(AppSetting.key)}


def seed_missing(db: Session, defaults: list[tuple[str, str, str]]) -> int:
    """Add the settings that do not exist yet; returns how many. API processes that start together may both miss a
    key: the second insert is refused by the database and the value already stored stays. Does not commit."""
    known, added = _existing_keys(db), 0
    for key, value, description in defaults:
        if key in known:
            continue
        try:
            with db.begin_nested():
                db.add(AppSetting(key=key, value=value, description=description))
            added += 1
        except IntegrityError:
            logger.info("Setting %s was added by another process", key)
    return added
