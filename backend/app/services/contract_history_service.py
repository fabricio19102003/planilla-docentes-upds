"""Contract ledger history by page of teachers, with the figures of the whole ledger.

Read-only: nothing here issues, changes or removes a contract document.
"""
from __future__ import annotations

import re
import unicodedata
from collections import defaultdict
from dataclasses import dataclass
from decimal import Decimal
from typing import Literal, Optional

from sqlalchemy import distinct, func
from sqlalchemy.orm import Session, defer, selectinload

from app.models.contract import ContractDocument, ContractLine

DocumentKind = Literal["original", "amendment"]

_PERIOD = re.compile(r"^\s*(I{1,2}|1|2)\s*[/-]\s*(\d{4})\s*$", re.IGNORECASE)


@dataclass(frozen=True)
class LedgerSummary:
    documents: int
    originals: int
    amendments: int
    teachers: int
    hours: float
    amount: float


@dataclass(frozen=True)
class HistoryPage:
    documents: list[ContractDocument]
    total_teachers: int
    total_documents: int
    kind_counts: dict[str, int]
    periods: list[str]
    summary: LedgerSummary


def period_key(period: str) -> int:
    """Sortable key of a period such as `I/2026` or `2-2025`; other formats sort by their text."""
    match = _PERIOD.match(period)
    if not match:
        return 0
    term = 2 if match.group(1).upper() == "II" or match.group(1) == "2" else 1
    return int(match.group(2)) * 10 + term


def _period_order(period: str) -> tuple[int, str]:
    return (period_key(period), period)


def history_options(query):
    """The history never reads the stored PDF or the snapshots, so they are not loaded."""
    return query.options(
        selectinload(ContractDocument.lines),
        defer(ContractDocument.artifact_content),
        defer(ContractDocument.full_snapshot),
        defer(ContractDocument.teacher_snapshot),
        defer(ContractDocument.period_snapshot),
    )


def fold(value: str) -> str:
    """Lowercase without accents, so `alvaro` finds `Álvaro`."""
    plain = "".join(c for c in unicodedata.normalize("NFD", value) if not unicodedata.combining(c))
    return " ".join(plain.lower().split())


def scope_query(db: Session, query, *, teacher_ci: Optional[str], academic_period: Optional[str], search: Optional[str]):
    if teacher_ci:
        query = query.filter(ContractDocument.teacher_ci == teacher_ci)
    if academic_period:
        query = query.filter(ContractDocument.academic_period == academic_period)
    term = fold(search or "")
    if term:
        # Names and CIs of the ledger are few hundred: matching them here keeps the search accent-insensitive.
        names = db.query(ContractDocument.teacher_ci, ContractDocument.teacher_name).distinct()
        matching = {ci for ci, teacher_name in names if term in fold(teacher_name) or term in ci.lower()}
        query = query.filter(ContractDocument.teacher_ci.in_(list(matching)))
    return query


def ledger_summary(db: Session) -> LedgerSummary:
    """Documents, teachers, and the load each teacher has today: the original of their latest period plus the
    amendment deltas on top (added and changed lines replace by source, removed lines drop out)."""
    documents = db.query(
        ContractDocument.id, ContractDocument.teacher_ci, ContractDocument.academic_period,
        ContractDocument.amendment_sequence, ContractDocument.document_kind,
    ).all()
    by_teacher: dict[str, list] = defaultdict(list)
    for document in documents:
        by_teacher[document.teacher_ci].append(document)

    lines_by_document: dict[int, list] = defaultdict(list)
    for line in db.query(
        ContractLine.contract_id, ContractLine.line_number, ContractLine.source_kind, ContractLine.source_id,
        ContractLine.hours, ContractLine.hourly_rate, ContractLine.change_kind,
    ).order_by(ContractLine.contract_id, ContractLine.line_number):
        lines_by_document[line.contract_id].append(line)

    hours = Decimal(0)
    amount = Decimal(0)
    for teacher_documents in by_teacher.values():
        ordered = sorted(teacher_documents, key=lambda d: (_period_order(d.academic_period), d.amendment_sequence))
        latest_period = ordered[-1].academic_period
        current: dict[tuple[str, int], object] = {}
        for document in ordered:
            if document.academic_period != latest_period:
                continue
            for line in lines_by_document[document.id]:
                key = (line.source_kind, line.source_id)
                if line.change_kind == "removed":
                    current.pop(key, None)
                else:
                    current[key] = line
        for line in current.values():
            hours += line.hours
            amount += line.hours * line.hourly_rate

    originals = sum(1 for d in documents if d.document_kind == "original")
    return LedgerSummary(
        documents=len(documents), originals=originals, amendments=len(documents) - originals,
        teachers=len(by_teacher), hours=float(hours), amount=float(amount),
    )


def history_page(
    db: Session,
    *,
    page: int,
    per_page: int,
    teacher_ci: Optional[str] = None,
    academic_period: Optional[str] = None,
    search: Optional[str] = None,
    kind: Optional[DocumentKind] = None,
) -> HistoryPage:
    scoped = scope_query(db, db.query(ContractDocument), teacher_ci=teacher_ci, academic_period=academic_period, search=search)
    scoped_ids = scoped.with_entities(ContractDocument.id, ContractDocument.document_kind)
    counts = {"original": 0, "amendment": 0}
    for _id, document_kind in scoped_ids:
        counts[document_kind] += 1
    kind_counts = {"all": counts["original"] + counts["amendment"], **counts}

    filtered = scoped.filter(ContractDocument.document_kind == kind) if kind else scoped
    total_documents = filtered.with_entities(func.count(ContractDocument.id)).scalar() or 0
    total_teachers = filtered.with_entities(func.count(distinct(ContractDocument.teacher_ci))).scalar() or 0

    name = func.min(ContractDocument.teacher_name)
    page_cis = [
        row[0]
        for row in filtered.with_entities(ContractDocument.teacher_ci)
        .group_by(ContractDocument.teacher_ci)
        .order_by(name, ContractDocument.teacher_ci)
        .offset((page - 1) * per_page)
        .limit(per_page)
    ]
    documents: list[ContractDocument] = []
    if page_cis:
        documents = history_options(filtered.filter(ContractDocument.teacher_ci.in_(page_cis))).order_by(
            ContractDocument.teacher_name, ContractDocument.academic_period, ContractDocument.amendment_sequence,
        ).all()
        # Teachers keep the order of the page; each one's documents keep the ledger order.
        position = {ci: index for index, ci in enumerate(page_cis)}
        documents.sort(key=lambda d: position[d.teacher_ci])

    periods = sorted(
        {row[0] for row in db.query(ContractDocument.academic_period).distinct()},
        key=_period_order, reverse=True,
    )
    return HistoryPage(
        documents=documents, total_teachers=total_teachers, total_documents=total_documents,
        kind_counts=kind_counts, periods=periods, summary=ledger_summary(db),
    )
