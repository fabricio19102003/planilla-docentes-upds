"""The push outbox sender (push-notifications S7): best effort on top of the stored notifications.

``process_outbox`` runs in the worker process. A row is claimed (attempt counted and pushed back by the backoff) and
committed before the network call, so a crash never sends a row twice in the same instant; a success marks it ``sent``
and it is never selected again. 404/410 mean the endpoint is gone: the subscription and its queue are deleted. Any
other failure retries with exponential backoff and ends ``failed`` after ``MAX_ATTEMPTS``; the stored notification is
never touched.
"""
from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Optional

from pywebpush import WebPushException, webpush
from sqlalchemy.orm import Session

from app.config import settings
from app.models.notification import Notification
from app.models.push_notifications import PushOutbox, PushSubscription, StudentNotification
from app.services import push_notifications
from app.services.push_notifications import STUDENT, TEACHER

logger = logging.getLogger(__name__)

MAX_ATTEMPTS = 6
BACKOFF_SECONDS = 60
BACKOFF_CAP_SECONDS = 3600
TTL_SECONDS = 86400  # a push older than this is stale news: the row expires instead of being sent
BATCH = 50
SEND_TIMEOUT_SECONDS = 10
TITLE_LIMIT = 150
BODY_LIMIT = 500
GONE = (404, 410)


@dataclass
class OutboxResult:
    sent: int = 0
    retried: int = 0
    failed: int = 0
    removed: int = 0  # subscriptions deleted because the push service reported them gone
    expired: int = 0


def backoff(attempts: int) -> timedelta:
    """Delay before the next try after ``attempts`` failed ones: 1, 2, 4, ... minutes, at most an hour."""
    return timedelta(seconds=min(BACKOFF_CAP_SECONDS, BACKOFF_SECONDS * 2 ** (attempts - 1)))


def _clip(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[:limit - 1] + "…"


def build_payload(row: PushOutbox, subscription: PushSubscription,
                  notification: Notification | StudentNotification) -> str:
    """The JSON the service worker shows; only the recipient's own data, well under the 3 KB push limit."""
    audience = subscription.audience
    title, body = notification.title, notification.message
    if audience == STUDENT:
        from app.services import student_i18n  # imported late: it pulls in most of the student services
        title = student_i18n.translate(title, subscription.language)
        body = student_i18n.translate(body, subscription.language)
    return json.dumps({
        "title": _clip(title, TITLE_LIMIT), "body": _clip(body, BODY_LIMIT), "url": notification.url,
        "tag": f"sipad-{audience}-{notification.id}", "notification_id": notification.id, "audience": audience,
    }, ensure_ascii=False)


def _status_of(error: Exception) -> Optional[int]:
    response = getattr(error, "response", None)
    return getattr(response, "status_code", None)


def _describe(error: Exception) -> str:
    status = _status_of(error)
    return (f"HTTP {status}: {error}" if status else f"{type(error).__name__}: {error}")[:300]


def _send(subscription: PushSubscription, payload: str) -> Any:
    return webpush(
        subscription_info={"endpoint": subscription.endpoint,
                           "keys": {"p256dh": subscription.p256dh, "auth": subscription.auth}},
        data=payload,
        vapid_private_key=settings.VAPID_PRIVATE_KEY,
        vapid_claims={"sub": settings.VAPID_SUBJECT},
        ttl=TTL_SECONDS,
        timeout=SEND_TIMEOUT_SECONDS,
    )


def _due(db: Session, now: datetime, limit: int) -> list[int]:
    return [
        row_id for (row_id,) in db.query(PushOutbox.id)
        .filter(PushOutbox.status == "pending", PushOutbox.next_attempt_at <= now)
        .order_by(PushOutbox.next_attempt_at, PushOutbox.id).limit(limit)
    ]


def process_outbox(db: Session, *, now: Optional[datetime] = None, limit: int = BATCH) -> OutboxResult:
    """Send the due rows once each. Without the VAPID settings nothing is touched (the queue waits)."""
    result = OutboxResult()
    if not push_notifications.push_enabled():
        return result
    now = now or push_notifications.utcnow()
    for row_id in _due(db, now, limit):
        row = db.get(PushOutbox, row_id)
        if row is None or row.status != "pending":  # dropped meanwhile, e.g. with its gone subscription
            continue
        subscription = db.get(PushSubscription, row.subscription_id)
        notification = (
            db.get(Notification, row.notification_id) if row.notification_id is not None
            else db.get(StudentNotification, row.student_notification_id)
        )
        if subscription is None or notification is None:
            db.delete(row)
            db.commit()
            continue
        if row.created_at <= now - timedelta(seconds=TTL_SECONDS):
            row.status = "expired"
            result.expired += 1
            db.commit()
            continue
        payload = build_payload(row, subscription, notification)
        # Claim before the network call: the attempt is counted and the next one pushed back.
        row.attempts += 1
        row.next_attempt_at = now + backoff(row.attempts)
        db.commit()
        try:
            _send(subscription, payload)
        except Exception as error:  # the push service or the network failed; never lose the stored notice
            status = _status_of(error)
            if isinstance(error, WebPushException) and status in GONE:
                result.removed += push_notifications.delete_endpoint(db, subscription.endpoint)
                db.commit()
                logger.info("Push subscription %s is gone (HTTP %s); deleted", subscription.id, status)
                continue
            row.last_error = _describe(error)
            if row.attempts >= MAX_ATTEMPTS:
                row.status, row.next_attempt_at = "failed", now
                result.failed += 1
                logger.warning("Push %s failed for good after %s attempts: %s", row.id, row.attempts, row.last_error)
            else:
                result.retried += 1
            db.commit()
            continue
        row.status, row.sent_at, row.last_error = "sent", now, None
        result.sent += 1
        db.commit()
    return result
