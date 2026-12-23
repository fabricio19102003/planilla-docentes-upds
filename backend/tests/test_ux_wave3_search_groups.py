"""UX wave 3, S5 (FIN H22): the global search finds a group however its code is typed and shows it once, in the notation the
rest of the system shows (schedules, designations): «M-1», without the zero padding of «M-01»."""
from __future__ import annotations

import pytest

from tests.test_ux_wave2_common import SEARCH, _designation, _teacher


@pytest.fixture
def groups(db_session):
    teacher = _teacher(db_session)
    _designation(db_session, teacher, subject="Anatomía Humana I", semester="PRIMERO", group="M-01")
    _designation(db_session, teacher, subject="Bioquímica", semester="SEGUNDO", group="M-10")
    _designation(db_session, teacher, subject="Histología", semester="PRIMERO", group="T-02")
    db_session.commit()


def _found(client, term):
    response = client.get(SEARCH, params={"q": term})
    assert response.status_code == 200
    return response.json()["groups"]


@pytest.mark.parametrize("term", ["M-1", "m1", "M 1", "m-01", "M01", " M - 1 "])
def test_every_way_of_typing_a_group_code_finds_it(client, groups, term):
    found = _found(client, term)

    assert ("M-1", 1) in {(item["group_code"], item["semester"]) for item in found}
    assert "T-02" not in {item["group_code"] for item in found}


def test_a_group_is_shown_once_in_the_notation_the_system_uses(client, db_session, groups):
    _designation(db_session, _teacher(db_session, ci="7002002", name="Otro Docente"), subject="Fisiología I", semester="PRIMERO", group="M-1")
    db_session.commit()

    first_semester = [item for item in _found(client, "m1") if item["semester"] == 1]

    # «M-01» and «M-1» are the same group of the first semester: one row, in the notation of schedules and designations.
    assert [item["group_code"] for item in first_semester] == ["M-1"]


def test_one_notation_across_semesters(client, db_session, groups):
    from app.utils.helpers import normalize_group_code

    _designation(db_session, _teacher(db_session, ci="7002003", name="Otra Docente"), subject="Fisiología II", semester="SEXTO", group="M-1")
    db_session.commit()

    found = [item for item in _found(client, "M-1") if normalize_group_code(item["group_code"]) == "M-1"]

    assert {item["semester"] for item in found} == {1, 6}
    assert {item["group_code"] for item in found} == {"M-1"}


def test_a_group_that_is_not_a_shift_code_keeps_its_stored_text(client, db_session, groups):
    _designation(db_session, _teacher(db_session, ci="7002004", name="Tercer Docente"), subject="Ética", semester="PRIMERO", group="G.E.")
    db_session.commit()

    assert "G.E." in {item["group_code"] for item in _found(client, "g.e")}


def test_the_normalised_match_is_exact_so_a_spaced_m1_does_not_pull_m10(client, groups):
    spaced = {(item["group_code"], item["semester"]) for item in _found(client, "M 1")}
    plain = {(item["group_code"], item["semester"]) for item in _found(client, "M-1")}

    assert ("M-10", 2) not in spaced
    assert ("M-10", 2) in plain  # additive: the plain substring match of before is still there


def test_a_group_search_also_returns_the_subjects_of_that_group(client, groups):
    subjects = client.get(SEARCH, params={"q": "M-1"}).json()["subjects"]

    assert "Anatomía Humana I" in {item["subject"] for item in subjects}


def test_previous_behaviour_a_plain_text_term_still_matches_by_substring(client, groups):
    body = client.get(SEARCH, params={"q": "anato"}).json()

    assert [item["subject"] for item in body["subjects"]] == ["Anatomía Humana I"]
    assert [item["group_code"] for item in body["groups"]] == ["M-1"]
    assert _found(client, "Gestión") == []


def test_a_result_opens_the_schedule_of_that_group(client, groups):
    from app.services.academic_schedule_view_service import normalized_group

    # The link carries the shown code as the schedule view's «group» filter, which compares normalised codes on both sides.
    for item in _found(client, "M-1"):
        assert normalized_group(item["group_code"]) == item["group_code"]
