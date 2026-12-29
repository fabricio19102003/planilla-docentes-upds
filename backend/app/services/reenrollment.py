"""Re-enrollment windows, student requests with group capacity, and the staff inbox (student-portal S2, S4-S9)."""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from typing import Any, Iterable, Literal, Optional, Union

from fastapi import HTTPException
from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, contains_eager, joinedload, selectinload

from app.models.academic_management import AcademicGroup, AcademicSchedulePublication
from app.models.academic_records import Student
from app.models.financial_tickets import CHANGE_ADJUSTMENT, FinancialTicket
from app.models.reenrollment_changes import PENDING as CHANGE_PENDING, ReenrollmentChange
from app.models.student_portal import (
    REQUEST_STATUSES,
    SUBJECT_CHANGE_REASON,
    WAITING_STATUS,
    ReenrollmentRequest,
    ReenrollmentRequestEvent,
    ReenrollmentRequestItem,
    ReenrollmentWindow,
    StudentAccount,
)
from app.models.user import User
from app.services import migration_documents, notification_copy, push_notifications
from app.services import (
    curriculum_prerequisites, payment_concepts, payment_mapping, reenrollment_electives, reenrollment_payments,
    reenrollment_plans, reenrollment_progress, reenrollment_status, reenrollment_tickets, student_documents,
)
from app.services import reenrollment_change_history
from app.services import reenrollment_seat as seat
from app.services import financial_tickets, payment_plan_check, reenrollment_situation as situations
from app.services import reenrollment_eligibility as eligibility
from app.services.reenrollment_clashes import Block, clash_message, first_clash, sort_key
from app.services.payment_portal_report import normalize_document
from app.services.reenrollment_notices import Notices

BOLIVIA = timezone(timedelta(hours=-4))  # no daylight saving
# Every request holds its places until it is cancelled or released for lack of payment.
HOLDING_STATUSES = (WAITING_STATUS, "pendiente", "observada", "realizada")
# Requests a student can try to cancel: only an unpaid waiting one is, the others answer that they are paid.
CANCELLABLE_STATUSES = (WAITING_STATUS, "pendiente", "observada")
OBSERVATION_LABELS = {
    "documentos_migracion": "Documento de identidad", "pago_pendiente": "Pago pendiente", "otro": "Otro",
    SUBJECT_CHANGE_REASON: "Cambio de materias",
}


def bolivia_today() -> date:
    return datetime.now(BOLIVIA).date()


def bolivia_label(moment: Optional[datetime]) -> str:
    """``dd/mm/yyyy hh:mm`` in Bolivia time for a naive UTC timestamp; empty when there is none."""
    if moment is None:
        return ""
    return moment.replace(tzinfo=timezone.utc).astimezone(BOLIVIA).strftime("%d/%m/%Y %H:%M")


# ── Windows ──────────────────────────────────────────────────────────────────

def window_payload(window: Optional[ReenrollmentWindow]) -> Optional[dict[str, Any]]:
    if window is None:
        return None
    today = bolivia_today()
    return {
        "id": window.id, "term_code": window.term_code, "starts_on": window.starts_on,
        "ends_on": window.ends_on, "is_open": window.starts_on <= today <= window.ends_on,
        "seat_days": window.seat_days, "payment_days": window.payment_days,
        "payment_deadline": reenrollment_progress.deadline_of(window),
        "group_changes_until": window.group_changes_until, "withdrawals_until": window.withdrawals_until,
    }


def list_windows(db: Session) -> list[dict[str, Any]]:
    windows = db.query(ReenrollmentWindow).order_by(ReenrollmentWindow.starts_on.desc()).all()
    counts: dict[tuple[int, str], int] = {
        (window_id, status): count
        for window_id, status, count in db.query(
            ReenrollmentRequest.window_id, ReenrollmentRequest.status, func.count()
        ).group_by(ReenrollmentRequest.window_id, ReenrollmentRequest.status)
    }
    return [
        {**window_payload(w), "payment_config": reenrollment_payments.window_config(w),
         "requests": {s: counts.get((w.id, s), 0) for s in REQUEST_STATUSES}}
        for w in windows
    ]


def set_window_days(window: ReenrollmentWindow, seat_days: Optional[int], payment_days: Optional[int]) -> None:
    """The days a choice reserves its seat and the days to pay after closing; ``None`` keeps the current value."""
    if seat_days is not None:
        window.seat_days = seat_days
    if payment_days is not None:
        window.payment_days = payment_days


def set_change_dates(window: ReenrollmentWindow, dates: dict[str, Optional[date]]) -> None:
    """The last days to ask for a change; only the given ones move, and ``None`` removes one."""
    for name in ("group_changes_until", "withdrawals_until"):
        if name in dates:
            setattr(window, name, dates[name])


def create_window(db: Session, term_code: str, starts_on: date, ends_on: date, actor: User,
                  seat_days: Optional[int] = None, payment_days: Optional[int] = None,
                  change_dates: Optional[dict[str, Optional[date]]] = None) -> ReenrollmentWindow:
    if db.query(ReenrollmentWindow).filter(ReenrollmentWindow.term_code == term_code).first():
        raise HTTPException(status_code=409, detail=f"Ya existe una ventana de rematrícula para {term_code}")
    if not any(not reasons for _group, reasons in group_readiness(db, term_code)):
        raise HTTPException(
            status_code=409,
            detail=f"No hay grupos listos para {term_code}: cada grupo necesita cupo y horario publicado",
        )
    window = ReenrollmentWindow(term_code=term_code, starts_on=starts_on, ends_on=ends_on, created_by=actor.id)
    set_window_days(window, seat_days, payment_days)
    set_change_dates(window, change_dates or {})
    period = reenrollment_payments.period_of_term(term_code)
    if period is not None:
        window.payment_year, window.payment_period = period
        payment_concepts.for_period(db, period)
    db.add(window)
    db.flush()
    return window


def get_window(db: Session, window_id: int) -> ReenrollmentWindow:
    window = db.get(ReenrollmentWindow, window_id)
    if window is None:
        raise HTTPException(status_code=404, detail="Ventana de rematrícula no encontrada")
    return window


def current_window(db: Session) -> Optional[ReenrollmentWindow]:
    """The open window, else the next one to open, else the last one that closed."""
    today = bolivia_today()
    query = db.query(ReenrollmentWindow)
    return (
        query.filter(ReenrollmentWindow.starts_on <= today, ReenrollmentWindow.ends_on >= today)
        .order_by(ReenrollmentWindow.starts_on.desc()).first()
        or query.filter(ReenrollmentWindow.starts_on > today).order_by(ReenrollmentWindow.starts_on).first()
        or query.order_by(ReenrollmentWindow.ends_on.desc()).first()
    )


def _prices(db: Session, window: Optional[ReenrollmentWindow]) -> dict[str, payment_concepts.Concept]:
    """The concepts of the window's payment period (without one, of the latest period stored)."""
    return payment_concepts.for_period(db, reenrollment_payments.window_period(window))


def _evaluate(db: Session, student: Student, window: Optional[ReenrollmentWindow], prices: dict,
              plan=None) -> dict[str, Any]:
    """The student's eligibility with the amounts of the period."""
    return reenrollment_plans.with_prices(eligibility.evaluate(db, student, window, plan), prices)


def _first_payment(plans: Optional[dict[str, Any]], prices: dict) -> dict[str, Any]:
    """The charges everyone pays and the first payment of the choice with them."""
    charges = reenrollment_plans.charges(prices)
    return {"charges": charges,
            "first_payment": reenrollment_plans.first_payment(plans, charges) if plans else None}


# ── Groups and places ────────────────────────────────────────────────────────

class TermSchedule:
    """The groups of a term and the schedule publication of each program, each read once.

    A request that needs readiness, places and blocks passes one instance down instead of letting every step
    read the same rows again. The publication of a program is the one in force today, else the next to take effect.
    """

    def __init__(self, db: Session, term_code: str):
        self.db = db
        self.term_code = term_code
        self._groups: Optional[list[AcademicGroup]] = None
        self._program_ids: dict[int, int] = {}
        self._unknown_groups: set[int] = set()
        self._publications: dict[int, Optional[AcademicSchedulePublication]] = {}

    @property
    def groups(self) -> list[AcademicGroup]:
        """Every group of the term, by semester and code."""
        if self._groups is None:
            self._groups = (
                self.db.query(AcademicGroup).filter(AcademicGroup.academic_period == self.term_code)
                .order_by(AcademicGroup.semester, AcademicGroup.code, AcademicGroup.id).all()
            )
            self._program_ids.update({group.id: group.program_id for group in self._groups})
        return self._groups

    def program_ids(self, group_ids: Iterable[int]) -> dict[int, int]:
        """Group id -> program id of the groups that exist (a group of another term is looked up once)."""
        wanted = set(group_ids)
        missing = sorted(wanted - self._program_ids.keys() - self._unknown_groups)
        if missing:
            found = dict(self.db.query(AcademicGroup.id, AcademicGroup.program_id).filter(AcademicGroup.id.in_(missing)))
            self._program_ids.update(found)
            self._unknown_groups.update(set(missing) - found.keys())
        return {group_id: self._program_ids[group_id] for group_id in wanted if group_id in self._program_ids}

    def publication(self, program_id: int) -> Optional[AcademicSchedulePublication]:
        from app.services.student_schedule import _publication_for  # student_schedule imports this module

        if program_id not in self._publications:
            self._publications[program_id] = _publication_for(self.db, program_id, self.term_code, bolivia_today())
        return self._publications[program_id]


