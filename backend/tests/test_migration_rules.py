"""Pure rules of the automatic review of migratory documents (ai-migratory-review S3, S4)."""
from __future__ import annotations

from datetime import date, timedelta

import pytest
from pydantic import ValidationError

from app.services import migration_rules as rules
from app.services.migration_rules import ExtractedDocument, Policy, evaluate

TODAY = date(2026, 12, 10)
POLICY = Policy(proof_validity_days=90)
NAME = "Ana María Rojas Quispe"
CONSTANCIA = "constancia_tramite"


def _doc(**changes):
    values = {"document_type": "visto_fronterizo", "holder_name": NAME, "issued_on": None,
              "expires_on": TODAY + timedelta(days=100), "legible": True, "blurry": False, "damaged": False}
    return ExtractedDocument(**{**values, **changes})


def _run(extracted, alternative="visto_fronterizo", name=NAME):
    return evaluate(extracted, name, alternative, POLICY, TODAY)


def _result(extracted, **kwargs):
    decision = _run(extracted, **kwargs)
    return decision.outcome, decision.reasons


def test_a_readable_valid_document_of_the_student_is_approved():
    decision = _run(_doc(issued_on=date(2026, 1, 5)))
    assert (decision.outcome, decision.reasons) == ("aprobar", ())
    assert (decision.issued_on, decision.expires_on) == (date(2026, 1, 5), TODAY + timedelta(days=100))


@pytest.mark.parametrize("changes,code", [
    ({"legible": False}, "ilegible"), ({"blurry": True}, "borroso"), ({"damaged": True}, "deteriorado"),
])
def test_an_unreadable_blurry_or_damaged_document_is_rejected(changes, code):
    assert _result(_doc(**changes)) == ("rechazar", (code,))


def test_the_quality_rejection_comes_before_every_doubt_and_lists_each_defect():
    extracted = _doc(legible=False, blurry=True, damaged=True, holder_name=None, document_type=None)
    assert _result(extracted) == ("rechazar", ("ilegible", "borroso", "deteriorado"))


@pytest.mark.parametrize("changes,code", [
    ({"document_type": None}, "falta_tipo"), ({"holder_name": None}, "falta_nombre"),
    ({"holder_name": " .- "}, "falta_nombre"), ({"expires_on": None}, "falta_vencimiento"),
    ({"uncertain": ("document_type",)}, "tipo_incierto"), ({"uncertain": ("holder_name",)}, "nombre_incierto"),
    ({"uncertain": ("expires_on",)}, "vencimiento_incierto"),
    ({"issued_on": TODAY + timedelta(days=1)}, "fecha_emision_futura"),
])
def test_a_missing_or_uncertain_datum_opens_a_ticket(changes, code):
    assert _result(_doc(**changes)) == ("ticket", (code,))


def test_an_issue_date_of_today_and_an_uncertain_date_nobody_needs_are_fine():
    assert _result(_doc(issued_on=TODAY))[0] == "aprobar"
    assert _result(_doc(uncertain=("issued_on",)))[0] == "aprobar"


def test_a_doubt_comes_before_a_rejection_by_content():
    extracted = _doc(document_type="documento_mercosur", holder_name=None, expires_on=TODAY - timedelta(days=1))
    assert _result(extracted) == ("ticket", ("falta_nombre",))


@pytest.mark.parametrize("changes,codes", [
    ({"document_type": "documento_mercosur"}, ("tipo_distinto",)),
    ({"document_type": "otro"}, ("tipo_distinto",)),
    ({"expires_on": TODAY - timedelta(days=1)}, ("vencido",)),
    ({"holder_name": "Pedro Gómez"}, ("otra_persona",)),
    ({"document_type": "otro", "expires_on": TODAY - timedelta(days=1), "holder_name": "Pedro Gómez"},
     ("tipo_distinto", "vencido", "otra_persona")),
])
def test_another_type_an_expired_document_or_another_person_is_rejected(changes, codes):
    assert _result(_doc(**changes)) == ("rechazar", codes)


def test_a_document_expiring_today_is_still_valid():
    assert _result(_doc(expires_on=TODAY))[0] == "aprobar"


