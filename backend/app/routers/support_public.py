"""«No puedo entrar»: the only support endpoints without a session. nginx limits them per address."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from sqlalchemy.orm import Session
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.database import get_db
from app.schemas.support import CodeBody, PublicTicketBody, ReplyBody
from app.services import student_i18n, support_catalog, support_copy, support_public

MAX_REQUEST_BYTES = 32 * 1024  # as nginx; 4000 characters fit even when every one is escaped


class BoundedRoute(APIRoute):
    """Stop reading a body at the limit, and refuse a malformed one without echoing what was sent."""

    def get_route_handler(self):
        handle = super().get_route_handler()

        async def bounded(request: Request):
            body = bytearray()
            async for chunk in request.stream():
                body.extend(chunk)
                if len(body) > MAX_REQUEST_BYTES:
                    raise HTTPException(status_code=413, detail=support_copy.TOO_LARGE)
            request._body = bytes(body)  # the stream is read once: Starlette serves this from now on
            try:
                return await handle(request)
            except RequestValidationError:
                raise HTTPException(status_code=422, detail=support_copy.INVALID_FORM) from None
            except StarletteHTTPException as exc:
                # FastAPI says in English that it could not parse the body (e.g. JSON nested too deep).
                if exc.status_code != 400:
                    raise
                raise HTTPException(status_code=422, detail=support_copy.INVALID_FORM) from None

        return bounded


router = APIRouter(prefix="/api/public/support", tags=["public-support"], route_class=BoundedRoute)


@router.get("/answers")
def answers(request: Request, db: Session = Depends(get_db)):
    return support_catalog.public_answers(db, student_i18n.language_from(request))


@router.post("/tickets", status_code=201)
def open_ticket(payload: PublicTicketBody, response: Response, db: Session = Depends(get_db)):
    response.headers["Cache-Control"] = "no-store"
    return {"code": support_public.open_ticket(db, **payload.model_dump())}


@router.post("/lookup")
def lookup(payload: CodeBody, request: Request, response: Response, db: Session = Depends(get_db)):
    response.headers["Cache-Control"] = "no-store"
    return support_public.lookup(db, payload.code, student_i18n.language_from(request))


@router.post("/reply")
def reply(payload: ReplyBody, request: Request, response: Response, db: Session = Depends(get_db)):
    response.headers["Cache-Control"] = "no-store"
    return support_public.reply(db, payload.code, payload.body, student_i18n.language_from(request))
