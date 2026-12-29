"""The student notices of the choose-pay-send steps (enrollment-order S16-S19), stored in batches."""
from __future__ import annotations

from datetime import date
from typing import Optional

from sqlalchemy.orm import Session

from app.models.student_portal import ReenrollmentRequest, StudentAccount
from app.services import notification_copy as copy, push_notifications

LOOKUP_CHUNK = 500


def released_template(missing: list, closed: bool) -> str:
    """The text of a released seat: with what was missing, and offering to choose again only while one still can."""
    if closed:
        return copy.SEAT_RELEASED_MISSING_CLOSED if missing else copy.SEAT_RELEASED_CLOSED
    return copy.SEAT_RELEASED_MISSING if missing else copy.SEAT_RELEASED


def registro_released_template(closed: bool, blocked: bool) -> str:
    """The text of a seat Registro released (S48); ``blocked``: the student cannot choose again."""
    if blocked:
        return copy.REGISTRO_RELEASED
    return copy.REGISTRO_RELEASED_CLOSED if closed else copy.REGISTRO_RELEASED_OPEN


def _bolivianos(amount: float) -> str:
    """As the portal writes an amount: «250 Bs», «1.320,50 Bs»."""
    text = f"{amount:,.2f}".translate(str.maketrans(",.", ".,"))
    return f"{text.removesuffix(',00')} Bs"


def with_favour(template: str, amount: float) -> str:
    """The text of a released seat, naming the money the student may still use."""
    return f"{template}\n{copy.PAID_IN_FAVOUR.format(amount=_bolivianos(amount))}" if amount else template


class Notices:
    """Notices collected during a step and stored together: one query for the accounts and one insert per distinct
    text, however many students share it."""

    def __init__(self) -> None:
        self._pending: dict[tuple[str, str, str], list[int]] = {}

    def add(self, request: ReenrollmentRequest, title: str, template: str, kind: str,
            last_day: Optional[date] = None, missing: str = "") -> None:
        message = template.format(term_code=request.window.term_code, code=request.main_group.code,
                                  ends_on=copy.day(last_day) if last_day else "", missing=missing)
        self._pending.setdefault((title, message, kind), []).append(request.student_id)

    def saved(self, request: ReenrollmentRequest, last_day: Optional[date], paid: bool, over: bool) -> None:
        """``paid``: nothing is left to pay, so only the document keeps it waiting. ``over``: the term already ran out,
        which changing the choice does not extend."""
        if over:
            template = copy.TERM_OVER
        elif paid:
            template = copy.CHOICE_SAVED_PAID
        else:
            template = copy.CHOICE_SAVED if last_day else copy.CHOICE_SAVED_PAUSED
        self.add(request, copy.CHOICE_SAVED_TITLE, template, "reenrollment_choice_saved", last_day)

    def under_review(self, request: ReenrollmentRequest) -> None:
        self.add(request, copy.PLAN_REVIEW_TITLE, copy.PLAN_REVIEW, "reenrollment_plan_review")

    def payment_review(self, request: ReenrollmentRequest) -> None:
        """Money the mapping cannot place stopped the term (S33)."""
        self.add(request, copy.PAYMENT_REVIEW_TITLE, copy.PAYMENT_REVIEW, "reenrollment_payment_review")

    def plan_ready(self, request: ReenrollmentRequest, last_day: Optional[date], over: bool) -> None:
        template = copy.TERM_OVER if over else copy.PLAN_READY if last_day else copy.PLAN_READY_PAUSED
        self.add(request, copy.PLAN_READY_TITLE, template, "reenrollment_plan_ready", last_day)

    def sent(self, request: ReenrollmentRequest) -> None:
        self.add(request, copy.REQUEST_SENT_TITLE, copy.REQUEST_SENT, "reenrollment_request_sent")

    def document_lapsed(self, request: ReenrollmentRequest, expired_on: date, in_review: bool) -> None:
        self.add(request, copy.DOCUMENT_LAPSED_TITLE,
                 copy.DOCUMENT_LAPSED_IN_REVIEW if in_review else copy.DOCUMENT_LAPSED,
                 "reenrollment_document_lapsed", expired_on)

    def released(self, request: ReenrollmentRequest, last_day: date, missing: list[str], closed: bool) -> None:
        """``closed``: the window is over, so there is no choosing again."""
        self.add(request, copy.SEAT_RELEASED_TITLE, released_template(missing, closed), "reenrollment_seat_released",
                 last_day, copy.MISSING_SEPARATOR.join(missing))

    def term_review(self, request: ReenrollmentRequest, last_day: date) -> None:
        self.add(request, copy.TERM_REVIEW_TITLE, copy.TERM_REVIEW, "reenrollment_term_review", last_day)

    def term_extended(self, request: ReenrollmentRequest, last_day: date, stopped: bool) -> None:
        """``stopped``: something else is still under review, so there is nothing to pay yet."""
        self.add(request, copy.TERM_EXTENDED_TITLE, copy.TERM_EXTENDED_PAUSED if stopped else copy.TERM_EXTENDED,
                 "reenrollment_term_extended", last_day)

    def released_by_registro(self, request: ReenrollmentRequest, last_day: date, closed: bool, blocked: bool,
                             favour: float) -> None:
        self.add(request, copy.SEAT_RELEASED_TITLE, with_favour(registro_released_template(closed, blocked), favour),
                 "reenrollment_seat_released", last_day)

    def annulled(self, request: ReenrollmentRequest, paid: bool) -> None:
        self.add(request, copy.REQUEST_ANNULLED_TITLE, copy.REQUEST_ANNULLED_PAID if paid else copy.REQUEST_ANNULLED,
                 "reenrollment_annulled")

    def restored(self, request: ReenrollmentRequest) -> None:
        self.add(request, copy.REQUEST_RESTORED_TITLE, copy.REQUEST_RESTORED, "reenrollment_restored")

    def ending(self, request: ReenrollmentRequest, last_day: date) -> None:
        self.add(request, copy.TERM_ENDING_TITLE, copy.TERM_ENDING, "reenrollment_term_ending", last_day)

    def send(self, db: Session) -> None:
        ids = sorted({student_id for students in self._pending.values() for student_id in students})
        accounts: dict[int, StudentAccount] = {}
        for start in range(0, len(ids), LOOKUP_CHUNK):
            for account in db.query(StudentAccount).filter(
                StudentAccount.student_id.in_(ids[start:start + LOOKUP_CHUNK]), StudentAccount.is_active.is_(True)
            ):
                accounts[account.student_id] = account
        for (title, message, kind), students in self._pending.items():
            push_notifications.notify_accounts(
                db, [accounts[s] for s in students if s in accounts], title=title, message=message,
                notification_type=kind, url=copy.STUDENT_REENROLLMENT_URL)
        self._pending.clear()