def _term_of(db: Session, term_code: str, term: Optional[TermSchedule]) -> TermSchedule:
    return term if term is not None and term.term_code == term_code else TermSchedule(db, term_code)


def group_readiness(db: Session, term_code: str, term: Optional[TermSchedule] = None) -> list[tuple[AcademicGroup, list[str]]]:
    """Every group of the term with the reasons it is not ready for re-enrollment (none when it is ready).

    Ready means active, with a size, and with a block in the program's schedule publication for the term
    (the one in force today, else the next to take effect).
    """
    term = _term_of(db, term_code, term)
    groups = term.groups
    scheduled: dict[int, set[int]] = {}
    for program_id in {group.program_id for group in groups}:
        publication = term.publication(program_id)
        scheduled[program_id] = {block.source_group_id for block in publication.blocks} if publication else set()
    result = []
    for group in groups:
        reasons = []
        if not group.active:
            reasons.append("Inactivo")
        if group.expected_size is None:
            reasons.append("Sin cupo definido")
        if group.id not in scheduled[group.program_id]:
            reasons.append("Sin horario publicado")
        result.append((group, reasons))
    return result


def ready_group_ids(db: Session, term_code: str, term: Optional[TermSchedule] = None) -> set[int]:
    return {group.id for group, reasons in group_readiness(db, term_code, term) if not reasons}


def window_readiness(db: Session, window: ReenrollmentWindow) -> dict[str, Any]:
    readiness = group_readiness(db, window.term_code)
    return {
        "window_id": window.id, "term_code": window.term_code,
        "ready_groups": sum(1 for _group, reasons in readiness if not reasons),
        "unassigned_electives": reenrollment_electives.unassigned(db, window),
        "not_ready": [
            {"group_id": group.id, "code": group.code, "semester": group.semester, "shift": group.shift,
             "reasons": reasons}
            for group, reasons in readiness if reasons
        ],
    }


def _taken(db: Session, group_ids: list[int], exclude_request_id: Optional[int] = None) -> dict[int, int]:
    """Occupied places per group, with the ones pending group changes reserve (enrollment-changes C5)."""
    if not group_ids:
        return {}
    holding = [ReenrollmentRequest.status.in_(HOLDING_STATUSES)]
    if exclude_request_id is not None:
        holding.append(ReenrollmentRequest.id != exclude_request_id)
    by_main = db.query(ReenrollmentRequest.main_group_id, ReenrollmentRequest.id).filter(
        *holding, ReenrollmentRequest.main_group_id.in_(group_ids))
    by_item = (
        db.query(ReenrollmentRequestItem.group_id, ReenrollmentRequestItem.request_id)
        .join(ReenrollmentRequest, ReenrollmentRequest.id == ReenrollmentRequestItem.request_id)
        .filter(*holding, ReenrollmentRequestItem.group_id.in_(group_ids))
    )
    by_change = (
        db.query(ReenrollmentChange.to_group_id, ReenrollmentChange.request_id)
        .join(ReenrollmentRequest, ReenrollmentRequest.id == ReenrollmentChange.request_id)
        .filter(*holding, ReenrollmentChange.status == CHANGE_PENDING, ReenrollmentChange.to_group_id.in_(group_ids))
    )
    # A place is a student: retaking a subject in one's own main group does not take a second one.
    members: dict[int, set[int]] = {}
    for group_id, request_id in by_main.union_all(by_item, by_change):
        members.setdefault(group_id, set()).add(request_id)
    return {group_id: len(ids) for group_id, ids in members.items()}


def group_blocks(db: Session, term_code: str, wanted: dict[int, set[str]],
                 term: Optional[TermSchedule] = None) -> dict[int, list[Block]]:
    """Published blocks of each group (id -> subject codes the student takes there), earliest first.

    Uses the same publication as readiness and "Mi horario": the one in force today, else the next to take effect.
    """
    term = _term_of(db, term_code, term)
    programs = term.program_ids(wanted)
    publications = {program_id: term.publication(program_id) for program_id in set(programs.values())}
    result: dict[int, list[Block]] = {}
    for group_id, codes in wanted.items():
        publication = publications[programs[group_id]] if group_id in programs else None
        result[group_id] = sorted((
            Block(subject_code=b.subject_code, subject_name=b.subject_name, group_code=b.group_code,
                  weekday=b.weekday, start_time=b.start_time, end_time=b.end_time)
            for b in (publication.blocks if publication else [])
            if b.source_group_id == group_id and b.subject_code in codes
        ), key=sort_key)
    return result


def _block_payload(block: Block) -> dict[str, Any]:
    return {
        "subject_code": block.subject_code, "subject_name": block.subject_name, "weekday": block.weekday,
        "start_time": block.start_time.strftime("%H:%M"), "end_time": block.end_time.strftime("%H:%M"),
    }


def _group_payload(group: AcademicGroup, taken: int) -> dict[str, Any]:
    free = None if group.expected_size is None else max(group.expected_size - taken, 0)
    return {
        "id": group.id, "code": group.code, "shift": group.shift, "semester": group.semester,
        "capacity": group.expected_size, "taken": taken, "free": free, "is_full": free == 0,
    }


def groups_for(db: Session, window: ReenrollmentWindow, semesters: set[int],
               exclude_request_id: Optional[int] = None,
               term: Optional[TermSchedule] = None) -> dict[int, list[dict[str, Any]]]:
    term = _term_of(db, window.term_code, term)
    groups = [
        group for group, reasons in group_readiness(db, window.term_code, term)
        if not reasons and group.semester in semesters
    ]
    taken = _taken(db, [g.id for g in groups], exclude_request_id)
    by_semester: dict[int, list[dict[str, Any]]] = {s: [] for s in semesters}
    for group in groups:
        by_semester[group.semester].append(_group_payload(group, taken.get(group.id, 0)))
    return by_semester


def window_groups(db: Session, window: ReenrollmentWindow) -> list[dict[str, Any]]:
    """Every group of the window's term (ready or not, so a request that still points to one stays filterable)."""
    groups = (
        db.query(AcademicGroup).filter(AcademicGroup.academic_period == window.term_code)
        .order_by(AcademicGroup.semester, AcademicGroup.code, AcademicGroup.id).all()
    )
    return [{"id": g.id, "code": g.code, "semester": g.semester, "shift": g.shift} for g in groups]


def request_groups(db: Session, request: ReenrollmentRequest, term: Optional[TermSchedule] = None) -> dict[str, Any]:
    """The ready groups of the request's target semester with their places (the request's own seat is not counted)."""
    target = request.target_semester
    return {
        "target_semester": target, "main_group_id": request.main_group_id,
        "groups": groups_for(db, request.window, {target}, request.id, term)[target],
    }


# ── Requests ─────────────────────────────────────────────────────────────────

def _item_groups(db: Session, request: ReenrollmentRequest,
                 term: Optional[TermSchedule] = None) -> dict[int, dict[str, Any]]:
    """Item id -> its assigned group with the published blocks of the subject in it (items without group are absent)."""
    wanted: dict[int, set[str]] = {}
    for item in request.items:
        if item.group_id is not None:
            wanted.setdefault(item.group_id, set()).add(item.subject_code)
    blocks = group_blocks(db, request.window.term_code, wanted, term) if wanted else {}
    return {
        item.id: {
            "id": item.group.id, "code": item.group.code, "shift": item.group.shift,
            "blocks": [_block_payload(b) for b in blocks.get(item.group_id, []) if b.subject_code == item.subject_code],
        }
        for item in request.items if item.group_id is not None
    }


def staff_request(request: ReenrollmentRequest, db: Session) -> dict[str, Any]:
    """The request as staff see it: when the seat was released instead of the student's notice."""
    payload = serialize_request(request, db)
    del payload["seat_released"]
    return {**payload, "released_at": request.released_at}


