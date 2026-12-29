"""Bodies of the support API."""
from __future__ import annotations

from typing import Annotated, Literal, Optional

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

from app.services import support_rules
from app.services.chat_service import MAX_BODY_LENGTH


def _plain(maximum: int, *, required: bool = True):
    def check(value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = support_rules.clean_text(value)
        if len(cleaned) > maximum or (required and not cleaned):
            raise ValueError(f"Escribe entre 1 y {maximum} caracteres")
        return cleaned or None

    return AfterValidator(check)


class CategoryBody(BaseModel):
    """``key`` is not here: sending it is refused (422)."""

    model_config = ConfigDict(extra="forbid")

    name: Annotated[str, _plain(80)]
    name_pt: Annotated[Optional[str], _plain(80, required=False)] = None
    sort_order: int = Field(0, ge=0, le=10_000)
    is_active: bool = True


class AnswerBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    category_id: int
    question: Annotated[str, _plain(300)]
    answer: Annotated[str, _plain(MAX_BODY_LENGTH)]
    question_pt: Annotated[Optional[str], _plain(300, required=False)] = None
    answer_pt: Annotated[Optional[str], _plain(MAX_BODY_LENGTH, required=False)] = None
    sort_order: int = Field(0, ge=0, le=10_000)
    is_active: bool = True


class StatusBody(BaseModel):
    status: Literal["nuevo", "en_atencion"]


class ShownTicket(BaseModel):
    id: int
    last_message_id: int  # the newest one the table showed


class GroupResolveBody(BaseModel):
    body: str
    tickets: list[ShownTicket] = Field(..., min_length=1, max_length=support_rules.BULK_RESOLVE_LIMIT)


class NoteBody(BaseModel):
    message: str = Field(..., max_length=10_000)


class AssigneeBody(BaseModel):
    user_id: Optional[int] = None
    expected_user_id: Optional[int] = None

    def expected(self) -> Optional[tuple]:
        """Given only when the screen says who it showed."""
        return (self.expected_user_id,) if "expected_user_id" in self.model_fields_set else None


class PublicTicketBody(BaseModel):
    document_number: str
    name: str
    contact: Optional[str] = None
    body: str
    website: str = ""


class CodeBody(BaseModel):
    code: str


class ReplyBody(CodeBody):
    body: str
