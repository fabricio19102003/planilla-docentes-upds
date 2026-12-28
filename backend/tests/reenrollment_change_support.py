"""World and builders of the changes after a completed re-enrollment (synthetic data only).

Semester 3 has seven subjects. «good» keeps a Beca Fundador (825 x 5); «failing» retakes LIN 0130 and MRF-0100 of the
first semester and has no beca. Prices of 2027/1: sin beca 1650, Diferenciado 20% 1320, 50% 825, reprobadas 240/480,
all of them in five cuotas.
"""
from __future__ import annotations

from datetime import datetime, time, timedelta

import pytest

from app.models.reenrollment_changes import ReenrollmentChange
from app.models.student_portal import ReenrollmentRequest
from app.services import reenrollment
from tests.cuts_support import map_plantilla
from tests.notification_support import student_notifications
from tests.payments_support import row, upload, xlsx
from tests.test_reenrollment_api import ADMIN, PORTAL, TODAY, _assign, _group, _ready, _student_token, _window
from tests.test_reenrollment_clashes import _add_block
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as

T = time
STAFF = f"{ADMIN}/changes"
MINE = f"{PORTAL}/reenrollment/changes"
TICKETS = "/api/admin/financial-tickets"
REASON = "Trabajo por las mañanas"
REGULAR = ["FUN 0300", "FUN 0310", "CIR 0300", "SCP 0300", "INF 0310", "CBC 0300", "LIN 0330"]
BECA, SIN, DIF20, DIF50, REPROBADA, CARNET = (
    "MED Beca Fundador", "MED SIN BECA", "MEDICINA 20 OFF DIFERENCIADO", "MEDICINA 50 OFF DIFERENCIADO",
    "MEDICINA REPROBADA1", "MED CARNET")
REPROBADA2 = "MEDICINA REPROBADA2"
CONCEPTS = {BECA: "beca_fundador", SIN: "sin_beca", DIF20: "dif_20", DIF50: "dif_50", REPROBADA: "reprobada_1",
            CARNET: "carnet_universitario", "MEDICINA REPROBADA2": "reprobada_2"}


@pytest.fixture
def today(monkeypatch):
    current = {"day": TODAY}
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: current["day"])
    return current