def serialize_request(request: Optional[ReenrollmentRequest], db: Optional[Session] = None,
                      term: Optional[TermSchedule] = None) -> Optional[dict[str, Any]]:
    """The request as the student and staff see it; with ``db`` every assigned item group carries its schedule.

    ``term`` is the groups and schedules the caller already read for the request's term.
    """
    if request is None:
        return None
    from app.services import reenrollment_receipt_pdf  # imports this module: loaded late

    groups = _item_groups(db, request, term) if db is not None else {}
    snapshot = request.snapshot
    if snapshot is not None and not snapshot.get("plans"):
        # A request sent before the plans were stored shows what the ticket prints; the stored snapshot is untouched.
        plans = reenrollment_receipt_pdf.plans_of(request)
        snapshot = {**snapshot, "plans": plans} if plans else snapshot
    return {
        "id": request.id, "window_id": request.window_id, "term_code": request.window.term_code,
        "target_semester": request.target_semester, "status": request.status,
        "main_group": {"id": request.main_group.id, "code": request.main_group.code, "shift": request.main_group.shift},
        "items": [
            {"id": item.id, "kind": item.kind, "subject_code": item.subject_code, "subject_name": item.subject_name,
             "semester": item.semester,
             "group": None if item.group is None else groups.get(item.id, {
                 "id": item.group.id, "code": item.group.code, "shift": item.group.shift, "blocks": []})}
            for item in request.items
        ],
        "unscheduled_count": sum(1 for item in request.items if item.group_id is None),
        "locked": reenrollment_status.is_locked(request),
        "seat": reenrollment_status.seat_payload(request),
        "seat_released": reenrollment_status.released_notice(db, request, bolivia_today()),
        "receipt_available": request.status == "realizada",
        "observation_reason": request.observation_reason,
        "observation_label": OBSERVATION_LABELS.get(request.observation_reason or ""),
        "observation_message": request.observation_message,
        "snapshot": snapshot, "submitted_at": request.submitted_at, "handled_at": request.handled_at,
        "group_change": group_change_of(db, request) if db is not None else None,
        **({"annulled_at": request.annulled_at} if request.annulled_at else {}),
    }


_LEFT_BEHIND = ("cancelled", "annulled")  # a change made before one of these no longer describes the request


def group_change_of(db: Session, request: ReenrollmentRequest) -> Optional[dict[str, Any]]:
    """The latest main-group change Registro made that still describes the request's group, for the student's notice.

    A change the student left behind (cancelled the request, or chose another group afterwards) is not shown.
    """
    events = (
        db.query(ReenrollmentRequestEvent)
        .filter(ReenrollmentRequestEvent.request_id == request.id,
                ReenrollmentRequestEvent.kind.in_((reenrollment_tickets.MAIN_GROUP_EVENT_KIND, *_LEFT_BEHIND)))
        .order_by(ReenrollmentRequestEvent.created_at.desc(), ReenrollmentRequestEvent.id.desc()).all()
    )
    moved = reenrollment_change_history.last_main_group_move(db, request.id) if events else None
    for event in events:
        if event.kind in _LEFT_BEHIND or (moved is not None and moved.resolved_at > event.created_at):
            return None
        details = event.details or {}
        if details.get("type") != reenrollment_tickets.MAIN_GROUP_CHANGED:
            continue
        if details.get("to_group_id") != request.main_group_id:
            return None
        return {"from_code": details.get("from_code"), "to_code": details.get("to_code"),
                "to_shift": request.main_group.shift, "reason": details.get("reason"), "changed_at": event.created_at}
    return None


def _request_for(db: Session, student_id: int, window: ReenrollmentWindow) -> Optional[ReenrollmentRequest]:
    return (
        db.query(ReenrollmentRequest)
        .options(joinedload(ReenrollmentRequest.main_group), joinedload(ReenrollmentRequest.changes),
                 selectinload(ReenrollmentRequest.items).joinedload(ReenrollmentRequestItem.group))
        .filter(ReenrollmentRequest.student_id == student_id, ReenrollmentRequest.window_id == window.id)
        .one_or_none()
    )


def _to_pay_of_plans(db: Session, window: ReenrollmentWindow, request: Optional[ReenrollmentRequest],
                     student: Student, plans: dict[str, Any], prices: dict) -> Optional[situations.Situation]:
    """The situation of a choice not stored yet; none without a payment period. ``request`` is the one it would replace:
    what Registro refused of it is not money, and what Registro accepted about the same plans stays accepted."""
    period = reenrollment_payments.window_period(window)
    if period is None:
        return None
    document = student.document_number
    cuotas = reenrollment_payments.cuotas_by_document(db, [document]).get(normalize_document(document), [])
    mapping = {key: row.concept_code for key, row in payment_mapping.mappings(db, [period])[period].items()}
    lines = situations.choice_lines(plans, reenrollment_plans.charges(prices))
    concepts = [code for code, _label, _amount in lines]
    accepted = payment_plan_check.NOTHING_ACCEPTED
    if request is not None:
        facts = reenrollment_progress.Facts(db, [request])
        cuotas = reenrollment_payments.without_refused(
            cuotas, financial_tickets.refused_payments(facts.tickets.get(request.id, [])))
        accepted = facts.accepted(request, concepts)
    cuotas = situations.counted(period, cuotas, mapping, concepts)
    return situations.situation(period, cuotas, mapping, lines, accepted=accepted)


def _to_pay_payload(financial: dict[str, Any], due: Optional[situations.Situation]) -> Optional[dict[str, Any]]:
    """Nothing is asked for while Registro looks at the payments, nor for a choice it would have to look at."""
    if due is None or financial["financial_status"] == reenrollment_status.IN_REVIEW:
        return None
    return None if situations.under_review(False, due) else due.payload()


def student_view(db: Session, account: StudentAccount) -> dict[str, Any]:
    window = current_window(db)
    # Held until the view is built: the session only keeps a plan alive while someone references it, and the
    # request's own serialization (a legacy request's plans) asks for the same plan again.
    plan = eligibility.plan_for(db, account.student)
    prices = _prices(db, window)
    result = _evaluate(db, account.student, window, prices, plan)
    request = _request_for(db, account.student_id, window) if window else None
    term = TermSchedule(db, window.term_code) if window else None
    main_groups: list[dict[str, Any]] = []
    other_groups: dict[int, list[dict[str, Any]]] = {}
    if window and result["target_semester"] is not None:
        extra = {item["semester"] for item in result["recursado"] + result["pending"]}
        groups = groups_for(db, window, {result["target_semester"], *extra}, request.id if request else None, term)
        main_groups = groups[result["target_semester"]]
        other_groups = {semester: groups[semester] for semester in extra}
        # Each group carries only the blocks of the subjects the student would take in it.
        regular = {item["code"] for item in result["regular"] if item["code"]}
        offered: dict[int, set[str]] = {}
        for item in result["recursado"] + result["pending"]:
            offered.setdefault(item["semester"], set()).add(item["code"])
        wanted: dict[int, set[str]] = {}
        for group in main_groups:
            wanted.setdefault(group["id"], set()).update(regular)
        for semester, semester_groups in other_groups.items():
            for group in semester_groups:
                wanted.setdefault(group["id"], set()).update(offered.get(semester, set()))
        blocks = group_blocks(db, window.term_code, wanted, term)

        def with_blocks(group: dict[str, Any], codes: set[str]) -> dict[str, Any]:
            return {**group, "blocks": [_block_payload(b) for b in blocks[group["id"]] if b.subject_code in codes]}

        main_groups = [with_blocks(group, regular) for group in main_groups]
        other_groups = {
            semester: [with_blocks(group, offered.get(semester, set())) for group in semester_groups]
            for semester, semester_groups in other_groups.items()
        }
    student = account.student
    plans = None
    if result["target_semester"] is not None:
        default_regular, default_recursado = resolve_choice(result, None, None, require_subject=False)
        plans = reenrollment_plans.plans_for(
            result["scholarship"], len(default_regular), len(default_recursado), result["semester_size"], prices)
    payment, report_lines = reenrollment_payments.status_and_due_for_student(db, window, student)
    gates, financial, due, term_over = reenrollment_status.student_progress(
        db, request, student_documents.status(db, student, bolivia_today()).status, student.is_foreign,
        bool(window) and window_payload(window)["is_open"], bolivia_today())
    status = request.status if request else None
    if status in (None, "anulada") and window and plans and gates["step"] != "anulada":
        due = _to_pay_of_plans(db, window, request, student, plans, prices)
        financial = reenrollment_status.with_choice(financial, due)
    to_pay = _to_pay_payload(financial, due)
    due_now = due_for(db, student, window, plans, report_lines)
    if financial["financial_status"] == reenrollment_status.IN_REVIEW:
        # Nothing about what Finance assigned while Registro looks at it: no plantilla names, no amounts to pay.
        payment = {**payment, "reasons": [], "manual_review": []}
        # A document hold is no review of the payments: what the report shows paid is still told.
        if financial["financial_message"] != reenrollment_status.DOCUMENT_IN_REVIEW_MESSAGE:
            payment["paid"] = reenrollment_payments.paid_summary(None, [])
        due_now = due_for(db, student, window, plans, (False, []))
    serialized = serialize_request(request, db, term)
    if serialized and serialized["seat"]:
        serialized = {**serialized, "seat": {**serialized["seat"], "term_over": term_over}}
    notice = reenrollment_status.annulled_notice(request, gates["step"] == "anulada")
    if notice:
        serialized = {**serialized, "annulled_notice": notice}
    return {
        "window": window_payload(window), "eligibility": {**result, "max_subjects": MAX_SUBJECTS}, "main_groups": main_groups,
        "groups_by_semester": other_groups, "request": serialized, "plans": plans,
        **_first_payment(plans, prices),
        "payment": {**payment, "due": due_now},
        "to_pay": to_pay,
        "changes": reenrollment_change_history.student_block(db, window, request, bolivia_today()),
        **financial,
        # Where the student is in document → choice → payment → sent (``step``), and what can be done now.
        "gates": {
            **gates,
            "is_foreign": student.is_foreign,
            "migration_regularizado": (
                migration_documents.status(db, student, bolivia_today())["regularizado"] if student.is_foreign else None
            ),
        },
    }


