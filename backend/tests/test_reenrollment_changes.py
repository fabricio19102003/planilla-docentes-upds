"""Changes after a completed re-enrollment (enrollment-changes C1-C9, C12): asking, places, completing and what both
sides read."""
from __future__ import annotations

from datetime import date, time, timedelta

import pytest

from app.models.activity_log import ActivityLog
from app.models.reenrollment_changes import ReenrollmentChange
from app.models.user import User
from app.services import reenrollment, reenrollment_change_rules as rules, reenrollment_changes
from app.services.auth_service import auth_service
from tests.reenrollment_change_support import (  # noqa: F401  (fixtures)
    REASON, REGULAR, SIN, STAFF, created, refusal, today, world,
)
from tests.test_reenrollment_api import ADMIN, PORTAL, _assign, _group, _ready, _student_token
from tests.test_reenrollment_clashes import _add_block
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as

CHANGE_KEYS = {"id", "kind", "status", "reason", "created_at", "created_by_staff", "before", "after", "amounts",
               "under_review", "applied_amount", "amount_unchanged", "resolution_reason", "resolved_at"}


def _blocks(world, who="good"):
    schedule = world.client.get(f"{PORTAL}/schedule", headers=world.as_(who)).json()
    return {(e["subject_code"], e["group_code"], e["weekday"]) for e in schedule["entries"]}


# ── C1-C3 · One ticket per change, the request stays completed ───────────────

def test_a_student_asks_and_cancels_while_the_request_stays_completed(world):
    world.open_dates()
    request_id = world.completed()
    before = world.request_detail(request_id)

    change = created(world.ask())

    assert set(change) == CHANGE_KEYS
    assert (change["kind"], change["status"], change["reason"], change["created_by_staff"]) == (
        "cambio_grupo", "pendiente", REASON, False)
    assert change["before"] == {"main_group": {"id": world.groups["a"].id, "code": "M-01", "shift": "M"}}
    assert change["after"] == {"main_group": {"id": world.groups["b"].id, "code": "M-02", "shift": "M"}}
    assert (change["amounts"], change["resolved_at"]) == (None, None)
    request = world.request(request_id)
    assert (request.status, request.main_group_id, request.handled_at.isoformat()) == (
        "realizada", world.groups["a"].id, before["handled_at"])
    assert world.client.get(f"{PORTAL}/reenrollment/receipt.pdf", headers=world.as_("good")).status_code == 200
    changes = world.view()["changes"]
    assert (changes["current"]["id"], changes["history"], changes["can_change_group"], changes["blocked_reason"]) == (
        change["id"], [], False, rules.BLOCKED_PENDING)

    cancelled = world.cancel(change["id"])

    assert (cancelled.status_code, cancelled.json()["status"]) == (200, "cancelado")
    assert world.taken("a", "b") == (1, 0)
    changes = world.view()["changes"]
    assert (changes["current"], [c["status"] for c in changes["history"]]) == (None, ["cancelado"])
    assert refusal(world.cancel(change["id"])) == (409, reenrollment_changes.ALREADY_RESOLVED)


def test_only_one_change_is_pending_and_the_request_cannot_be_reopened_meanwhile(world):
    world.open_dates()
    request_id = world.completed()
    change = created(world.ask())

    assert refusal(world.ask(group="clash")) == (409, rules.PENDING_EXISTS)
    assert refusal(world.staff_ask(request_id, group="b")) == (409, rules.PENDING_EXISTS)
    reopened = world.client.post(f"{ADMIN}/requests/{request_id}/reopen")
    observed = world.client.post(f"{ADMIN}/requests/{request_id}/observe",
                                 json={"reason": "otro", "message": "Falta un documento"})
    assert refusal(reopened) == refusal(observed) == (409, reenrollment.RESOLVE_CHANGE_FIRST)
    assert world.request(request_id).status == "realizada"

    assert world.reject(change["id"]).status_code == 200
    assert world.client.post(f"{ADMIN}/requests/{request_id}/reopen").status_code == 200