@pytest.fixture
def world(client, db_session, today, finance_in_order):
    passed = [("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026), ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026)]
    failed = [("Inglés Técnico I LIN-0130", "Reprobado", 40, I_2026),
              ("Anatomía Humana I MRF-0100", "Reprobado", 40, I_2026), *passed]
    students = {"good": _load(db_session, "CH-GOOD", passed), "failing": _load(db_session, "CH-FAIL", failed),
                "third": _load(db_session, "CH-THIRD", passed)}
    groups = {
        "a": _group(db_session, 3, "M-01"), "b": _group(db_session, 3, "M-02"),
        "clash": _group(db_session, 3, "M-03"), "last": _group(db_session, 3, "M-04", capacity=1),
        "unready": _group(db_session, 3, "X-05"),
        "r1": _group(db_session, 1, "M-01"), "r2": _group(db_session, 1, "M-02"),
        "r_clash": _group(db_session, 1, "M-03"), "semester4": _group(db_session, 4, "M-06"),
    }
    _ready(db_session, *(g for key, g in groups.items() if key != "unready"))
    for key, weekday in (("a", "monday"), ("b", "wednesday"), ("clash", "tuesday"), ("last", "thursday")):
        _add_block(db_session, groups[key], "FUN 0300", "Fisiología", weekday, T(10, 0), T(12, 0))
    for key, weekday, start in (("r1", "tuesday", 14), ("r2", "friday", 14), ("r_clash", "monday", 11)):
        _add_block(db_session, groups[key], "LIN 0130", "Inglés Técnico I", weekday, T(start, 0), T(start + 2, 0))
    _add_block(db_session, groups["r1"], "MRF 0100", "Anatomía Humana I", "saturday", T(8, 0), T(10, 0))
    window = _window(client)
    for name, concept in CONCEPTS.items():
        assert map_plantilla(client, name, concept).status_code == 200
    tokens = {key: _student_token(client, student, paid=False) for key, student in students.items()}
    return World(client, db_session, today, window, students, tokens, groups)


class World:
    def __init__(self, client, db, today, window, students, tokens, groups):
        self.client, self.db, self.today, self.window = client, db, today, window
        self.students, self.tokens, self.groups = students, tokens, groups
        self._codes = 0

    def pay(self, who, plantilla, monto):
        self._codes += 1
        content = xlsx([row(plantilla=plantilla, document=self.students[who].document_number, monto=f"{monto}.00",
                            code=f"CH-{who}-{self._codes}")])
        assert upload(self.client, content).status_code == 200

    def dates(self, group=None, withdraw=None):
        body = {"starts_on": self.window["starts_on"], "ends_on": self.window["ends_on"],
                "group_changes_until": group, "withdrawals_until": withdraw}
        response = self.client.put(f"{ADMIN}/windows/{self.window['id']}", json=body)
        assert response.status_code == 200, response.text
        return response.json()

    def open_dates(self):
        until = (self.today["day"] + timedelta(days=20)).isoformat()
        return self.dates(until, until)

    def completed(self, who="good", group="a", plantilla=BECA, monto=825, regular=None, recursado=None,
                  complete=True) -> int:
        """A request sent with this choice and paid, with its retakes in «r1», completed by Registro."""
        self.pay(who, plantilla, monto)
        body = {"main_group_id": self.groups[group].id}
        if regular is not None:
            body["regular"] = regular
        if recursado is not None:
            body["recursado"] = recursado
        sent = self.client.post(f"{PORTAL}/reenrollment/request", headers=self.as_(who), json=body)
        assert sent.status_code == 200, sent.text
        request_id = sent.json()["id"]
        for item in sent.json()["items"]:
            _assign(self.client, request_id, item["subject_code"], self.groups["r1"])
        if complete:
            done = self.client.post(f"{ADMIN}/requests/{request_id}/complete")
            assert done.status_code == 200, done.text
        return request_id

    # ── student ──
    def as_(self, who, language=None):
        return {**_as(self.tokens[who]), **({"Accept-Language": language} if language else {})}

    def view(self, who="good", language=None):
        return self.client.get(f"{PORTAL}/reenrollment", headers=self.as_(who, language)).json()

    def options(self, who="good", language=None):
        return self.client.get(f"{MINE}/options", headers=self.as_(who, language))

    def ask(self, who="good", group="b", item=None, language=None, reason=REASON):
        target = {"scope": "item" if item else "main", "item_id": item, "group_id": self.groups[group].id}
        return self.client.post(MINE, headers=self.as_(who, language),
                                json={"kind": "cambio_grupo", "target": target, "reason": reason})

    def withdraw(self, who="failing", codes=("LIN 0130",), reason=REASON):
        return self.client.post(MINE, headers=self.as_(who),
                                json={"kind": "retiro_materia", "subject_codes": list(codes), "reason": reason})

    def cancel(self, change_id, who="good"):
        return self.client.post(f"{MINE}/{change_id}/cancel", headers=self.as_(who))

    # ── staff ──
    def staff_ask(self, request_id, group="b", codes=None, reason=REASON):
        body = {"request_id": request_id, "reason": reason}
        if codes:
            body |= {"kind": "retiro_materia", "subject_codes": list(codes)}
        else:
            body |= {"kind": "cambio_grupo", "target": {"scope": "main", "group_id": self.groups[group].id}}
        return self.client.post(STAFF, json=body)

    def complete(self, change_id, done=True):
        return self.client.post(f"{STAFF}/{change_id}/complete", json={"saads_done": done})

    def reject(self, change_id, reason="Ya no hay tiempo"):
        return self.client.post(f"{STAFF}/{change_id}/reject", json={"reason": reason})

    def detail(self, change_id):
        return self.client.get(f"{STAFF}/{change_id}").json()

    def request_detail(self, request_id):
        return self.client.get(f"{ADMIN}/requests/{request_id}").json()

    # ── reading ──
    def request(self, request_id) -> ReenrollmentRequest:
        self.db.expire_all()
        return self.db.get(ReenrollmentRequest, request_id)

    def change(self, change_id) -> ReenrollmentChange:
        self.db.expire_all()
        return self.db.get(ReenrollmentChange, change_id)

    def taken(self, *keys):
        found = reenrollment._taken(self.db, [self.groups[k].id for k in keys])
        return tuple(found.get(self.groups[k].id, 0) for k in keys)

    def notices(self, who="good"):
        return [n for n in student_notifications(self.db, self.students[who])
                if n.notification_type.startswith("reenrollment_change_")]


def created(response) -> dict:
    assert response.status_code == 201, response.text
    return response.json()


def refusal(response) -> tuple[int, str]:
    return response.status_code, response.json()["detail"]


def day(value: datetime) -> str:
    return f"{value:%d/%m/%Y}"
