"""Process entry point of the notifications worker: the scheduled notices and the Web Push outbox.

One long-lived process (the backend runs several uvicorn workers, so nothing here may live in-process there). Each
cycle stores the notices that are due (window opened, reminders) and then sends the pending pushes. Without the VAPID
settings it keeps storing the scheduled notices, never sends, and says so once.
"""
from __future__ import annotations

import logging
import time
from datetime import datetime
from typing import Any, Callable, Optional

from app.database import SessionLocal
from app.services import notification_scheduler, push_delivery, push_notifications

logger = logging.getLogger(__name__)

CYCLE_SECONDS = 30
FAILURE_SECONDS = 30


def run_cycle(db: Any, *, now: Optional[datetime] = None) -> dict[str, Any]:
    """One pass: the scheduler first, so the notices it stores are queued in the same cycle, then the outbox."""
    scheduled = notification_scheduler.run_scheduled(db)
    delivered = push_delivery.process_outbox(db, now=now)
    return {"scheduled": scheduled, "delivered": delivered}


def run(
    *, sessions: Callable[[], Any] = SessionLocal, sleep: Callable[[float], Any] = time.sleep,
    max_cycles: Optional[int] = None,
) -> int:
    if not push_notifications.push_enabled():
        logger.warning(
            "Web Push is disabled: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and a mailto: VAPID_SUBJECT are required; "
            "notifications are still stored and shown in the portals"
        )
    cycles = 0
    while max_cycles is None or cycles < max_cycles:
        cycles += 1
        pause = CYCLE_SECONDS
        db = sessions()
        try:
            result = run_cycle(db)
            delivered = result["delivered"]
            if delivered.sent or delivered.failed or delivered.removed:
                logger.info("Push outbox: %s", delivered)
        except Exception:
            logger.exception("Notifications worker cycle failed")
            try:
                db.rollback()
            except Exception:  # pragma: no cover - the session is already unusable
                pass
            pause = FAILURE_SECONDS
        finally:
            db.close()
        sleep(pause)
    return 0


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    raise SystemExit(run())
