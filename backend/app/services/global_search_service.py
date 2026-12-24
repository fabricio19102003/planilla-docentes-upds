"""Top-bar search: the records a staff member can jump to from any screen.

Teachers, subjects and groups were already searchable; students and their re-enrollment requests are added. Each
group is capped, and every row carries only what the staff screens already show for that record.
"""
from __future__ import annotations

import re

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.academic_records import Student
from app.models.student_portal import ReenrollmentRequest, ReenrollmentWindow, WAITING_STATUS
from app.models.teacher import Teacher
from app.services import app_settings_service
from app.services.teacher_workload_service import active_period_effective_date, effective_workloads
from app.utils.academic_semester import semester_number
from app.utils.helpers import normalize_group_code

RESULT_LIMIT = 5
_WORKLOAD_SCAN_LIMIT = 10
_LIKE_ESCAPE = "\\"
# «M-1», «m1», «M 1», «M-01»: a shift letter and a number, however it is typed.
_GROUP_CODE_TERM = re.compile(r"^\s*[MTN]\s*[-–]?\s*\d+\s*$", re.IGNORECASE)


def _contains(term: str) -> str:
    """LIKE pattern for «contains term», where %, _ and the escape character of the term are plain text."""
    escaped = term.replace(_LIKE_ESCAPE, _LIKE_ESCAPE * 2).replace("%", _LIKE_ESCAPE + "%").replace("_", _LIKE_ESCAPE + "_")
    return f"%{escaped}%"


def _student_matches(pattern: str):
    full_name = func.lower(Student.first_names + " " + Student.last_names)
    return (full_name.like(pattern.lower(), escape=_LIKE_ESCAPE)
            | func.lower(Student.document_number).like(pattern.lower(), escape=_LIKE_ESCAPE))


def _teachers(db: Session, pattern: str) -> list[dict]:
    teachers = db.query(Teacher).filter(
        Teacher.full_name.ilike(pattern, escape=_LIKE_ESCAPE) | Teacher.ci.ilike(pattern, escape=_LIKE_ESCAPE)
    ).limit(RESULT_LIMIT).all()
    return [{"ci": t.ci, "full_name": t.full_name, "email": t.email} for t in teachers]


def _subjects_and_groups(db: Session, term: str, academic_period: str) -> tuple[list[dict], list[dict]]:
    normalized_query = term.casefold()
    # A group typed as a code finds the group whatever the notation stored («M-1» finds M-01); other terms are not normalised,
    # because «G.E.» would swallow every word with «ge» in it.
    group_code = normalize_group_code(term) if _GROUP_CODE_TERM.match(term) else None
    matching = [
        item for item in effective_workloads(
            db, academic_period=academic_period, target_date=active_period_effective_date(academic_period),
        )
        if normalized_query in item.subject.casefold() or normalized_query in item.group_code.casefold()
        or (group_code is not None and normalize_group_code(item.group_code) == group_code)
    ][:_WORKLOAD_SCAN_LIMIT]

    seen_subjects: set[str] = set()
    subjects = []
    for workload in matching:
        if workload.subject not in seen_subjects:
            seen_subjects.add(workload.subject)
            subjects.append({"subject": workload.subject, "semester": workload.semester})

    # A group code repeats across semesters; the semester is what opens the right schedule. Every group is shown in the
    # notation of schedules and designations (the normalised «M-1»), so «M-01» and «M-1» are one row in any semester; the
    # stored code is not touched, and the schedule view normalises the code it receives.
    seen_groups: set[tuple[str, int | None]] = set()
    groups = []
    for workload in matching:
        key = (normalize_group_code(workload.group_code), semester_number(workload.semester))
        if key not in seen_groups:
            seen_groups.add(key)
            groups.append({"group_code": key[0], "semester": key[1]})
    return subjects[:RESULT_LIMIT], groups[:RESULT_LIMIT]


def _students(db: Session, pattern: str) -> list[dict]:
    rows = (
        db.query(Student).filter(_student_matches(pattern))
        .order_by(Student.last_names, Student.first_names, Student.id).limit(RESULT_LIMIT).all()
    )
    return [
        {"id": s.id, "full_name": f"{s.first_names} {s.last_names}", "document_number": s.document_number}
        for s in rows
    ]


def _requests(db: Session, pattern: str) -> list[dict]:
    rows = (
        db.query(ReenrollmentRequest, Student, ReenrollmentWindow.term_code)
        .join(Student, Student.id == ReenrollmentRequest.student_id)
        .join(ReenrollmentWindow, ReenrollmentWindow.id == ReenrollmentRequest.window_id)
        .filter(_student_matches(pattern), ReenrollmentRequest.status != WAITING_STATUS)
        .order_by(ReenrollmentRequest.submitted_at.desc(), ReenrollmentRequest.id.desc())
        .limit(RESULT_LIMIT).all()
    )
    return [
        {
            "id": request.id, "full_name": f"{student.first_names} {student.last_names}",
            "document_number": student.document_number, "status": request.status, "term_code": term_code,
        }
        for request, student, term_code in rows
    ]


def global_search(db: Session, term: str) -> dict:
    academic_period = app_settings_service.get_active_academic_period(db)
    subjects, groups = _subjects_and_groups(db, term, academic_period)
    pattern = _contains(term)
    return {
        "teachers": _teachers(db, pattern),
        "subjects": subjects,
        "groups": groups,
        "students": _students(db, pattern),
        "requests": _requests(db, pattern),
        "academic_period": academic_period,
    }
