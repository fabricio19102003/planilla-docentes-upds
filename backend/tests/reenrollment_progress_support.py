"""World and builders of the choose → pay → send tests (synthetic data only).

The window runs 01/12-20/12/2026 with 3 seat days and 5 days to pay after it closes (deadline 25/12). Both students
keep a Beca Fundador, so what each choice expects is «beca_fundador» plus the carnet universitario.
"""
from __future__ import annotations

import itertools
from datetime import date, datetime, time

import pytest

from app.models.student_portal import ReenrollmentRequest, ReenrollmentRequestEvent
from app.routers import financial_tickets_admin, migration_documents_admin, payments_admin, reenrollment_admin
from app.services import intensive_courses, migration_submissions, payment_cuts, reenrollment
from tests.cuts_support import apply_cut, map_plantilla
from tests.notification_support import student_notifications
from tests.payments_support import row, upload, xlsx
from tests.test_reenrollment_api import ADMIN, PORTAL, _cedula, _group, _ready, _student_token, _window
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as

START = date(2026, 12, 10)
FUND, DES, SIN, CARNET, ROT = "MED Beca Fundador", "MED Beca DESAFIO", "MED SIN BECA", "MED CARNET", "MEDICINAROT"
PLAN = (FUND, CARNET)
CONCEPTS = {FUND: "beca_fundador", DES: "beca_desafio", SIN: "sin_beca", CARNET: "carnet_universitario",
            ROT: "rotacion"}
TICKETS = "/api/admin/financial-tickets"


class Clock:
    """The one day every part of the flow sees (noon in Bolivia)."""

    def __init__(self, day: date = START):
        self.day = day

    def on(self, month_day: int, month: int = 12) -> None:
        self.day = date(2026, month, month_day)


@pytest.fixture
def clock(monkeypatch):
    current = Clock()

    class _Now(datetime):
        @classmethod
        def utcnow(cls):
            return datetime.combine(current.day, time(16, 0))

    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: current.day)
    for module in (reenrollment, payment_cuts, migration_submissions, financial_tickets_admin, reenrollment_admin,
                   migration_documents_admin, payments_admin, intensive_courses):
        monkeypatch.setattr(module, "datetime", _Now)
    return current


def paid_on(day: date, at: str = "10:00:00 a. m.") -> str:
    return f"{day:%d/%m/%Y} {at}"


@pytest.fixture
def flow(client, db_session, clock):
    """Two students without payments nor session: Ana and Luis, a group of 30 places and the mapped plantillas."""
    history = [("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
               ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026)]
    ana, luis = _load(db_session, "PBS-ANA", history), _load(db_session, "PBS-LUIS", history)
    main = _group(db_session, 3, "M-01")
    other = _group(db_session, 3, "N-01", shift="N")
    _ready(db_session, main, other)
    window = _window(client)
    for name, concept in CONCEPTS.items():
        if name in (FUND, DES, CARNET):
            response = map_plantilla(client, name, concept)
            assert response.status_code == 200, response.text
    tokens = {key: _student_token(client, student, paid=False, document=False)
              for key, student in (("ana", ana), ("luis", luis))}
    return Flow(client, db_session, clock, window, {"ana": ana, "luis": luis}, tokens, main, other)


class Flow:
    def __init__(self, client, db, clock, window, students, tokens, main, other):
        self.client, self.db, self.clock, self.window = client, db, clock, window
        self.students, self.tokens, self.main, self.other = students, tokens, main, other
        self._codes = itertools.count(1)

    # ── student ──
    def cedula(self, who="ana", status="aprobado"):
        return _cedula(self.db, self.students[who], status)

    def choose(self, who="ana", group=None, language=None, **lists):
        headers = {**_as(self.tokens[who]), **({"Accept-Language": language} if language else {})}
        return self.client.post(f"{PORTAL}/reenrollment/request", headers=headers,
                                json={"main_group_id": (group or self.main).id, **lists})

    def chosen(self, who="ana", document=True, **options) -> int:
        if document:
            self.cedula(who)
        response = self.choose(who, **options)
        assert response.status_code == 200, response.text
        return response.json()["id"]

    def cancel(self, who="ana"):
        return self.client.post(f"{PORTAL}/reenrollment/request/cancel", headers=_as(self.tokens[who]))

    def view(self, who="ana", language=None):
        headers = {**_as(self.tokens[who]), **({"Accept-Language": language} if language else {})}
        return self.client.get(f"{PORTAL}/reenrollment", headers=headers).json()

    def notices(self, who="ana", kind=None):
        kinds = [n for n in student_notifications(self.db, self.students[who], kind)]
        return [n for n in kinds if n.notification_type.startswith("reenrollment_")]

    def kinds(self, who="ana"):
        return [n.notification_type.removeprefix("reenrollment_") for n in self.notices(who)]

    # ── reading ──
    def request(self, request_id) -> ReenrollmentRequest:
        self.db.expire_all()
        return self.db.get(ReenrollmentRequest, request_id)

    def events(self, request_id):
        return [e.kind for e in self.db.query(ReenrollmentRequestEvent).filter_by(request_id=request_id)
                .order_by(ReenrollmentRequestEvent.id)]

    def tickets(self, status=None):
        params = {"status": status} if status else {}
        return [(t["kind"], t["status"], t["resolved_via"]) for t in
                self.client.get(TICKETS, params=params).json()["items"]]

    def waiting(self, **params):
        return self.client.get(f"{ADMIN}/waiting", params=params).json()

    # ── Finance ──
    def rows(self, plantilla, who="ana", paid=None, cuota="Cuota 1", monto=None):
        """A cuota of the student: paid on ``paid`` (a day or the report's text), else still pending."""
        stamp = paid_on(paid) if isinstance(paid, date) else paid
        number = next(self._codes)
        return row(plantilla=plantilla, document=self.students[who].document_number, code=f"{plantilla}-{who}-{cuota}",
                   cuota=cuota, estado="PAGADO" if stamp else "PENDIENTE", paid_at=stamp, monto=monto or f"{number}.00")

    def cut(self, *rows, complete=True, exported="today"):
        """One file per plantilla. A complete cut brings every mapped plantilla (a stranger fills the missing ones)."""
        by_plantilla: dict[str, list] = {}
        for values in rows:
            by_plantilla.setdefault(values[0], []).append(values)
        if complete:
            for name in (FUND, DES, CARNET):
                by_plantilla.setdefault(name, [row(plantilla=name, document="NADIE", code=f"{name}-NADIE")])
        day = self.clock.day if exported == "today" else exported
        return apply_cut(self.client, [(f"{name}.xlsx", xlsx(values)) for name, values in by_plantilla.items()],
                         **({"report_date": day.isoformat()} if day else {}))

    def one_file(self, *rows):
        response = upload(self.client, xlsx(list(rows)))
        assert response.status_code == 200, response.text