def _lock_groups(db: Session, group_ids: set[int]) -> dict[int, AcademicGroup]:
    # Row locks in id order serialize concurrent requests for the same places (no-op on SQLite,
    # which serializes writers anyway).
    rows = (
        db.query(AcademicGroup).filter(AcademicGroup.id.in_(sorted(group_ids)))
        .order_by(AcademicGroup.id).with_for_update().all()
    )
    return {group.id: group for group in rows}


def _ensure_places(db: Session, groups: dict[int, AcademicGroup], group_ids: set[int],
                   exclude_request_id: Optional[int]) -> None:
    """Refuse when one more student does not fit; the caller holds the row locks of ``groups``."""
    taken = _taken(db, list(group_ids), exclude_request_id)
    for group_id in sorted(group_ids):
        group = groups[group_id]
        if group.expected_size is not None and taken.get(group_id, 0) + 1 > group.expected_size:
            raise HTTPException(status_code=409, detail=GROUP_FULL.format(code=group.code))


NO_PAYMENT_CONTROL = "Registro todavía no cargó el control de pagos. Vuelve a intentar más tarde."
NOT_AL_DIA = "Para reenviar tu solicitud tienes que estar al día en el portal de pagos: {reason}"
NO_MIGRATION = "Para reenviar tu solicitud tienes que tener aprobado un documento migratorio."
NOT_OPEN = "La rematrícula no está abierta"
NO_DOCUMENT = "Para elegir tu grupo primero tienes que subir tu documento de identidad"
PAID_NO_CHANGES = "Ya registramos tu pago: no puedes cambiar ni anular tu elección"
PAID_NO_CANCEL = "Ya registramos un pago tuyo: solo Registro puede anular tu elección"
CHANGE_WINDOW_CLOSED = ("La rematrícula está cerrada: el estudiante ya no podría cambiar sus materias. Extiende la "
                        "ventana antes de pedir el cambio")
AWAITING_PAYMENT = "La solicitud todavía espera el pago del estudiante"
SEAT_RELEASED_REQUEST = "La solicitud perdió su cupo por falta de pago"
SEAT_RELEASED_BY_REGISTRO = "Registro liberó el cupo de la solicitud"
CEDULA_PENDING = "No se puede completar: falta aprobar la cédula de identidad del estudiante"
OPEN_FINANCIAL_TICKET = "No se puede completar: hay un ticket financiero abierto"
ALREADY_DONE = "Tu rematrícula ya fue realizada"
NO_HISTORY = "No encontramos tu historial; acércate a Registro"
GROUP_NOT_YOURS = "El grupo elegido no corresponde a tu semestre"
ALREADY_SENDING = "Tu solicitud ya se está registrando; recarga la página"
CANCEL_REFUSED = "Solo puedes anular tu elección antes de pagarla y mientras la rematrícula está abierta"
NO_REQUEST_YET = "Todavía no enviaste tu solicitud de rematrícula"
GROUP_FULL = "El grupo {code} ya no tiene cupos"
GROUP_NOT_READY = "El grupo {code} todavía no está habilitado para la rematrícula"
REQUEST_LOCKED = (
    "Tu solicitud está en revisión por Registro: no puedes cambiar el grupo ni las materias. "
    "Si necesitas cambiarla, acércate a Registro."
)
SUBJECT_NOT_OFFERED = "La materia {code} no está entre las que puedes elegir"
CHOICE_EMPTY = "Elige al menos una materia regular o recursada"
# A request holds at most this many subjects: regular + recursado + pendientes (S2).
MAX_SUBJECTS = 10
TOO_MANY_SUBJECTS = f"Puedes registrar como máximo {MAX_SUBJECTS} materias por rematrícula. Quita {{n}} para continuar."
REQUEST_CANCELLED = "La solicitud está anulada"
CANCELLED_BY_STUDENT = "La solicitud fue anulada por el estudiante"
ANNULLED_BY_REGISTRO = "La solicitud fue anulada por Registro"
GROUP_NOT_FOUND = "Grupo no encontrado"
GROUP_WRONG_SEMESTER = "El grupo debe ser del semestre de la solicitud"
GROUP_NOT_ENABLED = "El grupo no está habilitado para la rematrícula"
GROUP_UNCHANGED = "La solicitud ya está en ese grupo"
REASON_REQUIRED = "El motivo es obligatorio"
USE_A_CHANGE = "La rematrícula ya está realizada: crea un cambio de grupo para esta solicitud"
RESOLVE_CHANGE_FIRST = "Primero resuelve el cambio pendiente de esta rematrícula"
CLOSE_ADJUSTMENT_FIRST = "Primero cierra el ticket financiero del cambio de esta rematrícula"
CHANGE_REASON_LENGTH = (
    f"El motivo debe tener entre {reenrollment_tickets.CHANGE_REASON_MIN} y "
    f"{reenrollment_tickets.CHANGE_REASON_MAX} caracteres"
)
RECEIPT_NOT_READY = "Podrás descargar tu comprobante cuando Registro realice tu rematrícula."


def has_own_subject(regular_count: int, recursado_count: int) -> bool:
    """A choice needs a regular or recursado subject: pendientes alone are not one a student can send."""
    return regular_count + recursado_count > 0


def resolve_choice(result: dict[str, Any], regular: Optional[list[str]], recursado: Optional[list[str]],
                   require_subject: bool) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """The offered regular and recursado subjects the student takes; ``None`` for a list means every one offered.

    A code that is not offered in its list (unknown, blocked, a pendiente or of the other list) is refused, and so is
    a choice without any subject when ``require_subject``. An elective slot without a fixed subject has no code to
    choose: it stays in the regular ones.

    The default (an absent list) never goes over ``MAX_SUBJECTS``: the pendientes stay, which leave the room that the
    explicit lists do not use, and the offered regular subjects fill it first and the recursado ones after, each in
    curriculum order (the order eligibility offers them in). An explicit choice is not trimmed: ``ensure_within_limit``
    refuses it.
    """
    chosen: dict[str, list[dict[str, Any]]] = {}
    for kind, wanted in (("regular", regular), ("recursado", recursado)):
        if wanted is None:
            continue
        offered = result[kind]
        codes = {item["code"] for item in offered if item["code"]}
        for code in wanted:
            if code not in codes:
                raise HTTPException(status_code=422, detail=SUBJECT_NOT_OFFERED.format(code=code))
        chosen[kind] = [item for item in offered if not item["code"] or item["code"] in set(wanted)]
    room = max(MAX_SUBJECTS - len(result["pending"]) - sum(len(items) for items in chosen.values()), 0)
    for kind in ("regular", "recursado"):
        if kind not in chosen:
            chosen[kind] = list(result[kind][:room])
            room -= len(chosen[kind])
    if require_subject and not has_own_subject(len(chosen["regular"]), len(chosen["recursado"])):
        raise HTTPException(status_code=422, detail=CHOICE_EMPTY)
    return chosen["regular"], chosen["recursado"]


def ensure_within_limit(result: dict[str, Any], regular: list[dict[str, Any]], recursado: list[dict[str, Any]]) -> None:
    """Refuse a choice with more than ``MAX_SUBJECTS`` subjects, the pendientes (always taken) included."""
    total = len(regular) + len(recursado) + len(result["pending"])
    if total > MAX_SUBJECTS:
        raise HTTPException(status_code=422, detail=TOO_MANY_SUBJECTS.format(n=total - MAX_SUBJECTS))