def test_the_database_refuses_a_second_pending_change(world, db_session):
    world.open_dates()
    request_id = world.completed()
    created(world.ask())
    original = db_session.query(ReenrollmentChange).one()
    copy = {c.name: getattr(original, c.name) for c in ReenrollmentChange.__table__.columns if c.name != "id"}

    with pytest.raises(Exception, match="(?i)unique"):
        with db_session.begin_nested():
            db_session.add(ReenrollmentChange(**copy))
    assert db_session.query(ReenrollmentChange).filter_by(request_id=request_id).count() == 1


def test_a_student_only_sees_and_cancels_their_own_changes(world):
    world.open_dates()
    world.completed()
    world.completed("third")
    change = created(world.ask())

    assert refusal(world.cancel(change["id"], "third")) == (404, reenrollment_changes.NOT_FOUND)
    assert world.view("third")["changes"]["current"] is None
    assert world.client.get(STAFF, headers=world.as_("good")).status_code == 401


@pytest.mark.parametrize("reason", ["", "abcd", "x" * 501, "    a    "])
def test_the_reason_has_five_to_five_hundred_characters(world, reason):
    world.open_dates()
    request_id = world.completed()

    assert refusal(world.ask(reason=reason)) == (422, rules.BAD_REASON)
    assert refusal(world.staff_ask(request_id, reason=reason)) == (422, rules.BAD_REASON)
    assert world.view()["changes"]["history"] == []


def test_a_request_that_is_not_completed_takes_no_change(world):
    world.open_dates()
    request_id = world.completed(complete=False)

    assert refusal(world.ask()) == (409, rules.NOT_COMPLETED)
    assert refusal(world.staff_ask(request_id)) == (409, rules.NOT_COMPLETED)
    assert refusal(world.options()) == (409, rules.BLOCKED_NOT_COMPLETED)
    changes = world.view()["changes"]
    assert (changes["can_change_group"], changes["can_withdraw"], changes["blocked_reason"]) == (
        False, False, rules.BLOCKED_NOT_COMPLETED)


# ── C4 · Kind x who asks x date ──────────────────────────────────────────────

GROUP, WITHDRAWAL = "cambio_grupo", "retiro_materia"
UNTIL = date(2026, 12, 28)
DATE_CASES = [
    (GROUP, "student", -1, None), (GROUP, "student", 0, None),
    (GROUP, "student", 1, "El plazo para pedir el cambio de grupo terminó el 28/12/2026: acércate a Registro"),
    (GROUP, "student", None, rules.NO_GROUP_DATE),
    (WITHDRAWAL, "student", -1, None), (WITHDRAWAL, "student", 0, None),
    (WITHDRAWAL, "student", 1,
     "El plazo para pedir el retiro de materias terminó el 28/12/2026: acércate a Registro"),
    (WITHDRAWAL, "student", None, rules.NO_WITHDRAWAL_DATE),
    (GROUP, "staff", -1, None), (GROUP, "staff", 0, None), (GROUP, "staff", 1, None), (GROUP, "staff", None, None),
    (WITHDRAWAL, "staff", -1, None), (WITHDRAWAL, "staff", 0, None), (WITHDRAWAL, "staff", 1, None),
    (WITHDRAWAL, "staff", None, None),
]


@pytest.mark.parametrize("kind, who, offset, expected", DATE_CASES)
def test_the_student_asks_until_the_last_day_and_registro_any_day(world, kind, who, offset, expected):
    """``offset``: today minus the last day; none means no date. The window itself closed on 20/12."""
    request_id = world.completed("failing", plantilla=SIN, monto=1650)
    until = None if offset is None else UNTIL.isoformat()
    # The other kind's date stays open: each kind reads its own.
    other = date(2027, 6, 1).isoformat()
    world.dates(until if kind == GROUP else other, until if kind == WITHDRAWAL else other)
    world.today["day"] = UNTIL + timedelta(days=offset or 0)

    if who == "student":
        response = world.ask("failing") if kind == GROUP else world.withdraw()
    else:
        response = world.staff_ask(request_id, codes=["LIN 0130"] if kind == WITHDRAWAL else None)

    if expected is None:
        assert created(response)["created_by_staff"] is (who == "staff")
    else:
        assert refusal(response) == (409, expected)
        assert world.db.query(ReenrollmentChange).count() == 0
    if who == "student":
        flag = "can_change_group" if kind == GROUP else "can_withdraw"
        changes = world.view("failing")["changes"]
        assert changes["group_until" if kind == GROUP else "withdraw_until"] == until
        assert changes[flag] is False  # pending, past or without date
        if expected is not None:
            assert changes["can_withdraw" if kind == GROUP else "can_change_group"] is True


