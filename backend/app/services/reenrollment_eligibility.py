"""What a student takes next term: semester, regular/recursado/pending subjects, scholarship and amounts.

Rules (odd/tasks/student-portal.md S3, S6):
- The primary semester is the curriculum semester with the most distinct subjects in the student's
  last regular term (I or II, any status), ties to the higher one; the target is the next one, capped
  at the last semester of the plan.
- Recursado: a subject with a ``reprobado`` record and no ``aprobado`` one (1200 Bs each, charged for 3
  at most). Pending: an earlier-semester subject that is only ``retirado``, offered without the fee.
  Subjects with a ``pendiente`` record are still in progress and are neither.
- Scholarships need a history without any ``reprobado`` record. The average uses the last regular term
  with final grades (``aprobado``/``reprobado``), so ``retirado`` and ungraded subjects never count.
"""
from __future__ import annotations

from typing import Any, Optional

from sqlalchemy.orm import Session, joinedload

from app.models.academic_management import AcademicSubject
from app.models.academic_records import CurriculumPlan, CurriculumSubject, Student, StudentSubjectRecord
from app.models.student_portal import ReenrollmentWindow
from app.services import academic_records_service, curriculum_prerequisites, reenrollment_electives
from app.services import academic_records_queries as records_queries
from app.services.academic_records_queries import term_sort_key

REGULAR_KINDS = ("I", "II")
# The legacy exports use these codes for the curriculum subjects on the right.
SUBJECT_EQUIVALENCES = {"SPC 0100": "SCP 0100", "SVB 0800": "CVB 0800"}
ELECTIVE_PREFIX = "ELE "
RECURSADO_FEE = 1200
RECURSADO_CHARGED_MAX = 3
CUOTAS = 5
# Official I/2027 fees (5 cuotas): Fundador 825, Desafío 1320, sin beca 1650 Bs per cuota.
# Fundador needs an average above 64; Desafío needs 61 or more (reenrollment-payment-plans S8).
SCHOLARSHIPS = (  # (category, label, minimum average, the minimum itself counts, fee per cuota)
    ("fundador", "Beca Fundador", 64, False, 825),
    ("desafio", "Beca Desafío", 61, True, 1320),
)
NO_SCHOLARSHIP = ("sin_beca", "Sin beca", None, True, 1650)


def plan_for(db: Session, student: Student) -> CurriculumPlan:
    """The student's plan with its slots and subjects loaded (callers walk every slot)."""
    plan_id = student.curriculum_plan_id or academic_records_service.load_default_curriculum(db).id
    return records_queries.load_plan(db, plan_id)


def _code(record: StudentSubjectRecord) -> str:
    return SUBJECT_EQUIVALENCES.get(record.subject.code, record.subject.code)


def _item(slot: CurriculumSubject, elective: Optional[AcademicSubject] = None) -> dict[str, Any]:
    """A curriculum slot as the student sees it; an elective slot shows the subject the admin fixed for it."""
    if elective is not None:
        return {"code": elective.code, "name": elective.name, "semester": slot.semester, "is_elective": True}
    return {
        "code": slot.subject.code if slot.subject else None, "name": slot.slot_name,
        "semester": slot.semester, "is_elective": slot.is_elective,
    }


def graded_average(records: list[StudentSubjectRecord]) -> Optional[float]:
    """Average of the final grades (``aprobado``/``reprobado``); the scholarship and the history share it."""
    grades = [record.grade for record in records if record.status in ("aprobado", "reprobado") and record.grade is not None]
    return round(sum(grades) / len(grades), 2) if grades else None


def semester_size(plan: CurriculumPlan, semester: Optional[int]) -> int:
    """How many subjects the semester has in the plan: every slot, elective ones included."""
    return sum(1 for slot in plan.subjects if slot.semester == semester)


def semester_by_code(plan: CurriculumPlan) -> dict[str, int]:
    return {slot.subject.code: slot.semester for slot in plan.subjects if slot.subject}


def studied_semester(term_records: list[StudentSubjectRecord], semester_of: dict[str, int]) -> Optional[int]:
    """The curriculum semester with the most distinct subjects among a term's records, ties to the higher."""
    per_semester: dict[int, set[str]] = {}
    for record in term_records:
        semester = semester_of.get(_code(record))
        if semester is not None:
            per_semester.setdefault(semester, set()).add(_code(record))
    return max(per_semester, key=lambda s: (len(per_semester[s]), s)) if per_semester else None