def due_for(db: Session, student: Student, window: Optional[ReenrollmentWindow],
            plans: Optional[dict[str, Any]],
            due_lines: Optional[tuple[bool, list[dict[str, Any]]]] = None) -> dict[str, Any]:
    """What the student still has to pay to be enabled (S7): the report when it has cuotas of the window's period,
    else cuota 1 of the plans of the choice (plus any overdue cuota of earlier periods the report shows).
    ``due_lines`` are the report's lines when the caller already read them with the payment status."""
    has_cuotas, lines = due_lines if due_lines is not None else reenrollment_payments.due_for_student(db, window, student)
    source = "report"
    if not has_cuotas:
        source = "computed"
        lines = (reenrollment_plans.computed_due(plans)["lines"] if plans else []) + lines
    return {"amount": round(sum(line["amount"] for line in lines), 2), "source": source, "lines": lines}


def quote(db: Session, account: StudentAccount, regular: Optional[list[str]],
          recursado: Optional[list[str]]) -> dict[str, Any]:
    """Plans and amount due of a choice, without storing anything (it does not need the student to be al día)."""
    window = current_window(db)
    if window is None:
        raise HTTPException(status_code=409, detail=NOT_OPEN)
    prices = _prices(db, window)
    result = _evaluate(db, account.student, window, prices)
    if result["target_semester"] is None:
        raise HTTPException(status_code=422, detail=NO_HISTORY)
    chosen_regular, chosen_recursado = resolve_choice(result, regular, recursado, require_subject=True)
    ensure_within_limit(result, chosen_regular, chosen_recursado)
    plans = reenrollment_plans.plans_for(
        result["scholarship"], len(chosen_regular), len(chosen_recursado), result["semester_size"], prices)
    request = _request_for(db, account.student_id, window)
    document = student_documents.status(db, account.student, bolivia_today()).status
    _gates, financial, _due, _over = reenrollment_status.student_progress(
        db, request, document, account.student.is_foreign, window_payload(window)["is_open"], bolivia_today())
    due = _to_pay_of_plans(db, window, request, account.student, plans, prices)
    financial = reenrollment_status.with_choice(financial, due)
    return {"plans": plans, "due": due_for(db, account.student, window, plans),
            "to_pay": _to_pay_payload(financial, due), **financial, **_first_payment(plans, prices)}


def _same_choice(existing: ReenrollmentRequest, main_group_id: int,
                 regular: list[dict[str, Any]], recursado: list[dict[str, Any]]) -> bool:
    stored_regular = {s["code"] for s in (existing.snapshot or {}).get("regular", []) if s.get("code")}
    stored_recursado = {item.subject_code for item in existing.items if item.kind == "recursado"}
    return (existing.main_group_id == main_group_id and stored_regular == {s["code"] for s in regular if s["code"]}
            and stored_recursado == {s["code"] for s in recursado})


def _ensure_can_send(db: Session, student: Student, window: ReenrollmentWindow) -> None:
    """Resending an observed or pending request as it is needs, in order, a foreign student cleared by Registro and the
    student al día in the payment portal."""
    if student.is_foreign and not migration_documents.status(db, student, bolivia_today())["regularizado"]:
        raise HTTPException(status_code=409, detail=NO_MIGRATION)
    payment = reenrollment_payments.status_for_students(db, window, [student])[student.id]
    if payment["status"] == "sin_configurar":
        raise HTTPException(status_code=409, detail=NO_PAYMENT_CONTROL)
    if payment["status"] != "al_dia":
        raise HTTPException(status_code=409, detail=NOT_AL_DIA.format(reason=payment["reasons"][0]))


def submit(db: Session, account: StudentAccount, main_group_id: int,
           items: Optional[list[dict[str, Any]]] = None, regular: Optional[list[str]] = None,
           recursado: Optional[list[str]] = None) -> ReenrollmentRequest:
    """Save the student's choice. The request waits for payment (``por_pagar``) and reaches Registro by itself once
    the payment is validated (``reenrollment_progress``), which may be right here.

    The student chooses the main group and, optionally, which offered regular and recursado subjects to take (absent
    lists mean every one offered, as old clients send). The chosen recursado subjects and every pendiente one (never a
    blocked one) become items without group that Registro schedules later; the chosen regular ones live in the
    snapshot. ``items`` is accepted only for old clients and ignored. A request Registro has keeps its group and
    subjects (only an identical resubmission is accepted) unless it was observed to change them; a waiting one can
    change until a «Cuota 1» it expects is paid.
    """
    window = current_window(db)
    if window is None or not window_payload(window)["is_open"]:
        raise HTTPException(status_code=409, detail=NOT_OPEN)
    reenrollment_payments.data_lock(db)  # a choice saved while a cut applies is advanced with its data (S31)
    reenrollment_progress.lock_student(db, account.student_id)
    existing_id = db.query(ReenrollmentRequest.id).filter(
        ReenrollmentRequest.student_id == account.student_id, ReenrollmentRequest.window_id == window.id).scalar()
    if existing_id is not None:
        reenrollment_progress.lock_request(db, existing_id)
    existing = _request_for(db, account.student_id, window)
    if existing is not None and existing.status == "realizada":
        raise HTTPException(status_code=409, detail=ALREADY_DONE)
    if reenrollment_progress.payment_is_registros(db, existing):
        raise HTTPException(status_code=409, detail=notification_copy.ANNULLED_CHOICE_BLOCKED)
    prices = _prices(db, window)
    result = _evaluate(db, account.student, window, prices)
    if result["target_semester"] is None:
        raise HTTPException(status_code=422, detail=NO_HISTORY)
    chosen_regular, chosen_recursado = resolve_choice(
        result, regular, recursado, require_subject=regular is not None or recursado is not None)
    ensure_within_limit(result, chosen_regular, chosen_recursado)
    changed = existing is None or not _same_choice(existing, main_group_id, chosen_regular, chosen_recursado)
    resend = existing is not None and reenrollment_status.is_locked(existing)
    if resend:
        if changed:
            raise HTTPException(status_code=409, detail=REQUEST_LOCKED)
        _ensure_can_send(db, account.student, window)
    else:
        if not seat.may_choose(student_documents.status(db, account.student, bolivia_today()).status):
            raise HTTPException(status_code=409, detail=NO_DOCUMENT)
        if (changed and existing is not None and existing.status == WAITING_STATUS
                and reenrollment_progress.Facts(db, [existing]).frozen(existing)):
            raise HTTPException(status_code=409, detail=PAID_NO_CHANGES)
    offered = {s["code"]: ("recursado", s) for s in chosen_recursado}
    offered.update({s["code"]: ("pendiente", s) for s in result["pending"]})
    regular_codes = {item["code"] for item in chosen_regular if item["code"]}
    # Groups Registro already assigned stay, so the student can save changes without losing them; a cancelled
    # request released its seats, so Registro schedules it again from scratch.
    kept = {item.subject_code: item.group_id for item in (existing.items if existing else [])
            if item.group_id is not None and item.subject_code in offered and existing.status != "anulada"}
    # A seat already held is never lost by saving again: only a group the request did not have must fit.
    held = set()
    if existing is not None and existing.status != "anulada":
        held = {existing.main_group_id, *(item.group_id for item in existing.items)}
    group_ids = {main_group_id, *kept.values()}
    groups = _lock_groups(db, group_ids)
    ready = ready_group_ids(db, window.term_code)

    main = groups.get(main_group_id)
    if main is None or not main.active or main.academic_period != window.term_code or main.semester != result["target_semester"]:
        raise HTTPException(status_code=422, detail=GROUP_NOT_YOURS)
    if main.id not in ready:
        raise HTTPException(status_code=422, detail=GROUP_NOT_READY.format(code=main.code))
    main_blocks = [b for blocks in group_blocks(db, window.term_code, {main_group_id: regular_codes}).values() for b in blocks]
    clash = first_clash(main_blocks)
    if clash is not None:
        raise HTTPException(status_code=422, detail=clash_message(clash))
    # A kept group that is no longer offered, or that clashes with the new main group, goes back to Registro
    # («Por asignar») instead of refusing a change the student cannot act on.
    taken = list(main_blocks)
    for code, group_id in list(kept.items()):
        group = groups.get(group_id)
        blocks = [b for bs in group_blocks(db, window.term_code, {group_id: {code}}).values() for b in bs]
        if (group is None or not group.active or group.academic_period != window.term_code or group_id not in ready
                or first_clash(taken + blocks) is not None):
            del kept[code]
            continue
        taken += blocks
    group_ids = {main_group_id, *kept.values()}
    _ensure_places(db, groups, group_ids - held, existing.id if existing else None)

    request = existing or ReenrollmentRequest(student_id=account.student_id, window=window)
    new_seat = existing is None or existing.status != WAITING_STATUS
    group_changed = existing is not None and existing.main_group_id != main.id
    request.target_semester = result["target_semester"]
    request.main_group_id = main.id
    request.status = "pendiente" if resend else WAITING_STATUS
    request.released_at = request.annulled_at = None
    if new_seat and not resend:  # a waiting request keeps the term it has: saving again never extends it
        reenrollment_progress.start_term(request, bolivia_today(), restarted=False)
    request.observation_reason = None
    request.observation_message = None
    plans = reenrollment_plans.plans_for(
        result["scholarship"], len(chosen_regular), len(chosen_recursado), result["semester_size"], prices)
    request.snapshot = {
        **{k: result[k] for k in ("scholarship", "pending", "primary_semester", "last_term", "graded_term")},
        "regular": chosen_regular, "recursado": chosen_recursado,
        "recursado_fee": reenrollment_plans.recursado_fee(len(chosen_recursado), prices),
        "plans": plans,
        **_first_payment(plans, prices),
    }
    request.submitted_at = datetime.utcnow()
    request.handled_by = None
    request.handled_at = None
    # Update items in place: replacing the list would insert before deleting and hit the unique subject key.
    current = {item.subject_code: item for item in request.items}
    request.items = [item for code, item in current.items() if code in offered]
    for code, (kind, subject) in offered.items():
        item = current.get(code)
        if item is None:
            item = ReenrollmentRequestItem(subject_code=code, group_id=None)
            request.items.append(item)
        item.kind, item.subject_name, item.semester = kind, subject["name"], subject["semester"]
        if code not in kept:
            item.group_id = None
    if existing is None:
        db.add(request)
    try:
        db.flush()
    except IntegrityError as exc:  # the same student submitting twice at once
        db.rollback()
        raise HTTPException(status_code=409, detail=ALREADY_SENDING) from exc
    db.refresh(request)
    reenrollment_tickets.record_event(
        db, request, "resubmitted" if resend else "chosen", actor_name=account.student.full_name,
        details={"main_group_code": main.code, "extra_subjects": len(offered)})
    if not resend:
        reenrollment_progress.advance(
            db, request, datetime.utcnow(), today=bolivia_today(), chosen=changed or new_seat, fresh=new_seat)
        if request.status == WAITING_STATUS and (new_seat or group_changed):
            notices = Notices()
            facts = reenrollment_progress.Facts(db, [request])
            owed = facts.situation(request)
            paid = owed is not None and owed.complete and facts.review(request, owed) is None
            notices.saved(request, reenrollment_progress.last_payment_day(request), paid,
                          facts.term_over(request, bolivia_today()))
            notices.send(db)
    return request