def test_the_portal_says_why_nothing_can_be_asked(world):
    world.completed()

    assert world.view()["changes"]["blocked_reason"] == rules.BLOCKED_NO_DATES
    assert world.view(language="pt-BR")["changes"]["blocked_reason"] == (
        "As mudanças não estão habilitadas no portal: procure o Registro.")
    world.dates("2026-12-09", "2026-12-09")
    assert world.view()["changes"]["blocked_reason"] == rules.BLOCKED_PASSED
    world.dates("2026-12-10", None)
    changes = world.view()["changes"]
    assert (changes["can_change_group"], changes["can_withdraw"], changes["blocked_reason"]) == (True, False, None)


def test_registro_edits_the_two_dates_and_an_absent_one_is_kept(world):
    saved = world.dates("2027-01-15", "2027-02-01")
    assert (saved["group_changes_until"], saved["withdrawals_until"]) == ("2027-01-15", "2027-02-01")
    body = {"starts_on": world.window["starts_on"], "ends_on": world.window["ends_on"]}
    kept = world.client.put(f"{ADMIN}/windows/{world.window['id']}", json=body).json()
    assert (kept["group_changes_until"], kept["withdrawals_until"]) == ("2027-01-15", "2027-02-01")
    cleared = world.client.put(f"{ADMIN}/windows/{world.window['id']}", json={**body, "withdrawals_until": None}).json()
    assert (cleared["group_changes_until"], cleared["withdrawals_until"]) == ("2027-01-15", None)
    created_window = world.client.post(f"{ADMIN}/windows", json={**body, "term_code": "II/2027"})
    assert created_window.status_code in (201, 409)  # II/2027 has no ready groups


# ── C5 · Groups offered and places ───────────────────────────────────────────

def test_the_options_offer_ready_groups_of_the_semester_with_places_and_name_clashes(world):
    world.open_dates()
    world.completed("third", group="last")  # fills the group of one place
    world.completed("failing", plantilla=SIN, monto=1650)

    options = world.options("failing").json()

    main = options["main"]
    assert main["current"] == {"id": world.groups["a"].id, "code": "M-01", "shift": "M"}
    assert [(g["code"], g["places"], g["clashes"]) for g in main["groups"]] == [("M-02", 30, []), ("M-03", 30, [])]
    items = {i["code"]: i for i in options["items"]}
    assert set(items) == {"LIN 0130", "MRF 0100"}
    lin = items["LIN 0130"]
    assert (lin["current"]["code"], lin["current"]["id"]) == ("M-01", world.groups["r1"].id)
    clashes = {g["code"]: g["clashes"] for g in lin["groups"]}
    assert clashes["M-02"] == []
    assert clashes["M-03"] == [
        "Choque de horario: Fisiología (M-01) y Inglés Técnico I (M-03) el lunes de 11:00 a 12:00"]
    assert {(w["code"], w["kind"]) for w in options["withdrawable"]} == {
        *((code, "regular") for code in REGULAR), ("LIN 0130", "recursado"), ("MRF 0100", "recursado")}
    translated = world.options("failing", language="pt-BR").json()["items"]
    assert any("Conflito de horário" in c for i in translated for g in i["groups"] for c in g["clashes"])