def scholarship_for(records: list[StudentSubjectRecord], graded: list[StudentSubjectRecord]) -> dict[str, Any]:
    """The beca of a history (``records``) and the last graded term (``graded``); any ``reprobado`` record loses it."""
    never_failed = all(record.status != "reprobado" for record in records)
    average = graded_average(graded)
    category, label, _, _, cuota = NO_SCHOLARSHIP
    if never_failed and average is not None:
        for option in SCHOLARSHIPS:
            if average > option[2] or (option[3] and average == option[2]):
                category, label, _, _, cuota = option
                break
    return {
        "category": category, "label": label, "average": average, "never_failed": never_failed,
        "cuota": cuota, "cuotas": CUOTAS, "total": cuota * CUOTAS,
    }


def evaluate(db: Session, student: Student, window: Optional[ReenrollmentWindow] = None,
             plan: Optional[CurriculumPlan] = None) -> dict[str, Any]:
    """What the student takes next term; with a window, elective slots show the subject fixed for it.

    ``plan`` is the student's plan when the caller already loaded it with ``plan_for``.
    """
    records = (
        db.query(StudentSubjectRecord)
        .options(joinedload(StudentSubjectRecord.term), joinedload(StudentSubjectRecord.subject))
        .filter(StudentSubjectRecord.student_id == student.id)
        .all()
    )
    plan = plan or plan_for(db, student)
    slots = sorted(plan.subjects, key=lambda slot: (slot.semester, slot.position))
    semester_of = semester_by_code(plan)

    regular_terms = sorted({r.term for r in records if r.term.kind in REGULAR_KINDS}, key=term_sort_key)
    last_term = regular_terms[-1] if regular_terms else None
    graded_terms = [t for t in regular_terms if any(
        r.term_id == t.id and r.status in ("aprobado", "reprobado") for r in records
    )]
    graded_term = graded_terms[-1] if graded_terms else None

    primary = (
        studied_semester([r for r in records if r.term_id == last_term.id], semester_of)
        if last_term is not None else None
    )
    target = min(primary + 1, plan.total_semesters) if primary is not None else None

    statuses: dict[str, set[str]] = {}
    for record in records:
        statuses.setdefault(_code(record), set()).add(record.status)
    approved = {code for code, seen in statuses.items() if "aprobado" in seen}
    in_progress = {code for code, seen in statuses.items() if "pendiente" in seen}
    failed = {code for code, seen in statuses.items() if "reprobado" in seen} - approved - in_progress
    approved_electives = sum(1 for code in approved if code.startswith(ELECTIVE_PREFIX))

    fixed_electives = reenrollment_electives.assigned_subjects(db, window.id) if window is not None else {}
    requirements = curriculum_prerequisites.requirements(db, plan)

    def missing(code: Optional[str]) -> list[str]:
        return [r for r in requirements.get(code, []) if SUBJECT_EQUIVALENCES.get(r, r) not in approved]

    regular, recursado, pending, blocked = [], [], [], []

    def offer(bucket: list[dict[str, Any]], item: dict[str, Any]) -> None:
        # A subject whose prerequisites are not all approved is not offered: it is listed as blocked instead.
        absent = missing(item["code"])
        if absent:
            blocked.append({"code": item["code"], "name": item["name"], "semester": item["semester"],
                            "missing": absent})
        else:
            bucket.append(item)

    elective_slots_seen = 0
    for slot in slots:
        code = slot.subject.code if slot.subject else None
        if slot.is_elective and code is None:
            elective_slots_seen += 1
            if target is not None and slot.semester == target and elective_slots_seen > approved_electives:
                regular.append(_item(slot, fixed_electives.get(slot.id)))
            continue
        if code in failed:
            offer(recursado, _item(slot))
        elif code in approved or code in in_progress or target is None:
            continue
        elif slot.semester == target:
            offer(regular, _item(slot))
        elif slot.semester < target and statuses.get(code) == {"retirado"}:
            offer(pending, _item(slot))

    graded = [r for r in records if graded_term is not None and r.term_id == graded_term.id]
    charged = min(len(recursado), RECURSADO_CHARGED_MAX)
    return {
        "last_term": last_term.code if last_term else None,
        "graded_term": graded_term.code if graded_term else None,
        "primary_semester": primary,
        "target_semester": target,
        "semester_size": semester_size(plan, target) if target is not None else None,
        "regular": regular,
        "recursado": recursado,
        "pending": pending,
        "blocked": blocked,
        "scholarship": scholarship_for(records, graded),
        "recursado_fee": {
            "per_subject": RECURSADO_FEE, "subjects": len(recursado), "charged_subjects": charged,
            "total": charged * RECURSADO_FEE,
        },
    }
