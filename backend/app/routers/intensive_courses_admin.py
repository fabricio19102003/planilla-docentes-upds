"""Staff API for intensive (summer/winter) courses: settings, open, update, close and the enrollment requests and
tickets."""
from __future__ import annotations

from datetime import date, time
from decimal import Decimal
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.intensive_courses import MAX_PAYMENT_DAYS
from app.models.user import User
from app.routers.payments_admin import paid_money_refusal
from app.services import intensive_courses as service
from app.services import intensive_pricing, intensive_tickets
from app.services.activity_logger import log_activity
from app.services.reenrollment_progress import ReclassifiesPaidMoney
from app.utils.auth import require_admin

router = APIRouter(prefix="/api/admin/intensive-courses", tags=["intensive-courses"])

CATEGORY = "intensive_courses"
MAX_HOURS = 1000
MAX_PLANTILLA = 80  # the length of a plantilla in the payment-portal report


class SettingsPayload(BaseModel):
    theory_hourly_rate: Decimal = Field(..., gt=0, max_digits=10, decimal_places=2)
    practice_hourly_rate: Decimal = Field(..., gt=0, max_digits=10, decimal_places=2)
    price: Decimal = Field(..., gt=0, max_digits=10, decimal_places=2)
    # What a new course starts with: both dates or none.
    enrollment_starts_on: Optional[date] = None
    enrollment_ends_on: Optional[date] = None
    payment_days: int = Field(..., ge=0, le=MAX_PAYMENT_DAYS)

    @model_validator(mode="after")
    def _ordered(self):
        if (self.enrollment_starts_on is None) != (self.enrollment_ends_on is None):
            raise ValueError("Indica la fecha de inicio y la de fin de inscripciones, o ninguna")
        if self.enrollment_starts_on and self.enrollment_ends_on < self.enrollment_starts_on:
            raise ValueError(service.BAD_DATES)
        return self


class BlockPayload(BaseModel):
    weekday: int = Field(..., ge=1, le=6)  # 1 = Monday ... 6 = Saturday
    start_time: time
    end_time: time
    classroom_id: Optional[int] = None

    @model_validator(mode="after")
    def _ordered(self):
        if self.end_time <= self.start_time:
            raise ValueError("La hora de fin del bloque debe ser posterior a la de inicio")
        return self


def _plantilla(value: Optional[str]) -> Optional[str]:
    """Trimmed; blank means no plantilla."""
    text = (value or "").strip()
    if len(text) > MAX_PLANTILLA:
        raise ValueError(f"La plantilla puede tener hasta {MAX_PLANTILLA} caracteres")
    return text or None


class CourseCreate(BaseModel):
    term_code: str = Field(..., pattern=r"^(VER|INV)/[0-9]{4}$")
    subject_code: str = Field(..., min_length=1, max_length=30)
    teacher_ci: str = Field(..., min_length=1, max_length=20)
    # Omitted dates are prefilled from the settings; the payment deadline from the settings' payment days.
    enrollment_starts_on: Optional[date] = None
    enrollment_ends_on: Optional[date] = None
    payment_ends_on: Optional[date] = None
    # Omitted hours are prefilled from the curriculum slot of the subject.
    theory_hours: Optional[int] = Field(None, ge=0, le=MAX_HOURS)
    practice_hours: Optional[int] = Field(None, ge=0, le=MAX_HOURS)
    classes_start_on: Optional[date] = None
    classes_end_on: Optional[date] = None
    blocks: list[BlockPayload] = Field(default_factory=list, max_length=60)
    payment_plantilla: Optional[str] = None
    confirm: bool = False  # required to take a plantilla waiting re-enrollments already paid in

    @field_validator("payment_plantilla")
    @classmethod
    def _trim(cls, value: Optional[str]) -> Optional[str]:
        return _plantilla(value)


