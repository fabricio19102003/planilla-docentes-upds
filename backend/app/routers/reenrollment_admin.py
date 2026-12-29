"""Staff API for re-enrollment windows and the request inbox."""
from __future__ import annotations

from datetime import date, datetime
from typing import Literal, Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.student_portal import WAITING_STATUS
from app.models.user import User
from app.services import academic_records_queries as records_queries
from app.services import (
    migration_documents, payment_concepts, payment_cuts, reenrollment, reenrollment_annulment,
    reenrollment_change_history, reenrollment_electives,
    reenrollment_export, reenrollment_leaderboard, reenrollment_payments, reenrollment_receipt_pdf, reenrollment_tickets,
    reenrollment_verification, reenrollment_waiting, saads_letters, student_documents,
)
from app.services.payment_portal_report import ReportError
from app.services.activity_logger import log_activity
from app.utils.auth import require_admin

router = APIRouter(prefix="/api/admin/reenrollment", tags=["reenrollment"])

CATEGORY = "reenrollment"
XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
MAX_REPORT_BYTES = 10 * 1024 * 1024


class WindowDates(BaseModel):
    starts_on: date
    ends_on: date
    seat_days: Optional[int] = Field(None, ge=1, le=30)  # days a choice reserves its seat
    payment_days: Optional[int] = Field(None, ge=0, le=60)  # days to pay after the window closes
    group_changes_until: Optional[date] = None  # last day a student may ask for a group change
    withdrawals_until: Optional[date] = None  # last day a student may ask to withdraw subjects

    def change_dates(self) -> dict[str, Optional[date]]:
        """Only the dates the call sends: an absent one keeps its value, an explicit null removes it."""
        return {name: getattr(self, name) for name in self.model_fields_set & {"group_changes_until",
                                                                               "withdrawals_until"}}

    @model_validator(mode="after")
    def _ordered(self):
        if self.ends_on < self.starts_on:
            raise ValueError("La fecha de fin debe ser igual o posterior a la de inicio")
        return self


class WindowCreate(WindowDates):
    term_code: str = Field(..., pattern=r"^(I|II|INV|VER)/[0-9]{4}$")


class ElectiveAssignment(BaseModel):
    slot_id: int
    subject_id: Optional[int] = None  # none clears the slot


class PaymentConfig(BaseModel):
    """The payment-portal period («Año», «Periodo») of the window; both or none."""
    year: Optional[int] = None
    period: Optional[int] = None
    confirm: bool = False


class Observation(BaseModel):
    reason: Literal["documentos_migracion", "pago_pendiente", "otro", "cambio_materias"]
    message: str = Field(..., min_length=5, max_length=1000)


class Annulment(BaseModel):
    reason: str  # validated by the service, so every refusal is a plain-text 422


class AssigneeChange(BaseModel):
    user_id: Optional[int] = None  # none frees the request


BULK_ASSIGNEE_MAX = 100


class BulkAssigneeChange(BaseModel):
    request_ids: list[int] = Field(..., min_length=1, max_length=BULK_ASSIGNEE_MAX)
    user_id: Optional[int] = None  # none frees the requests


class ItemGroupChange(BaseModel):
    group_id: Optional[int] = None  # none removes the group


class MainGroupChange(BaseModel):
    group_id: int
    reason: str = ""  # validated by the service, so every refusal is a plain-text 422


class NoteCreate(BaseModel):
    message: str = Field(..., max_length=reenrollment_tickets.NOTE_MAX_LENGTH * 2)

    @field_validator("message")
    @classmethod
    def _trimmed(cls, value: str) -> str:
        text = value.strip()
        if not text or len(text) > reenrollment_tickets.NOTE_MAX_LENGTH:
            raise ValueError(f"La nota debe tener entre 1 y {reenrollment_tickets.NOTE_MAX_LENGTH} caracteres")
        return text


def assignee_filter(assignee: Optional[str], admin: User):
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


