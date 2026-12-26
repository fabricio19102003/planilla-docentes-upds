"""Every combination of what is charged, what is paid, the ticket and what happens next, and of each decision of
Registro with what happens after it (enrollment-order S26-S48).

For each one the portal, the quote and the waiting list agree, the term is paused exactly while under review, paying
exactly what is shown sends the request, a seat is only released by itself after an unpaid true amount was shown in
time to a request without payment or ticket, and money always ends with a live enrollment or a ticket. It runs on the world and oracles of the random histories.
"""
from __future__ import annotations

import itertools
from collections import Counter
from datetime import timedelta

import pytest

from app.models.financial_tickets import EXPIRED_TERM, MONEY_KINDS, FinancialTicket
from app.services import financial_tickets, payment_cuts, payment_mapping, reenrollment_annulment
from app.services import reenrollment_progress
from app.services.payment_portal_report import plantilla_key
from tests.test_enrollment_order_invariants import (  # noqa: F401 - fixtures
    CARNET, DES, EXTRA, FUND, LINES, NAMES, PERIOD, ROT, SIN, Run, World, clock,
)

PLAN_TICKETS = ("plan_distinto", "cobro_faltante")
CHARGED = {"chosen": ((FUND, 825), (CARNET, 250)), "other": ((DES, 1320), (CARNET, 250)), "none": (),
           "free": ((FUND, 0), (CARNET, 250))}
PAID = {"nothing": (), "choice": ((FUND, 825), (CARNET, 250)), "other": ((DES, 1320),), "unmapped": ((EXTRA, 90),),
        "carnet": ((CARNET, 250),), "refunded_and_paid_again": ((CARNET, 250),)}
TICKETS = ("none", "open", "accepted", "usable", "not_usable")
EVENTS = ("partial_cut_adds_a_charge", "complete_cut", "mapping_change", "term_passed", "another_plan",
          "mapping_change_and_back")


def _plan_ticket_expected(charged: str, paid: str) -> bool:
    return paid == "other" or charged == "other" or (charged == "none" and paid != "choice")


def _reachable(charged: str, paid: str, ticket: str) -> bool:
    if ticket in ("usable", "not_usable"):
        return paid != "nothing"  # a money ticket needs money
    return _plan_ticket_expected(charged, paid) == (ticket != "none")


CASES = [case for case in itertools.product(CHARGED, PAID, TICKETS, EVENTS) if _reachable(*case[:3])]


class Case(Run):
    def __init__(self, world):
        super().__init__(world, 0, Counter())
        self.repriced, self.sent = False, False

    def charge(self, plantilla: str, amount: int, paid: bool) -> dict:
        item = self.cuota(0, plantilla, False)
        item["amount"] = type(item["amount"])(amount)
        if paid:
            item["paid_on"] = self.clock.day
        return item

    def partial_cut(self, *names: str) -> None:
        files = self.rows(set(names), ())
        previewed = payment_cuts.preview(self.db, files, self.world.admin, self.clock.now(), self.clock.day)
        payment_cuts.confirm(self.db, files, previewed["digest"], self.world.admin, self.clock.day)

    def request(self):
        self.db.expire_all()
        return self.request_of(0)

    def open_ticket(self, kinds):
        return self.db.query(FinancialTicket).filter(
            FinancialTicket.status == "abierto", FinancialTicket.kind.in_(kinds)).first()

    def close(self, ticket, payment=None, decision=None, last_day=None) -> None:
        seen = financial_tickets.detail(self.db, ticket.id)["seen"]
        self.decide(ticket.id, lambda now: financial_tickets.resolve_by_registro(
            self.db, ticket.id, self.world.admin, "Se revisó", now, payment, decision, last_day, seen))

    def refund_and_pay_again(self) -> None:
        item = self.cuotas[(CARNET, 0)][-1]
        item["returned"] = True
        self.cut(True, self.clock.day)
        self.clock.day += timedelta(days=1)
        self.pay_again(item)
        self.cut(True, self.clock.day)

    def agree(self) -> None:
        """Portal, quote and waiting list say the same, and the term is stopped exactly while under review. A request
        just sent was paid as it had to be."""
        review = self.check_waiting()
        request = self.request()
        if request.status == "pendiente" and not self.sent:
            self.sent = True
            self.check_sent(request)
        if request.status == "por_pagar":
            assert (request.term_ends_on is None) == review[request.id], (
                f"under review {review[request.id]}, term {request.term_ends_on} {request.term_paused}")

    def shown_in_time(self):
        """What a waiting student reads while the term runs: (under review, amount to pay); none otherwise."""
        request = self.request()
        if request.status != "por_pagar":
            return None
        last = reenrollment_progress.last_payment_day(request)
        if last is not None and last < self.clock.day:
            return None
        to_pay = self.view(request)["to_pay"]
        return (to_pay is None, None if to_pay is None else to_pay["amount"])

    def waiting_out_the_term(self, shown) -> None:
        """Nobody pays anything more: after the term a complete cut releases only who was shown what they owed."""
        step = self.db.begin_nested()
        sent = self.sent
        kept, day = {key: [dict(c) for c in own] for key, own in self.cuotas.items()}, self.clock.day
        try:
            released = self.request().released_at
            last = reenrollment_progress.last_payment_day(self.request())
            self.clock.day = max(day, (last or day) + timedelta(days=1))
            self.cut(True, self.clock.day)
            request = self.request()
            self.seen["released" if request.released_at != released else "kept_after_the_term"] += 1
            if request.released_at and request.released_at != released:
                assert shown is not None and not shown[0] and shown[1] > 0, f"released having been shown {shown}"
                assert request.handled_by is None
                self.check_release(request, False)
            self.agree()
            self.check_no_silent_money(False)
        finally:
            step.rollback()
            self.cuotas, self.clock.day, self.sent = kept, day, sent
            self.db.expire_all()


