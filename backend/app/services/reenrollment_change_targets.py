"""The groups a change may move a completed request to, and what stops one (enrollment-changes C5, C8).

Places are counted by ``reenrollment._taken``, which includes the ones pending changes reserve.
"""
from __future__ import annotations

from typing import Any, Optional

from sqlalchemy.orm import Session

from app.models.academic_management import AcademicGroup
from app.models.student_portal import ReenrollmentRequest, ReenrollmentRequestItem
from app.services import reenrollment
from app.services.reenrollment_clashes import Block, clash_message, first_clash

ITEM_WRONG_SEMESTER = "El grupo de {code} debe ser del semestre {semester}"


def regular_codes(request: ReenrollmentRequest) -> set[str]:
    return {s["code"] for s in (request.snapshot or {}).get("regular", []) if s.get("code")}


def held_groups(request: ReenrollmentRequest) -> set[int]:
    return {request.main_group_id, *(i.group_id for i in request.items if i.group_id is not None)}


def current_group(request: ReenrollmentRequest, item: Optional[ReenrollmentRequestItem]) -> Optional[AcademicGroup]:
    return request.main_group if item is None else item.group


def _moved(request: ReenrollmentRequest, item: Optional[ReenrollmentRequestItem]) -> set[str]:
    """The subjects that change group: the regular ones with the main group, else the item's."""
    return regular_codes(request) if item is None else {item.subject_code}


def _others(request: ReenrollmentRequest, item: Optional[ReenrollmentRequestItem]) -> list[tuple[int, str]]:
    """(group, subject) of everything that stays where it is."""
    kept = [(i.group_id, i.subject_code) for i in request.items
            if i.group_id is not None and (item is None or i.id != item.id)]
    if item is not None:
        kept += [(request.main_group_id, code) for code in sorted(regular_codes(request))]
    return kept


def _blocks(db: Session, request: ReenrollmentRequest, wanted: list[tuple[int, str]]) -> dict[int, list[Block]]:
    codes: dict[int, set[str]] = {}
    for group_id, code in wanted:
        codes.setdefault(group_id, set()).add(code)
    return reenrollment.group_blocks(db, request.window.term_code, codes) if codes else {}


def _clashes(blocks: dict[int, list[Block]], group_id: int, moved: set[str],
             others: list[tuple[int, str]]) -> list[str]:
    """Every subject of the student the moved ones would collide with in ``group_id``."""
    own = [b for b in blocks.get(group_id, []) if b.subject_code in moved]
    found = [first_clash(own)]
    found += [first_clash(own + [b for b in blocks.get(other_group, []) if b.subject_code == code])
              for other_group, code in others]
    return list(dict.fromkeys(clash_message(clash) for clash in found if clash is not None))


def _groups_for(db: Session, request: ReenrollmentRequest, targets: list[Optional[ReenrollmentRequestItem]]):
    """For each target (none: the main group), its ready groups with places and clashes, read once for all."""
    term = reenrollment.TermSchedule(db, request.window.term_code)
    ready = [g for g, reasons in reenrollment.group_readiness(db, request.window.term_code, term) if not reasons]
    taken = reenrollment._taken(db, [g.id for g in ready], request.id)
    held = held_groups(request)
    offered = []
    wanted: list[tuple[int, str]] = []
    for item in targets:
        semester = request.target_semester if item is None else item.semester
        current = current_group(request, item)
        groups = [
            g for g in ready
            if g.semester == semester and (current is None or g.id != current.id)
            and (g.id in held or taken.get(g.id, 0) < g.expected_size)
        ]
        offered.append(groups)
        wanted += [(g.id, code) for g in groups for code in _moved(request, item)]
        wanted += _others(request, item)
    blocks = _blocks(db, request, wanted)
    return [
        [
            {"id": g.id, "code": g.code, "shift": g.shift,
             "places": max(g.expected_size - taken.get(g.id, 0), 0),
             "clashes": _clashes(blocks, g.id, _moved(request, item), _others(request, item))}
            for g in groups
        ]
        for item, groups in zip(targets, offered)
    ]


def group_ref(group: Optional[AcademicGroup]) -> Optional[dict[str, Any]]:
    return None if group is None else {"id": group.id, "code": group.code, "shift": group.shift}


def options(db: Session, request: ReenrollmentRequest, groups: bool, subjects: bool) -> dict[str, Any]:
    """What can be asked for; ``groups`` and ``subjects`` say which kinds the caller may ask for now."""
    items = sorted(request.items, key=lambda i: i.id) if groups else []
    main, *per_item = _groups_for(db, request, [None, *items]) if groups else [[]]
    return {
        "main": {"current": group_ref(request.main_group), "groups": main},
        "items": [
            {"item_id": item.id, "code": item.subject_code, "name": item.subject_name,
             "current": group_ref(item.group), "groups": found}
            for item, found in zip(items, per_item)
        ],
        "withdrawable": withdrawable(request) if subjects else [],
        # Regular subjects without a code always stay, so the screen counts them when it says what may be withdrawn.
        "codeless_regular": sum(1 for s in (request.snapshot or {}).get("regular", []) if not s.get("code")),
    }


def withdrawable(request: ReenrollmentRequest) -> list[dict[str, str]]:
    """The subjects of the request that have a code, so they can be withdrawn one by one."""
    regular = [{"code": s["code"], "name": s.get("name") or "", "kind": "regular"}
               for s in (request.snapshot or {}).get("regular", []) if s.get("code")]
    return regular + [{"code": i.subject_code, "name": i.subject_name, "kind": i.kind}
                      for i in sorted(request.items, key=lambda i: i.id)]


def problem(db: Session, request: ReenrollmentRequest, item: Optional[ReenrollmentRequestItem],
            group: Optional[AcademicGroup]) -> Optional[tuple[int, str]]:
    """Why ``group`` cannot take the student, as (status, message). Whoever writes holds the group's row lock."""
    if group is None:
        return 404, reenrollment.GROUP_NOT_FOUND
    current = current_group(request, item)
    if current is not None and group.id == current.id:
        return 422, reenrollment.GROUP_UNCHANGED
    semester = request.target_semester if item is None else item.semester
    if group.academic_period != request.window.term_code or group.semester != semester:
        if item is None:
            return 422, reenrollment.GROUP_WRONG_SEMESTER
        return 422, ITEM_WRONG_SEMESTER.format(code=item.subject_code, semester=semester)
    if not group.active or group.id not in reenrollment.ready_group_ids(db, request.window.term_code):
        return 422, reenrollment.GROUP_NOT_ENABLED
    others = _others(request, item)
    moved = _moved(request, item)
    clashes = _clashes(_blocks(db, request, others + [(group.id, c) for c in moved]), group.id, moved, others)
    if clashes:
        return 422, clashes[0]
    if group.id not in held_groups(request) and group.expected_size is not None \
            and reenrollment._taken(db, [group.id], request.id).get(group.id, 0) >= group.expected_size:
        return 409, reenrollment.GROUP_FULL.format(code=group.code)
    return None
