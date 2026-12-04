"""Schedule clashes between the blocks a student would take in a re-enrollment (reenrollment-launch-readiness S2)."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import time
from typing import Iterable, Optional

WEEKDAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
WEEKDAYS_ES = {
    "monday": "lunes", "tuesday": "martes", "wednesday": "miércoles", "thursday": "jueves",
    "friday": "viernes", "saturday": "sábado", "sunday": "domingo",
}


@dataclass(frozen=True)
class Block:
    subject_code: str
    subject_name: str
    group_code: str
    weekday: str
    start_time: time
    end_time: time


@dataclass(frozen=True)
class Clash:
    first: Block
    second: Block
    weekday: str
    start_time: time
    end_time: time


def sort_key(block: Block) -> tuple[int, time, str]:
    weekday = WEEKDAYS.index(block.weekday) if block.weekday in WEEKDAYS else len(WEEKDAYS)
    return weekday, block.start_time, block.subject_code


def first_clash(blocks: Iterable[Block]) -> Optional[Clash]:
    """The first pair of blocks that overlap on the same weekday, in (weekday, start, subject code) order.

    Blocks that only touch (one ends when the other starts) do not clash, and neither do two blocks of the
    same subject and group: that overlap belongs to the published schedule, not to the student's choice.
    """
    ordered = sorted(blocks, key=lambda block: (*sort_key(block), block.group_code, block.end_time))
    for index, first in enumerate(ordered):
        for second in ordered[index + 1:]:
            if second.weekday != first.weekday:
                continue
            if (first.subject_code, first.group_code) == (second.subject_code, second.group_code):
                continue
            if first.start_time < second.end_time and second.start_time < first.end_time:
                return Clash(first, second, first.weekday, max(first.start_time, second.start_time),
                             min(first.end_time, second.end_time))
    return None


def clash_message(clash: Clash) -> str:
    return (
        f"Choque de horario: {clash.first.subject_name} ({clash.first.group_code}) y "
        f"{clash.second.subject_name} ({clash.second.group_code}) el {WEEKDAYS_ES.get(clash.weekday, clash.weekday)} "
        f"de {clash.start_time:%H:%M} a {clash.end_time:%H:%M}"
    )
