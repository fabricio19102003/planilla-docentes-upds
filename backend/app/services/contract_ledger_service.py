from __future__ import annotations

import hashlib
import json
import re
from dataclasses import asdict, dataclass, field
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any, Literal
from uuid import uuid4

from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.models.contract import ContractDocument, ContractLine
from app.models.academic_management import (
    AcademicSchedulePublication,
    AcademicSchedulePublishedAssignment,
    AcademicSchedulePublishedBlock,
    AcademicSubject,
)
from app.models.designation import Designation
from app.models.teacher import Teacher
from app.services import app_settings_service, notification_copy, push_notifications
from app.services.payroll_schedule_source_service import (
    PayrollScheduleSource,
    payroll_schedule_sources,
    practice_scope_key,
)

TEMPLATE_VERSION = "contract-ledger-v4"


class ContractIssuanceError(ValueError):
    """Actionable refusal raised before any contract is issued."""


@dataclass(frozen=True)
class ContractSnapshotLine:
    activity_kind: Literal["theory", "practice"]
    rate_class: Literal["regular", "practice"]
    hourly_rate: str
    hours: str
    hour_basis: Literal["weekly", "payable"]
    subject_label: str
    group_label: str
    semester_label: str
    schedule_label: str
    effective_from: str
    effective_to: str
    source_kind: Literal["legacy", "published"]
    source_id: int
    designation_id: int | None
    publication_id: int | None
    publication_sequence: int | None
    publication_program_id: int | None
    authority_effective_from: str
    published_block_id: int | None
    published_assignment_id: int | None
    contract_from: str
    contract_to: str
    term_hours: str

    @property
    def source_key(self) -> str:
        return f"{self.source_kind}:{self.source_id}"


@dataclass(frozen=True)
class ContractTerm:
    """Contract bounds and total hours the legal template states for one source."""

    start: date
    end: date
    hours: int | None
    # Last day of the designation or assignment; None when it is open-ended.
    load_end: date | None = None


