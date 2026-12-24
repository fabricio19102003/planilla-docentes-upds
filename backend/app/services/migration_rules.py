"""Fixed rules that decide on the data read from a migratory document (ai-migratory-review S3, S4).

Pure: no database, HTTP or clock. A model only extracts ``ExtractedDocument``; it never decides.
"""
from __future__ import annotations

import re
import unicodedata
from collections import Counter
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

from app.models.migration_documents import SUBMISSION_ALTERNATIVES
from app.services.payment_portal_report import BOLIVIA

RULES_VERSION = "1"
PROOF_ALTERNATIVE = "constancia_tramite"
MAX_HOLDER_NAME = 200
APPROVE, REJECT, TICKET = "aprobar", "rechazar", "ticket"
SAME_NAME, DOUBTFUL_NAME, OTHER_NAME = "igual", "dudoso", "otra"

# code -> (staff label, student message); every student message has its Portuguese text in ``student_i18n``.
REASONS: dict[str, tuple[str, str]] = {
    "ilegible": ("Documento ilegible", "El documento no se puede leer."),
    "borroso": ("Imagen borrosa", "La imagen se ve borrosa."),
    "deteriorado": ("Documento deteriorado", "El documento se ve deteriorado."),
    "falta_tipo": ("No se reconoció el tipo de documento", "No pudimos reconocer el tipo de documento."),
    "falta_nombre": ("No se encontró el nombre del titular", "No pudimos leer el nombre del titular."),
    "falta_vencimiento": ("No se encontró la fecha de vencimiento", "No pudimos leer la fecha de vencimiento."),
    "falta_fechas": ("No se encontró la fecha de emisión ni la de vencimiento",
                     "No pudimos leer la fecha de emisión ni la de vencimiento."),
    "tipo_incierto": ("Tipo de documento dudoso", "No estamos seguros del tipo de documento."),
    "nombre_incierto": ("Nombre del titular dudoso", "No estamos seguros del nombre del titular."),
    "vencimiento_incierto": ("Fecha de vencimiento dudosa", "No estamos seguros de la fecha de vencimiento."),
    "emision_incierta": ("Fecha de emisión dudosa", "No estamos seguros de la fecha de emisión."),
    "fecha_emision_futura": ("Fecha de emisión futura", "La fecha de emisión es posterior a hoy."),
    "nombre_dudoso": ("El nombre no coincide del todo con el del estudiante",
                      "El nombre del documento no coincide del todo con el tuyo."),
    "tipo_distinto": ("El documento no es del tipo elegido", "El documento no es del tipo que elegiste."),
    "vencido": ("Documento vencido", "El documento está vencido."),
    "otra_persona": ("El documento es de otra persona", "El documento está a nombre de otra persona."),
}
_UNCERTAIN = {"document_type": "tipo_incierto", "holder_name": "nombre_incierto",
              "expires_on": "vencimiento_incierto", "issued_on": "emision_incierta"}
_MISSING = {"document_type": "falta_tipo", "holder_name": "falta_nombre",
            "expires_on": "falta_vencimiento", "issued_on": "falta_fechas"}


