"""Server PDF receipt of a re-enrollment request, drawn as a narrow ticket (reenrollment-launch-readiness S5;
reenrollment-payment-plans S1, S2, S5, S11): the sent request and the quote of a choice not sent yet."""
from __future__ import annotations

import copy
from datetime import datetime
from io import BytesIO
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfReader

from app.models.activity_log import ActivityLog
from app.models.student_portal import ReenrollmentRequest
from app.services import reenrollment, reenrollment_receipt_pdf as receipt_pdf
from tests.test_reenrollment_api import ADMIN, PORTAL, TODAY, _group, _ready, _student_token, _window
from tests.test_reenrollment_eligibility import I_2026, _load
from tests.test_student_accounts import _as

NO_REQUEST = "Todavía no enviaste tu solicitud de rematrícula"
PT = {"Accept-Language": "pt-BR"}
FILENAME = 'attachment; filename="comprobante-rematricula-I-2027.pdf"'
PORTAL_URL = "https://pagos.upds.edu.bo/"
TICKET_WIDTH = 80 * 72 / 25.4  # points


@pytest.fixture(autouse=True)
def frozen_today(monkeypatch):
    monkeypatch.setattr(reenrollment, "bolivia_today", lambda: TODAY)


def _pages(pdf: bytes):
    return PdfReader(BytesIO(pdf)).pages


def _text(pdf: bytes) -> str:
    """The text of the PDF on one line: the ticket wraps long lines and the checks must not depend on where."""
    return " ".join("\n".join(page.extract_text() for page in _pages(pdf)).split())