@dataclass(frozen=True)
class ContractSnapshot:
    teacher: dict[str, Any]
    academic_period: dict[str, str]
    department: str
    template_version: str
    lines: tuple[ContractSnapshotLine, ...]
    authority_transitions: tuple[dict[str, Any], ...] = ()
    contract_terms: dict[str, str] = field(default_factory=dict)
    comitente: dict[str, str] = field(default_factory=app_settings_service.default_contract_comitente)

    def canonical_payload(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "teacher": self.teacher,
            "academic_period": self.academic_period,
            "department": self.department,
            "template_version": self.template_version,
            "lines": [asdict(line) for line in self.lines],
        }
        # Default-valued sections are omitted so contracts issued before they
        # existed keep their digest and are not re-issued without a change.
        if self.contract_terms:
            payload["contract_terms"] = dict(self.contract_terms)
        if self.comitente != app_settings_service.default_contract_comitente():
            payload["comitente"] = dict(self.comitente)
        return payload

    def storage_payload(self) -> dict[str, Any]:
        return {
            **self.canonical_payload(),
            "authority_transitions": list(self.authority_transitions),
        }

    @property
    def digest(self) -> str:
        encoded = json.dumps(
            self.canonical_payload(),
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")
        return hashlib.sha256(encoded).hexdigest()


def academic_period_bounds(academic_period: str) -> tuple[date, date]:
    match = re.fullmatch(r"\s*(I|II|1|2)\s*[/\-]\s*(\d{4})\s*", academic_period, re.IGNORECASE)
    if match is None:
        raise ContractIssuanceError(
            f"El período académico {academic_period!r} no permite determinar fechas. "
            "Usá el formato I/AAAA o II/AAAA."
        )
    semester, year_text = match.groups()
    year = int(year_text)
    if semester.upper() in {"I", "1"}:
        return date(year, 1, 1), date(year, 6, 30)
    return date(year, 7, 1), date(year, 12, 31)


def _decimal_text(value: Decimal | int | float) -> str:
    return format(Decimal(str(value)).quantize(Decimal("0.01")), "f")


def _schedule_label(source: PayrollScheduleSource) -> str:
    labels = [
        f"{item['dia']} {item['hora_inicio']}-{item['hora_fin']} ({item['horas_academicas']}h)"
        for item in source.schedule
    ]
    return "; ".join(labels)


def _subject_labels(db: Session, sources: list[PayrollScheduleSource]) -> dict[str, str]:
    """Contract subject label of each source, by source key.

    A published block copies its subject name when it is published, and that
    copy can be an imported or foreign-language name. A contract states the
    official catalog name of the block's subject; the copy is only the fallback
    when the subject no longer exists. Legacy designations keep their subject.
    """
    block_ids = {
        source.published_block_id for source in sources
        if source.source_kind == "published" and source.published_block_id is not None
    }
    catalog = {
        row.id: row.name.strip()
        for row in db.query(AcademicSchedulePublishedBlock.id, AcademicSubject.name)
        .join(
            AcademicSubject,
            AcademicSubject.id == AcademicSchedulePublishedBlock.source_subject_id,
        )
        .filter(AcademicSchedulePublishedBlock.id.in_(block_ids))
        .all()
        if row.name and row.name.strip()
    } if block_ids else {}
    return {
        source.source_key: (
            catalog.get(source.published_block_id, source.subject.strip())
            if source.source_kind == "published" else source.subject.strip()
        )
        for source in sources
    }


def _snapshot_line(
    source: PayrollScheduleSource,
    rate: Decimal,
    publication: dict[str, Any] | None,
    term: ContractTerm,
    subject_label: str,
) -> ContractSnapshotLine:
    weekly_hours = sum(int(item.get("horas_academicas", 0) or 0) for item in source.schedule)
    if weekly_hours > 0:
        hours = weekly_hours
        basis: Literal["weekly", "payable"] = "weekly"
    else:
        hours = int(source.monthly_hours or 0)
        basis = "payable"
    if hours <= 0:
        raise ContractIssuanceError(
            f"La fuente {source.source_key} de {source.subject} no tiene carga horaria contractual."
        )
    schedule_label = _schedule_label(source)
    if not schedule_label:
        raise ContractIssuanceError(
            f"La fuente {source.source_key} de {source.subject} no tiene horario válido."
        )
    return ContractSnapshotLine(
        activity_kind=source.activity_kind,
        rate_class=source.rate_class,
        hourly_rate=_decimal_text(rate),
        hours=_decimal_text(hours),
        hour_basis=basis,
        subject_label=subject_label,
        group_label=source.group_code.strip(),
        semester_label=str(source.semester).strip(),
        schedule_label=schedule_label,
        effective_from=source.effective_from.isoformat(),
        effective_to=source.effective_to.isoformat(),
        source_kind=source.source_kind,
        source_id=source.source_id,
        designation_id=source.designation_id,
        publication_id=source.publication_id,
        publication_sequence=publication["sequence"] if publication else None,
        publication_program_id=publication["program_id"] if publication else None,
        authority_effective_from=(
            publication["effective_from"].isoformat()
            if publication else source.effective_from.isoformat()
        ),
        published_block_id=source.published_block_id,
        published_assignment_id=source.published_assignment_id,
        contract_from=term.start.isoformat(),
        contract_to=term.end.isoformat(),
        term_hours=_decimal_text(term.hours if term.hours is not None else hours),
    )


def _practice_designation_hours(
    db: Session, teacher_ci: str, academic_period: str,
) -> dict[tuple[str, ...], list[int]]:
    """Official semester hours of the teacher's practice designations, by practice scope."""
    by_scope: dict[tuple[str, ...], list[int]] = {}
    for row in db.query(Designation).filter(
        Designation.teacher_ci == teacher_ci,
        Designation.academic_period == academic_period,
        Designation.designation_type == "practice",
        Designation.semester_hours > 0,
    ).order_by(Designation.id):
        scope = practice_scope_key(row.subject, row.group_code, row.semester)
        by_scope.setdefault(scope, []).append(int(row.semester_hours))
    return by_scope


def _is_designated(
    source: PayrollScheduleSource,
    subject_labels: dict[str, str],
    by_scope: dict[tuple[str, ...], list[int]],
) -> bool:
    """Whether a practice source matches a designation, by its contract label or its own subject."""
    return any(
        practice_scope_key(subject, source.group_code, source.semester) in by_scope
        for subject in (subject_labels.get(source.source_key), source.subject)
    )


def _designated_practice_sources(
    db: Session,
    sources: list[PayrollScheduleSource],
    subject_labels: dict[str, str],
    teacher_ci: str,
    academic_period: str,
) -> list[PayrollScheduleSource]:
    """A teacher with practice designations is contracted for those practice groups only.

    Practice lines of published blocks with no matching designation (a group
    of an earlier publication segment, a relabeled subject) are left out. A
    teacher without practice designations keeps every practice line, and
    theory lines are never filtered.
    """
    by_scope = _practice_designation_hours(db, teacher_ci, academic_period)
    if not by_scope:
        return sources
    return [
        source for source in sources
        if source.activity_kind != "practice"
        or _is_designated(source, subject_labels, by_scope)
    ]


def _official_practice_hours(
    db: Session,
    sources: list[PayrollScheduleSource],
    subject_labels: dict[str, str],
    teacher_ci: str | None,
    academic_period: str | None,
) -> dict[str, tuple[tuple[str, ...], int]]:
    """Official semester hours of each practice source, by source key.

    A practice line takes the hours of the teacher's practice designation of the
    same subject (without the «PRACTICA» suffix), group and semester. An
    ambiguous match (two designations for one group) states no official hours,
    so the schedule hours stay.
    """
    if teacher_ci is None or academic_period is None:
        return {}
    practice = [source for source in sources if source.activity_kind == "practice"]
    if not practice:
        return {}
    by_scope = _practice_designation_hours(db, teacher_ci, academic_period)
    official: dict[str, tuple[tuple[str, ...], int]] = {}
    for source in practice:
        for subject in (subject_labels.get(source.source_key), source.subject):
            scope = practice_scope_key(subject, source.group_code, source.semester)
            matches = by_scope.get(scope, [])
            if len(matches) == 1:
                official[source.source_key] = (scope, matches[0])
                break
    return official


def _contract_terms(
    db: Session,
    sources: list[PayrollScheduleSource],
    publications: dict[int, dict[str, Any]],
    period_start: date,
    period_end: date,
    *,
    teacher_ci: str | None = None,
    academic_period: str | None = None,
    subject_labels: dict[str, str] | None = None,
) -> dict[str, ContractTerm]:
    """Resolve each source's contract dates and term hours as the legal template states them."""
    designation_ids = {
        source.designation_id for source in sources
        if source.source_kind == "legacy" and source.designation_id is not None
    }
    designations = {
        row.id: row
        for row in db.query(
            Designation.id,
            Designation.contract_start_date,
            Designation.contract_end_date,
            Designation.semester_hours,
            Designation.subject,
            Designation.semester,
            Designation.designation_type,
        ).filter(Designation.id.in_(designation_ids)).all()
    } if designation_ids else {}
    # Start dates of designations with official semester hours, per subject.
    # The activity keeps a theory and a practice designation of one subject apart.
    official_starts: dict[tuple[str, str, str], list[date]] = {}
    for row in designations.values():
        if row.semester_hours and row.semester_hours > 0 and row.contract_start_date:
            key = (
                "practice" if row.designation_type == "practice" else "theory",
                row.subject.casefold().strip(),
                str(row.semester).casefold().strip(),
            )
            official_starts.setdefault(key, []).append(row.contract_start_date)
    assignment_ids = {
        source.published_assignment_id for source in sources
        if source.source_kind == "published" and source.published_assignment_id is not None
    }
    assignments = {
        row.id: row
        for row in db.query(
            AcademicSchedulePublishedAssignment.id,
            AcademicSchedulePublishedAssignment.effective_from,
            AcademicSchedulePublishedAssignment.effective_to,
        ).filter(AcademicSchedulePublishedAssignment.id.in_(assignment_ids)).all()
    } if assignment_ids else {}

    terms: dict[str, ContractTerm] = {}
    for source in sources:
        start, end = source.effective_from, source.effective_to
        load_end: date | None = source.effective_to
        slot_hours = sum(int(slot.academic_hours or 0) for slot in source.payable_slots)
        hours = slot_hours or None
        if source.source_kind == "legacy":
            designation = designations.get(source.designation_id)
            if designation is not None:
                start = designation.contract_start_date or start
                end = designation.contract_end_date or end
                load_end = designation.contract_end_date
                if designation.semester_hours and designation.semester_hours > 0:
                    hours = int(designation.semester_hours)
                elif any(
                    later > end
                    for later in official_starts.get(
                        (source.activity_kind,
                         designation.subject.casefold().strip(),
                         str(designation.semester).casefold().strip()),
                        (),
                    )
                ):
                    # A group closed and continued under another designation (a
                    # renamed group): the official semester hours of the
                    # continuation already cover the whole semester.
                    hours = 0
        else:
            assignment = assignments.get(source.published_assignment_id)
            publication = publications.get(source.publication_id)
            if assignment is not None:
                start = assignment.effective_from
                if publication is not None:
                    start = max(start, publication["effective_from"])
                end = assignment.effective_to or end
                load_end = assignment.effective_to
        start = max(start, period_start)
        end = min(end, period_end)
        if end < start:
            start, end = source.effective_from, source.effective_to
        terms[source.source_key] = ContractTerm(
            start=start, end=end, hours=hours, load_end=load_end,
        )
    return terms


def _state_official_practice_hours(
    db: Session,
    sources: list[PayrollScheduleSource],
    terms: dict[str, ContractTerm],
    subject_labels: dict[str, str],
    teacher_ci: str,
    academic_period: str,
) -> dict[str, ContractTerm]:
    """The official hours of a practice group, stated once on its last kept segment.

    As a theory group continued under another designation does, the earlier segments keep their dates and state
    no hours of their own. It runs on the segments the contract keeps, so the hours never land on a dropped one.
    """
    terms = dict(terms)
    segments: dict[tuple[str, ...], list[PayrollScheduleSource]] = {}
    official = _official_practice_hours(db, sources, subject_labels, teacher_ci, academic_period)
    for source in sources:
        if source.source_key in official:
            segments.setdefault(official[source.source_key][0], []).append(source)
    for group in segments.values():
        last = max(group, key=lambda item: (
            terms[item.source_key].end, terms[item.source_key].start, item.source_key,
        ))
        for source in group:
            current = terms[source.source_key]
            terms[source.source_key] = ContractTerm(
                start=current.start, end=current.end, load_end=current.load_end,
                hours=official[source.source_key][1] if source is last else 0,
            )
    return terms


def _latest_designation_update(
    db: Session, academic_period: str, period_start: date, period_end: date,
) -> date:
    """Start date of the most recent designation or assignment loaded for the period."""
    candidates = [
        db.query(func.max(Designation.contract_start_date))
        .filter(Designation.academic_period == academic_period)
        .scalar(),
        db.query(func.max(AcademicSchedulePublishedAssignment.effective_from))
        .join(
            AcademicSchedulePublishedBlock,
            AcademicSchedulePublishedAssignment.publication_block_id
            == AcademicSchedulePublishedBlock.id,
        )
        .join(
            AcademicSchedulePublication,
            AcademicSchedulePublishedBlock.publication_id == AcademicSchedulePublication.id,
        )
        .filter(AcademicSchedulePublication.academic_period == academic_period)
        .scalar(),
    ]
    latest = max((value for value in candidates if value is not None), default=period_start)
    return min(max(latest, period_start), period_end)


def _current_sources(
    sources: list[PayrollScheduleSource],
    terms: dict[str, ContractTerm],
    reference: date,
) -> list[PayrollScheduleSource]:
    """Keep the teacher's most recent designations.

    Designations that ended before the latest designation update were replaced
    (renamed groups, groups handed to another teacher) and are left out. A
    teacher with no designation left keeps the ones that ended last.
    """
    current = [
        source for source in sources
        if terms[source.source_key].load_end is None
        or terms[source.source_key].load_end >= reference
    ]
    if current or not sources:
        return current
    last_end = max(terms[source.source_key].load_end for source in sources)
    return [source for source in sources if terms[source.source_key].load_end == last_end]


def build_contract_snapshot(
    db: Session,
    *,
    teacher_ci: str,
    academic_period: str,
    department: str,
    allow_empty: bool = False,
    tracked_program_ids: set[int] | None = None,
    terms: dict[str, date] | None = None,
    schedule_sources_cache: dict[str, list[PayrollScheduleSource]] | None = None,
) -> ContractSnapshot:
    """Build the contract snapshot of one teacher.

    The effective load is resolved for the whole institution, so a batch passes
    one ``schedule_sources_cache`` to resolve it once per academic period.
    """
    teacher = db.query(Teacher).filter(Teacher.ci == teacher_ci).first()
    if teacher is None:
        raise ContractIssuanceError(f"Docente con CI {teacher_ci} no encontrado.")
    if teacher.ci.startswith("TEMP-"):
        raise ContractIssuanceError(
            "No se puede emitir un contrato para un docente TEMP; vinculalo primero a un CI real."
        )
    period_start, period_end = academic_period_bounds(academic_period)
    regular_rate = Decimal(str(app_settings_service.get_hourly_rate(db)))
    practice_rate = Decimal(str(app_settings_service.get_practice_hourly_rate(db)))
    if regular_rate <= 0 or practice_rate <= 0:
        raise ContractIssuanceError("Las tarifas de teoría y práctica deben ser mayores que cero.")

    cached = schedule_sources_cache.get(academic_period) if schedule_sources_cache is not None else None
    if cached is not None:
        sources = cached
    else:
        sources = []
        for activity_kind in ("theory", "practice"):
            sources.extend(payroll_schedule_sources(
                db,
                academic_period=academic_period,
                period_start=period_start,
                period_end=period_end,
                activity_kind=activity_kind,
            ))
        if schedule_sources_cache is not None:
            schedule_sources_cache[academic_period] = sources
    teacher_sources = [
        source for source in sources
        if source.teacher_ci == teacher_ci and source.schedule
    ]
    if not teacher_sources and not allow_empty:
        raise ContractIssuanceError(
            f"El docente {teacher.full_name} no tiene carga efectiva en {academic_period}."
        )

    publication_ids = {
        source.publication_id for source in teacher_sources if source.publication_id is not None
    }
    publication_rows = (
        db.query(
            AcademicSchedulePublication.id,
            AcademicSchedulePublication.sequence,
            AcademicSchedulePublication.program_id,
            AcademicSchedulePublication.effective_from,
        )
        .filter(AcademicSchedulePublication.id.in_(publication_ids))
        .all()
    ) if publication_ids else []
    publications = {
        row.id: {
            "sequence": row.sequence,
            "program_id": row.program_id,
            "effective_from": row.effective_from,
        }
        for row in publication_rows
    }
    missing_publications = sorted(publication_ids - publications.keys())
    if missing_publications:
        raise ContractIssuanceError(
            f"Falta procedencia de revisión publicada para las publicaciones {missing_publications}."
        )

    subject_labels = _subject_labels(db, teacher_sources)
    line_terms = _contract_terms(
        db, teacher_sources, publications, period_start, period_end,
        teacher_ci=teacher_ci, academic_period=academic_period, subject_labels=subject_labels,
    )
    teacher_sources = _current_sources(
        teacher_sources,
        line_terms,
        _latest_designation_update(db, academic_period, period_start, period_end),
    )
    teacher_sources = _designated_practice_sources(
        db, teacher_sources, subject_labels, teacher_ci, academic_period,
    )
    line_terms = _state_official_practice_hours(
        db, teacher_sources, line_terms, subject_labels, teacher_ci, academic_period,
    )
    lines = tuple(sorted(
        (
            _snapshot_line(
                source,
                practice_rate if source.rate_class == "practice" else regular_rate,
                publications.get(source.publication_id),
                line_terms[source.source_key],
                subject_labels[source.source_key],
            )
            for source in teacher_sources
        ),
        key=lambda line: (
            line.activity_kind,
            line.subject_label.casefold(),
            line.group_label.casefold(),
            line.effective_from,
            line.source_key,
        ),
    ))
    source_keys = [line.source_key for line in lines]
    if len(source_keys) != len(set(source_keys)):
        raise ContractIssuanceError(
            "La cobertura de carga es ambigua: una fuente aparece más de una vez en el período."
        )
    for line in lines:
        if date.fromisoformat(line.effective_from) < period_start or date.fromisoformat(line.effective_to) > period_end:
            raise ContractIssuanceError(
                f"La fuente {line.source_key} tiene vigencia fuera de {academic_period}."
            )

    _validate_snapshot_provenance(db, teacher_ci, lines)
    program_ids = set(tracked_program_ids or ()) | {
        item["program_id"] for item in publications.values()
    }
    transition_rows = (
        db.query(
            AcademicSchedulePublication.id,
            AcademicSchedulePublication.program_id,
            AcademicSchedulePublication.sequence,
            AcademicSchedulePublication.effective_from,
        )
        .filter(
            AcademicSchedulePublication.academic_period == academic_period,
            AcademicSchedulePublication.program_id.in_(program_ids),
        )
        .order_by(
            AcademicSchedulePublication.effective_from,
            AcademicSchedulePublication.sequence,
            AcademicSchedulePublication.id,
        )
        .all()
    ) if program_ids else []

    return ContractSnapshot(
        teacher={
            "ci": teacher.ci,
            "full_name": teacher.full_name,
        },
        academic_period={
            "identity": academic_period,
            "start": period_start.isoformat(),
            "end": period_end.isoformat(),
        },
        department=department,
        template_version=TEMPLATE_VERSION,
        lines=lines,
        contract_terms=_validated_terms(terms or {}, lines, academic_period, period_start, period_end),
        comitente=app_settings_service.get_contract_comitente(db),
        authority_transitions=tuple({
            "publication_id": row.id,
            "program_id": row.program_id,
            "sequence": row.sequence,
            "effective_from": row.effective_from.isoformat(),
        } for row in transition_rows),
    )


def default_contract_dates(lines: tuple[ContractSnapshotLine, ...]) -> tuple[date, date] | None:
    """Contract start and end the load implies when no custom dates are set."""
    if not lines:
        return None
    return (
        min(date.fromisoformat(line.contract_from) for line in lines),
        max(date.fromisoformat(line.contract_to) for line in lines),
    )


def _validated_terms(
    terms: dict[str, date],
    lines: tuple[ContractSnapshotLine, ...],
    academic_period: str,
    period_start: date,
    period_end: date,
) -> dict[str, str]:
    """Check custom contract dates and return them as ISO text for the snapshot."""
    from app.services.contract_pdf import _format_spanish_date

    unknown = set(terms) - {"start", "end", "signature"}
    if unknown:
        raise ContractIssuanceError(f"Datos de contrato desconocidos: {sorted(unknown)}.")
    for key in ("start", "end"):
        value = terms.get(key)
        if value is not None and not period_start <= value <= period_end:
            raise ContractIssuanceError(
                f"Las fechas del contrato deben estar dentro del período {academic_period} "
                f"({_format_spanish_date(period_start)} al {_format_spanish_date(period_end)})."
            )
    defaults = default_contract_dates(lines)
    start = terms.get("start") or (defaults[0] if defaults else None)
    end = terms.get("end") or (defaults[1] if defaults else None)
    if start is not None and end is not None and start > end:
        raise ContractIssuanceError(
            "La fecha de inicio del contrato no puede ser posterior a la fecha de fin."
        )
    return {key: value.isoformat() for key, value in sorted(terms.items()) if value is not None}


def stored_contract_terms(snapshot: dict[str, Any] | None) -> dict[str, date]:
    """Custom dates recorded in an issued snapshot, as dates."""
    stored = (snapshot or {}).get("contract_terms") or {}
    return {key: date.fromisoformat(value) for key, value in stored.items()}


def _validate_snapshot_provenance(
    db: Session,
    teacher_ci: str,
    lines: tuple[ContractSnapshotLine, ...],
) -> None:
    legacy_ids = {line.designation_id for line in lines if line.source_kind == "legacy"}
    legacy_rows = (
        db.query(Designation.id, Designation.teacher_ci)
        .filter(Designation.id.in_(legacy_ids))
        .all()
    ) if legacy_ids else []
    legacy = {row.id: row.teacher_ci for row in legacy_rows}
    for line in (item for item in lines if item.source_kind == "legacy"):
        if line.source_id != line.designation_id or legacy.get(line.designation_id) != teacher_ci:
            raise ContractIssuanceError(
                f"La fuente {line.source_key} no pertenece coherentemente al docente del contrato."
            )

    assignment_ids = {
        line.published_assignment_id for line in lines if line.source_kind == "published"
    }
    published_rows = (
        db.query(
            AcademicSchedulePublishedAssignment.id,
            AcademicSchedulePublishedAssignment.teacher_ci,
            AcademicSchedulePublishedBlock.id.label("block_id"),
            AcademicSchedulePublication.id.label("publication_id"),
            AcademicSchedulePublication.sequence,
            AcademicSchedulePublication.program_id,
            AcademicSchedulePublication.effective_from,
        )
        .join(
            AcademicSchedulePublishedBlock,
            AcademicSchedulePublishedAssignment.publication_block_id
            == AcademicSchedulePublishedBlock.id,
        )
        .join(
            AcademicSchedulePublication,
            AcademicSchedulePublishedBlock.publication_id == AcademicSchedulePublication.id,
        )
        .filter(AcademicSchedulePublishedAssignment.id.in_(assignment_ids))
        .all()
    ) if assignment_ids else []
    published = {row.id: row for row in published_rows}
    for line in (item for item in lines if item.source_kind == "published"):
        row = published.get(line.published_assignment_id)
        coherent = row is not None and (
            line.source_id == row.id
            and row.teacher_ci == teacher_ci
            and line.published_block_id == row.block_id
            and line.publication_id == row.publication_id
            and line.publication_sequence == row.sequence
            and line.publication_program_id == row.program_id
            and line.authority_effective_from == row.effective_from.isoformat()
        )
        if not coherent:
            raise ContractIssuanceError(
                f"La fuente {line.source_key} no forma una procedencia publicada coherente."
            )


def _load_history(db: Session, teacher_ci: str, academic_period: str) -> list[ContractDocument]:
    return (
        db.query(ContractDocument)
        .options(selectinload(ContractDocument.lines))
        .filter(
            ContractDocument.teacher_ci == teacher_ci,
            ContractDocument.academic_period == academic_period,
        )
        .order_by(ContractDocument.amendment_sequence)
        .all()
    )


def _contract_lines(snapshot: ContractSnapshot) -> list[dict[str, Any]]:
    """Every document states the complete contract: all current lines."""
    return [dict(asdict(line), change_kind="full") for line in snapshot.lines]


def _is_complete(document: ContractDocument) -> bool:
    return bool(document.lines) and all(line.change_kind == "full" for line in document.lines)


def _name_reissue_digest(snapshot_digest: str) -> str:
    """Ledger digest given by the name-change reissues of 2026-11-07."""
    return hashlib.sha256(f"{snapshot_digest}:name-reissue".encode("utf-8")).hexdigest()


def _reissue_digest(snapshot_digest: str, sequence: int) -> str:
    """Ledger digest of a contract whose snapshot an earlier document already used.

    The ledger keeps digests unique per teacher and period, so a load that
    returns to an earlier state is issued again under a digest tied to its
    version.
    """
    return hashlib.sha256(f"{snapshot_digest}:reissue:{sequence}".encode("utf-8")).hexdigest()


def _matches_snapshot(document: ContractDocument, snapshot_digest: str) -> bool:
    return document.source_digest in {
        snapshot_digest,
        _name_reissue_digest(snapshot_digest),
        _reissue_digest(snapshot_digest, document.amendment_sequence),
    }


def _validate_history(history: list[ContractDocument]) -> None:
    if not history:
        return
    original = history[0]
    if (
        original.document_kind != "original"
        or original.amendment_sequence != 0
        or original.root_contract_id is not None
        or original.predecessor_contract_id is not None
    ):
        raise ContractIssuanceError("El historial contractual no comienza con un original válido.")
    for sequence, document in enumerate(history[1:], start=1):
        predecessor = history[sequence - 1]
        if (
            document.document_kind != "amendment"
            or document.amendment_sequence != sequence
            or document.root_contract_id != original.id
            or document.predecessor_contract_id != predecessor.id
        ):
            raise ContractIssuanceError("El historial contractual tiene una cadena de versiones inválida.")


def _prepare_issuance(
    db: Session,
    *,
    teacher_ci: str,
    academic_period: str,
    department: str,
    terms: dict[str, date] | None,
    schedule_sources_cache: dict[str, list[PayrollScheduleSource]] | None,
) -> tuple[list[ContractDocument], ContractDocument | None, ContractSnapshot]:
    """History, latest document and snapshot of an issuance; shared by the issuer and its read-only preview."""
    history = _load_history(db, teacher_ci, academic_period)
    _validate_history(history)
    predecessor = history[-1] if history else None
    tracked_program_ids = {
        int(line["publication_program_id"])
        for line in (predecessor.full_snapshot.get("lines", []) if predecessor else [])
        if line.get("publication_program_id") is not None
    }
    snapshot = build_contract_snapshot(
        db,
        teacher_ci=teacher_ci,
        academic_period=academic_period,
        department=department,
        tracked_program_ids=tracked_program_ids,
        terms=(
            stored_contract_terms(predecessor.full_snapshot if predecessor else None)
            if terms is None else terms
        ),
        schedule_sources_cache=schedule_sources_cache,
    )
    return history, predecessor, snapshot


def _is_unchanged(predecessor: ContractDocument | None, snapshot: ContractSnapshot) -> bool:
    # UPDS Cobija uses no amendments: every new version states the complete
    # contract, and an unchanged snapshot returns the latest complete contract.
    return (
        predecessor is not None
        and _is_complete(predecessor)
        and _matches_snapshot(predecessor, snapshot.digest)
    )


def plan_contract_issuance(
    db: Session,
    *,
    teacher_ci: str,
    academic_period: str,
    department: str,
    schedule_sources_cache: dict[str, list[PayrollScheduleSource]] | None = None,
) -> str:
    """What ``issue_contract`` would do, without writing: ``"new"`` or ``"recover"`` the latest document.

    Raises ``ContractIssuanceError`` for the teachers it would refuse (for example, without load).
    """
    _history, predecessor, snapshot = _prepare_issuance(
        db, teacher_ci=teacher_ci, academic_period=academic_period, department=department,
        terms=None, schedule_sources_cache=schedule_sources_cache,
    )
    return "recover" if _is_unchanged(predecessor, snapshot) else "new"


def issue_contract(
    db: Session,
    *,
    teacher_ci: str,
    academic_period: str,
    department: str,
    terms: dict[str, date] | None = None,
    schedule_sources_cache: dict[str, list[PayrollScheduleSource]] | None = None,
) -> ContractDocument:
    """Issue the complete contract once per change; unchanged snapshots are idempotent.

    ``terms`` sets custom contract ``start``, ``end`` and ``signature`` dates;
    ``None`` keeps the ones recorded in the latest document, ``{}`` clears them.
    ``schedule_sources_cache`` is shared by a batch; see ``build_contract_snapshot``.
    """
    from app.services.contract_pdf import render_contract_document_pdf

    db.query(Teacher).filter(Teacher.ci == teacher_ci).with_for_update().first()
    history, predecessor, snapshot = _prepare_issuance(
        db, teacher_ci=teacher_ci, academic_period=academic_period, department=department,
        terms=terms, schedule_sources_cache=schedule_sources_cache,
    )
    if _is_unchanged(predecessor, snapshot):
        return predecessor

    issued_at = datetime.now(timezone.utc).replace(tzinfo=None, microsecond=0)
    delta_lines = _contract_lines(snapshot)
    effective_date = min(date.fromisoformat(line.effective_from) for line in snapshot.lines)
    sequence = 0 if predecessor is None else predecessor.amendment_sequence + 1
    document_digest = (
        _reissue_digest(snapshot.digest, sequence)
        if any(document.source_digest == snapshot.digest for document in history)
        else snapshot.digest
    )
    kind = "original" if predecessor is None else "amendment"
    root = None if predecessor is None else (predecessor.root_contract_id or predecessor.id)
    public_id = str(uuid4())
    render_payload = {
        **snapshot.canonical_payload(),
        "public_id": public_id,
        "document_kind": kind,
        "amendment_sequence": sequence,
        "effective_date": effective_date.isoformat(),
        "issued_at": issued_at.isoformat(),
        "root_public_id": history[0].public_id if history else None,
        "lines": delta_lines,
        "contract_terms": snapshot.contract_terms,
        "comitente": snapshot.comitente,
    }
    pdf_bytes = render_contract_document_pdf(render_payload)
    artifact_sha256 = hashlib.sha256(pdf_bytes).hexdigest()
    filename = f"Contrato_{teacher_ci}_{academic_period.replace('/', '-')}_v{sequence + 1}.pdf"
    document = ContractDocument(
        public_id=public_id,
        teacher_ci=teacher_ci,
        teacher_name=str(snapshot.teacher["full_name"]),
        teacher_snapshot=snapshot.teacher,
        academic_period=academic_period,
        period_snapshot=snapshot.academic_period,
        document_kind=kind,
        root_contract_id=root,
        predecessor_contract_id=predecessor.id if predecessor else None,
        amendment_sequence=sequence,
        effective_date=effective_date,
        issued_at=issued_at,
        source_digest=document_digest,
        template_version=TEMPLATE_VERSION,
        status="issued",
        department=department,
        full_snapshot=snapshot.storage_payload(),
        artifact_filename=filename,
        artifact_media_type="application/pdf",
        artifact_sha256=artifact_sha256,
        artifact_size=len(pdf_bytes),
        artifact_content=pdf_bytes,
    )
    for number, line in enumerate(delta_lines, start=1):
        document.lines.append(ContractLine(
            line_number=number,
            activity_kind=line["activity_kind"],
            rate_class=line["rate_class"],
            hourly_rate=Decimal(line["hourly_rate"]),
            hours=Decimal(line["hours"]),
            hour_basis=line["hour_basis"],
            subject_label=line["subject_label"],
            group_label=line["group_label"],
            semester_label=line["semester_label"],
            schedule_label=line["schedule_label"],
            effective_from=date.fromisoformat(line["effective_from"]),
            effective_to=date.fromisoformat(line["effective_to"]),
            source_kind=line["source_kind"],
            source_id=line["source_id"],
            designation_id=line.get("designation_id"),
            publication_id=line.get("publication_id"),
            publication_sequence=line.get("publication_sequence"),
            publication_program_id=line.get("publication_program_id"),
            authority_effective_from=date.fromisoformat(line["authority_effective_from"]),
            published_block_id=line.get("published_block_id"),
            published_assignment_id=line.get("published_assignment_id"),
            change_kind=line["change_kind"],
            previous_hours=Decimal(line["previous_hours"]) if line.get("previous_hours") is not None else None,
            previous_hourly_rate=Decimal(line["previous_hourly_rate"]) if line.get("previous_hourly_rate") is not None else None,
            previous_source_key=line.get("previous_source_key"),
        ))
    db.add(document)
    try:
        # The teacher's notice is stored (and its push queued) in the same transaction as the new version, so a
        # collision below rolls both back and the replay of the other issuer notifies nobody twice.
        push_notifications.notify_teacher(
            db, teacher_ci, title=notification_copy.CONTRACT_TITLE,
            message=notification_copy.contract_message(sequence + 1, academic_period),
            notification_type="contract_issued", url=notification_copy.TEACHER_CONTRACT_URL,
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        replay = db.query(ContractDocument).filter(
            ContractDocument.teacher_ci == teacher_ci,
            ContractDocument.academic_period == academic_period,
            ContractDocument.source_digest == document_digest,
        ).first()
        if replay is not None:
            return replay
        raise ContractIssuanceError(
            "Otra emisión modificó simultáneamente el historial; reintentá para emitir la nueva versión del contrato."
        )
    db.refresh(document)
    return document
