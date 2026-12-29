"""Verifier probes for phase0-hardening (S5 /reenrollment on real data, S6 staff login timing)."""
from __future__ import annotations

from collections import Counter

import pytest

from app.models.student_portal import ReenrollmentRequest
from app.services.auth_service import AuthService
from tests.test_phase0_auth import ADMIN_CI, ADMIN_PASSWORD, WRONG_PASSWORD, _envelope, _import, _login
from tests.test_query_budgets import PORTAL, _as, _statements_for, frozen_today, world  # noqa: F401

# These tests start from a request Finance has in order: the plantillas are not what they check.
pytestmark = pytest.mark.usefixtures("finance_in_order")


def test_reenrollment_reads_each_row_set_once(client, db_session, world):
    statements = _statements_for(client, db_session, f"{PORTAL}/reenrollment", _as(world["token"]))
    repeated = {
        sql: count
        for sql, count in Counter(
            " ".join(s.split())[:110] for s in statements if s.lstrip().upper().startswith("SELECT")
        ).items()
        if count > 1
    }
    assert repeated == {}


@pytest.fixture
def bcrypt_costs(monkeypatch) -> list[str]:
    """The bcrypt cost of every password verification, in order, while a test runs."""
    costs: list[str] = []
    real_verify = AuthService.verify_password

    def spy(self, plain, hashed):
        costs.append(hashed.split("$")[2])
        return real_verify(self, plain, hashed)

    monkeypatch.setattr(AuthService, "verify_password", spy)
    return costs


def _costs_of_login(client, costs: list[str], ci: str, password: str) -> tuple[int, list[str]]:
    costs.clear()
    status = _login(client, ci, password).status_code
    return status, sorted(costs)


def test_unknown_ci_costs_the_same_bcrypt_work_as_a_wrong_password_on_a_temporary_account(client, bcrypt_costs):
    response = _import(client, _envelope("9000001"))
    assert response.status_code == 201, response.text

    status, temporary_account = _costs_of_login(client, bcrypt_costs, "9000001", WRONG_PASSWORD)
    assert status == 401
    status, unknown_ci = _costs_of_login(client, bcrypt_costs, "NO-SUCH-CI-1", WRONG_PASSWORD)
    assert status == 401

    assert temporary_account == unknown_ci
    assert len(set(unknown_ci)) == 2  # one verification at each cost


def test_every_staff_login_outcome_costs_the_same_bcrypt_work(client, bcrypt_costs):
    assert _import(client, _envelope("9000001")).status_code == 201

    outcomes = {
        "unknown ci": _costs_of_login(client, bcrypt_costs, "NO-SUCH-CI-1", WRONG_PASSWORD),
        "wrong password, normal cost": _costs_of_login(client, bcrypt_costs, ADMIN_CI, WRONG_PASSWORD),
        "wrong password, temporary cost": _costs_of_login(client, bcrypt_costs, "9000001", WRONG_PASSWORD),
        "right password, normal cost": _costs_of_login(client, bcrypt_costs, ADMIN_CI, ADMIN_PASSWORD),
    }

    assert {name: status for name, (status, _) in outcomes.items()} == {
        "unknown ci": 401, "wrong password, normal cost": 401, "wrong password, temporary cost": 401,
        "right password, normal cost": 200,
    }
    assert len({tuple(costs) for _, costs in outcomes.values()}) == 1


def test_bcrypt_runs_without_an_open_database_transaction(client, db_session, monkeypatch):
    """The connection is back in the pool while the CPU hashes, so a burst of logins does not hold the pool."""
    seen: list[bool] = []
    real_verify = AuthService.verify_password

    def spy(self, plain, hashed):
        seen.append(db_session.in_transaction())
        return real_verify(self, plain, hashed)

    monkeypatch.setattr(AuthService, "verify_password", spy)

    assert _login(client, ADMIN_CI, ADMIN_PASSWORD).status_code == 200
    assert _login(client, "NO-SUCH-CI-1", WRONG_PASSWORD).status_code == 401

    assert seen and not any(seen)


def test_reenrollment_of_a_request_sent_before_plans_were_stored_reads_the_curriculum_once(client, db_session, world):
    """Real data holds such requests: their plans are computed from the scholarship and the semester's size."""
    request = db_session.get(ReenrollmentRequest, world["request_id"])
    request.snapshot = {key: value for key, value in request.snapshot.items() if key != "plans"}
    db_session.flush()

    statements = _statements_for(client, db_session, f"{PORTAL}/reenrollment", _as(world["token"]))

    curriculum_reads = [s for s in statements if "FROM curriculum_plans" in s]
    assert len(curriculum_reads) == 1, [" ".join(s.split())[:80] for s in curriculum_reads]


def test_disabled_account_with_a_wrong_password_looks_like_an_unknown_ci(client, db_session, bcrypt_costs):
    from tests.test_phase0_auth import DISABLED, LOGIN_FAILED, _disable

    response = _import(client, _envelope("9000001"))
    password = response.json()["teacher_credentials"][0]["temporary_password"]
    _disable(db_session, "9000001")

    bcrypt_costs.clear()
    disabled = _login(client, "9000001", WRONG_PASSWORD)
    disabled_costs = sorted(bcrypt_costs)
    bcrypt_costs.clear()
    unknown = _login(client, "NO-SUCH-CI-1", WRONG_PASSWORD)

    assert (disabled.status_code, disabled.json()) == (unknown.status_code, unknown.json()) == (401, {"detail": LOGIN_FAILED})
    assert disabled_costs == sorted(bcrypt_costs)
    right = _login(client, "9000001", password)
    assert right.status_code == 403 and right.json()["detail"].startswith(DISABLED)