@pytest.mark.parametrize("age,outcome,codes", [(89, "aprobar", ()), (90, "aprobar", ()), (91, "rechazar", ("vencido",))])
def test_a_proof_without_expiry_lasts_the_configured_days_from_its_issue(age, outcome, codes):
    issued = TODAY - timedelta(days=age)
    decision = _run(_doc(document_type=CONSTANCIA, issued_on=issued, expires_on=None), alternative=CONSTANCIA)
    assert (decision.outcome, decision.reasons) == (outcome, codes)
    assert decision.expires_on == issued + timedelta(days=90)


def test_a_printed_expiry_of_a_proof_wins_over_its_issue_date():
    printed = TODAY + timedelta(days=5)
    decision = _run(_doc(document_type=CONSTANCIA, issued_on=date(2025, 1, 1), expires_on=printed), alternative=CONSTANCIA)
    assert (decision.outcome, decision.expires_on) == ("aprobar", printed)


@pytest.mark.parametrize("changes,code", [
    ({"issued_on": None}, "falta_fechas"),
    ({"issued_on": TODAY, "uncertain": ("issued_on",)}, "emision_incierta"),
    ({"issued_on": TODAY, "uncertain": ("expires_on",)}, "vencimiento_incierto"),
    ({"issued_on": date.max}, "fecha_emision_futura"),
])
def test_a_proof_without_a_reliable_date_opens_a_ticket(changes, code):
    extracted = _doc(document_type=CONSTANCIA, expires_on=None, **changes)
    assert _result(extracted, alternative=CONSTANCIA) == ("ticket", (code,))


@pytest.mark.parametrize("document_name,student_name", [
    ("ANA MARIA ROJAS QUISPE", NAME), ("Rojas Quispe, Ana María", NAME), ("ana maría rojas-quispe.", NAME),
    ("Joao D'Avila", "João DAvila"), ("Nuñez Peña Luis", "Luis Nunez Pena"),
])
def test_the_same_words_are_the_same_person(document_name, student_name):
    assert _result(_doc(holder_name=document_name), name=student_name) == ("aprobar", ())


@pytest.mark.parametrize("document_name,student_name", [
    ("Ana Rojas Quispe", NAME),  # a missing word
    ("Ana María Belén Rojas Quispe", NAME),  # an extra word
    ("Ana Maria Rojas Quisbe", NAME),  # one letter
    ("Jaun Rojas", "Juan Rojas"),  # two letters swapped
    ("Anna Rojas", "Ana Rojas"),  # two words in common, one only near
    ("Ana Ana Rojas", "Ana Rojas"),
])
def test_a_small_difference_with_two_words_in_common_is_doubtful(document_name, student_name):
    assert _result(_doc(holder_name=document_name), name=student_name) == ("ticket", ("nombre_dudoso",))


@pytest.mark.parametrize("document_name,student_name", [
    ("Ana Pérez Mamani", NAME),  # one word in common
    ("Pedro Gómez", NAME), ("Anna", "Ana"), ("Luz Paz", "Ana Paz"),
])
def test_anything_else_is_another_person(document_name, student_name):
    assert _result(_doc(holder_name=document_name), name=student_name) == ("rechazar", ("otra_persona",))


def test_every_reason_code_has_a_staff_label_and_a_student_message():
    codes = ["ilegible", "borroso", "deteriorado", "falta_tipo", "falta_nombre", "falta_vencimiento", "falta_fechas",
             "tipo_incierto", "nombre_incierto", "vencimiento_incierto", "emision_incierta", "fecha_emision_futura",
             "nombre_dudoso", "tipo_distinto", "vencido", "otra_persona"]
    assert sorted(rules.REASONS) == sorted(codes)
    for code, (label, message) in rules.REASONS.items():
        assert label.strip() and message.endswith("."), code
    assert rules.labelled(["borroso"]) == [{"code": "borroso", "label": rules.REASONS["borroso"][0]}]
    assert rules.student_reason(["borroso", "deteriorado"]) == (
        f"{rules.REASONS['borroso'][1]}\n{rules.REASONS['deteriorado'][1]}")


@pytest.mark.parametrize("changes", [
    {"holder_name": "x" * 201}, {"holder_name": "Ana\x00Rojas"}, {"document_type": "pasaporte"},
    {"uncertain": ("legible",)}, {"surprise": "field"}, {"expires_on": "mañana"}, {"blurry": None},
])
def test_the_extracted_structure_is_validated_and_bounded(changes):
    with pytest.raises(ValidationError):
        _doc(**changes)


def test_the_quality_flags_are_never_assumed():
    with pytest.raises(ValidationError):
        ExtractedDocument(document_type="visto_fronterizo")