@router.get("/windows")
def list_windows(db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    return reenrollment.list_windows(db)


@router.post("/windows", status_code=201)
def create_window(payload: WindowCreate, request: Request, db: Session = Depends(get_db),
                  admin: User = Depends(require_admin)):
    window = reenrollment.create_window(db, payload.term_code, payload.starts_on, payload.ends_on, admin,
                                        payload.seat_days, payload.payment_days, payload.change_dates())
    _log(db, request, admin, "create_reenrollment_window", f"Abrió la rematrícula de {window.term_code}",
         {"window_id": window.id, "starts_on": str(window.starts_on), "ends_on": str(window.ends_on),
          **{name: value and str(value) for name, value in payload.change_dates().items()}})
    db.commit()
    return reenrollment.window_payload(window)


@router.get("/windows/{window_id}/metrics")
def window_metrics(window_id: int, db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    return reenrollment_tickets.metrics(db, reenrollment.get_window(db, window_id))


@router.get("/leaderboard")
def staff_leaderboard(period: Literal["week", "month", "window"], window_id: Optional[int] = None,
                      db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    """Staff ranked by the re-enrollment requests they completed or observed (last 7 days, 30 days or one window)."""
    return reenrollment_leaderboard.leaderboard(db, period, window_id)


@router.get("/staff")
def list_staff(db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    """Active staff users a request can be assigned to."""
    return reenrollment_tickets.staff_list(db)


@router.get("/windows/{window_id}/groups")
def window_groups(window_id: int, db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    """Every group of the window's term (code, semester, shift), for the inbox group filter."""
    return reenrollment.window_groups(db, reenrollment.get_window(db, window_id))


@router.get("/windows/{window_id}/readiness")
def window_readiness(window_id: int, db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    return reenrollment.window_readiness(db, reenrollment.get_window(db, window_id))


@router.get("/windows/{window_id}/electives")
def list_electives(window_id: int, db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    window = reenrollment.get_window(db, window_id)
    return {"window_id": window.id, "term_code": window.term_code,
            "slots": reenrollment_electives.list_for_window(db, window)}


@router.put("/windows/{window_id}/electives")
def assign_elective(window_id: int, payload: ElectiveAssignment, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_admin)):
    window = reenrollment.get_window(db, window_id)
    slot, subject = reenrollment_electives.assign(db, window, payload.slot_id, payload.subject_id)
    if subject is None:
        _log(db, request, admin, "clear_reenrollment_elective",
             f"Quitó la materia de {slot.slot_name} en la rematrícula de {window.term_code}",
             {"window_id": window.id, "slot_id": slot.id})
    else:
        _log(db, request, admin, "assign_reenrollment_elective",
             f"Asignó {subject.code} a {slot.slot_name} en la rematrícula de {window.term_code}",
             {"window_id": window.id, "slot_id": slot.id, "subject_id": subject.id, "subject_code": subject.code})
    db.commit()
    return {"window_id": window.id, "term_code": window.term_code,
            "slots": reenrollment_electives.list_for_window(db, window)}


@router.put("/windows/{window_id}/payment-config")
def update_payment_config(window_id: int, payload: PaymentConfig, request: Request, db: Session = Depends(get_db),
                          admin: User = Depends(require_admin)):
    window = reenrollment.get_window(db, window_id)
    if not payload.confirm and (payload.year, payload.period) != (window.payment_year, window.payment_period):
        paid = reenrollment_payments.waiting_with_payments(db, window)
        if paid:
            return JSONResponse(status_code=409, content={
                "message": reenrollment_payments.period_change_refusal(paid), "affected_waiting": paid})
    reenrollment_payments.set_config(window, payload.year, payload.period)
    config = reenrollment_payments.window_config(window)
    if payload.year is not None:
        payment_concepts.for_period(db, (payload.year, payload.period))
    _log(db, request, admin, "update_reenrollment_payment_config",
         f"Cambió el período de pago de la rematrícula de {window.term_code}", {"window_id": window.id, **config})
    db.commit()
    return {**reenrollment.window_payload(window), "payment_config": config}


@router.post("/payments/import")
def import_payments(request: Request, file: UploadFile = File(...), db: Session = Depends(get_db),
                    admin: User = Depends(require_admin)):
    # Not async: it may wait for another cut to finish, which must not block the event loop.
    content = file.file.read(MAX_REPORT_BYTES + 1)
    if len(content) > MAX_REPORT_BYTES:
        raise HTTPException(status_code=413, detail="El archivo supera el límite de 10 MB")
    try:
        result = payment_cuts.import_report(db, content, file.filename, admin)
    except ReportError as exc:  # nothing was written
        return JSONResponse(status_code=422, content={"message": exc.message, "errors": exc.errors})
    _log(db, request, admin, "import_reenrollment_payments",
         f"Importó el reporte de pagos {file.filename or 'sin nombre'}",
         {"file_name": file.filename, **{k: result[k] for k in ("filas_leidas", "nuevas", "actualizadas", "pagadas_nuevas")},
          "alertas": len(result["alertas"]), "documentos_no_reconocidos": len(result["documentos_no_reconocidos"])})
    db.commit()
    return result


@router.get("/payments/imports")
def list_payment_imports(limit: int = Query(20, ge=1, le=100), db: Session = Depends(get_db),
                         _admin: User = Depends(require_admin)):
    return reenrollment_payments.list_imports(db, limit)


@router.put("/windows/{window_id}")
def update_window(window_id: int, payload: WindowDates, request: Request, db: Session = Depends(get_db),
                  admin: User = Depends(require_admin)):
    window = reenrollment.get_window(db, window_id)
    window.starts_on, window.ends_on = payload.starts_on, payload.ends_on
    reenrollment.set_window_days(window, payload.seat_days, payload.payment_days)
    reenrollment.set_change_dates(window, payload.change_dates())
    _log(db, request, admin, "update_reenrollment_window", f"Cambió las fechas de la rematrícula de {window.term_code}",
         {"window_id": window.id, "starts_on": str(window.starts_on), "ends_on": str(window.ends_on),
          "seat_days": window.seat_days, "payment_days": window.payment_days,
          **{name: value and str(value) for name, value in payload.change_dates().items()}})
    db.commit()
    return reenrollment.window_payload(window)


@router.get("/requests")
def list_requests(
    window_id: Optional[int] = None,
    status: Optional[Literal["pendiente", "realizada", "observada", "anulada"]] = None,
    semester: Optional[int] = Query(None, ge=1, le=20),
    group_id: Optional[int] = None,
    foreign: Optional[bool] = None,
    search: Optional[str] = Query(None, max_length=120),
    assignee: Optional[str] = Query(None, max_length=10),
    sort: Optional[Literal["submitted", "semester", "student", "payment"]] = None,
    dir: Literal["asc", "desc"] = "asc",
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """The requests of a window, oldest first unless ``sort`` (and ``dir``) ask for another order."""
    return reenrollment.inbox(db, window_id=window_id, status=status, semester=semester, group_id=group_id,
                              foreign=foreign, search=search, page=page, page_size=page_size,
                              assignee=assignee_filter(assignee, admin), sort=sort, descending=dir == "desc")


@router.get("/waiting")
def list_waiting(window_id: Optional[int] = None, search: Optional[str] = Query(None, max_length=120),
                 page: int = Query(1, ge=1), page_size: int = Query(25, ge=1, le=100),
                 db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    """«Esperando pago»: the chosen requests that have not reached the inbox yet."""
    return reenrollment_waiting.waiting_list(db, window_id, search, page, page_size)


@router.get("/requests/export.xlsx")
def export_requests(
    request: Request,
    window_id: Optional[int] = None,
    status: Optional[Literal["pendiente", "realizada", "observada", "anulada"]] = None,
    semester: Optional[int] = Query(None, ge=1, le=20),
    group_id: Optional[int] = None,
    foreign: Optional[bool] = None,
    search: Optional[str] = Query(None, max_length=120),
    assignee: Optional[str] = Query(None, max_length=10),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """Every request matching the inbox filters (no pages) as an Excel file."""
    window, rows, payments = reenrollment.export_requests(
        db, window_id=window_id, status=status, semester=semester, group_id=group_id, foreign=foreign, search=search,
        assignee=assignee_filter(assignee, admin))
    book = saads_letters.LetterBook.load(db, window.id) if window is not None else None
    plans = {r.id: saads_letters.ticket_plan(r, book) or [] for r in rows} if book is not None else None
    content = reenrollment_export.requests_workbook(rows, payments, plans)
    _log(db, request, admin, "export_reenrollment_requests", "Exportó las solicitudes de rematrícula en Excel",
         {"window_id": window.id if window else None, "rows": len(rows), "status": status, "semester": semester,
          "group_id": group_id, "foreign": foreign, "search": search, "assignee": assignee})
    db.commit()
    return Response(content=content, media_type=XLSX_TYPE, headers={
        "Content-Disposition": f'attachment; filename="{reenrollment_export.export_filename(window)}"',
        "X-Content-Type-Options": "nosniff",
    })


@router.get("/requests/{request_id}/receipt.pdf")
def request_receipt(request_id: int, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_admin)):
    found = reenrollment.get_request(db, request_id)
    if found.status == WAITING_STATUS:
        raise HTTPException(status_code=409, detail=reenrollment.AWAITING_PAYMENT)
    link = reenrollment_verification.link_for(found, reenrollment_verification.public_base_url(request))
    content = reenrollment_receipt_pdf.generate_receipt_pdf(found, verification=link)
    _log(db, request, admin, "download_reenrollment_receipt", "Descargó el comprobante de una rematrícula",
         {"request_id": found.id, "student_id": found.student_id})
    db.commit()
    return Response(content=content, media_type="application/pdf", headers={
        "Content-Disposition": f'attachment; filename="{reenrollment_receipt_pdf.receipt_filename(found)}"',
        "X-Content-Type-Options": "nosniff",
    })


def _ticket_detail(db: Session, found):
    detail = records_queries.student_detail(db, found.student)
    today = reenrollment.bolivia_today()
    migration = migration_documents.status(db, found.student, today)
    payment = reenrollment_payments.status_for_students(db, found.window, [found.student])[found.student_id]
    plan = saads_letters.ticket_plan(found, saads_letters.LetterBook.load(db, found.window_id))
    return {**reenrollment.staff_request(found, db), **detail, "migration": migration, "payment": payment,
            "saads_plan": plan,
            "assignee": reenrollment_tickets.assignee_payload(found),
            "document": student_documents.summary(db, found.student, today),
            "open_financial_ticket": reenrollment.open_financial_ticket(db, found.id),
            "changes": reenrollment_change_history.of_request(db, found.id)}


@router.get("/requests/{request_id}")
def get_request(request_id: int, db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    return _ticket_detail(db, reenrollment.get_request(db, request_id))


@router.put("/requests/{request_id}/main-group")
def change_main_group(request_id: int, payload: MainGroupChange, request: Request, db: Session = Depends(get_db),
                      admin: User = Depends(require_admin)):
    """Registro moves the request to another ready group of its semester with free places, with a reason."""
    found = reenrollment.get_request(db, request_id)
    previous_code = found.main_group.code
    found, unassigned = reenrollment.change_main_group(db, found, admin, payload.group_id, payload.reason)
    _log(db, request, admin, "change_reenrollment_main_group",
         f"Cambió el grupo principal de una solicitud de rematrícula de {previous_code} a {found.main_group.code}",
         {"request_id": found.id, "student_id": found.student_id, "from_group_code": previous_code,
          "to_group_id": found.main_group_id, "unassigned_items": len(unassigned)})
    db.commit()
    return {**_ticket_detail(db, found), "unassigned_items": unassigned}


@router.put("/requests/{request_id}/assignee")
def change_assignee(request_id: int, payload: AssigneeChange, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_admin)):
    found = reenrollment.get_request(db, request_id)
    target = reenrollment_tickets.set_assignee(db, found, admin, payload.user_id)
    if target is None:
        _log(db, request, admin, "unassign_reenrollment_request", "Quitó el responsable de una solicitud de rematrícula",
             {"request_id": found.id, "student_id": found.student_id})
    else:
        _log(db, request, admin, "assign_reenrollment_request",
             f"Asignó una solicitud de rematrícula a {target.full_name}",
             {"request_id": found.id, "student_id": found.student_id, "assignee_id": target.id})
    db.commit()
    return {"id": found.id, "assignee": reenrollment_tickets.assignee_payload(found)}


@router.post("/requests/bulk-assignee")
def change_assignee_in_bulk(payload: BulkAssigneeChange, request: Request, db: Session = Depends(get_db),
                            admin: User = Depends(require_admin)):
    """Take or hand over several requests at once: one transaction, one result per request (unknown ones are reported)."""
    target, results = reenrollment_tickets.set_assignee_in_bulk(db, admin, payload.request_ids, payload.user_id)
    counts = {status: sum(1 for r in results if r["status"] == status) for status in ("assigned", "unchanged")}
    failed = len(results) - sum(counts.values())
    who = f"a {target.full_name}" if target else "a nadie (sin responsable)"
    _log(db, request, admin, "bulk_assign_reenrollment_requests",
         f"Asignó {counts['assigned']} solicitud(es) de rematrícula {who}",
         {"request_ids": [r["id"] for r in results], "assignee_id": target.id if target else None, **counts,
          "failed": failed})
    db.commit()
    return {"assignee": reenrollment_tickets.user_payload(target), "assigned": counts["assigned"],
            "unchanged": counts["unchanged"], "failed": failed, "results": results}


@router.get("/requests/{request_id}/groups")
def request_groups(request_id: int, db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    """The groups of the request's target semester with capacity, taken and free places (the request's own seat excluded)."""
    return reenrollment.request_groups(db, reenrollment.get_request(db, request_id))


@router.get("/requests/{request_id}/items/{item_id}/groups")
def item_candidate_groups(request_id: int, item_id: int, db: Session = Depends(get_db),
                          _admin: User = Depends(require_admin)):
    """Groups Registro can give a recursado or pendiente subject: places, blocks and clash with the rest of the request."""
    return reenrollment.item_candidates(db, reenrollment.get_request(db, request_id), item_id)


@router.put("/requests/{request_id}/items/{item_id}/group")
def assign_item_group(request_id: int, item_id: int, payload: ItemGroupChange, request: Request,
                      db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    found = reenrollment.get_request(db, request_id)
    item = reenrollment.assign_item_group(db, found, item_id, payload.group_id, admin)
    if item.group is None:
        _log(db, request, admin, "unassign_reenrollment_item_group",
             f"Quitó el grupo de {item.subject_code} en una solicitud de rematrícula",
             {"request_id": found.id, "student_id": found.student_id, "item_id": item.id})
    else:
        _log(db, request, admin, "assign_reenrollment_item_group",
             f"Asignó el grupo {item.group.code} a {item.subject_code} en una solicitud de rematrícula",
             {"request_id": found.id, "student_id": found.student_id, "item_id": item.id, "group_id": item.group.id})
    db.commit()
    return {**reenrollment.staff_request(found, db), "assignee": reenrollment_tickets.assignee_payload(found)}


@router.get("/requests/{request_id}/events")
def request_events(request_id: int, db: Session = Depends(get_db), _admin: User = Depends(require_admin)):
    return reenrollment_tickets.list_events(db, reenrollment.get_request(db, request_id))


@router.post("/requests/{request_id}/notes", status_code=201)
def add_note(request_id: int, payload: NoteCreate, request: Request, db: Session = Depends(get_db),
             admin: User = Depends(require_admin)):
    found = reenrollment.get_request(db, request_id)
    note = reenrollment_tickets.add_note(db, found, admin, payload.message)
    _log(db, request, admin, "note_reenrollment_request", "Agregó una nota interna a una solicitud de rematrícula",
         {"request_id": found.id, "student_id": found.student_id})
    db.commit()
    return note


def _staff_payload(db: Session, found):
    return {**reenrollment.staff_request(found, db), "assignee": reenrollment_tickets.assignee_payload(found)}


def _transition(db: Session, request: Request, admin: User, request_id: int, status: str, action: str,
                description: str, reason: Optional[str] = None, message: Optional[str] = None):
    found = reenrollment.get_request(db, request_id)
    reenrollment.handle(db, found, admin, status, reason, message)
    _log(db, request, admin, action, description, {"request_id": found.id, "student_id": found.student_id,
                                                    "reason": reason})
    db.commit()
    return _staff_payload(db, found)


@router.post("/requests/{request_id}/complete")
def complete_request(request_id: int, request: Request, db: Session = Depends(get_db),
                     admin: User = Depends(require_admin)):
    return _transition(db, request, admin, request_id, "realizada", "complete_reenrollment_request",
                       "Marcó una rematrícula como realizada")


@router.post("/requests/{request_id}/observe")
def observe_request(request_id: int, payload: Observation, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_admin)):
    return _transition(db, request, admin, request_id, "observada", "observe_reenrollment_request",
                       "Observó una solicitud de rematrícula", payload.reason, payload.message.strip())


@router.post("/requests/{request_id}/reopen")
def reopen_request(request_id: int, request: Request, db: Session = Depends(get_db),
                   admin: User = Depends(require_admin)):
    found = reenrollment.get_request(db, request_id)
    if found.status == "pendiente":
        raise HTTPException(status_code=409, detail="La solicitud ya está pendiente")
    action, text = "reopen_reenrollment_request", "Reabrió una solicitud de rematrícula"
    if found.status != "anulada":
        return _transition(db, request, admin, request_id, "pendiente", action, text)
    found = reenrollment_annulment.restore(db, request_id, admin, datetime.utcnow())
    _log(db, request, admin, action, text, {"request_id": found.id, "student_id": found.student_id})
    db.commit()
    return _staff_payload(db, found)


@router.post("/requests/{request_id}/annul")
def annul_request(request_id: int, payload: Annulment, request: Request, db: Session = Depends(get_db),
                  admin: User = Depends(require_admin)):
    """Registro annuls a choice or a sent request with a reason: the seat is released and a paid one is ticketed."""
    found = reenrollment_annulment.annul(db, request_id, admin, payload.reason, datetime.utcnow())
    _log(db, request, admin, "annul_reenrollment_request", "Anuló una solicitud de rematrícula",
         {"request_id": found.id, "student_id": found.student_id, "reason": payload.reason.strip()})
    db.commit()
    return _staff_payload(db, found)