def cancel(db: Session, account: StudentAccount) -> ReenrollmentRequest:
    """The student gives up a choice before paying it, while the window is open, releasing its place. Once paid (every
    sent request is) only Registro can undo it."""
    window = current_window(db)
    request = _request_for(db, account.student_id, window) if window else None
    if request is not None:
        reenrollment_progress.lock_request(db, request.id)
    if (request is None or request.status not in CANCELLABLE_STATUSES or not window_payload(window)["is_open"]):
        raise HTTPException(
            status_code=409,
            detail=CANCEL_REFUSED,
        )
    if request.status != WAITING_STATUS:
        raise HTTPException(status_code=409, detail=PAID_NO_CHANGES)
    facts = reenrollment_progress.Facts(db, [request])
    if facts.money(request):
        raise HTTPException(status_code=409, detail=PAID_NO_CHANGES if facts.frozen(request) else PAID_NO_CANCEL)
    request.status = "anulada"
    request.term_started_on = request.term_ends_on = request.term_paused = request.released_at = None
    request.observation_reason = None
    request.observation_message = None
    request.handled_by = None
    request.handled_at = None
    db.flush()
    reenrollment_progress.close_review_tickets(db, request, datetime.utcnow())
    reenrollment_tickets.record_event(db, request, "cancelled", actor_name=account.student.full_name)
    return request


# ── Staff inbox ──────────────────────────────────────────────────────────────

def filtered_requests(db: Session, *, window_id: Optional[int], status: Optional[str], semester: Optional[int],
                      group_id: Optional[int], foreign: Optional[bool], search: Optional[str],
                      assignee: Union[int, Literal["none"], None] = None):
    """The window and the inbox query with the staff filters applied (unordered, unpaginated)."""
    window = get_window(db, window_id) if window_id else current_window(db)
    if window is None:
        return None, None
    query = (
        db.query(ReenrollmentRequest).join(Student, Student.id == ReenrollmentRequest.student_id)
        .options(contains_eager(ReenrollmentRequest.student), joinedload(ReenrollmentRequest.main_group),
                 joinedload(ReenrollmentRequest.items), joinedload(ReenrollmentRequest.assignee))
        .filter(ReenrollmentRequest.window_id == window.id, ReenrollmentRequest.status != WAITING_STATUS)
    )
    if status:
        query = query.filter(ReenrollmentRequest.status == status)
    if semester:
        query = query.filter(ReenrollmentRequest.target_semester == semester)
    if group_id:
        in_items = db.query(ReenrollmentRequestItem.request_id).filter(ReenrollmentRequestItem.group_id == group_id)
        query = query.filter(or_(ReenrollmentRequest.main_group_id == group_id, ReenrollmentRequest.id.in_(in_items)))
    if foreign is not None:
        query = query.filter(Student.is_foreign.is_(foreign))
    if assignee == "none":
        query = query.filter(ReenrollmentRequest.assigned_to_id.is_(None))
    elif assignee is not None:
        query = query.filter(ReenrollmentRequest.assigned_to_id == assignee)
    if search:
        like = f"%{search.strip()}%"
        query = query.filter(or_(Student.document_number.ilike(like), Student.first_names.ilike(like),
                                 Student.last_names.ilike(like)))
    return window, query


def semester_plan_of(request: ReenrollmentRequest) -> dict[str, Any]:
    """The semester plan stored with the request (none for requests sent before plans were stored)."""
    return ((request.snapshot or {}).get("plans") or {}).get("semester") or {}


# Columns the staff inbox can be sorted by (the order of a request is stable: ties fall back to oldest first).
INBOX_SORTS = ("submitted", "semester", "student", "payment")
PAYMENT_RANK = {"al_dia": 0, "no_al_dia": 1, "sin_configurar": 2}


def _sorted_page(db: Session, window: ReenrollmentWindow, query, sort: Optional[str], descending: bool,
                 page: int, page_size: int) -> tuple[int, list[ReenrollmentRequest]]:
    """Total and one page of the filtered requests in the order asked for; no ``sort`` keeps oldest first."""
    tiebreak = (ReenrollmentRequest.submitted_at, ReenrollmentRequest.id)
    if sort == "payment":
        # The payment status is computed from the last import, not stored: rank every filtered request, then page.
        rows = query.order_by(*tiebreak).all()
        payments = reenrollment_payments.status_for_students(db, window, [r.student for r in rows])
        rows.sort(key=lambda r: PAYMENT_RANK[payments[r.student_id]["status"]], reverse=descending)
        # ``reverse`` keeps the oldest-first tie order only if the sort is stable: it is (Python guarantees it).
        start = (page - 1) * page_size
        return len(rows), rows[start:start + page_size]
    columns = {
        "submitted": [ReenrollmentRequest.submitted_at],
        "semester": [ReenrollmentRequest.target_semester],
        "student": [func.lower(Student.last_names), func.lower(Student.first_names)],
    }.get(sort or "")
    ordering = [column.desc() if descending else column.asc() for column in columns or []]
    total = query.count()
    rows = query.order_by(*ordering, *tiebreak).offset((page - 1) * page_size).limit(page_size).all()
    return total, rows


def inbox(db: Session, *, window_id: Optional[int], status: Optional[str], semester: Optional[int],
          group_id: Optional[int], foreign: Optional[bool], search: Optional[str], page: int, page_size: int,
          assignee: Union[int, Literal["none"], None] = None, sort: Optional[str] = None, descending: bool = False):
    window, query = filtered_requests(db, window_id=window_id, status=status, semester=semester, group_id=group_id,
                                      foreign=foreign, search=search, assignee=assignee)
    if window is None:
        return {"window": None, "items": [], "total": 0, "page": page, "page_size": page_size}
    total, rows = _sorted_page(db, window, query, sort, descending, page, page_size)
    migration = migration_documents.statuses(db, [r.student for r in rows], bolivia_today())
    payments = reenrollment_payments.status_for_students(db, window, [r.student for r in rows])
    items = [
        {
            "id": r.id, "student_id": r.student_id, "document_number": r.student.document_number,
            "full_name": r.student.full_name, "is_foreign": r.student.is_foreign,
            "migration_regularizado": migration[r.student_id]["regularizado"] if r.student.is_foreign else None,
            "target_semester": r.target_semester, "main_group_code": r.main_group.code,
            "main_group_shift": r.main_group.shift, "status": r.status,
            "recursado_count": sum(1 for i in r.items if i.kind == "recursado"),
            "unscheduled_count": sum(1 for i in r.items if i.group_id is None),
            "pending_count": sum(1 for i in r.items if i.kind == "pendiente"),
            "scholarship_label": (r.snapshot.get("scholarship") or {}).get("label"),
            "review_required": semester_plan_of(r).get("review_required", False),
            "review_reason": semester_plan_of(r).get("review_reason"),
            "submitted_at": r.submitted_at, "released_at": r.released_at, "payment": payments[r.student_id],
            "assignee": reenrollment_tickets.assignee_payload(r),
        }
        for r in rows
    ]
    return {"window": window_payload(window), "items": items, "total": total, "page": page, "page_size": page_size}