@pytest.mark.parametrize("group, detail", [
    ("a", reenrollment.GROUP_UNCHANGED), ("semester4", reenrollment.GROUP_WRONG_SEMESTER),
    ("unready", reenrollment.GROUP_NOT_ENABLED),
])
def test_a_group_that_cannot_take_the_student_is_refused(world, group, detail):
    world.open_dates()
    world.completed()

    assert refusal(world.ask(group=group)) == (422, detail)
    assert world.db.query(ReenrollmentChange).count() == 0


def test_a_retake_changes_group_without_clashing(world):
    world.open_dates()
    request_id = world.completed("failing", plantilla=SIN, monto=1650)
    item = next(i for i in world.request_detail(request_id)["items"] if i["subject_code"] == "LIN 0130")

    refused = world.ask("failing", group="r_clash", item=item["id"])
    assert refused.status_code == 422 and refused.json()["detail"].startswith("Choque de horario")
    change = created(world.ask("failing", group="r2", item=item["id"]))

    assert change["before"]["items"] == [{"code": "LIN 0130", "name": item["subject_name"], "group": {
        "id": world.groups["r1"].id, "code": "M-01", "shift": "M"}}]
    assert change["after"]["items"][0]["group"]["id"] == world.groups["r2"].id
    assert world.taken("r1", "r2") == (1, 1)
    assert world.complete(change["id"]).status_code == 200
    assert world.taken("r1", "r2") == (1, 1)  # MRF 0100 stays in r1
    assert ("LIN 0130", "M-02", "friday") in _blocks(world, "failing")
    assert ("LIN 0130", "M-01", "tuesday") not in _blocks(world, "failing")


def test_two_students_never_get_the_last_place(world):
    world.open_dates()
    first = world.completed()
    world.completed("third")

    change = created(world.ask(group="last"))

    assert refusal(world.ask("third", group="last")) == (409, "El grupo M-04 ya no tiene cupos")
    assert world.taken("a", "last") == (2, 1)  # the old place is kept
    assert [g["code"] for g in world.options("third").json()["main"]["groups"]] == ["M-02", "M-03"]
    # The reserved place also counts for a choice still to be made, and for what Registro sees.
    chosen = world.client.post(f"{PORTAL}/reenrollment/request", headers=world.as_("failing"),
                               json={"main_group_id": world.groups["last"].id})
    assert refusal(chosen) == (409, "El grupo M-04 ya no tiene cupos")
    offered = world.view("failing")["main_groups"]
    assert next(g for g in offered if g["code"] == "M-04")["free"] == 0
    seen = world.client.get(f"{ADMIN}/requests/{first}/groups").json()["groups"]
    assert next(g for g in seen if g["code"] == "M-04")["free"] == 1  # their own reservation is not against them


@pytest.mark.parametrize("outcome, old, new", [
    (None, 1, 1), ("complete", 0, 1), ("reject", 1, 0), ("cancel", 1, 0),
])
def test_places_follow_what_happens_to_the_change(world, outcome, old, new):
    world.open_dates()
    world.completed()
    change = created(world.ask(group="last"))

    if outcome == "cancel":
        assert world.cancel(change["id"]).status_code == 200
    elif outcome:
        assert getattr(world, outcome)(change["id"]).status_code == 200

    assert world.taken("a", "last") == (old, new)
    world.completed("third")
    assert world.ask("third", group="last").status_code == (409 if new else 201)


# ── C6 · Never without subjects ──────────────────────────────────────────────

