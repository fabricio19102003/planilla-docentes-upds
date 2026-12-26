"""Every combination of what is charged, what is paid, the ticket and what happens next (enrollment-order S26-S42).

For each one the portal, the quote and the waiting list agree, the term is paused exactly while under review, paying
exactly what is shown sends the request, a seat is only released after an unpaid true amount was shown in time, and
money always ends with a live enrollment or a ticket. It runs on the world and oracles of the random histories.
"""
from __future__ import annotations

import itertools
from collections import Counter
from datetime import timedelta

import pytest

from app.models.financial_tickets import MONEY_KINDS, FinancialTicket
from app.services import financial_tickets, payment_cuts, payment_mapping, reenrollment_annulment
from app.services import reenrollment_progress
from tests.test_enrollment_order_invariants import (  # noqa: F401 - fixtures
    CARNET, DES, EXTRA, FUND, PERIOD, ROT, SIN, Run, World, clock,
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

    def close(self, ticket, payment=None) -> None:
        self.decide(ticket.id, lambda now: financial_tickets.resolve_by_registro(
            self.db, ticket.id, self.world.admin, "Se revisó", now, payment))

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
                assert not self.paid_in_time(request), "released with everything paid in time"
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
