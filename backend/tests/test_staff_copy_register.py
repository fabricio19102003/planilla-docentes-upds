"""S1 (ux-wave3): the messages the server sends to staff speak «tú», like the student portal: no voseo, no «usted» orders.

Same rule as ``frontend/scripts/check-staff-copy.mjs`` for the text the API puts on screen (error ``detail``, refusal reasons,
notification copy). The two documents that are not addressed to the user are left out: the contract (legal text) and the
Portuguese receipt of the student portal.
"""
import ast
import re
from pathlib import Path

APP = Path(__file__).resolve().parents[1] / "app"
NOT_UI_COPY = {"services/contract_pdf.py", "services/reenrollment_receipt_pdf.py"}

VOSEO = (
    "abrí|activá|agregá|ajustá|aprobá|archivá|asigná|buscá|cambiá|cargá|cerrá|completá|configurá|confirmá|consultá|contactá|corregí|creá|dejá|"
    "deshacé|elegí|emití|escribí|generá|importá|indicá|ingresá|intentá|probá|procesá|publicá|quitá|recargá|rechazá|regenerá|reintentá|reprocesá|"
    "resolvé|revisá|seleccioná|subí|usá|verificá|volvé|actualizá|"
    "podés|tenés|querés|necesitás|debés|sabés|vos|acá"
)
VOSEO_WITH_PRONOUN = "rechazala|finalizala|corregilo|corregila|revisalo|revisala|usalo|usala|dejalo|dejala|generala|regeneralo|descargalo|guardalo"
USTED = "seleccione|revise|corrija|genere|vuelva|intente|elija|ingrese|elimine|verifique|complete|inténtelo|archívelo|desea"
# An order starts a sentence or a clause: «que suba», «cuando complete» are the third-person subjunctive.
ORDER_POSITION = re.compile(r"(?:^|[.:;,!?¿¡(\-—–]\s*|\b(?:y|o|e|u|luego|después|primero|ahora|entonces)\s+)$", re.IGNORECASE)


def _word(alternatives: str) -> re.Pattern:
    return re.compile(rf"(?<![\wáéíóúñ])(?:{alternatives})(?![\wáéíóúñ])", re.IGNORECASE)


def _messages(path: Path):
    tree = ast.parse(path.read_text(encoding="utf-8"))
    docstrings = {id(node.body[0].value) for node in ast.walk(tree)
                  if isinstance(node, (ast.Module, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
                  and node.body and isinstance(node.body[0], ast.Expr) and isinstance(node.body[0].value, ast.Constant)}
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, str) and id(node) not in docstrings:
            yield node.lineno, node.value


def _problems(text: str) -> list[str]:
    found = [m.group(0) for m in _word(VOSEO).finditer(text)] + [m.group(0) for m in _word(VOSEO_WITH_PRONOUN).finditer(text)]
    for m in _word(USTED).finditer(text):
        if m.group(0).lower() == "desea" or ORDER_POSITION.search(text[: m.start()]):
            found.append(m.group(0))
    return found


def test_the_rules_recognise_voseo_and_usted_orders_and_leave_tu_alone():
    for bad in ("Elegí otra fecha.", "Generá una nueva vista previa.", "No podés desactivar tu usuario", "Seleccione el borrador que desea consultar.",
                "El curso sigue abierto: cerrá la inscripción", "finalizala y creá una nueva", "Revise los datos e intente nuevamente."):
        assert _problems(bad), bad
    for good in ("Elige otra fecha.", "Genera una nueva vista previa.", "No puedes desactivar tu usuario", "Selecciona el borrador que quieres consultar.",
                 "Para que suba el documento", "cuando el administrador complete la configuración", "Finalízala y crea una nueva."):
        assert not _problems(good), good


def test_no_message_the_api_sends_to_staff_uses_voseo_or_usted_orders():
    hits = []
    for path in sorted(APP.rglob("*.py")):
        relative = path.relative_to(APP).as_posix()
        if relative in NOT_UI_COPY:
            continue
        for line, text in _messages(path):
            hits.extend(f"{relative}:{line}: {problem} in {text[:80]!r}" for problem in _problems(text))
    assert hits == [], "\n".join(hits)


def test_payment_period_messages_carry_the_accent():
    from types import SimpleNamespace

    import pytest
    from fastapi import HTTPException

    from app.services import reenrollment_payments as rp

    for year, period, detail in (
        (2026, None, "Indica el año y el período de pago, o ninguno de los dos"),
        (1999, 1, "El año va de 2000 a 2100 y el período de 1 a 9"),
    ):
        window = SimpleNamespace(payment_year="before", payment_period="before")
        with pytest.raises(HTTPException) as exc:
            rp.set_config(window, year, period)
        assert (exc.value.status_code, exc.value.detail) == (422, detail)
        assert (window.payment_year, window.payment_period) == ("before", "before")
