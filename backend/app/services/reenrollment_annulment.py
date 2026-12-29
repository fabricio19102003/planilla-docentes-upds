"""Registro annuls a re-enrollment and takes the annulment back (enrollment-order S25).

Lock order: student, request, groups, tickets.
"""
from __future__ import annotations

from datetime import datetime

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models.financial_tickets import REASON_MAX, REASON_MIN
from app.models.student_portal import WAITING_STATUS, ReenrollmentRequest
from app.models.user import User
from app.services import financial_tickets, reenrollment, reenrollment_progress, reenrollment_tickets
from app.services.reenrollment_notices import Notices

ALREADY_DONE = "La rematrícula ya fue realizada: primero reábrela como pendiente"
NOT_ANNULLED = "La solicitud no está anulada"
RELEASED_UNPAID = ("No hay un pago registrado: el estudiante puede volver a elegir mientras la rematrícula esté "
                   "abierta")
PAYMENT_CLOSED = ("El plazo de pago de la ventana ya venció y esta solicitud no tiene un pago registrado: extiende la "
                  "ventana para reabrirla")
CANCELLED_WITHOUT_PAYMENT = ("La solicitud fue anulada por el estudiante. Se reabre solo con un pago que Registro haya "
                             "cerrado como utilizable en su ticket; sin pago, puede volver a elegir mientras la "
                             "rematrícula esté abierta")
NO_ROOM = "{detail}. Amplía el cupo del grupo y vuelve a reabrir la solicitud"
GROUP_DISABLED = "{detail}. Habilita el grupo {code} (cupo y horario publicado) y vuelve a reabrir la solicitud"


def _locked(db: Session, request_id: int) -> ReenrollmentRequest:
    student_id = reenrollment.get_request(db, request_id).student_id
    reenrollment_progress.lock_student(db, student_id)
    return reenrollment_progress.lock_request(db, request_id)


def _group_ids(request: ReenrollmentRequest) -> set[int]:
    return {request.main_group_id, *(item.group_id for item in request.items if item.group_id is not None)}


def annul(db: Session, request_id: int, actor: User, reason: str, now: datetime) -> ReenrollmentRequest:
    """Release the seat of a choice or a sent request, whether or not the window is open. The reason stays in the
    staff history; a paid choice leaves its money in a financial ticket. Flushes only."""
    text = reason.strip()
    if not REASON_MIN <= len(text) <= REASON_MAX:
        raise HTTPException(status_code=422, detail=financial_tickets.BAD_REASON)
    request = _locked(db, request_id)
    reenrollment.ensure_no_open_change(db, request)
    if request.status == "realizada":
        raise HTTPException(status_code=409, detail=ALREADY_DONE)
    if request.status == "anulada":
        raise HTTPException(status_code=409, detail=reenrollment.REQUEST_CANCELLED)
    paid = reenrollment_progress.Facts(db, [request]).money(request)
    reenrollment._lock_groups(db, _group_ids(request))
    request.status = "anulada"
    request.term_started_on = request.term_ends_on = request.term_paused = request.released_at = None
    request.observation_reason = request.observation_message = None
    request.annulled_at = request.handled_at = now
    request.handled_by = actor.id
    db.flush()
    reenrollment_progress.close_review_tickets(db, request, now)
    if paid:
        reenrollment_progress.open_unenrolled_ticket(db, request, now)
    reenrollment_tickets.record_event(db, request, "annulled", actor=actor, message=text)
    notices = Notices()
    notices.annulled(request, paid)
    notices.send(db)
    reenrollment_tickets.set_assignee(db, request, actor, actor.id)
    return request


def _take_seats(db: Session, request: ReenrollmentRequest) -> None:
    """The main group must still be enabled and have a place; a subject group that cannot take the student any more
    goes back to Registro («Por asignar»)."""
    group_ids = _group_ids(request)
    groups = reenrollment._lock_groups(db, group_ids)
    ready = reenrollment.ready_group_ids(db, request.window.term_code)
    main = groups[request.main_group_id]
    if not main.active or main.id not in ready:
        raise HTTPException(status_code=422, detail=GROUP_DISABLED.format(
            detail=reenrollment.GROUP_NOT_ENABLED, code=main.code))
    try:
        reenrollment._ensure_places(db, groups, {main.id}, request.id)
    except HTTPException as exc:
        raise HTTPException(status_code=exc.status_code, detail=NO_ROOM.format(detail=exc.detail)) from exc
    taken = reenrollment._taken(db, list(group_ids), request.id)
    for item in request.items:
        group = groups.get(item.group_id)
        if group is None or group.id == main.id:
            continue
        full = group.expected_size is not None and taken.get(group.id, 0) >= group.expected_size
        if full or not group.active or group.id not in ready:
            item.group_id = None


def restore(db: Session, request_id: int, actor: User, now: datetime) -> ReenrollmentRequest:
    """Reopen a request Registro annulled, one whose seat the system released with its payment usable or paid, or one
    the student cancelled whose payment Registro said is usable (S28, S35), whether the window is open or not. It waits
    for payment with a new term and reaches the inbox by itself when it may (S19); its money tickets close. An unpaid
    one only while the window still takes payments. Flushes only."""
    request = _locked(db, request_id)
    if request.status != "anulada":
        raise HTTPException(status_code=409, detail=NOT_ANNULLED)
    cancelled = request.annulled_at is None and request.released_at is None
    if cancelled and not financial_tickets.payment_is_usable(db, request.student_id, None, request_id=request.id):
        raise HTTPException(status_code=409, detail=CANCELLED_WITHOUT_PAYMENT)
    if reenrollment_progress.payment_is_not_usable(db, request):
        raise HTTPException(status_code=409, detail=financial_tickets.PAYMENT_NOT_USABLE)
    today = reenrollment.bolivia_today()
    paid = reenrollment_progress.Facts(db, [request]).money(request)
    # A seat the system released clean is chosen again by the student; one Registro released, it may take back (S48).
    if not paid and request.released_at is not None and request.handled_by is None:
        raise HTTPException(status_code=409, detail=RELEASED_UNPAID)
    if not paid and today > reenrollment_progress.deadline_of(request.window):
        raise HTTPException(status_code=409, detail=PAYMENT_CLOSED)
    _take_seats(db, request)
    request.status = WAITING_STATUS
    request.annulled_at = request.released_at = request.handled_at = request.handled_by = None
    # A payment already made counts whenever it came; an unpaid choice keeps the window's payment deadline.
    reenrollment_progress.start_term(request, today, restarted=paid)
    db.flush()
    financial_tickets.close_money_tickets(
        db, request.student_id, None, now, request_id=request.id, kinds=reenrollment_progress.MONEY_KINDS)
    reenrollment_tickets.record_event(db, request, "reopened", actor=actor)
    notices = Notices()
    notices.restored(request)
    notices.send(db)
    reenrollment_progress.advance(db, request, now, today=today)
    reenrollment_tickets.set_assignee(db, request, actor, actor.id)
    return request