def export_requests(db: Session, *, window_id: Optional[int], status: Optional[str], semester: Optional[int],
                    group_id: Optional[int], foreign: Optional[bool], search: Optional[str],
                    assignee: Union[int, Literal["none"], None] = None):
    """Window, every request matching the inbox filters (oldest first, no pages) and their payment statuses."""
    window, query = filtered_requests(db, window_id=window_id, status=status, semester=semester, group_id=group_id,
                                      foreign=foreign, search=search, assignee=assignee)
    if window is None:
        return None, [], {}
    rows = query.order_by(ReenrollmentRequest.submitted_at, ReenrollmentRequest.id).all()
    return window, rows, reenrollment_payments.status_for_students(db, window, [r.student for r in rows])


def own_request(db: Session, account: StudentAccount) -> ReenrollmentRequest:
    """The student's request of the current window, or 404."""
    window = current_window(db)
    request = _request_for(db, account.student_id, window) if window else None
    if request is None:
        raise HTTPException(status_code=404, detail=NO_REQUEST_YET)
    return request


def own_completed_request(db: Session, account: StudentAccount) -> ReenrollmentRequest:
    """The student's request of the current window once Registro completed it (the receipt needs it), else 409."""
    request = own_request(db, account)
    if request.status != "realizada":
        raise HTTPException(status_code=409, detail=RECEIPT_NOT_READY)
    return request


def get_request(db: Session, request_id: int) -> ReenrollmentRequest:
    request = db.get(ReenrollmentRequest, request_id)
    if request is None:
        raise HTTPException(status_code=404, detail="Solicitud de rematrícula no encontrada")
    return request


def _ensure_paid(db: Session, request: ReenrollmentRequest) -> None:
    """Completing needs the window's payment period, an imported report and the student al día in it."""
    payment = reenrollment_payments.status_for_students(db, request.window, [request.student])[request.student_id]
    if payment["status"] == "sin_configurar":
        raise HTTPException(status_code=409, detail=payment["reasons"][0])
    if payment["status"] != "al_dia":
        raise HTTPException(status_code=409, detail=f"No se puede completar: {'; '.join(payment['reasons'])}")


def _ensure_prerequisites(db: Session, request: ReenrollmentRequest) -> None:
    """No subject of the request (items and the regular ones sent) may have a missing prerequisite today."""
    blocked = {b["code"]: b["missing"] for b in eligibility.evaluate(db, request.student, request.window)["blocked"]}
    codes = [item.subject_code for item in request.items]
    codes += [subject["code"] for subject in (request.snapshot or {}).get("regular", []) if subject.get("code")]
    for code in codes:
        if code in blocked:
            raise HTTPException(status_code=409, detail=curriculum_prerequisites.missing_message(code, blocked[code]))


def _ensure_scheduled(request: ReenrollmentRequest) -> None:
    """Completing needs a group in every recursado and pendiente subject."""
    missing = [f"{item.subject_code} {item.subject_name}" for item in request.items if item.group_id is None]
    if missing:
        raise HTTPException(status_code=409, detail=f"Asigna grupo a: {', '.join(missing)}")


def cancelled_detail(request: ReenrollmentRequest, cancelled: str) -> str:
    """Why an annulled request is not Registro's to work on: released, annulled by Registro, else ``cancelled``."""
    if request.released_at:
        return SEAT_RELEASED_BY_REGISTRO if request.handled_by else SEAT_RELEASED_REQUEST
    return ANNULLED_BY_REGISTRO if request.annulled_at and cancelled == CANCELLED_BY_STUDENT else cancelled


def _lock_sent(db: Session, request: ReenrollmentRequest, cancelled: str) -> None:
    """Lock a request before Registro changes it; a cancelled, released or unpaid one is not Registro's to change."""
    reenrollment_progress.lock_request(db, request.id)
    if request.status == "anulada":
        raise HTTPException(status_code=409, detail=cancelled_detail(request, cancelled))
    if request.status == WAITING_STATUS:
        raise HTTPException(status_code=409, detail=AWAITING_PAYMENT)


def open_financial_ticket(db: Session, request_id: int) -> Optional[dict[str, Any]]:
    """The oldest open financial ticket of the request: what Registro has to solve before completing it."""
    found = (
        db.query(FinancialTicket.id, FinancialTicket.kind)
        .filter(FinancialTicket.reenrollment_request_id == request_id, FinancialTicket.status == "abierto",
                FinancialTicket.kind != CHANGE_ADJUSTMENT)
        .order_by(FinancialTicket.id).first()
    )
    return None if found is None else {"id": found.id, "kind": found.kind}


def _ensure_completable(db: Session, request: ReenrollmentRequest) -> None:
    """An approved document (for everyone), no open financial ticket, the payment, prerequisites and groups."""
    if request.student.is_foreign:
        documents = migration_documents.status(db, request.student, bolivia_today())
        if not documents["regularizado"]:
            raise HTTPException(status_code=409, detail=migration_documents.blocked_detail(documents))
    elif student_documents.status(db, request.student, bolivia_today()).status != student_documents.APROBADO:
        raise HTTPException(status_code=409, detail=CEDULA_PENDING)
    if reenrollment_progress.has_open_ticket(db, request.id):
        raise HTTPException(status_code=409, detail=OPEN_FINANCIAL_TICKET)
    _ensure_paid(db, request)
    _ensure_prerequisites(db, request)
    _ensure_scheduled(request)


def _ask_waiting_for_change(db: Session, request: ReenrollmentRequest, actor: User,
                            message: Optional[str]) -> ReenrollmentRequest:
    """«Cambio de materias» on a choice still waiting: it stays waiting and the student can change it, even paid."""
    request.observation_reason, request.observation_message = SUBJECT_CHANGE_REASON, message
    request.handled_by, request.handled_at = actor.id, datetime.utcnow()
    db.flush()
    _tell_observed(db, request, actor, SUBJECT_CHANGE_REASON, message)
    reenrollment_tickets.set_assignee(db, request, actor, actor.id)
    return request


def _tell_observed(db: Session, request: ReenrollmentRequest, actor: User, reason: Optional[str],
                   message: Optional[str]) -> None:
    reenrollment_tickets.record_event(db, request, "observed", actor=actor, message=message,
                                      details={"reason": reason, "label": OBSERVATION_LABELS.get(reason or "")})
    push_notifications.notify_student(
        db, request.student_id, title=notification_copy.REENROLLMENT_OBSERVED_TITLE,
        message=notification_copy.REENROLLMENT_OBSERVED.format(
            term_code=request.window.term_code, reason=message or OBSERVATION_LABELS.get(reason or "", "")),
        notification_type="reenrollment_observed", url=notification_copy.STUDENT_REENROLLMENT_URL)


def ensure_no_open_change(db: Session, request: ReenrollmentRequest) -> None:
    """A request with a change to resolve, or whose amount Finance has not decided, keeps its status
    (enrollment-changes C2, C16); the caller locked it."""
    if request.status == "realizada" and db.query(ReenrollmentChange.id).filter(
            ReenrollmentChange.request_id == request.id, ReenrollmentChange.status == CHANGE_PENDING).first():
        raise HTTPException(status_code=409, detail=RESOLVE_CHANGE_FIRST)
    if reenrollment_change_history.has_open_adjustment(db, request.id):
        raise HTTPException(status_code=409, detail=CLOSE_ADJUSTMENT_FIRST)


def handle(db: Session, request: ReenrollmentRequest, actor: User, status: str,
           reason: Optional[str] = None, message: Optional[str] = None) -> ReenrollmentRequest:
    if reason == SUBJECT_CHANGE_REASON:
        reenrollment_progress.lock_request(db, request.id)
        if request.status != "anulada" and not window_payload(request.window)["is_open"]:
            raise HTTPException(status_code=409, detail=CHANGE_WINDOW_CLOSED)
        if request.status == WAITING_STATUS:
            return _ask_waiting_for_change(db, request, actor, message)
    _lock_sent(db, request, CANCELLED_BY_STUDENT)
    ensure_no_open_change(db, request)
    if status != "pendiente" and request.status == status:
        raise HTTPException(status_code=409, detail="La solicitud ya está en ese estado")
    if status == "realizada":
        _ensure_completable(db, request)
    request.status = status
    request.observation_reason = reason
    request.observation_message = message
    request.handled_by = actor.id
    request.handled_at = datetime.utcnow()
    db.flush()
    term_code = request.window.term_code
    if status == "realizada":
        reenrollment_tickets.record_event(db, request, "completed", actor=actor)
        push_notifications.notify_student(
            db, request.student_id, title=notification_copy.REENROLLMENT_COMPLETED_TITLE,
            message=notification_copy.REENROLLMENT_COMPLETED.format(term_code=term_code),
            notification_type="reenrollment_completed", url=notification_copy.STUDENT_REENROLLMENT_URL)
    elif status == "observada":
        _tell_observed(db, request, actor, reason, message)
    else:
        reenrollment_tickets.record_event(db, request, "reopened", actor=actor)
    reenrollment_tickets.set_assignee(db, request, actor, actor.id)
    return request


