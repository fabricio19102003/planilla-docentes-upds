"""``database.slot_released``: a request gives its pool slot back for work that needs no connection (phase 2 S4 d)."""
from __future__ import annotations

import asyncio

import pytest
from fastapi import HTTPException

from app import database


class _Session:
    def close(self):
        pass


@pytest.fixture
def one_slot(monkeypatch):
    monkeypatch.setattr(database.settings, "DB_POOL_SIZE", 1)
    monkeypatch.setattr(database.settings, "DB_MAX_OVERFLOW", 0)
    monkeypatch.setattr(database.settings, "DB_POOL_TIMEOUT", 0.2)
    monkeypatch.setattr(database, "_session_slots", None)
    monkeypatch.setattr(database, "SessionLocal", _Session)


def test_another_request_gets_the_slot_inside_the_block_and_the_owner_gets_one_back_after(one_slot):
    async def scenario():
        owner = database.get_db()
        db = await anext(owner)
        async with database.slot_released(db):
            other = database.get_db()
            await anext(other)  # would answer 503 after 0.2 s if the owner still held the only slot
            await other.aclose()
        await owner.aclose()
        await anext(database.get_db())  # the slot is not leaked: one more request fits

    asyncio.run(scenario())


def test_the_owner_answers_503_when_no_slot_frees_up_for_it_and_nothing_leaks(one_slot):
    async def scenario():
        owner = database.get_db()
        db = await anext(owner)
        taker = database.get_db()
        with pytest.raises(HTTPException) as busy:
            async with database.slot_released(db):
                await anext(taker)  # keeps the slot past the owner's 0.2 s wait
        await owner.aclose()  # the owner holds nothing: closing must not release the taker's slot
        await taker.aclose()
        await anext(database.get_db())  # exactly one slot exists again
        return busy.value

    error = asyncio.run(scenario())

    assert (error.status_code, error.detail) == (503, database.BUSY)


def test_a_failing_block_still_takes_the_slot_back(one_slot):
    async def scenario():
        owner = database.get_db()
        db = await anext(owner)
        with pytest.raises(RuntimeError):
            async with database.slot_released(db):
                raise RuntimeError("bcrypt failed")
        await owner.aclose()
        await anext(database.get_db())

    asyncio.run(scenario())


def test_a_session_that_did_not_come_from_get_db_is_left_alone():
    async def scenario():
        async with database.slot_released(_Session()):
            return "ran"

    assert asyncio.run(scenario()) == "ran"
