"""Staff leaderboard: who completed or observed the most re-enrollment requests (beui-components S4)."""
from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any, Literal, Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models.student_portal import ReenrollmentRequest, ReenrollmentRequestEvent
from app.models.user import User
from app.services import reenrollment

Period = Literal["week", "month", "window"]

COUNTED_KINDS = ("completed", "observed")
PERIOD_DAYS = {"week": 7, "month": 30}


def utcnow() -> datetime:
    """Naive UTC, like ``ReenrollmentRequestEvent.created_at``."""
    return datetime.utcnow()


def leaderboard(db: Session, period: Period, window_id: Optional[int]) -> dict[str, Any]:
    """Staff ranked by the requests they completed or observed in the period.

    Each (request, kind) counts once per person, even when the request was reopened and handled again.
    Scheduling, notes and assignments never count.
    """
    query = db.query(
        ReenrollmentRequestEvent.request_id, ReenrollmentRequestEvent.kind,
        ReenrollmentRequestEvent.actor_user_id, ReenrollmentRequestEvent.actor_name,
    ).filter(ReenrollmentRequestEvent.kind.in_(COUNTED_KINDS))
    if period == "window":
        if window_id is None:
            raise HTTPException(status_code=422, detail="Indica la ventana de rematrícula del ranking")
        window = reenrollment.get_window(db, window_id)
        query = query.join(ReenrollmentRequest, ReenrollmentRequest.id == ReenrollmentRequestEvent.request_id) \
            .filter(ReenrollmentRequest.window_id == window.id)
    else:
        since = utcnow() - timedelta(days=PERIOD_DAYS[period])
        query = query.filter(ReenrollmentRequestEvent.created_at >= since)

    # A deleted user (no id) is told apart by the name kept on the event.
    seen: set[tuple[int, str, Any]] = set()
    counts: dict[Any, dict[str, int]] = {}
    for request_id, kind, user_id, actor_name in query:
        person = ("user", user_id) if user_id is not None else ("name", actor_name)
        if (request_id, kind, person) in seen:
            continue
        seen.add((request_id, kind, person))
        counts.setdefault(person, {"completed": 0, "observed": 0, "name": actor_name})[kind] += 1

    user_ids = {key[1] for key in counts if key[0] == "user"}
    names = {u.id: u.full_name for u in db.query(User).filter(User.id.in_(user_ids))} if user_ids else {}
    rows = []
    for (scope, value), row in counts.items():
        rows.append({
            "user_id": value if scope == "user" else None,
            "full_name": names.get(value, row["name"]) if scope == "user" else row["name"],
            "completed": row["completed"], "observed": row["observed"], "total": row["completed"] + row["observed"],
        })
    rows.sort(key=lambda r: (-r["total"], -r["completed"], r["full_name"].casefold(), r["full_name"]))

    ranked, rank = [], 0
    for position, row in enumerate(rows, start=1):
        if position == 1 or row["total"] != rows[position - 2]["total"]:
            rank = position  # standard competition ranking: 1, 1, 3
        ranked.append({"rank": rank, **row})
    return {"period": period, "window_id": window_id if period == "window" else None, "rows": ranked}