@pytest.fixture
def world(client, db_session):
    failing = _load(db_session, "FAIL-PDF", [
        ("Inglés Técnico I LIN-0130", "Reprobado", 40, I_2026),
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    idle = _load(db_session, "IDLE-PDF", [
        ("Anatomía Humana II MRF-0200", "Aprobado", 75, I_2026),
        ("Bioquímica II FUN-0200", "Aprobado", 70, I_2026),
    ])
    main, retakes = _group(db_session, 3, "N-01", shift="N"), _group(db_session, 1, "M-01")
    _ready(db_session, main, retakes)
    _window(client)
    token = _student_token(client, failing)
    sent = client.post(f"{PORTAL}/reenrollment/request", headers=_as(token), json={
        "main_group_id": main.id,
    })
    assert sent.status_code == 200, sent.text
    return {"failing": failing, "idle": idle, "token": token, "request": sent.json(), "main": main}


def _subjects(world, kind):
    return [(item["code"], item["name"]) for item in world["request"]["snapshot"][kind]]


def _quote_pdf(client, token, body, lang=None, headers=None):
    suffix = f"?lang={lang}" if lang else ""
    return client.post(f"{PORTAL}/reenrollment/quote/receipt.pdf{suffix}", headers={**_as(token), **(headers or {})},
                       json=body)


def _own_pdf(client, token, lang=None, headers=None):
    suffix = f"?lang={lang}" if lang else ""
    return client.get(f"{PORTAL}/reenrollment/receipt.pdf{suffix}", headers={**_as(token), **(headers or {})})


def _assert_pdf(response):
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["content-disposition"] == FILENAME
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.content.startswith(b"%PDF")
    return _text(response.content)


# ── Pure content: a request built by hand ────────────────────────────────────

def _plan(label, cuota, category="sin_beca", counted=8, total_subjects=7, review=False):
    reason = f"Diferenciado: {counted} de {total_subjects} materias del semestre" if review else None
    return {"category": category, "label": label, "cuota": cuota, "cuotas": 5, "total": cuota * 5,
            "counted_subjects": counted, "total_subjects": total_subjects, "review_required": review,
            "review_reason": reason}


REVIEW_ES = "Plan diferenciado: Registro lo revisará antes de realizar la matrícula"
REVIEW_PT = "Plano diferenciado: o Registro irá revisá-lo antes de realizar a matrícula"


def _fake_request(plans=None, status="pendiente", regular=2, recursado=1, pending=1, snapshot=None):
    def subjects(prefix, count):
        return [{"code": f"{prefix} {n:04d}", "name": f"Materia {prefix}{n}", "semester": 3} for n in range(count)]

    snapshot = snapshot if snapshot is not None else {
        "scholarship": {"label": "Sin beca", "cuota": 1650, "cuotas": 5, "total": 8250},
        "regular": subjects("REG", regular), "recursado": subjects("REC", recursado), "pending": subjects("PEN", pending),
        "plans": plans if plans is not None else {"semester": _plan("Sin beca", 1650),
                                                    "reprobadas": {"subjects": 1, "charged": 1, "cuota": 240,
                                                                   "cuotas": 5, "total": 1200}},
    }
    return SimpleNamespace(
        status=status, submitted_at=datetime(2026, 12, 10, 1, 30),  # 21:30 of the 9th in Bolivia
        window=SimpleNamespace(term_code="I/2027"),
        student=SimpleNamespace(full_name="Valeria Mamani", document_number="9876543"),
        main_group=SimpleNamespace(code="M-01", shift="M"), target_semester=3,
        items=[], snapshot=snapshot,
    )


def test_the_ticket_is_narrow_and_one_page_and_grows_with_its_content():
    short = _pages(receipt_pdf.generate_receipt_pdf(_fake_request(regular=1, recursado=0, pending=0, plans=None)))
    long = _pages(receipt_pdf.generate_receipt_pdf(_fake_request(regular=40, recursado=3, pending=5)))

    assert (len(short), len(long)) == (1, 1)
    assert float(short[0].mediabox.width) == pytest.approx(TICKET_WIDTH, abs=1)
    assert float(long[0].mediabox.width) == pytest.approx(TICKET_WIDTH, abs=1)
    assert float(long[0].mediabox.height) > float(short[0].mediabox.height) + 200


def test_the_sent_ticket_has_every_section_of_a_receipt_in_spanish():
    text = _text(receipt_pdf.generate_receipt_pdf(_fake_request()))

    for expected in (
        "UPDS · SIPAD", "Comprobante de rematrícula", "Rematrícula I/2027", "INFORMATIVO",
        "Estudiante: Valeria Mamani", "Documento: 9876543", "Semestre: 3", "Grupo principal: M-01 (M)",
        "Estado: En revisión", "Enviada: 09/12/2026 21:30",
        "Regulares (2)", "REG 0000 Materia REG0", "REG 0001 Materia REG1",
        "Recursadas (1)", "REC 0000 Materia REC0", "Pendientes (1)", "PEN 0000 Materia PEN0",
        "Plan de pagos", "Plan sin beca", "5 cuotas × 1.650 Bs = 8.250 Bs",
        "Materias reprobadas (1)", "5 cuotas × 240 Bs = 1.200 Bs",
        "Puedes pagar todo de una vez o cuota por cuota",
        f"Todas las cuotas (mensualidad, materias reprobadas, rotación, carnet, uniforme, etc.) se pagan en {PORTAL_URL}",
        "Documento informativo; no es comprobante de pago",
    ):
        assert expected in text, expected
    assert "Total por cuota 1.890 Bs" in text
    assert "Total 9.450 Bs" in text
    assert "Te falta pagar" not in text
    assert "Borrador" not in text


def test_the_ticket_in_portuguese_uses_the_portuguese_texts():
    text = _text(receipt_pdf.generate_receipt_pdf(_fake_request(), lang="pt-BR"))

    for expected in (
        "UPDS · SIPAD", "Comprovante de rematrícula", "Rematrícula I/2027", "INFORMATIVO",
        "Estudante: Valeria Mamani", "Documento: 9876543", "Semestre: 3", "Turma principal: M-01 (M)",
        "Situação: Em análise", "Enviada em: 09/12/2026 21:30",
        "Regulares (2)", "Repetições (1)", "Pendentes (1)",
        "Plano de pagamentos", "Plano sem bolsa", "5 parcelas × 1.650 Bs = 8.250 Bs",
        "Disciplinas reprovadas (1)", "5 parcelas × 240 Bs = 1.200 Bs", "Total por parcela 1.890 Bs", "Total 9.450 Bs",
        "Você pode pagar tudo de uma vez ou parcela por parcela",
        f"Todas as parcelas (mensalidade, disciplinas reprovadas, rodízio, carteirinha, uniforme etc.) são pagas em {PORTAL_URL}",
        "Documento informativo; não é comprovante de pagamento",
    ):
        assert expected in text, expected
    assert "cuotas" not in text


def test_an_unknown_language_falls_back_to_spanish():
    assert "Comprobante de rematrícula" in _text(receipt_pdf.generate_receipt_pdf(_fake_request(), lang="fr"))


def test_the_amount_still_due_is_listed_with_its_lines_when_there_is_one():
    due = {"amount": 1890.0, "source": "computed", "lines": [
        {"label": "Cuota 1 del plan Sin beca", "amount": 1650}, {"label": "Cuota 1 de materias reprobadas", "amount": 240}]}

    spanish = _text(receipt_pdf.generate_receipt_pdf(_fake_request(), due=due))
    portuguese = _text(receipt_pdf.generate_receipt_pdf(_fake_request(), lang="pt-BR", due=due))

    for expected in ("Te falta pagar 1.890 Bs", "Cuota 1 del plan Sin beca 1.650 Bs",
                     "Cuota 1 de materias reprobadas 240 Bs"):
        assert expected in spanish, expected
    assert "Falta pagar 1.890 Bs" in portuguese
    assert "Cuota 1 de materias reprobadas" not in portuguese
    assert "Parcela 1 de disciplinas reprovadas 240 Bs" in portuguese


def test_nothing_is_said_to_be_due_when_the_amount_is_zero():
    due = {"amount": 0, "source": "report", "lines": []}

    assert "Te falta pagar" not in _text(receipt_pdf.generate_receipt_pdf(_fake_request(), due=due))


def test_the_reprobadas_beyond_the_charged_ones_say_so():
    plans = {"semester": _plan("Sin beca", 1650),
             "reprobadas": {"subjects": 4, "charged": 3, "cuota": 720, "cuotas": 5, "total": 3600}}

    spanish = _text(receipt_pdf.generate_receipt_pdf(_fake_request(plans=plans)))
    portuguese = _text(receipt_pdf.generate_receipt_pdf(_fake_request(plans=plans), lang="pt-BR"))

    assert "Se cobran como máximo 3 materias." in spanish
    assert "São cobradas no máximo 3 disciplinas." in portuguese


def test_a_request_without_reprobadas_has_one_plan_line_only():
    plans = {"semester": _plan("Beca Desafío", 1320, category="desafio"), "reprobadas": None}

    text = _text(receipt_pdf.generate_receipt_pdf(_fake_request(plans=plans, recursado=0)))

    assert "Beca Desafío (20%)" in text
    assert "5 cuotas × 1.320 Bs = 6.600 Bs" in text
    assert "reprobadas" not in text.replace("materias reprobadas, rotación", "")
    assert "Total por cuota 1.320 Bs" in text and "Total 6.600 Bs" in text


def test_a_diferenciado_plan_is_highlighted_for_registro_with_its_share_of_the_semester():
    plans = {"semester": _plan("Diferenciado 50%", 825, category="diferenciado_50", counted=3, total_subjects=6,
                               review=True), "reprobadas": None}

    spanish = _text(receipt_pdf.generate_receipt_pdf(_fake_request(plans=plans, recursado=0)))
    portuguese = _text(receipt_pdf.generate_receipt_pdf(_fake_request(plans=plans, recursado=0), lang="pt-BR"))

    assert REVIEW_ES in spanish and "3 de 6 materias del semestre (50%)" in spanish
    assert "Plan diferenciado 50%" in spanish and "5 cuotas × 825 Bs = 4.125 Bs" in spanish
    assert REVIEW_PT in portuguese and "3 de 6 disciplinas do semestre (50%)" in portuguese
    assert "Registro lo revisará" not in portuguese and "materias del semestre" not in portuguese


@pytest.mark.parametrize("plans", [
    {"semester": _plan("Sin beca", 1650, counted=8, total_subjects=7), "reprobadas": None},
    {"semester": _plan("Beca Fundador", 825, category="fundador", counted=3, total_subjects=6), "reprobadas": None},
    {"semester": _plan("Beca Desafío", 1320, category="desafio", counted=3, total_subjects=6), "reprobadas": None},
])
def test_a_sin_beca_or_beca_plan_carries_no_review_highlight(plans):
    for lang, review in (("es", REVIEW_ES), ("pt-BR", REVIEW_PT)):
        text = _text(receipt_pdf.generate_receipt_pdf(_fake_request(plans=plans), lang=lang))

        assert review not in text
        assert "revisará" not in text and "revisá-lo" not in text
        assert "del semestre (" not in text and "do semestre (" not in text


def test_a_plan_stored_without_the_review_fields_has_no_highlight():
    plans = {"semester": {"category": "diferenciado_20", "label": "Diferenciado 20%", "cuota": 1320, "cuotas": 5,
                          "total": 6600, "counted_subjects": 5}, "reprobadas": None}

    assert REVIEW_ES not in _text(receipt_pdf.generate_receipt_pdf(_fake_request(plans=plans)))


def _legacy_subjects(prefix, count):
    return [{"code": f"{prefix} {n:04d}", "name": f"Materia {prefix}{n}", "semester": 3} for n in range(count)]


def _legacy_request(monkeypatch, regular, recursado, size, category="sin_beca"):
    monkeypatch.setattr(receipt_pdf, "_semester_size", lambda request: size)
    return _fake_request(snapshot={
        "scholarship": {"category": category, "label": "Sin beca", "cuota": 1650, "cuotas": 5, "total": 8250},
        "regular": _legacy_subjects("REG", regular), "recursado": _legacy_subjects("REC", recursado), "pending": [],
    })


def test_a_request_sent_before_the_plans_existed_prints_the_plans_of_its_subjects(monkeypatch):
    request = _legacy_request(monkeypatch, regular=0, recursado=6, size=8)  # 6 of 8: Diferenciado 20%

    text = _text(receipt_pdf.generate_receipt_pdf(request))

    assert "Plan diferenciado 20%" in text and "5 cuotas × 1.320 Bs = 6.600 Bs" in text
    assert "Materias reprobadas (6)" in text and "5 cuotas × 720 Bs = 3.600 Bs" in text
    assert "Total 10.200 Bs" in text
    assert REVIEW_ES in text and "6 de 8 materias del semestre (75%)" in text


@pytest.mark.parametrize("regular,recursado,size,plan,cuota", [
    (3, 0, 6, "Plan diferenciado 50%", "825"), (4, 0, 6, "Plan diferenciado 20%", "1.320"),
    (6, 0, 6, "Plan sin beca", "1.650"), (6, 3, 6, "Plan sin beca", "1.650"),
])
def test_a_request_sent_before_the_plans_existed_follows_the_size_of_its_semester(
        monkeypatch, regular, recursado, size, plan, cuota):
    text = _text(receipt_pdf.generate_receipt_pdf(_legacy_request(monkeypatch, regular, recursado, size)))

    assert plan in text and f"5 cuotas × {cuota} Bs" in text
    assert (REVIEW_ES in text) is (plan != "Plan sin beca")


def test_a_request_sent_before_the_plans_existed_keeps_its_beca():
    request = _fake_request(snapshot={
        "scholarship": {"category": "fundador", "label": "Beca Fundador", "cuota": 825, "cuotas": 5, "total": 4125},
        "regular": _legacy_subjects("REG", 8), "recursado": [], "pending": [],
    })

    text = _text(receipt_pdf.generate_receipt_pdf(request))

    assert "5 cuotas × 825 Bs = 4.125 Bs" in text
    assert "Materias reprobadas" not in text
    assert "Total 4.125 Bs" in text


def test_the_admin_filename_still_names_the_term_and_the_document():
    assert receipt_pdf.receipt_filename(_fake_request()) == "comprobante_rematricula_I-2027_9876543.pdf"


# ── Student endpoint: the sent request ───────────────────────────────────────

def test_the_student_downloads_the_ticket_of_their_own_request(client, db_session, world):
    response = _own_pdf(client, world["token"])

    text = _assert_pdf(response)
    for expected in ("UPDS · SIPAD", "Comprobante de rematrícula", "Rematrícula I/2027", "INFORMATIVO",
                     f"Estudiante: {world['failing'].full_name}", "Documento: FAIL-PDF", "Semestre: 3",
                     "Grupo principal: N-01 (N)", "Estado: En revisión", "Regulares (7)", "Recursadas (1)",
                     "LIN 0130", "Plan sin beca", "5 cuotas × 1.650 Bs = 8.250 Bs", "Materias reprobadas (1)",
                     "5 cuotas × 240 Bs = 1.200 Bs", "Total por cuota 1.890 Bs", "Total 9.450 Bs", PORTAL_URL,
                     "Documento informativo; no es comprobante de pago"):
        assert expected in text, expected
    for code, name in _subjects(world, "regular") + _subjects(world, "recursado"):
        assert f"{code} {name}" in text, code
    assert "Te falta pagar" not in text  # the student is al día
    assert len(_pages(response.content)) == 1
    assert db_session.query(ActivityLog).filter_by(action="download_reenrollment_receipt").count() == 1


def test_the_sent_ticket_prints_the_stored_plans_and_does_not_recompute_them(client, db_session, world):
    stored = db_session.query(ReenrollmentRequest).one()
    snapshot = copy.deepcopy(stored.snapshot)
    snapshot["plans"] = {"semester": _plan("Sin beca", 999), "reprobadas": None}
    stored.snapshot = snapshot
    db_session.commit()

    text = _text(_own_pdf(client, world["token"]).content)

    assert "5 cuotas × 999 Bs = 4.995 Bs" in text
    assert "5 cuotas × 1.650 Bs" not in text and "Materias reprobadas" not in text
    assert "Total 4.995 Bs" in text


def _resend_with_a_subset(client, world, count):
    cancelled = client.post(f"{PORTAL}/reenrollment/request/cancel", headers=_as(world["token"]))
    assert cancelled.status_code == 200, cancelled.text
    codes = [code for code, _ in _subjects(world, "regular")][:count]
    sent = client.post(f"{PORTAL}/reenrollment/request", headers=_as(world["token"]),
                       json={"main_group_id": world["main"].id, "regular": codes, "recursado": []})
    assert sent.status_code == 200, sent.text
    return sent.json()["id"]


def test_the_sent_ticket_of_the_student_and_the_admin_highlight_a_diferenciado_plan(client, world):
    request_id = _resend_with_a_subset(client, world, 4)

    student = _text(_own_pdf(client, world["token"]).content)
    student_pt = _text(_own_pdf(client, world["token"], lang="pt-BR").content)
    admin = _text(client.get(f"{ADMIN}/requests/{request_id}/receipt.pdf").content)

    for text in (student, admin):
        assert REVIEW_ES in text and "4 de 7 materias del semestre (57%)" in text
        assert "Plan diferenciado 20%" in text
    assert REVIEW_PT in student_pt and "4 de 7 disciplinas do semestre (57%)" in student_pt


def test_the_sent_ticket_of_a_sin_beca_request_has_no_highlight(client, world):
    text = _text(_own_pdf(client, world["token"]).content)

    assert "Plan sin beca" in text
    assert REVIEW_ES not in text and "del semestre (" not in text


def test_a_request_stored_before_the_plans_existed_follows_the_semester_of_the_student_plan(
        client, db_session, world):
    request_id = _resend_with_a_subset(client, world, 4)
    stored = db_session.get(ReenrollmentRequest, request_id)
    snapshot = copy.deepcopy(stored.snapshot)
    del snapshot["plans"]
    stored.snapshot = snapshot
    db_session.commit()

    text = _text(_own_pdf(client, world["token"]).content)

    assert "Plan diferenciado 20%" in text and "5 cuotas × 1.320 Bs = 6.600 Bs" in text
    assert REVIEW_ES in text and "4 de 7 materias del semestre (57%)" in text


def test_the_student_ticket_speaks_portuguese_with_the_lang_parameter_or_the_header(client, world):
    by_parameter = _text(_own_pdf(client, world["token"], lang="pt-BR").content)
    by_header = _text(_own_pdf(client, world["token"], headers=PT).content)
    parameter_wins = _text(_own_pdf(client, world["token"], lang="es", headers=PT).content)

    for text in (by_parameter, by_header):
        assert "Comprovante de rematrícula" in text and "5 parcelas × 1.650 Bs = 8.250 Bs" in text
        assert "Documento informativo; não é comprovante de pagamento" in text
    assert "Comprobante de rematrícula" in parameter_wins


def test_a_student_without_a_request_gets_404_and_never_another_students_receipt(client, world):
    token = _student_token(client, world["idle"])

    response = _own_pdf(client, token)

    assert (response.status_code, response.json()["detail"]) == (404, NO_REQUEST)


def test_the_student_receipt_needs_a_session(client, world):
    anonymous = TestClient(client.app)
    assert anonymous.get(f"{PORTAL}/reenrollment/receipt.pdf").status_code in (401, 403)


# ── Student endpoint: the quote of a choice not sent yet ─────────────────────

def test_the_quote_ticket_reflects_a_subset_choice_and_is_a_draft(client, db_session, world):
    regular = _subjects(world, "regular")
    chosen, left_out = regular[:4], regular[4:]

    response = _quote_pdf(client, world["token"], {"regular": [code for code, _ in chosen], "recursado": []})

    text = _assert_pdf(response)
    for expected in ("UPDS · SIPAD", "Comprobante de rematrícula", "Rematrícula I/2027", "INFORMATIVO",
                     f"Estudiante: {world['failing'].full_name}", "Documento: FAIL-PDF", "Semestre: 3",
                     "Borrador — aún no enviada", "Regulares (4)", "Plan diferenciado 20%",
                     "5 cuotas × 1.320 Bs = 6.600 Bs", "Total por cuota 1.320 Bs", "Total 6.600 Bs",
                     REVIEW_ES, "4 de 7 materias del semestre (57%)",
                     "Puedes pagar todo de una vez o cuota por cuota", PORTAL_URL,
                     "Documento informativo; no es comprobante de pago"):
        assert expected in text, expected
    for code, name in chosen:
        assert f"{code} {name}" in text, code
    for code, _ in left_out + _subjects(world, "recursado"):
        assert code not in text, code
    for absent in ("Recursadas", "reprobadas (", "Grupo principal", "Estado:", "Enviada:"):
        assert absent not in text, absent
    assert len(_pages(response.content)) == 1


def test_the_quote_ticket_with_a_recursado_adds_the_reprobadas_plan(client, world):
    regular = _subjects(world, "regular")

    text = _assert_pdf(_quote_pdf(client, world["token"], {"regular": [regular[0][0]], "recursado": ["LIN 0130"]}))

    assert "Regulares (1)" in text and "Recursadas (1)" in text and "LIN 0130" in text
    assert "Materias reprobadas (1)" in text and "5 cuotas × 240 Bs = 1.200 Bs" in text
    assert "Plan diferenciado 50%" in text and "Total por cuota 1.065 Bs" in text and "Total 5.325 Bs" in text
    assert REVIEW_ES in text and "2 de 7 materias del semestre (29%)" in text


def test_the_quote_ticket_without_a_diferenciado_plan_has_no_highlight(client, world):
    text = _assert_pdf(_quote_pdf(client, world["token"], {}))

    assert REVIEW_ES not in text and "del semestre (" not in text


def test_the_quote_ticket_without_lists_means_everything_offered(client, world):
    text = _assert_pdf(_quote_pdf(client, world["token"], {}))

    assert "Regulares (7)" in text and "Recursadas (1)" in text and "Total 9.450 Bs" in text


def test_the_quote_ticket_speaks_portuguese_with_the_lang_parameter_or_the_header(client, world):
    regular = _subjects(world, "regular")[0][0]
    body = {"regular": [regular], "recursado": ["LIN 0130"]}

    by_parameter = _text(_quote_pdf(client, world["token"], body, lang="pt-BR").content)
    by_header = _text(_quote_pdf(client, world["token"], body, headers=PT).content)

    for text in (by_parameter, by_header):
        for expected in ("Comprovante de rematrícula", "Rascunho — ainda não enviada", "Repetições (1)",
                         "Plano diferenciado 50%", "5 parcelas × 825 Bs = 4.125 Bs", "Disciplinas reprovadas (1)",
                         REVIEW_PT, "2 de 7 disciplinas do semestre (29%)"):
            assert expected in text, expected
        assert "cuotas" not in text


def test_the_quote_ticket_says_how_much_is_still_due_when_the_student_is_not_al_dia(client, db_session, world):
    token = _student_token(client, world["idle"], paid=False)

    text = _text(_quote_pdf(client, token, {}).content)

    assert "Te falta pagar 825 Bs" in text  # cuota 1 of the Fundador plan of a student who never failed
    assert "Cuota 1 del plan" in text
    assert db_session.query(ReenrollmentRequest).filter_by(student_id=world["idle"].id).count() == 0


@pytest.mark.parametrize("body,detail", [
    ({"regular": ["XXX 0000"], "recursado": []}, "La materia XXX 0000 no está entre las que puedes elegir"),
    ({"regular": [], "recursado": ["FUN 0300"]}, "La materia FUN 0300 no está entre las que puedes elegir"),
    ({"regular": [], "recursado": []}, "Elige al menos una materia regular o recursada"),
])
def test_the_quote_ticket_refuses_what_is_not_offered_and_an_empty_choice(client, db_session, world, body, detail):
    before = db_session.query(ActivityLog).filter_by(action="download_reenrollment_receipt").count()

    response = _quote_pdf(client, world["token"], body)

    assert (response.status_code, response.json()["detail"]) == (422, detail)
    assert response.headers["content-type"] == "application/json"
    assert db_session.query(ActivityLog).filter_by(action="download_reenrollment_receipt").count() == before


def test_the_quote_ticket_refusals_speak_portuguese_on_request(client, world):
    not_offered = _quote_pdf(client, world["token"], {"regular": ["XXX 0000"], "recursado": []}, headers=PT)
    empty = _quote_pdf(client, world["token"], {"regular": [], "recursado": []}, headers=PT)

    assert not_offered.json()["detail"] == "A disciplina XXX 0000 não está entre as que você pode escolher"
    assert empty.json()["detail"] == "Escolha pelo menos uma disciplina regular ou a refazer"


def test_the_quote_ticket_needs_a_student_session(client, world):
    anonymous = TestClient(client.app)

    assert anonymous.post(f"{PORTAL}/reenrollment/quote/receipt.pdf", json={}).status_code == 401
    assert anonymous.post(f"{PORTAL}/reenrollment/quote/receipt.pdf", headers={"Authorization": "Bearer nope"},
                          json={}).status_code == 401


# ── Admin endpoint ───────────────────────────────────────────────────────────

def test_the_admin_downloads_the_pdf_of_any_request_in_spanish(client, db_session, world):
    request_id = world["request"]["id"]

    response = client.get(f"{ADMIN}/requests/{request_id}/receipt.pdf", headers=PT)

    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["content-disposition"] == (
        'attachment; filename="comprobante_rematricula_I-2027_FAIL-PDF.pdf"')
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.content.startswith(b"%PDF")
    text = _text(response.content)
    for expected in (world["failing"].full_name, "FAIL-PDF", "Rematrícula I/2027", "Total 9.450 Bs",
                     "Comprobante de rematrícula"):
        assert expected in text, expected
    assert db_session.query(ActivityLog).filter_by(action="download_reenrollment_receipt").count() == 1


def test_a_missing_request_receipt_is_404(client, world):
    response = client.get(f"{ADMIN}/requests/99999/receipt.pdf")

    assert (response.status_code, response.json()["detail"]) == (404, "Solicitud de rematrícula no encontrada")


def test_the_receipt_shows_the_current_status_of_the_request(client, db_session, world):
    request_id = world["request"]["id"]
    observed = client.post(f"{ADMIN}/requests/{request_id}/observe",
                           json={"reason": "otro", "message": "Falta un papel"})
    assert observed.status_code == 200, observed.text

    text = _text(client.get(f"{ADMIN}/requests/{request_id}/receipt.pdf").content)

    assert "Estado: Observada" in text