class CourseUpdate(BaseModel):
    teacher_ci: Optional[str] = Field(None, min_length=1, max_length=20)
    price: Optional[Decimal] = Field(None, gt=0, max_digits=10, decimal_places=2)
    enrollment_starts_on: Optional[date] = None
    enrollment_ends_on: Optional[date] = None
    payment_ends_on: Optional[date] = None
    theory_hours: Optional[int] = Field(None, ge=0, le=MAX_HOURS)
    practice_hours: Optional[int] = Field(None, ge=0, le=MAX_HOURS)
    # Absent keeps the value; for the dates and the plantilla an explicit null clears it, and an empty list clears
    # the blocks.
    classes_start_on: Optional[date] = None
    classes_end_on: Optional[date] = None
    blocks: Optional[list[BlockPayload]] = Field(None, max_length=60)
    payment_plantilla: Optional[str] = None
    confirm: bool = False  # required to take a plantilla waiting re-enrollments already paid in

    @field_validator("payment_plantilla")
    @classmethod
    def _trim(cls, value: Optional[str]) -> Optional[str]:
        return _plantilla(value)


class CloseDecision(BaseModel):
    """Run the course (``confirm``) or not (``not_open``); ``early`` confirms a covered course before the deadline."""
    decision: Optional[Literal["confirm", "not_open"]] = None
    early: bool = False


class Annulment(BaseModel):
    reason: str = Field(..., max_length=1000)


class Observation(BaseModel):
    reason: Literal["documentos", "pago_pendiente", "otro"]
    message: str = Field(..., min_length=5, max_length=1000)


class AssigneeChange(BaseModel):
    user_id: Optional[int] = None  # none frees the ticket
    # Sent when taking: who the screen showed. Left out when somebody is chosen on purpose.
    expected_user_id: Optional[int] = None

    def taking(self) -> Optional[tuple[Optional[int]]]:
        return (self.expected_user_id,) if "expected_user_id" in self.model_fields_set else None


class NoteCreate(BaseModel):
    message: str = Field(..., max_length=intensive_tickets.NOTE_MAX_LENGTH * 2)

    @field_validator("message")
    @classmethod
    def _trimmed(cls, value: str) -> str:
        text = value.strip()
        if not text or len(text) > intensive_tickets.NOTE_MAX_LENGTH:
            raise ValueError(f"La nota debe tener entre 1 y {intensive_tickets.NOTE_MAX_LENGTH} caracteres")
        return text


def _assignee_filter(assignee: Optional[str], admin: User):
    """The ``assignee`` query value as a user id, ``"none"`` or ``None`` (no filter)."""
    if assignee is None or assignee == "":
        return None
    if assignee == "me":
        return admin.id
    if assignee == "none":
        return "none"
    if assignee.isascii() and assignee.isdigit():
        return int(assignee)
    raise HTTPException(status_code=422, detail="El responsable debe ser «me», «none» o el número de un usuario")


def _log(db: Session, request: Request, admin: User, action: str, description: str, details: dict) -> None:
    log_activity(db, action=action, category=CATEGORY, description=description, user=admin,
                 details=details, request=request)


@router.get("/settings")
def get_settings(db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    result = service.settings_payload(intensive_pricing.get_settings(db))
    db.commit()  # the row is created on first read on databases built without the migration
    return result


@router.put("/settings")
def update_settings(payload: SettingsPayload, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_admin)):
    before, after = service.update_settings(db, payload.model_dump(), admin)
    _log(db, request, admin, "update_intensive_course_settings", "Cambió las tarifas de cursos intensivos",
         {"before": before, "after": after})
    db.commit()
    return after


