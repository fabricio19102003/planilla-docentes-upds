"""Shared helpers for the push notification tests: recipients, subscriptions and stored notifications."""
from __future__ import annotations

from app.models.notification import Notification
from app.models.push_notifications import PushOutbox, PushSubscription, StudentNotification
from app.models.student_portal import StudentAccount
from app.models.teacher import Teacher
from app.models.user import User
from app.services.auth_service import auth_service

TEACHER_PUSH = "/api/portal/push"
STUDENT_PUSH = "/api/student-portal/push"
ENDPOINT = "https://push.example.test/send/abc123"
KEYS = {"p256dh": "BPublicKeyOfTheBrowser", "auth": "authSecret"}


def subscription_body(endpoint: str = ENDPOINT, **keys: str) -> dict:
    return {"endpoint": endpoint, "keys": {**KEYS, **keys}}


def make_teacher(db_session, ci: str = "NT-DOC-1", *, active: bool = True) -> User:
    teacher = Teacher(ci=ci, full_name=f"Docente {ci}")
    user = User(
        ci=f"USER-{ci}", full_name=f"Docente {ci}", password_hash=auth_service.hash_password("testpass123"),
        role="docente", teacher_ci=ci, is_active=active,
    )
    db_session.add_all([teacher, user])
    db_session.commit()
    return user


def bearer(user: User) -> dict:
    token = auth_service.create_access_token(data={"sub": str(user.id), "role": user.role})
    return {"Authorization": f"Bearer {token}"}


def account_of(db_session, student) -> StudentAccount:
    return db_session.query(StudentAccount).filter_by(student_id=student.id).one()


def make_account(db_session, student, *, active: bool = True) -> StudentAccount:
    account = StudentAccount(student_id=student.id, password_hash="x", must_change_password=False, is_active=active)
    db_session.add(account)
    db_session.flush()
    return account


def teacher_notifications(db_session, user: User, notification_type: str | None = None) -> list[Notification]:
    db_session.expire_all()
    query = db_session.query(Notification).filter(Notification.user_id == user.id)
    if notification_type:
        query = query.filter(Notification.notification_type == notification_type)
    return query.order_by(Notification.id).all()


def student_notifications(db_session, student, notification_type: str | None = None) -> list[StudentNotification]:
    db_session.expire_all()
    account = db_session.query(StudentAccount).filter_by(student_id=student.id).one()
    query = db_session.query(StudentNotification).filter(StudentNotification.student_account_id == account.id)
    if notification_type:
        query = query.filter(StudentNotification.notification_type == notification_type)
    return query.order_by(StudentNotification.id).all()


def all_student_notifications(db_session) -> list[StudentNotification]:
    db_session.expire_all()
    return db_session.query(StudentNotification).order_by(StudentNotification.id).all()


def subscriptions(db_session) -> list[PushSubscription]:
    db_session.expire_all()
    return db_session.query(PushSubscription).order_by(PushSubscription.id).all()


def outbox(db_session) -> list[PushOutbox]:
    db_session.expire_all()
    return db_session.query(PushOutbox).order_by(PushOutbox.id).all()