@pytest.mark.parametrize("charged,paid,ticket,event", CASES, ids=lambda value: value)
def test_every_combination_keeps_the_money_rules(client, db_session, clock, charged, paid, ticket, event):  # noqa: F811
    world = World(db_session, clock)
    case = Case(world)
    payment_mapping.save(case.db, PERIOD, SIN, "sin_beca", world.admin)
    case.who = 0
    case.act_document("aprobado")
    case.act_pick()
    for plantilla, amount in CHARGED[charged]:
        case.charge(plantilla, amount, False)
    for plantilla, amount in PAID[paid]:
        own = case.cuotas.get((plantilla, 0))
        if own:
            own[-1]["paid_on"] = case.clock.day
        else:
            case.charge(plantilla, amount, True)
    case.cut(True, case.clock.day)

    if ticket in ("open", "accepted"):
        plan = case.open_ticket(PLAN_TICKETS)
        assert plan is not None, "the case expects a plan ticket"
        if ticket == "accepted":
            case.close(plan)
    elif ticket == "none":
        assert case.open_ticket(PLAN_TICKETS) is None
    else:
        request = case.request()
        reenrollment_annulment.annul(case.db, request.id, world.admin, "Lo pidió", case.clock.now())
        money = case.open_ticket(MONEY_KINDS)
        assert money is not None, "annulling a paid choice opens its money ticket"
        case.close(money, ticket)
        if ticket == "usable":
            reenrollment_annulment.restore(case.db, request.id, world.admin, case.clock.now())
    if paid == "refunded_and_paid_again":
        case.refund_and_pay_again()
        if ticket == "not_usable":
            assert case.open_ticket(MONEY_KINDS) is not None, "the new payment has its ticket"
    case.agree()
    shown = case.shown_in_time()

    if event == "partial_cut_adds_a_charge":
        case.charge(ROT, 400, False)
        case.partial_cut(ROT)
    elif event == "another_plan":
        case.charge(SIN, 1650, False)
        case.cut(True, case.clock.day)
    elif event == "complete_cut":
        case.cut(True, case.clock.day)
    elif event.startswith("mapping_change"):
        tickets = case.db.query(FinancialTicket).count()
        for concept in (None, "carnet_universitario")[:1 + event.endswith("and_back")]:
            payment_mapping.save(case.db, PERIOD, CARNET, concept, world.admin)
            reenrollment_progress.after_mapping_change(case.db, PERIOD, CARNET, case.clock.now())
        assert case.db.query(FinancialTicket).count() == tickets, "a mapping change opened a ticket"
    else:
        case.clock.day += timedelta(days=5)
    case.db.flush()
    case.agree()
    shown = case.shown_in_time() or shown

    request = case.request()
    if request.status == "por_pagar":
        case.probe_request(request.id)  # paying exactly the pending lines sends it, unless a ticket says why not
        case.waiting_out_the_term(shown)
    case.cut(True, case.clock.day)
    case.agree()
    case.check_no_silent_money(False)
    case.check_always()