@router.get("")
def list_courses(
    term_code: Optional[str] = Query(None, max_length=30),
    status: Optional[Literal["open", "closed", "cancelled"]] = None,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    return service.list_courses(db, term_code, status)


@router.post("", status_code=201)
def create_course(payload: CourseCreate, request: Request, db: Session = Depends(get_db),
                  admin: User = Depends(require_admin)):
    try:
        course = service.create_course(db, payload.model_dump(), admin)
    except ReclassifiesPaidMoney as exc:
        db.rollback()
        return paid_money_refusal(exc, exc.count)
    _log(db, request, admin, "create_intensive_course",
         f"Abrió el curso intensivo de {course.subject.code} para {course.term_code}",
         {"course_id": course.id, "term_code": course.term_code, "subject_code": course.subject.code,
          "teacher_ci": course.teacher_ci, "price": float(course.price),
          "theory_hours": course.theory_hours, "practice_hours": course.practice_hours,
          "payment_ends_on": str(course.payment_ends_on), "payment_plantilla": course.payment_plantilla,
          "classes_start_on": str(course.classes_start_on) if course.classes_start_on else None,
          "classes_end_on": str(course.classes_end_on) if course.classes_end_on else None})
    db.commit()
    return service.course_detail(db, course.id)


# ── Enrollment tickets (declared before «/{course_id}» so «enrollments» is never read as a course id) ──────────

@router.get("/staff")
def list_staff(db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    """Active Registro users a ticket can be assigned to."""
    return intensive_tickets.staff_list(db)


@router.get("/enrollments")
def list_tickets(
    term_code: Optional[str] = Query(None, max_length=30),
    course_id: Optional[int] = None,
    status: Optional[Literal["por_pagar", "pendiente", "observada", "realizada", "anulada"]] = None,
    payment: Optional[Literal["pagado", "pendiente", "sin_control"]] = None,
    search: Optional[str] = Query(None, max_length=100),
    assignee: Optional[str] = Query(None, max_length=20),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    return intensive_tickets.list_tickets(
        db, term_code=term_code, course_id=course_id, status=status, payment=payment, search=search,
        assignee=_assignee_filter(assignee, admin), page=page, page_size=page_size)


@router.get("/enrollments/{enrollment_id}")
def get_ticket(enrollment_id: int, db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    return intensive_tickets.detail(db, intensive_tickets.get_enrollment(db, enrollment_id))


def _ticket_log(db: Session, request: Request, admin: User, found, action: str, description: str,
                extra: Optional[dict[str, Any]] = None) -> None:
    _log(db, request, admin, action, description,
         {"enrollment_id": found.id, "course_id": found.course_id, "student_id": found.student_id, **(extra or {})})


def _transition(db: Session, request: Request, admin: User, enrollment_id: int, status: str, action: str,
                description: str, reason: Optional[str] = None, message: Optional[str] = None):
    found = intensive_tickets.get_enrollment(db, enrollment_id, lock=True)
    intensive_tickets.handle(db, found, admin, status, reason, message)
    _ticket_log(db, request, admin, found, action, description, {"reason": reason})
    db.commit()
    return intensive_tickets.detail(db, found)


@router.post("/enrollments/{enrollment_id}/complete")
def complete_ticket(enrollment_id: int, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_admin)):
    return _transition(db, request, admin, enrollment_id, "realizada", "complete_intensive_enrollment",
                       "Marcó una inscripción a curso intensivo como realizada")


@router.post("/enrollments/{enrollment_id}/observe")
def observe_ticket(enrollment_id: int, payload: Observation, request: Request, db: Session = Depends(get_db),
                   admin: User = Depends(require_admin)):
    return _transition(db, request, admin, enrollment_id, "observada", "observe_intensive_enrollment",
                       "Observó una inscripción a curso intensivo", payload.reason, payload.message.strip())


@router.post("/enrollments/{enrollment_id}/reopen")
def reopen_ticket(enrollment_id: int, request: Request, db: Session = Depends(get_db),
                  admin: User = Depends(require_admin)):
    action, text = "reopen_intensive_enrollment", "Reabrió una inscripción a curso intensivo"
    if intensive_tickets.get_enrollment(db, enrollment_id).status != "anulada":
        return _transition(db, request, admin, enrollment_id, "pendiente", action, text)
    found = service.restore(db, enrollment_id, admin)
    _ticket_log(db, request, admin, found, action, text)
    db.commit()
    return intensive_tickets.detail(db, found)


@router.post("/enrollments/{enrollment_id}/annul")
def annul_request(enrollment_id: int, payload: Annulment, request: Request, db: Session = Depends(get_db),
                  admin: User = Depends(require_admin)):
    found = service.annul_request(db, enrollment_id, admin, payload.reason)
    _ticket_log(db, request, admin, found, "annul_intensive_request", "Anuló una solicitud a curso intensivo",
                {"reason": payload.reason.strip()})
    db.commit()
    return intensive_tickets.detail(db, found)


@router.put("/enrollments/{enrollment_id}/assignee")
def change_assignee(enrollment_id: int, payload: AssigneeChange, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_admin)):
    found = intensive_tickets.get_enrollment(db, enrollment_id, lock=True)
    target = intensive_tickets.set_assignee(db, found, admin, payload.user_id, taking=payload.taking())
    if target is None:
        _ticket_log(db, request, admin, found, "unassign_intensive_enrollment",
                    "Quitó el responsable de una inscripción a curso intensivo")
    else:
        _ticket_log(db, request, admin, found, "assign_intensive_enrollment",
                    f"Asignó una inscripción a curso intensivo a {target.full_name}", {"assignee_id": target.id})
    db.commit()
    return intensive_tickets.detail(db, found)


@router.post("/enrollments/{enrollment_id}/notes", status_code=201)
def add_note(enrollment_id: int, payload: NoteCreate, request: Request, db: Session = Depends(get_db),
             admin: User = Depends(require_admin)):
    found = intensive_tickets.get_enrollment(db, enrollment_id)
    note = intensive_tickets.add_note(db, found, admin, payload.message)
    _ticket_log(db, request, admin, found, "note_intensive_enrollment",
                "Agregó una nota interna a una inscripción a curso intensivo")
    db.commit()
    return note


@router.get("/{course_id}")
def get_course(course_id: int, db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    return service.course_detail(db, course_id)


@router.get("/{course_id}/enrollments")
def course_tickets(course_id: int, db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    return service.course_tickets(db, course_id)


@router.put("/{course_id}")
def update_course(course_id: int, payload: CourseUpdate, request: Request, db: Session = Depends(get_db),
                  admin: User = Depends(require_admin)):
    # An explicit null clears the nullable fields; for every other field it means "unchanged".
    changes = {key: value for key, value in payload.model_dump(exclude_unset=True).items()
               if value is not None or key in service.NULLABLE_FIELDS}
    confirm = changes.pop("confirm", False)
    try:
        course = service.update_course(db, course_id, changes, confirm=confirm)
    except ReclassifiesPaidMoney as exc:
        db.rollback()
        return paid_money_refusal(exc, exc.count)
    _log(db, request, admin, "update_intensive_course",
         f"Cambió el curso intensivo de {course.subject.code} para {course.term_code}",
         {"course_id": course.id, "changes": {key: str(value) for key, value in changes.items()}})
    db.commit()
    return service.course_detail(db, course.id)


@router.get("/{course_id}/closing")
def closing_numbers(course_id: int, db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    """What closing the course would do, to show before deciding."""
    return service.closing_numbers(db, course_id)


@router.post("/{course_id}/close")
def close_course(course_id: int, request: Request, payload: Optional[CloseDecision] = None,
                 db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    decision, early = (payload.decision, payload.early) if payload else (None, False)
    course = service.close_course(db, course_id, admin, decision, early)
    cancelled = course.status == "cancelled"
    _log(db, request, admin, "close_intensive_course",
         f"{'Decidió no abrir' if cancelled else 'Cerró la inscripción a'} el curso intensivo de "
         f"{course.subject.code} para {course.term_code}",
         {"course_id": course.id, "enrolled": course.final_enrolled, "price": float(course.price),
          "decision": decision, "early": early})
    db.commit()
    return service.course_detail(db, course.id)
