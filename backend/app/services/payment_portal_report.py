"""Reads and validates the XLSX report of the university payment portal (reenrollment-launch-readiness S3).

One sheet, row 1 the header, one row per cuota. Columns are found by their exact name and the others are ignored.
Each cuota carries its period (``Año``, ``Periodo``) and its number (``Cuota N``) (payment-plantillas-by-period S1).
It writes nothing: any refusal is a ``ReportError`` and the import is all-or-nothing. Same rules as the
``PagoPortalReporteLector`` of congresos-upds, except that every plantilla in the file is read.
"""
from __future__ import annotations

import io
import re
import unicodedata
import zipfile
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from functools import lru_cache
from typing import Any, Optional

COL_PLANTILLA = "Plantilla"
COL_YEAR = "Año"
COL_PERIOD = "Periodo"
COL_CUOTA = "Cuota"
COL_DOCUMENT = "Documento de Identidad"
COL_AMOUNT = "Monto"
COL_CODE = "Código Cuota"
COL_ESTADO = "Estado Pago Nombre"
COL_PAID_AT = "Fecha Pago"
COLUMNS = (COL_PLANTILLA, COL_YEAR, COL_PERIOD, COL_DOCUMENT, COL_AMOUNT, COL_CODE, COL_CUOTA, COL_ESTADO, COL_PAID_AT)
ESTADOS = ("PAGADO", "PENDIENTE", "ANULADO", "VENCIDO")

ERR_PLANTILLA_EMPTY = "Plantilla vacía"
ERR_PLANTILLA_INVALID = "Plantilla inválida"
ERR_YEAR = "Año inválido"
ERR_PERIOD = "Periodo inválido"
ERR_CUOTA = "Cuota inválida"
ERR_DOCUMENT_EMPTY = "Documento de identidad vacío"
ERR_DOCUMENT_INVALID = "Documento de identidad inválido"
ERR_AMOUNT = "Monto inválido"
ERR_ESTADO = "Estado de pago desconocido"
ERR_NO_PAID_AT = "PAGADO sin fecha de pago"
ERR_PAID_AT = "Fecha de pago inválida"
ERR_CODE_EMPTY = "Código de cuota vacío"
ERR_CODE_INVALID = "Código de cuota inválido"
ERR_CODE_REPEATED = "Código de cuota repetido"
ROWS_INVALID = "El reporte tiene filas inválidas: no se importó nada"

MAX_ERRORS = 200
# Cheap limits against crafted workbooks; a real report of 13,000 rows is far below them.
MAX_UNPACKED_BYTES = 80 * 1024 * 1024
MAX_ROWS = 100_000
MAX_COLUMNS = 100
TOO_BIG = "El archivo es demasiado grande para ser un reporte del portal de pagos"
MAX_LENGTH = 80
BOLIVIA = timezone(timedelta(hours=-4))  # no daylight saving
YEAR = re.compile(r"[0-9]{4}")
PERIOD = re.compile(r"[1-9]")
CUOTA = re.compile(r"cuota\s+([1-9][0-9]{0,2})", re.IGNORECASE)
AMOUNT = re.compile(r"[0-9]{1,8}([.,][0-9]{1,2})?")
# "23/10/2026 03:15:42 p. m." — Spanish AM/PM with dots and a space, hours 01-12.
PAID_AT = re.compile(
    r"([0-9]{1,2})/([0-9]{1,2})/([0-9]{4})\s+([0-9]{1,2}):([0-9]{2}):([0-9]{2})\s*([ap])\.?\s*m\.?", re.IGNORECASE
)


class ReportError(Exception):
    """The report is refused: ``message`` is the headline and ``errors`` the row-numbered reasons."""

    def __init__(self, message: str, errors: Optional[list[dict[str, Any]]] = None):
        super().__init__(message)
        self.message = message
        self.errors = errors or []


@dataclass(frozen=True)
class ReportRow:
    number: int  # the line in the file, the header being line 1
    plantilla: str
    year: int
    period: int
    cuota: int  # the N of "Cuota N"
    document_original: str
    document_normalized: str
    code: str
    amount: Decimal
    estado: str
    paid_at: Optional[datetime]  # UTC, only for PAGADO rows


def normalize_document(value: str) -> str:
    """Uppercase, letters and digits only: how students and report documents are matched."""
    return "".join(ch for ch in value.strip().upper() if ch.isalnum())


@lru_cache(maxsize=4096)  # a few dozen names, asked for once per cuota of every student in a batch
def plantilla_key(value: str) -> str:
    """How plantillas are matched: no case, accents or repeated spaces."""
    decomposed = unicodedata.normalize("NFKD", value)
    return " ".join("".join(ch for ch in decomposed if not unicodedata.combining(ch)).casefold().split())


def _text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    if isinstance(value, float):
        return format(Decimal(repr(value)), "f")
    return str(value).strip()


def _amount(text: str) -> Optional[Decimal]:
    return Decimal(text.replace(",", ".")).quantize(Decimal("0.01")) if AMOUNT.fullmatch(text) else None


def _utc(local: datetime) -> datetime:
    return local.replace(tzinfo=BOLIVIA).astimezone(timezone.utc).replace(tzinfo=None)


