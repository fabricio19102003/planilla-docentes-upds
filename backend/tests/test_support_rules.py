"""Pure rules of the support tickets (student-support H5, H7, H9)."""
from __future__ import annotations

from datetime import datetime, timedelta

import pytest

from app.services import support_rules as rules

NOW = datetime(2027, 3, 1, 12, 0)


@pytest.mark.parametrize("assigned,expected", [(False, "nuevo"), (True, "en_atencion")])
def test_an_answer_of_the_student(assigned, expected):
    assert rules.after_student_answer(assigned) == expected


@pytest.mark.parametrize("resolve,expected", [(False, "esperando"), (True, "resuelto")])
def test_an_answer_of_staff(resolve, expected):
    assert rules.after_staff_answer(resolve) == expected


@pytest.mark.parametrize("status,takes,expected", [
    ("nuevo", True, "en_atencion"), ("nuevo", False, "nuevo"),
    ("en_atencion", True, "en_atencion"), ("en_atencion", False, "nuevo"),
    ("esperando", True, "esperando"), ("esperando", False, "esperando"),
    ("resuelto", True, "resuelto"), ("resuelto", False, "resuelto"),
])
def test_taking_and_freeing(status, takes, expected):
    assert rules.after_assignment(status, takes) == expected


@pytest.mark.parametrize("status,closed_days,can_reply,can_reopen", [
    ("nuevo", None, True, False), ("en_atencion", None, True, False), ("esperando", None, True, False),
    ("resuelto", 0, True, True), ("resuelto", 29, True, True), ("resuelto", 30, False, False),
    ("resuelto", 90, False, False),
])
def test_replying_and_reopening(status, closed_days, can_reply, can_reopen):
    resolved_at = None if closed_days is None else NOW - timedelta(days=closed_days)
    assert rules.can_reply(status, resolved_at, NOW) is can_reply
    assert rules.can_reopen(status, resolved_at, NOW) is can_reopen


def test_the_tracking_code_has_eighty_bits_or_more_and_is_read_loosely():
    codes = {rules.new_code() for _ in range(200)}
    assert len(codes) == 200
    code = codes.pop()
    assert len(rules.CODE_ALPHABET) ** rules.CODE_LENGTH >= 2 ** 80
    assert len(code.replace("-", "")) == rules.CODE_LENGTH
    assert rules.code_hash(" " + code.lower().replace("-", " ") + " ") == rules.code_hash(code)
    assert rules.code_hash(code.replace("0", "O").replace("1", "l")) == rules.code_hash(code)
    assert code not in rules.code_hash(code) and len(rules.code_hash(code)) == 64


@pytest.mark.parametrize("raw,expected", [
    ("  hola  ", "hola"), ("a\x00b", "ab"), ("a\x07\x1bb", "ab"), ("uno\r\ndos\ttres", "uno\ndos\ttres"),
    ("<b>x</b>", "<b>x</b>"), ("a\ud800b", "ab"), ("\u202egpj.exe", "gpj.exe"),
])
def test_text_is_kept_plain(raw, expected):
    assert rules.clean_text(raw) == expected