def test_a_withdrawal_that_leaves_only_pendientes_is_refused(world, db_session):
    passed = [("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026), ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
              ("Caso Básico Clínico Integrador II CBC-0200", "Retirado", 0, I_2026)]
    student = _load(db_session, "CH-PEND", passed)
    world.students["pending"] = student
    world.tokens["pending"] = _student_token(world.client, student, paid=False)
    second = _group(db_session, 2, "M-01")
    _ready(db_session, second)
    world.groups["second"] = second
    world.open_dates()
    world.pay("pending", SIN, 1650)
    body = {"main_group_id": world.groups["a"].id, "regular": REGULAR[:2]}
    sent = world.client.post(f"{PORTAL}/reenrollment/request", headers=world.as_("pending"), json=body)
    assert sent.status_code == 200, sent.text
    request_id = sent.json()["id"]
    _assign(world.client, request_id, "CBC 0200", second)
    done = world.client.post(f"{ADMIN}/requests/{request_id}/complete")
    assert done.status_code == 200, done.text
    assert refusal(world.withdraw("pending", REGULAR[:2])) == (422, reenrollment_changes.ALL_WITHDRAWN)
    assert refusal(world.staff_ask(request_id, codes=REGULAR[:2])) == (422, reenrollment_changes.ALL_WITHDRAWN_STAFF)
    assert db_session.query(ReenrollmentChange).count() == 0
    assert world.options("pending").json()["codeless_regular"] == 0
    created(world.withdraw("pending", [REGULAR[0], "CBC 0200"]))


def test_withdrawing_every_subject_is_refused(world):
    world.open_dates()
    request_id = world.completed("failing", plantilla=SIN, monto=1650)
    every = [*REGULAR, "LIN 0130", "MRF 0100"]

    assert refusal(world.withdraw(codes=every)) == (422, reenrollment_changes.ALL_WITHDRAWN)
    assert refusal(world.staff_ask(request_id, codes=every)) == (422, reenrollment_changes.ALL_WITHDRAWN_STAFF)
    assert refusal(world.withdraw(codes=[])) == (422, reenrollment_changes.SUBJECTS_REQUIRED)
    assert refusal(world.withdraw(codes=["ZZZ 0000"])) == (422, "La materia ZZZ 0000 no está en la solicitud")
    assert world.db.query(ReenrollmentChange).count() == 0


def test_every_subject_with_a_code_can_leave_while_one_without_a_code_stays(world):
    world.open_dates()
    request_id = world.completed()
    request = world.request(request_id)
    elective = {"code": None, "name": "Electiva I", "semester": 3}  # an elective slot without a subject fixed yet
    request.snapshot = {**request.snapshot, "regular": [*request.snapshot["regular"], elective]}
    world.db.flush()

    assert elective["name"] not in {w["name"] for w in world.options().json()["withdrawable"]}
    change = created(world.withdraw("good", REGULAR))

    assert change["after"]["subjects"] == [{"code": None, "name": "Electiva I"}]
    assert world.complete(change["id"]).status_code == 200
    assert world.request(request_id).snapshot["regular"] == [elective]


# ── C8 · Completing ──────────────────────────────────────────────────────────

def test_completing_a_group_change_moves_the_student_everywhere(world):
    world.open_dates()
    request_id = world.completed()
    change = created(world.ask())
    assert ("FUN 0300", "M-01", "monday") in _blocks(world)

    done = world.complete(change["id"])

    assert done.status_code == 200, done.text
    assert (done.json()["status"], done.json()["blocks"]) == ("realizado", [])
    request = world.request(request_id)
    assert (request.status, request.main_group_id) == ("realizada", world.groups["b"].id)
    assert world.view()["request"]["main_group"]["code"] == "M-02"
    assert _blocks(world) >= {("FUN 0300", "M-02", "wednesday")} and ("FUN 0300", "M-01", "monday") not in _blocks(world)
    assert world.taken("a", "b") == (0, 1)
    assert refusal(world.complete(change["id"])) == (409, reenrollment_changes.ALREADY_RESOLVED)
    assert refusal(world.reject(change["id"])) == (409, reenrollment_changes.ALREADY_RESOLVED)


def _shrink(world):
    world.completed("third", group="b")
    world.groups["b"].expected_size = 1
    world.db.flush()


def _disable(world):
    world.groups["b"].active = False
    world.db.flush()


def _clash(world):
    _add_block(world.db, world.groups["b"], "FUN 0310", "Bioquímica", "wednesday", time(11, 0), time(13, 0))


def _reopened(world):
    request = world.db.query(ReenrollmentChange).one().request
    request.status = "pendiente"
    world.db.flush()


def _moved(world):
    change = world.db.query(ReenrollmentChange).one()
    change.request.main_group_id = world.groups["clash"].id
    world.db.flush()


@pytest.mark.parametrize("break_it, status, detail", [
    (_shrink, 409, "El grupo M-02 ya no tiene cupos"),
    (_disable, 422, reenrollment.GROUP_NOT_ENABLED),
    (_clash, 422, "Choque de horario: Bioquímica (M-02) y Fisiología (M-02) el miércoles de 11:00 a 12:00"),
    (_reopened, 409, rules.NOT_COMPLETED),
    (_moved, 409, reenrollment_changes.GROUP_MOVED),
])
def test_completing_applies_nothing_when_something_no_longer_holds(world, break_it, status, detail):
    world.open_dates()
    request_id = world.completed()
    regular = REGULAR
    change = created(world.ask())
    break_it(world)
    before = world.request(request_id).main_group_id

    response = world.complete(change["id"])

    if break_it is _clash:
        assert response.status_code == status and response.json()["detail"].startswith("Choque de horario")
    else:
        assert refusal(response) == (status, detail)
    assert world.detail(change["id"])["blocks"] == [response.json()["detail"]]
    assert world.change(change["id"]).status == "pendiente"
    assert world.request(request_id).main_group_id == before
    assert [s["code"] for s in world.request(request_id).snapshot["regular"]] == regular
    assert [n.notification_type for n in world.notices()] == ["reenrollment_change_received"]


def test_completing_needs_the_confirmation_that_the_saads_was_changed(world):
    world.open_dates()
    world.completed()
    change = created(world.ask())

    assert refusal(world.complete(change["id"], done=False)) == (422, reenrollment_changes.SAADS_REQUIRED)
    assert refusal(world.client.post(f"{STAFF}/{change['id']}/complete", json={})) == (
        422, reenrollment_changes.SAADS_REQUIRED)
    assert world.change(change["id"]).status == "pendiente"


def _item_gone(world):
    change = world.db.query(ReenrollmentChange).one()
    change.request.items = [i for i in change.request.items if i.subject_code != "LIN 0130"]
    world.db.flush()


def _other_semester(world):
    world.groups["r2"].semester = 2
    world.db.flush()


@pytest.mark.parametrize("break_it, status, detail", [
    (_item_gone, 409, reenrollment_changes.ITEM_NOT_FOUND),
    (_other_semester, 422, "El grupo de LIN 0130 debe ser del semestre 1"),
])
def test_completing_a_retake_checks_its_subject_and_semester_again(world, break_it, status, detail):
    world.open_dates()
    request_id = world.completed("failing", plantilla=SIN, monto=1650)
    item = next(i for i in world.request_detail(request_id)["items"] if i["subject_code"] == "LIN 0130")
    change = created(world.ask("failing", group="r2", item=item["id"]))
    break_it(world)
    world.db.expire_all()

    assert refusal(world.complete(change["id"])) == (status, detail)
    assert world.change(change["id"]).status == "pendiente"


def _subject_gone(world):
    change = world.db.query(ReenrollmentChange).one()
    change.request.items = [i for i in change.request.items if i.subject_code != "LIN 0130"]
    world.db.flush()


def _only_that_subject_left(world):
    request = world.db.query(ReenrollmentChange).one().request
    request.snapshot = {**request.snapshot, "regular": []}
    request.items = [i for i in request.items if i.subject_code == "LIN 0130"]
    world.db.flush()


@pytest.mark.parametrize("break_it, status, detail", [
    (_subject_gone, 422, "La materia LIN 0130 no está en la solicitud"),
    (_only_that_subject_left, 422, reenrollment_changes.ALL_WITHDRAWN_STAFF),
    (_reopened, 409, rules.NOT_COMPLETED),
])
def test_completing_a_withdrawal_applies_nothing_when_it_no_longer_fits(world, break_it, status, detail):
    world.open_dates()
    request_id = world.completed("failing", plantilla=SIN, monto=1650)
    change = created(world.withdraw())
    break_it(world)
    world.db.expire_all()
    before = [i.subject_code for i in world.request(request_id).items]

    assert refusal(world.complete(change["id"])) == (status, detail)
    assert world.change(change["id"]).status == "pendiente"
    assert [i.subject_code for i in world.request(request_id).items] == before


def test_refusals_reach_the_student_in_their_language(world):
    world.completed()

    assert refusal(world.ask(language="pt-BR")) == (
        409, "A mudança de turma não está habilitada no portal: procure o Registro")


# ── C9 · Notices ─────────────────────────────────────────────────────────────

def test_the_student_is_told_when_the_change_is_received_completed_and_rejected(world):
    world.open_dates()
    request_id = world.completed()
    first = created(world.ask())
    world.reject(first["id"], "El grupo se cerrará")
    second = created(world.staff_ask(request_id))
    world.complete(second["id"])

    notices = world.notices()

    assert [n.notification_type for n in notices] == [
        "reenrollment_change_received", "reenrollment_change_rejected", "reenrollment_change_received",
        "reenrollment_change_completed"]
    assert {n.url for n in notices} == {"/estudiante/rematricula"}
    assert world.db.query(ActivityLog).filter_by(action="reject_reenrollment_change").count() == 1
    assert notices[1].message.endswith("Motivo: El grupo se cerrará")
    translated = world.client.get(f"{PORTAL}/notifications", headers=world.as_("good", "pt-BR")).json()
    titles = {n["title"] for n in translated if n["notification_type"].startswith("reenrollment_change_")}
    assert titles == {"Recebemos seu pedido de mudança", "Seu pedido de mudança foi recusado",
                      "Sua mudança foi realizada"}
    history = world.view()["changes"]["history"]
    assert [(c["status"], c["resolution_reason"]) for c in history] == [
        ("realizado", None), ("rechazado", "El grupo se cerrará")]


@pytest.mark.parametrize("reason", ["", "no"])
def test_rejecting_needs_a_reason(world, reason):
    world.open_dates()
    world.completed()
    change = created(world.ask())

    assert refusal(world.reject(change["id"], reason)) == (422, rules.BAD_REASON)
    assert world.change(change["id"]).status == "pendiente"


# ── C11, C13 · The staff board, history and permissions ──────────────────────

def test_the_board_filters_counts_assigns_and_keeps_the_history(world):
    world.open_dates()
    request_id = world.completed()
    other = world.completed("third")
    first = created(world.ask())
    world.cancel(first["id"])
    second = created(world.ask())
    third = created(world.staff_ask(other, group="clash"))
    admin = world.db.query(User).filter(User.ci == "TEST_ADMIN_9999").one()
    ids = lambda **params: [c["id"] for c in world.client.get(STAFF, params=params).json()["items"]]  # noqa: E731

    assert ids() == [second["id"], third["id"]]
    assert ids(status="cancelado") == [first["id"]]
    assert ids(search="CH-THIRD") == [third["id"]]
    assert ids(kind="retiro_materia") == []
    assert ids(page=2, page_size=1) == [third["id"]]
    assert ids(assignee="none") == [second["id"], third["id"]]
    assert ids(window_id=world.window["id"]) == [second["id"], third["id"]]
    assert world.client.get(f"{STAFF}/pending-count").json() == {"count": 2}

    taken = world.client.put(f"{STAFF}/{second['id']}/assignee", json={"user_id": admin.id})
    assert taken.json()["assignee"] == {"id": admin.id, "full_name": admin.full_name}
    assert ids(assignee="me") == [second["id"]]
    assert world.client.post(f"{STAFF}/{second['id']}/notes", json={"message": "Llamar"}).status_code == 201
    world.complete(second["id"])

    row = world.client.get(STAFF, params={"status": "realizado"}).json()["items"][0]
    assert (row["request_id"], row["student"]["document_number"], row["assignee"]["id"]) == (
        request_id, "CH-GOOD", admin.id)
    detail = world.detail(second["id"])
    assert [(e["kind"], e["actor_name"] == admin.full_name) for e in detail["events"]] == [
        ("created", False), ("assigned", True), ("note", True), ("completed", True)]
    actions = {a for (a,) in world.db.query(ActivityLog.action).filter(ActivityLog.action.like("%reenrollment_change"))}
    assert actions == {f"{verb}_reenrollment_change" for verb in (
        "request", "cancel", "create", "assign", "note", "complete")}
    listed = world.request_detail(request_id)["changes"]
    assert [(c["id"], c["status"]) for c in listed] == [(second["id"], "realizado"), (first["id"], "cancelado")]
    assert "Llamar" not in str(world.view())


def test_the_board_loads_a_page_with_a_fixed_number_of_queries(world, db_session):
    world.open_dates()
    world.completed()
    world.completed("third")
    created(world.ask())

    def statements(path, **kw):
        seen = []
        from sqlalchemy import event
        record = lambda *args: seen.append(args[2])  # noqa: E731
        event.listen(db_session.get_bind(), "before_cursor_execute", record)
        try:
            db_session.expire_all()
            assert world.client.get(path, **kw).status_code == 200
        finally:
            event.remove(db_session.get_bind(), "before_cursor_execute", record)
        return len(seen)

    board, page = statements(STAFF), statements(f"{PORTAL}/reenrollment", headers=world.as_("good"))
    created(world.ask("third", group="clash"))
    world.cancel(world.view("good")["changes"]["current"]["id"])
    created(world.ask())

    assert statements(STAFF) == board
    assert statements(f"{PORTAL}/reenrollment", headers=world.as_("good")) == page


@pytest.mark.parametrize("method, path", [
    ("get", ""), ("get", "/pending-count"), ("get", "/1"), ("post", ""), ("get", "/options?request_id=1"),
    ("post", "/1/complete"), ("post", "/1/reject"), ("put", "/1/assignee"), ("post", "/1/notes"),
])
def test_the_staff_endpoints_are_for_admins_only(client, db_session, method, path):
    docente = User(ci="CH-DOC", full_name="Docente", role="docente", is_active=True, password_hash="x")
    db_session.add(docente)
    db_session.flush()
    token = auth_service.create_access_token({"sub": str(docente.id), "role": "docente"})

    assert getattr(client, method)(f"{STAFF}{path}", headers=_as(token)).status_code == 403


# ── C12 · The sheet no longer changes a completed group ──────────────────────

def test_a_completed_request_changes_group_only_through_a_change(world):
    request_id = world.completed()

    refused = world.client.put(f"{ADMIN}/requests/{request_id}/main-group",
                               json={"group_id": world.groups["b"].id, "reason": REASON})

    assert refusal(refused) == (409, reenrollment.USE_A_CHANGE)
    assert world.request(request_id).main_group_id == world.groups["a"].id
    options = world.client.get(f"{STAFF}/options", params={"request_id": request_id}).json()
    assert [g["code"] for g in options["main"]["groups"]] == ["M-02", "M-03", "M-04"]
    assert world.client.get(f"{STAFF}/options", params={"request_id": 999_999}).status_code == 404


def test_an_earlier_registro_notice_ends_with_a_completed_group_change(world):
    world.open_dates()
    request_id = world.completed("failing", plantilla=SIN, monto=1650, complete=False)
    moved = world.client.put(f"{ADMIN}/requests/{request_id}/main-group",
                             json={"group_id": world.groups["b"].id, "reason": REASON})
    assert moved.status_code == 200, moved.text
    assert world.client.post(f"{ADMIN}/requests/{request_id}/complete").status_code == 200
    world.complete(created(world.withdraw())["id"])
    assert world.view("failing")["request"]["group_change"]["to_code"] == "M-02"  # a withdrawal moves no group

    for group in ("clash", "b"):
        assert world.complete(created(world.ask("failing", group=group))["id"]).status_code == 200

    assert world.view("failing")["request"]["group_change"] is None