def parse_paid_at(value: Any) -> Optional[datetime]:
    """``dd/MM/yyyy hh:mm:ss a. m.`` (or an Excel date) read as Bolivia time, returned as naive UTC; None if invalid."""
    if isinstance(value, datetime):
        return _utc(value.replace(microsecond=0))
    match = PAID_AT.fullmatch(_text(value).replace("\u00a0", " ").replace("\u202f", " "))
    if match is None:
        return None
    day, month, year, hour, minute, second = (int(match.group(n)) for n in range(1, 7))
    if not 1 <= hour <= 12:
        return None
    hour24 = hour % 12 + (12 if match.group(7).lower() == "p" else 0)
    try:
        return _utc(datetime(year, month, day, hour24, minute, second))
    except ValueError:
        return None


def _table(content: bytes) -> list[tuple[Any, ...]]:
    from openpyxl import load_workbook

    if not content:
        raise ReportError("El archivo está vacío")
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            if sum(entry.file_size for entry in archive.infolist()) > MAX_UNPACKED_BYTES:
                raise ReportError(TOO_BIG)
        workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    except (zipfile.BadZipFile, KeyError, ValueError, OSError) as exc:
        raise ReportError("No se pudo leer el archivo: sube el reporte como Excel (.xlsx)") from exc
    try:
        sheet = workbook.worksheets[0]
        sheet.reset_dimensions()
        table: list[tuple[Any, ...]] = []
        for cells in sheet.iter_rows(min_row=1, values_only=True):
            if len(table) > MAX_ROWS or len(cells) > MAX_COLUMNS:
                raise ReportError(TOO_BIG)
            table.append(cells)
        return table
    except (zipfile.BadZipFile, KeyError, ValueError, OSError, IndexError) as exc:
        raise ReportError("No se pudo leer el archivo: sube el reporte como Excel (.xlsx)") from exc
    finally:
        workbook.close()


def _read_row(number: int, cells: dict[str, Any], seen_codes: set[str]) -> ReportRow | str:
    """The valid row, or the reason it is refused (the first one that applies)."""
    plantilla = _text(cells[COL_PLANTILLA])
    document = _text(cells[COL_DOCUMENT])
    code = _text(cells[COL_CODE])
    repeated = bool(code) and code in seen_codes
    if code:
        seen_codes.add(code)

    if not plantilla:
        return ERR_PLANTILLA_EMPTY
    if len(plantilla) > MAX_LENGTH:
        return ERR_PLANTILLA_INVALID
    year = _text(cells[COL_YEAR])
    if not YEAR.fullmatch(year):
        return ERR_YEAR
    period = _text(cells[COL_PERIOD])
    if not PERIOD.fullmatch(period):
        return ERR_PERIOD
    if not document:
        return ERR_DOCUMENT_EMPTY
    normalized = normalize_document(document)
    if not normalized or len(document) > MAX_LENGTH or len(normalized) > MAX_LENGTH:
        return ERR_DOCUMENT_INVALID
    amount = _amount(_text(cells[COL_AMOUNT]))
    if amount is None:
        return ERR_AMOUNT
    estado = _text(cells[COL_ESTADO]).upper()
    if estado not in ESTADOS:
        return ERR_ESTADO
    paid_at = None
    if estado == "PAGADO":
        raw = cells[COL_PAID_AT]
        if not _text(raw) and not isinstance(raw, datetime):
            return ERR_NO_PAID_AT
        paid_at = parse_paid_at(raw)
        if paid_at is None:
            return ERR_PAID_AT
    if not code:
        return ERR_CODE_EMPTY
    if len(code) > MAX_LENGTH:
        return ERR_CODE_INVALID
    if repeated:
        return ERR_CODE_REPEATED
    cuota = CUOTA.fullmatch(_text(cells[COL_CUOTA]))
    if cuota is None:
        return ERR_CUOTA
    return ReportRow(number, plantilla, int(year), int(period), int(cuota.group(1)), document, normalized, code,
                     amount, estado, paid_at)


def read_report(content: bytes) -> list[ReportRow]:
    table = _table(content)
    if not table or not any(_text(cell) for cell in table[0]):
        raise ReportError("El archivo está vacío")
    columns: dict[str, int] = {}
    for index, cell in enumerate(table[0]):
        columns.setdefault(_text(cell), index)
    missing = [
        {"row": 1, "message": f"Al reporte le falta la columna «{name}»"} for name in COLUMNS if name not in columns
    ]
    if missing:
        raise ReportError(missing[0]["message"], missing)

    rows: list[ReportRow] = []
    errors: list[dict[str, Any]] = []
    seen_codes: set[str] = set()
    for number, cells in enumerate(table[1:], start=2):
        if not any(_text(cell) for cell in cells):
            continue
        by_name = {name: cells[index] if index < len(cells) else None for name, index in columns.items()}
        result = _read_row(number, by_name, seen_codes)
        if isinstance(result, ReportRow):
            rows.append(result)
        elif len(errors) < MAX_ERRORS:
            errors.append({"row": number, "message": result})
    if errors:
        raise ReportError(ROWS_INVALID, errors)
    if not rows:
        raise ReportError("El reporte no tiene filas")
    return rows