# ── What happens after a decision of Registro ────────────────────────────────

# decision -> (charged before it, paid before it)
DECISIONS = {
    "missing_accepted": ((CARNET,), ()),
    "missing_accepted_paid": ((CARNET,), (CARNET,)),
    "all_missing_accepted": ((), ()),
    "plan_accepted": ((DES, CARNET), ()),
    "plan_accepted_paid": ((DES, CARNET), (CARNET,)),
    "usable": ((FUND, CARNET), (CARNET,)),
    "not_usable": ((FUND, CARNET), (CARNET,)),
    "corrected_to_usable": ((FUND, CARNET), (CARNET,)),
    "corrected_to_not_usable": ((FUND, CARNET), (CARNET,)),
    "usable_after_refusal": ((FUND, CARNET), (CARNET,)),
    "extended": ((FUND, CARNET), (CARNET,)),
    "released_usable": ((FUND, CARNET), (CARNET,)),
    "released_not_usable": ((FUND, CARNET), (CARNET,)),
}
AFTER = ("nothing", "unmapped", "replacement_annulled", "chosen_charged", "refund_and_new_payment", "second_decision")


def _possible(decision: str, after: str) -> bool:
    charged, paid = DECISIONS[decision]
    if after == "replacement_annulled":
        return DES in charged
    if after == "chosen_charged":
        return FUND not in charged
    return after != "refund_and_new_payment" or bool(paid)


