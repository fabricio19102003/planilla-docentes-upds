"""UX wave 3 (T1 finance): the docente portal says a pending practice class was discounted, and the activity log can hide categories.

S2 deferred wave-1 item (docente portal wording) and FIN H23 (activity log).
"""
from __future__ import annotations

from datetime import date

from app.models.activity_log import ActivityLog
from tests.routers.test_docente_portal_attendance import _designation, _practice_log, _publish
from tests.routers.test_docente_portal_billing import _set_docente

PORTAL = "/api/portal/attendance"
ACTIVITY = "/api/activity/logs"


# ── Docente portal: a pending class discounted in a published month ───────────

def _practice_month(client, db_session, ci, *, discount_mode=None, publish=True):
    teacher = _set_docente(client, db_session, ci=ci)
    desig = _designation(db_session, teacher.ci, kind="practice")
    _practice_log(db_session, desig, date(2026, 3, 2), "pending", hours=3)
    _practice_log(db_session, desig, date(2026, 3, 4), "attended", hours=2)
    if publish:
        _publish(db_session, teacher.ci, 3, 2026, planilla_type="practice", discount_mode=discount_mode, hours=2)
    db_session.commit()
    return client.get(PORTAL, params={"month": 3, "year": 2026}).json()["practice"]


def test_pending_class_of_a_month_published_with_discount_is_flagged_as_discounted(client, db_session):
    practice = _practice_month(client, db_session, "W3-DISC-1", discount_mode="attendance")

    assert [r["status"] for r in practice["records"]] == ["UNREGISTERED", "ATTENDED"]
    assert practice["unregistered_discounted"] is True
    # The money identity is untouched: the status words changed, the hours did not.
    assert practice["summary"]["unregistered"] == 1
    assert practice["summary"]["paid_hours"] == 2
    assert practice["paid_without_attendance_discount"] is False


def test_pending_class_paid_in_full_is_not_flagged_as_discounted(client, db_session):
    practice = _practice_month(client, db_session, "W3-DISC-2", discount_mode="full")

    assert practice["unregistered_discounted"] is False
    assert practice["paid_without_attendance_discount"] is True
    assert practice["summary"]["unregistered"] == 1


def test_pending_class_of_an_open_month_is_not_flagged_as_discounted(client, db_session):
    practice = _practice_month(client, db_session, "W3-DISC-3", publish=False)

    assert practice["unregistered_discounted"] is False
    assert practice["provisional"] is True
    assert [r["status"] for r in practice["records"]] == ["UNREGISTERED", "ATTENDED"]


def test_month_published_without_a_known_discount_mode_is_not_flagged_as_discounted(client, db_session):
    practice = _practice_month(client, db_session, "W3-DISC-4")

    assert practice["unregistered_discounted"] is False
    assert practice["paid_without_attendance_discount"] is False


# ── Activity log: hide categories ────────────────────────────────────────────

def _log(db_session, category, action="x"):
    db_session.add(ActivityLog(
        user_ci="1", user_name="Ana", user_role="admin", action=action, category=category,
        description=f"{category} entry", status="success",
    ))


def _seed_logs(db_session):
    for category in ("student_portal", "student_portal", "planilla", "contracts", "settings"):
        _log(db_session, category)
    db_session.commit()


def test_activity_log_without_exclusion_lists_everything(client, db_session):
    _seed_logs(db_session)

    body = client.get(ACTIVITY).json()

    assert body["total"] == 5
    assert sorted(item["category"] for item in body["items"]) == [
        "contracts", "planilla", "settings", "student_portal", "student_portal",
    ]


def test_activity_log_can_exclude_one_or_more_categories(client, db_session):
    _seed_logs(db_session)

    one = client.get(ACTIVITY, params={"exclude_category": "student_portal"}).json()
    assert one["total"] == 3
    assert sorted(item["category"] for item in one["items"]) == ["contracts", "planilla", "settings"]

    two = client.get(ACTIVITY, params=[("exclude_category", "student_portal"), ("exclude_category", "settings")]).json()
    assert two["total"] == 2
    assert sorted(item["category"] for item in two["items"]) == ["contracts", "planilla"]


def test_activity_log_exclusion_combines_with_the_other_filters(client, db_session):
    _seed_logs(db_session)

    only = client.get(ACTIVITY, params={"category": "planilla", "exclude_category": "student_portal"}).json()
    assert [item["category"] for item in only["items"]] == ["planilla"]

    nothing = client.get(ACTIVITY, params={"category": "planilla", "exclude_category": "planilla"}).json()
    assert nothing["total"] == 0 and nothing["items"] == []
