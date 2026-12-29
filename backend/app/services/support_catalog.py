"""Categories and common answers (student-support H3, H8)."""
from __future__ import annotations

from typing import Any, Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models.support import SupportAnswer, SupportCategory
from app.services import student_i18n, support_copy, support_rules

# The four first categories; the migration seeds the same rows.
SEED = (
    ("access", "Acceso y contraseña", "Acesso e senha"),
    ("documents", "Documentos y migración", "Documentos e migração"),
    ("academic", "Consultas académicas", "Dúvidas acadêmicas"),
    ("payments", "Pagos y becas", "Pagamentos e bolsas"),
)
CATEGORY_NOT_FOUND = "Categoría no encontrada"
ANSWER_NOT_FOUND = "Respuesta no encontrada"
ACCESS_STAYS_ACTIVE = "Esta categoría no se puede desactivar: la usa «No puedo entrar» en el inicio de sesión."
ORDER = (SupportCategory.sort_order, SupportCategory.id)
ANSWER_ORDER = (SupportAnswer.sort_order, SupportAnswer.id)


def seed_categories(db: Session) -> None:
    """For databases built from the models (development, tests); a migrated one already has them."""
    present = {key for (key,) in db.query(SupportCategory.key).filter(SupportCategory.key.isnot(None))}
    db.add_all(SupportCategory(key=key, name=name, name_pt=name_pt, sort_order=position)
               for position, (key, name, name_pt) in enumerate(SEED, start=1) if key not in present)


def _translated(spanish: str, portuguese: Optional[str], language: str) -> str:
    return portuguese if language == student_i18n.PORTUGUESE and portuguese else spanish


def category_ref(category: SupportCategory, language: str = student_i18n.SPANISH) -> dict[str, Any]:
    return {"id": category.id, "key": category.key,
            "name": _translated(category.name, category.name_pt, language)}


def _answer_in(answer: SupportAnswer, language: str) -> dict[str, Any]:
    return {"id": answer.id, "question": _translated(answer.question, answer.question_pt, language),
            "answer": _translated(answer.answer, answer.answer_pt, language)}


def _active_answers(db: Session):
    return db.query(SupportAnswer).filter(SupportAnswer.is_active.is_(True)).order_by(*ANSWER_ORDER)


def student_categories(db: Session, language: str) -> list[dict[str, Any]]:
    categories = db.query(SupportCategory).filter(SupportCategory.is_active.is_(True)).order_by(*ORDER).all()
    answers: dict[int, list[dict[str, Any]]] = {}
    for answer in _active_answers(db):
        answers.setdefault(answer.category_id, []).append(_answer_in(answer, language))
    return [{**category_ref(c, language), "answers": answers.get(c.id, [])} for c in categories]


def public_answers(db: Session, language: str) -> list[dict[str, Any]]:
    rows = _active_answers(db).join(SupportCategory, SupportCategory.id == SupportAnswer.category_id) \
        .filter(SupportCategory.key == support_rules.ACCESS_KEY)
    return [_answer_in(answer, language) for answer in rows]


def access_category(db: Session) -> SupportCategory:
    return db.query(SupportCategory).filter(SupportCategory.key == support_rules.ACCESS_KEY).one()


def open_category(db: Session, category_id: int) -> SupportCategory:
    category = db.get(SupportCategory, category_id)
    if category is None or not category.is_active:
        raise HTTPException(status_code=422, detail=support_copy.UNKNOWN_CATEGORY)
    return category


# ── Staff settings ───────────────────────────────────────────────────────────

_CATEGORY_FIELDS = ("name", "name_pt", "sort_order", "is_active")
_ANSWER_FIELDS = ("category_id", "question", "answer", "question_pt", "answer_pt", "sort_order", "is_active")


def category_payload(category: SupportCategory) -> dict[str, Any]:
    return {"id": category.id, "key": category.key,
            **{name: getattr(category, name) for name in _CATEGORY_FIELDS}}


def answer_payload(answer: SupportAnswer) -> dict[str, Any]:
    return {"id": answer.id, **{name: getattr(answer, name) for name in _ANSWER_FIELDS}}


def list_categories(db: Session) -> list[dict[str, Any]]:
    return [category_payload(c) for c in db.query(SupportCategory).order_by(*ORDER)]


def list_answers(db: Session) -> list[dict[str, Any]]:
    return [answer_payload(a) for a in db.query(SupportAnswer).order_by(SupportAnswer.category_id, *ANSWER_ORDER)]


def save_category(db: Session, category_id: Optional[int], values: dict[str, Any]) -> SupportCategory:
    """Create (``category_id`` none) or replace; the key is never written."""
    if category_id is None:
        category = SupportCategory(**values)
        db.add(category)
    else:
        category = db.get(SupportCategory, category_id, with_for_update=True)
        if category is None:
            raise HTTPException(status_code=404, detail=CATEGORY_NOT_FOUND)
        if category.key == support_rules.ACCESS_KEY and not values["is_active"]:
            raise HTTPException(status_code=409, detail=ACCESS_STAYS_ACTIVE)
        for name, value in values.items():
            setattr(category, name, value)
    db.flush()
    return category


def find_answer(db: Session, answer_id: int) -> SupportAnswer:
    answer = db.get(SupportAnswer, answer_id)
    if answer is None:
        raise HTTPException(status_code=404, detail=ANSWER_NOT_FOUND)
    return answer


def save_answer(db: Session, answer_id: Optional[int], values: dict[str, Any]) -> SupportAnswer:
    if db.get(SupportCategory, values["category_id"]) is None:
        raise HTTPException(status_code=422, detail=support_copy.UNKNOWN_CATEGORY)
    if answer_id is None:
        answer = SupportAnswer(**values)
        db.add(answer)
    else:
        answer = find_answer(db, answer_id)
        for name, value in values.items():
            setattr(answer, name, value)
    db.flush()
    return answer
