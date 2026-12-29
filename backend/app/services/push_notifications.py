"""Stored notifications and Web Push subscriptions (push-notifications S1-S7).

Every notice is stored first, in the transaction of the event that causes it (the ``notify_*`` functions flush but never
commit). When push is configured, one outbox row per subscription of the recipient is staged in that same
transaction; the worker (``push_delivery``) sends them later, outside the request.
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Iterable, Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import settings
from app.models.notification import Notification
from app.models.push_notifications import PushOutbox, PushSubscription, StudentNotification
from app.models.student_portal import StudentAccount
from app.models.user import User

logger = logging.getLogger(__name__)

TEACHER, STUDENT = "teacher", "student"


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def push_enabled() -> bool:
    """Push needs the whole VAPID trio; anything missing leaves notices stored but never sent."""
    subject = (settings.VAPID_SUBJECT or "").strip()
    return bool(
        settings.VAPID_PUBLIC_KEY and settings.VAPID_PRIVATE_KEY
        and subject.startswith(("mailto:", "https://"))
    )


def public_key() -> Optional[str]:
    return settings.VAPID_PUBLIC_KEY if push_enabled() else None


# ── Staging a notification and its outbox rows ───────────────────────────────

def _queue(db: Session, audience: str, notifications: Iterable[Notification | StudentNotification]) -> None:
    """Stage one outbox row per subscription of each recipient; the caller commits them with the notification."""
    rows = list(notifications)
    if not rows or not push_enabled():
        return
    if audience == TEACHER:
        owner_column, owner_of = PushSubscription.user_id, lambda n: n.user_id
    else:
        owner_column, owner_of = PushSubscription.student_account_id, lambda n: n.student_account_id
    owners = {owner_of(n) for n in rows}
    by_owner: dict[int, list[int]] = {}
    for subscription_id, owner_id in db.query(PushSubscription.id, owner_column).filter(
        PushSubscription.audience == audience, owner_column.in_(owners)
    ):
        by_owner.setdefault(owner_id, []).append(subscription_id)
    now = utcnow()
    for notification in rows:
        for subscription_id in by_owner.get(owner_of(notification), []):
            db.add(PushOutbox(
                subscription_id=subscription_id, status="pending", attempts=0, next_attempt_at=now, created_at=now,
                notification_id=notification.id if audience == TEACHER else None,
                student_notification_id=notification.id if audience == STUDENT else None,
            ))
    db.flush()


def notify_teacher_user(
    db: Session, user: User, *, title: str, message: str, notification_type: str, url: Optional[str],
    reference_month: Optional[int] = None, reference_year: Optional[int] = None,
) -> Notification:
    notification = Notification(
        user_id=user.id, title=title, message=message, notification_type=notification_type, url=url,
        is_read=False, reference_month=reference_month, reference_year=reference_year,
    )
    db.add(notification)
    db.flush()
    _queue(db, TEACHER, [notification])
    return notification


def notify_teacher(
    db: Session, teacher_ci: str, *, title: str, message: str, notification_type: str, url: Optional[str],
    reference_month: Optional[int] = None, reference_year: Optional[int] = None,
) -> Optional[Notification]:
    """Notify the active docente user of a teacher; nobody to notify (no active account) stores nothing."""
    user = (
        db.query(User)
        .filter(User.role == "docente", User.is_active == True, User.teacher_ci == teacher_ci)  # noqa: E712
        .order_by(User.id).first()
    )
    if user is None:
        return None
    return notify_teacher_user(
        db, user, title=title, message=message, notification_type=notification_type, url=url,
        reference_month=reference_month, reference_year=reference_year,
    )


def notify_accounts(
    db: Session, accounts: Iterable[StudentAccount], *, title: str, message: str, notification_type: str,
    url: Optional[str],
) -> list[StudentNotification]:
    """The same notice for every given student account (one stored row each)."""
    rows = [
        StudentNotification(
            student_account_id=account.id, title=title, message=message, notification_type=notification_type,
            url=url, is_read=False,
        )
        for account in accounts
    ]
    if not rows:
        return rows
    db.add_all(rows)
    db.flush()
    _queue(db, STUDENT, rows)
    return rows


def notify_student(
    db: Session, student_id: int, *, title: str, message: str, notification_type: str, url: Optional[str],
) -> Optional[StudentNotification]:
    """Notify the active account of a student; a student without one stores nothing."""
    account = db.query(StudentAccount).filter_by(student_id=student_id, is_active=True).first()
    if account is None:
        return None
    [notification] = notify_accounts(
        db, [account], title=title, message=message, notification_type=notification_type, url=url)
    return notification


def discard_unread_of_student(db: Session, account_id: int, url: str) -> None:
    """Remove the unread notices of an account that open ``url``, with their pending pushes: a newer one replaces them."""
    ids = [row.id for row in db.query(StudentNotification.id).filter_by(
        student_account_id=account_id, url=url, is_read=False)]
    if ids:
        db.query(PushOutbox).filter(PushOutbox.student_notification_id.in_(ids)).delete(synchronize_session=False)
        db.query(StudentNotification).filter(StudentNotification.id.in_(ids)).delete(synchronize_session="fetch")


def mark_student_url_read(db: Session, account_id: int, url: str) -> None:
    db.query(StudentNotification).filter_by(student_account_id=account_id, url=url, is_read=False).update(
        {"is_read": True}, synchronize_session="fetch")


# ── Subscriptions ────────────────────────────────────────────────────────────

def _owner_filter(audience: str, owner_id: int):
    column = PushSubscription.user_id if audience == TEACHER else PushSubscription.student_account_id
    return (PushSubscription.audience == audience, column == owner_id)


def drop_outbox(db: Session, subscription_ids: Iterable[int]) -> None:
    ids = list(subscription_ids)
    if ids:
        db.query(PushOutbox).filter(PushOutbox.subscription_id.in_(ids)).delete(synchronize_session=False)


def delete_endpoint(db: Session, endpoint: str) -> int:
    """Delete every subscription (of any audience) of an endpoint the push service reported gone, with its queue."""
    rows = db.query(PushSubscription).filter(PushSubscription.endpoint == endpoint).all()
    for row in rows:
        delete_subscription_row(db, row)
    db.flush()
    return len(rows)


def delete_subscription_row(db: Session, subscription: PushSubscription) -> None:
    """Remove a subscription and its queue (the database cascade is not relied on)."""
    drop_outbox(db, [subscription.id])
    db.delete(subscription)


def upsert_subscription(
    db: Session, *, audience: str, owner_id: int, endpoint: str, p256dh: str, auth: str, language: str = "es",
) -> PushSubscription:
    """Create the subscription of this audience and endpoint, or update its keys (and owner on a shared device).

    A subscription that changes hands loses its pending pushes: they were written for the previous owner.
    """
    owner = {"user_id": owner_id} if audience == TEACHER else {"student_account_id": owner_id}
    existing = db.query(PushSubscription).filter_by(audience=audience, endpoint=endpoint).first()
    if existing is None:
        try:
            with db.begin_nested():
                existing = PushSubscription(
                    audience=audience, endpoint=endpoint, p256dh=p256dh, auth=auth, language=language, **owner)
                db.add(existing)
                db.flush()
            return existing
        except IntegrityError:  # the same browser subscribed twice at once
            existing = db.query(PushSubscription).filter_by(audience=audience, endpoint=endpoint).one()
    if (existing.user_id, existing.student_account_id) != (owner.get("user_id"), owner.get("student_account_id")):
        drop_outbox(db, [existing.id])
        existing.user_id, existing.student_account_id = owner.get("user_id"), owner.get("student_account_id")
    existing.p256dh, existing.auth, existing.language = p256dh, auth, language
    existing.updated_at = utcnow()
    db.flush()
    return existing


def remove_subscription(db: Session, *, audience: str, owner_id: int, endpoint: str) -> bool:
    """Delete the caller's own subscription of this endpoint; anything else is left alone."""
    subscription = db.query(PushSubscription).filter(
        *_owner_filter(audience, owner_id), PushSubscription.endpoint == endpoint).first()
    if subscription is None:
        return False
    delete_subscription_row(db, subscription)
    db.flush()
    return True
