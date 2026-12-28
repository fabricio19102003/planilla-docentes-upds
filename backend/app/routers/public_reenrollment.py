"""Public, token-gated verification of a completed re-enrollment receipt (reenrollment-qa-round S4)."""
from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy.orm import Session

from app.database import get_db
from app.services import reenrollment_verification

router = APIRouter(prefix="/api/public/reenrollment-receipts", tags=["reenrollment-receipts"])

NO_STORE = {"Cache-Control": "no-store"}


@router.get("/{token}")
def verify_receipt(token: str, response: Response, db: Session = Depends(get_db)):
    """The receipt of a completed request when the token proves it; the same 404 for any other token. Read-only, so a
    reverse proxy can rate-limit it freely."""
    request = reenrollment_verification.verified_request(db, token)
    if request is None:
        raise HTTPException(status_code=404, detail=reenrollment_verification.INVALID, headers=NO_STORE)
    response.headers.update(NO_STORE)
    return reenrollment_verification.public_payload(request, reenrollment_verification.printed_change(token))
