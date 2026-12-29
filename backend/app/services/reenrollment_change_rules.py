"""Rules of a change after a completed re-enrollment (enrollment-changes C3, C4, C6, C7). Pure: no database, no clock."""
from __future__ import annotations

from datetime import date
from typing import Any, Mapping, Optional

from app.models.reenrollment_changes import GROUP_CHANGE, REASON_MAX, REASON_MIN, WITHDRAWAL
from app.services import reenrollment_plans

NOT_COMPLETED = "Solo se piden cambios sobre una rematrícula realizada"
PENDING_EXISTS = "Ya hay un cambio pendiente para esta rematrícula"
BAD_REASON = f"El motivo debe tener entre {REASON_MIN} y {REASON_MAX} caracteres"
NO_GROUP_DATE = "El cambio de grupo no está habilitado en el portal: acércate a Registro"
NO_WITHDRAWAL_DATE = "El retiro de materias no está habilitado en el portal: acércate a Registro"
GROUP_DATE_PASSED = "El plazo para pedir el cambio de grupo terminó el {until}: acércate a Registro"
WITHDRAWAL_DATE_PASSED = "El plazo para pedir el retiro de materias terminó el {until}: acércate a Registro"

# What the portal says when the student cannot ask for anything.
BLOCKED_NOT_COMPLETED = "Podrás pedir un cambio cuando Registro complete tu rematrícula."
BLOCKED_PENDING = "Ya tienes un cambio pendiente: espera a que Registro lo resuelva o anúlalo."
BLOCKED_NO_DATES = "Los cambios no están habilitados en el portal: acércate a Registro."
BLOCKED_PASSED = "El plazo para pedir cambios terminó: acércate a Registro."

_DATE_TEXTS = {GROUP_CHANGE: (NO_GROUP_DATE, GROUP_DATE_PASSED),
               WITHDRAWAL: (NO_WITHDRAWAL_DATE, WITHDRAWAL_DATE_PASSED)}


def ask_refusal(kind: str, request_status: str, has_pending: bool, until: Optional[date], today: date,
                by_staff: bool) -> Optional[str]:
    """Why this change cannot be asked for now; none when it can. ``until`` (inclusive) binds only the student."""
    if request_status != "realizada":
        return NOT_COMPLETED
    if has_pending:
        return PENDING_EXISTS
    if by_staff:
        return None
    missing, passed = _DATE_TEXTS[kind]
    if until is None:
        return missing
    return passed.format(until=f"{until:%d/%m/%Y}") if today > until else None


def portal_flags(request_status: Optional[str], has_pending: bool, group_until: Optional[date],
                 withdraw_until: Optional[date], today: date) -> tuple[bool, bool, Optional[str]]:
    """Whether the student can ask for a group change and for a withdrawal, and why when they can do neither."""
    if request_status != "realizada":
        return False, False, BLOCKED_NOT_COMPLETED
    if has_pending:
        return False, False, BLOCKED_PENDING
    group = group_until is not None and today <= group_until
    withdraw = withdraw_until is not None and today <= withdraw_until
    if group or withdraw:
        return group, withdraw, None
    return False, False, BLOCKED_NO_DATES if group_until is None and withdraw_until is None else BLOCKED_PASSED


def period_total(plans: Mapping[str, Any]) -> float:
    """What the plans of a choice cost in the whole period; the charges do not depend on the subjects."""
    total = plans["semester"]["total"] + (plans["reprobadas"]["total"] if plans.get("reprobadas") else 0)
    return round(total, 2)


def _keep_amounts(computed: dict[str, Any], stored: Mapping[str, Any]) -> dict[str, Any]:
    return {**computed, **{key: stored[key] for key in ("cuota", "cuotas", "total")}}


def withdrawal_plans(stored: Mapping[str, Any], scholarship: Mapping[str, Any], regular_left: Optional[int],
                     prices: Mapping[str, Any]) -> Mapping[str, Any]:
    """The plans after a withdrawal. A retake is paid although it is not taken (C23): it keeps its charge and still
    counts for the semester plan, so only regular subjects move it. ``regular_left`` is None when none of them leaves."""
    if regular_left is None:
        return stored
    retakes = (stored.get("reprobadas") or {}).get("subjects", 0)  # the ones already withdrawn included
    computed = reenrollment_plans.plans_for(
        scholarship, regular_left, retakes, stored["semester"]["total_subjects"], prices)
    return adjusted_plans(stored, computed)


def adjusted_plans(stored: Mapping[str, Any], computed: Mapping[str, Any]) -> dict[str, Any]:
    """The plans after a withdrawal: a plan that stays the same keeps the amounts the request was made with, so only
    the subjects move money, never a later change of prices."""
    semester, reprobadas = computed["semester"], computed.get("reprobadas")
    if semester["category"] == stored["semester"]["category"]:
        semester = _keep_amounts(semester, stored["semester"])
    before = stored.get("reprobadas")
    if reprobadas and before and reprobadas["charged"] == before["charged"]:
        reprobadas = _keep_amounts(reprobadas, before)
    return {"semester": semester, "reprobadas": reprobadas}