# ── Registro assigns the group of each recursado and pendiente subject ───────

def _find_item(request: ReenrollmentRequest, item_id: int) -> ReenrollmentRequestItem:
    item = next((i for i in request.items if i.id == item_id), None)
    if item is None:
        raise HTTPException(status_code=404, detail="Materia de la solicitud no encontrada")
    return item


def _clash_with(db: Session, request: ReenrollmentRequest, item: ReenrollmentRequestItem, group_id: int):
    """The first schedule clash if ``item`` took ``group_id``: main group, regular subjects and other assigned items."""
    regular = {s["code"] for s in (request.snapshot or {}).get("regular", []) if s.get("code")}
    wanted: dict[int, set[str]] = {request.main_group_id: set(regular)}
    for other in request.items:
        other_group = group_id if other.id == item.id else other.group_id
        if other_group is not None:
            wanted.setdefault(other_group, set()).add(other.subject_code)
    blocks = group_blocks(db, request.window.term_code, wanted)
    return first_clash([b for group_blocks_ in blocks.values() for b in group_blocks_])


def item_candidates(db: Session, request: ReenrollmentRequest, item_id: int) -> list[dict[str, Any]]:
    """Ready groups of the item's semester in the window term, with places, the item's blocks and any clash."""
    item = _find_item(request, item_id)
    ready = ready_group_ids(db, request.window.term_code)
    groups = (
        db.query(AcademicGroup)
        .filter(AcademicGroup.academic_period == request.window.term_code, AcademicGroup.semester == item.semester,
                AcademicGroup.active.is_(True), AcademicGroup.id.in_(sorted(ready) or [0]))
        .order_by(AcademicGroup.code, AcademicGroup.id).all()
    )
    taken = _taken(db, [g.id for g in groups], request.id)
    blocks = group_blocks(db, request.window.term_code, {g.id: {item.subject_code} for g in groups}) if groups else {}
    result = []
    for group in groups:
        clash = _clash_with(db, request, item, group.id)
        result.append({
            **_group_payload(group, taken.get(group.id, 0)),
            "blocks": [_block_payload(b) for b in blocks.get(group.id, [])],
            "clash": clash_message(clash) if clash else None, "selected": item.group_id == group.id,
        })
    return result


def assign_item_group(db: Session, request: ReenrollmentRequest, item_id: int, group_id: Optional[int],
                      actor: User) -> ReenrollmentRequestItem:
    """Registro gives a recursado or pendiente subject its group (``None`` removes it)."""
    _lock_sent(db, request, CANCELLED_BY_STUDENT)
    if request.status == "realizada":
        raise HTTPException(status_code=409, detail="La solicitud ya fue realizada")
    item = _find_item(request, item_id)
    label = f"{item.subject_code} {item.subject_name}"
    if group_id is None:
        if item.group is not None:
            previous = item.group
            item.group_id = None
            db.flush()
            db.refresh(item)
            reenrollment_tickets.record_event(
                db, request, "scheduled", actor=actor, message=f"Quitó el grupo {previous.code} de {label}",
                details={"subject_code": item.subject_code, "group_id": None, "previous_group_id": previous.id})
        return item
    if item.group_id == group_id:
        return item
    blocked = {b["code"]: b["missing"] for b in eligibility.evaluate(db, request.student, request.window)["blocked"]}
    if item.subject_code in blocked:
        raise HTTPException(
            status_code=422, detail=curriculum_prerequisites.missing_message(item.subject_code, blocked[item.subject_code]))
    groups = _lock_groups(db, {group_id})
    group = groups.get(group_id)
    if (group is None or not group.active or group.academic_period != request.window.term_code
            or group.semester != item.semester):
        raise HTTPException(status_code=422, detail=f"El grupo de {item.subject_code} debe ser del semestre {item.semester}")
    if group.id not in ready_group_ids(db, request.window.term_code):
        raise HTTPException(status_code=422, detail=GROUP_NOT_READY.format(code=group.code))
    clash = _clash_with(db, request, item, group.id)
    if clash is not None:
        raise HTTPException(status_code=422, detail=clash_message(clash))
    _ensure_places(db, groups, {group.id}, request.id)
    previous_id = item.group_id
    item.group_id = group.id
    db.flush()
    db.refresh(item)
    reenrollment_tickets.record_event(
        db, request, "scheduled", actor=actor, message=f"{label}: grupo {group.code} ({group.shift})",
        details={"subject_code": item.subject_code, "group_id": group.id, "group_code": group.code,
                 "previous_group_id": previous_id})
    return item


# ── Registro changes the main group (qa-feedback-dec14 S8) ───────────────────

def change_main_group(db: Session, request: ReenrollmentRequest, actor: User, group_id: int,
                      reason: Optional[str]) -> tuple[ReenrollmentRequest, list[dict[str, str]]]:
    """Move a pendiente or observada request to another ready group of its semester with free places; a completed one
    changes group through a change (enrollment-changes C12).

    The reason is mandatory and goes to the history and the student's notice. The assigned subjects that clash with
    the new main group go back to «Por asignar»; they are returned (code and name) so Registro can schedule them again.
    The receipt and the schedule read ``main_group_id``, so they follow.
    """
    _lock_sent(db, request, REQUEST_CANCELLED)
    if request.status == "realizada":
        raise HTTPException(status_code=409, detail=USE_A_CHANGE)
    text = (reason or "").strip()
    if not text:
        raise HTTPException(status_code=422, detail=REASON_REQUIRED)
    if not reenrollment_tickets.CHANGE_REASON_MIN <= len(text) <= reenrollment_tickets.CHANGE_REASON_MAX:
        raise HTTPException(status_code=422, detail=CHANGE_REASON_LENGTH)
    term_code = request.window.term_code
    groups = _lock_groups(db, {group_id})
    group = groups.get(group_id)
    if group is None:
        raise HTTPException(status_code=404, detail=GROUP_NOT_FOUND)
    if group.id == request.main_group_id:
        raise HTTPException(status_code=422, detail=GROUP_UNCHANGED)
    if group.academic_period != term_code or group.semester != request.target_semester:
        raise HTTPException(status_code=422, detail=GROUP_WRONG_SEMESTER)
    if not group.active or group.id not in ready_group_ids(db, term_code):
        raise HTTPException(status_code=422, detail=GROUP_NOT_ENABLED)
    regular = {s["code"] for s in (request.snapshot or {}).get("regular", []) if s.get("code")}
    main_blocks = [b for blocks in group_blocks(db, term_code, {group.id: regular}).values() for b in blocks]
    clash = first_clash(main_blocks)
    if clash is not None:
        raise HTTPException(status_code=422, detail=clash_message(clash))
    _ensure_places(db, groups, {group.id}, request.id)

    # Same rule as when the student sends the request: an item whose group clashes with the new main group (or
    # with the items before it) goes back to Registro.
    taken = list(main_blocks)
    unassigned: list[dict[str, str]] = []
    for item in sorted(request.items, key=lambda i: i.id):
        if item.group_id is None:
            continue
        blocks = [b for bs in group_blocks(db, term_code, {item.group_id: {item.subject_code}}).values() for b in bs]
        if first_clash(taken + blocks) is not None:
            item.group_id = None
            unassigned.append({"subject_code": item.subject_code, "subject_name": item.subject_name})
        else:
            taken += blocks
    previous = request.main_group
    request.main_group_id = group.id
    db.flush()
    db.refresh(request)
    reenrollment_tickets.record_event(
        db, request, reenrollment_tickets.MAIN_GROUP_EVENT_KIND, actor=actor,
        message=f"Cambió el grupo principal de {previous.code} a {group.code}: {text}",
        details={"type": reenrollment_tickets.MAIN_GROUP_CHANGED, "from_group_id": previous.id,
                 "from_code": previous.code, "to_group_id": group.id, "to_code": group.code, "reason": text,
                 "unassigned_items": unassigned})
    push_notifications.notify_student(
        db, request.student_id, title=notification_copy.GROUP_CHANGED_TITLE,
        message=notification_copy.GROUP_CHANGED.format(
            from_code=previous.code, to_code=group.code, term_code=term_code, reason=text),
        notification_type="reenrollment_group_changed", url=notification_copy.STUDENT_REENROLLMENT_URL)
    return request, unassigned