class ExtractedDocument(BaseModel):
    """What was read from a document. It is untrusted model output: validated and bounded before anything uses it."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    document_type: Optional[Literal[(*SUBMISSION_ALTERNATIVES, "otro")]] = None
    holder_name: Optional[str] = Field(None, max_length=MAX_HOLDER_NAME, pattern=r"^[^\x00-\x1f\x7f]*$")
    issued_on: Optional[date] = None
    expires_on: Optional[date] = None
    legible: bool
    blurry: bool
    damaged: bool
    uncertain: tuple[Literal["document_type", "holder_name", "issued_on", "expires_on"], ...] = Field((), max_length=4)


@dataclass(frozen=True)
class Policy:
    proof_validity_days: int


@dataclass(frozen=True)
class Decision:
    outcome: str
    reasons: tuple[str, ...]
    issued_on: Optional[date]
    expires_on: Optional[date]


def labelled(codes) -> list[dict[str, str]]:
    """Reason codes with their staff labels."""
    return [{"code": code, "label": REASONS[code][0]} for code in codes]


def student_reason(codes) -> str:
    """One student message per line, so each one is translated on its own."""
    return "\n".join(REASONS[code][1] for code in codes)


def bolivia_date(moment: datetime) -> date:
    """The date in Bolivia of a naive UTC timestamp."""
    return moment.replace(tzinfo=timezone.utc).astimezone(BOLIVIA).date()


def proof_expiry(issued_on: date, validity_days: int) -> date:
    """Last valid day of a proof of a procedure that prints no expiry."""
    return issued_on + timedelta(days=validity_days)


def _words(name: str) -> list[str]:
    plain = "".join(c for c in unicodedata.normalize("NFKD", name) if not unicodedata.combining(c)).casefold()
    return re.findall(r"[^\W_]+", re.sub(r"['’´`]", "", plain))


def _near(a: str, b: str) -> bool:
    """One letter added, dropped or changed, or two neighbours swapped, in words of at least three letters."""
    if min(len(a), len(b)) < 3 or abs(len(a) - len(b)) > 1:
        return False
    start = 0
    while start < min(len(a), len(b)) and a[start] == b[start]:
        start += 1
    if len(a) != len(b):
        shorter, longer = sorted((a, b), key=len)
        return shorter[start:] == longer[start + 1:]
    swapped = a[start:start + 2] == b[start:start + 2][::-1] and a[start + 2:] == b[start + 2:]
    return a[start + 1:] == b[start + 1:] or swapped


def compare_names(document_name: str, student_name: str) -> str:
    """Same words (any order): same. Otherwise at least two words in common, exact or near: doubtful."""
    document, student = Counter(_words(document_name)), Counter(_words(student_name))
    exact = document & student
    extra, missing = list((document - exact).elements()), list((student - exact).elements())
    if not extra and not missing:
        return SAME_NAME
    common = sum(exact.values())
    for word in extra:
        match = next((other for other in missing if _near(word, other)), None)
        if match is not None:
            missing.remove(match)
            common += 1
    return DOUBTFUL_NAME if common >= 2 else OTHER_NAME


def _doubts(extracted: ExtractedDocument, name: Optional[str], today: date) -> list[str]:
    """Why a person has to look: needed data missing or uncertain, a future issue date or a doubtful name."""
    date_field = "expires_on"
    if (extracted.document_type == PROOF_ALTERNATIVE and extracted.expires_on is None
            and "expires_on" not in extracted.uncertain):
        date_field = "issued_on"
    doubts = []
    for field in ("document_type", "holder_name", date_field):
        value = getattr(extracted, field)
        if field in extracted.uncertain:
            doubts.append(_UNCERTAIN[field])
        elif value is None or (field == "holder_name" and not _words(value)):
            doubts.append(_MISSING[field])
    if extracted.issued_on is not None and extracted.issued_on > today:
        doubts.append("fecha_emision_futura")
    if name == DOUBTFUL_NAME and "holder_name" not in extracted.uncertain:
        doubts.append("nombre_dudoso")
    return doubts


def evaluate(extracted: ExtractedDocument, student_name: str, alternative: str, policy: Policy,
             today: date) -> Decision:
    expires_on, issued_on = extracted.expires_on, extracted.issued_on
    if (expires_on is None and extracted.document_type == PROOF_ALTERNATIVE and issued_on is not None
            and issued_on <= today):
        expires_on = proof_expiry(issued_on, policy.proof_validity_days)

    def decision(outcome: str, reasons: list[str]) -> Decision:
        return Decision(outcome, tuple(reasons), issued_on, expires_on)

    defects = [code for code, found in (("ilegible", not extracted.legible), ("borroso", extracted.blurry),
                                        ("deteriorado", extracted.damaged)) if found]
    if defects:
        return decision(REJECT, defects)
    holder = extracted.holder_name
    name = compare_names(holder, student_name) if holder and _words(holder) else None
    doubts = _doubts(extracted, name, today)
    if doubts:
        return decision(TICKET, doubts)
    failures = [code for code, found in (
        ("tipo_distinto", extracted.document_type != alternative),
        ("vencido", expires_on < today),
        ("otra_persona", name == OTHER_NAME)) if found]
    return decision(REJECT, failures) if failures else decision(APPROVE, [])