class Decided(Case):
    """A choice Registro has just decided something about."""

    def reach(self, decision: str) -> None:
        charged, paid = DECISIONS[decision]
        for name in charged:
            self.charge(name, 250 if name == CARNET else 825 if name == FUND else 1320, name in paid)
        self.cut(True, self.clock.day)
        if "accepted" in decision:
            self.close(self.open_ticket(PLAN_TICKETS))
        elif decision in ("extended", "released_usable", "released_not_usable"):
            self.clock.day += timedelta(days=5)
            self.cut(True, self.clock.day)
            ticket = self.open_ticket((EXPIRED_TERM,))
            assert ticket is not None, "an expired term with money goes to Registro"
            if decision == "extended":
                self.close(ticket, decision="extend", last_day=self.clock.day + timedelta(days=3))
            else:
                self.close(ticket, decision.removeprefix("released_"), "release")
                if decision == "released_usable":
                    self.act_pick()
        else:
            request = self.request()
            reenrollment_annulment.annul(self.db, request.id, self.world.admin, "Lo pidió", self.clock.now())
            money = self.open_ticket(MONEY_KINDS)
            first = {"usable": "usable", "corrected_to_not_usable": "usable"}.get(decision, "not_usable")
            self.close(money, first)
            if decision == "usable_after_refusal":
                # A later payment gets its own ticket, which also covers the one refused before: the latest wins.
                self.charge(FUND, 825, True)
                self.cuotas[(FUND, 0)][-1]["paid_on"] = self.clock.day
                self.cut(True, self.clock.day)
                self.close(self.open_ticket(MONEY_KINDS), "usable")
                self.restore()
                assert self.request().status == "pendiente", "a usable payment is asked for again"
            if decision in ("usable", "corrected_to_not_usable"):
                self.restore()
            if decision.startswith("corrected"):
                self.correct(money.id)
                if decision == "corrected_to_usable":
                    self.restore()

    def restore(self) -> None:
        reenrollment_annulment.restore(self.db, self.request().id, self.world.admin, self.clock.now())

    def correct(self, ticket_id: int) -> None:
        other = {"usable": "not_usable", "not_usable": "usable"}
        payment = other[self.db.get(FinancialTicket, ticket_id).payment_outcome]
        self.decide(ticket_id, lambda now: financial_tickets.correct_payment(
            self.db, ticket_id, self.world.admin, "Se corrigió", payment, now))

    def second_decision(self) -> None:
        """Whatever Registro can decide next: an open ticket, a correction, or an annulment."""
        ticket = self.db.query(FinancialTicket).filter_by(status="abierto").order_by(FinancialTicket.id).first()
        closed = (self.db.query(FinancialTicket).filter(FinancialTicket.payment_outcome.isnot(None))
                  .order_by(FinancialTicket.id.desc()).first())
        if ticket is not None and ticket.kind == EXPIRED_TERM:
            money = bool(financial_tickets.paid_payments(self.db, ticket))
            self.close(ticket, "not_usable" if money else None, "release")
        elif ticket is not None:
            self.close(ticket, "usable" if ticket.kind in MONEY_KINDS else None)
        elif closed is not None and financial_tickets.detail(self.db, closed.id)["correctable"]:
            self.correct(closed.id)
        elif self.request().status != "anulada":
            reenrollment_annulment.annul(self.db, self.request().id, self.world.admin, "Lo pidió", self.clock.now())
            money = self.open_ticket(MONEY_KINDS)
            if money is not None:
                self.close(money, "usable")
                self.restore()

    def happens(self, after: str) -> None:
        if after == "unmapped":
            name = DES if self.cuotas.get((DES, 0)) else FUND
            payment_mapping.save(self.db, PERIOD, name, None, self.world.admin)
            reenrollment_progress.after_mapping_change(self.db, PERIOD, name, self.clock.now())
        elif after == "replacement_annulled":
            self.cuotas[(DES, 0)][-1]["annulled"] = True
            self.cut(True, self.clock.day)
            request = self.request()
            if request.status == "por_pagar":  # the chosen plan is not charged: a missing charge again (S44)
                assert self.open_ticket(("cobro_faltante",)) is not None and request.term_paused
        elif after == "chosen_charged":
            self.charge(FUND, 825, False)
            self.cut(True, self.clock.day)
        elif after == "refund_and_new_payment":
            self.refund_and_pay_again()
        elif after == "second_decision":
            self.second_decision()
        self.db.flush()

    def pay_what_the_screen_says(self) -> bool:
        """The student pays each pending line in the plantilla that charges it, mapped or not."""
        request = self.request()
        if request.status != "por_pagar":
            return False
        last = reenrollment_progress.last_payment_day(request)
        to_pay = self.view(request)["to_pay"]
        if to_pay is None or to_pay["complete"] or (last is not None and last < self.clock.day):
            return False
        mapping = self.mapping()
        for line in to_pay["lines"]:
            if line["state"] != "pending":
                continue
            concept = LINES[line["label"]]
            charged = [name for (name, _who), own in self.cuotas.items()
                       if mapping.get(plantilla_key(name)) == concept and not own[-1]["annulled"]]
            for name in charged or [next(n for n, c in NAMES.items() if c == concept)]:
                item = self.cuota(0, name, True)
                if item["returned"]:
                    self.pay_again(item)
        self.cut(True, self.clock.day)
        return True


AFTER_CASES = [case for case in itertools.product(DECISIONS, AFTER) if _possible(*case)]


@pytest.mark.parametrize("decision,after", AFTER_CASES, ids=lambda value: value)
def test_after_a_decision_of_registro(client, db_session, clock, decision, after):  # noqa: F811
    world = World(db_session, clock)
    case = Decided(world)
    payment_mapping.save(case.db, PERIOD, SIN, "sin_beca", world.admin)
    case.who = 0
    case.act_document("aprobado")
    case.act_pick()
    case.reach(decision)
    case.agree()
    case.happens(after)
    case.agree()
    case.check_no_silent_money(False)

    paid = case.pay_what_the_screen_says()
    case.agree()
    request = case.request()
    if paid and request.status == "por_pagar":
        waits = case.db.query(FinancialTicket).filter_by(
            reenrollment_request_id=request.id, status="abierto").count()
        assert waits or request.term_paused, f"paid what was shown and nothing moves: {case.view(request)['to_pay']}"
    if request.status == "por_pagar":
        # After the term nobody who paid, or had a ticket, is released without Registro (S48).
        case.clock.day += timedelta(days=12)
        case.cut(True, case.clock.day)
        later = case.request()
        if paid or case.tickets_of(later):
            assert later.status != "anulada", "lost the seat without a decision of Registro"
        elif later.status == "anulada":
            case.check_release(later, False)
        case.agree()
    case.cut(True, case.clock.day)
    case.agree()
    case.check_no_silent_money(False)
    case.check_always()
