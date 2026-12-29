"""The student portal history: the staff history without withdrawn subjects, plus the semester studied per term and
the period average.

Rules (odd/tasks/student-portal-polish.md S6, S7): the semester studied follows the eligibility rule (regular
terms only); the average is the one of the concluded regular period before the re-enrollment window's term,
else of the last regular term with final grades, defined like the scholarship average.
"""
from __future__ import annotations

from typing import Any, Optional

from sqlalchemy.orm import Session

from app.models.academic_records import Student, StudentSubjectRecord
from app.services import academic_records_queries as records_queries
from app.services import reenrollment, reenrollment_eligibility as eligibility
from app.services.academic_records_queries import term_sort_key

FINAL = ("aprobado", "reprobado")
WITHDRAWN = "retirado"


def _previous_regular_code(window_term_code: str) -> Optional[str]:
    """II/2026 -> I/2026 and I/2027 -> II/2026; None when the window is not for a regular term."""
    kind, _, year = window_term_code.partition("/")
    if not year.isdigit():
        return None
    if kind == "II":
        return f"I/{year}"
    if kind == "I":
        return f"II/{int(year) - 1}"
    return None


def _period_average(records: list[StudentSubjectRecord], window_term_code: Optional[str]) -> Optional[dict[str, Any]]:
    regular = [r for r in records if r.term.kind in eligibility.REGULAR_KINDS]
    code = _previous_regular_code(window_term_code) if window_term_code else None
    if code is None:
        graded = sorted({r.term for r in regular if r.status in FINAL}, key=term_sort_key)
        code = graded[-1].code if graded else None
    if code is None:
        return None
    term_records = [r for r in regular if r.term.code == code]
    average = eligibility.graded_average(term_records)
    if average is None:
        return None
    subjects = sum(1 for r in term_records if r.status in FINAL and r.grade is not None)
    return {"term_code": code, "average": average, "subjects": subjects}


def _without_withdrawn(history: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """What the student reads (enrollment-changes C24): no withdrawn subject, and no period left without subjects."""
    kept = [{**item, "records": [r for r in item["records"] if r["status"] != WITHDRAWN]} for item in history]
    return [item for item in kept if item["records"]]


def student_history(db: Session, student: Student) -> dict[str, Any]:
    detail, plan, records = records_queries.student_detail_with_sources(db, student)
    history = _without_withdrawn(detail["history"])
    semester_of = eligibility.semester_by_code(plan if plan is not None else eligibility.plan_for(db, student))
    for item in history:
        regular = item["term"]["kind"] in eligibility.REGULAR_KINDS
        item["studied_semester"] = eligibility.studied_semester(
            [r for r in records if r.term.code == item["term"]["code"]], semester_of
        ) if regular else None
    window = reenrollment.current_window(db)
    return {"history": history, "period_average": _period_average(records, window.term_code if window else None)}
