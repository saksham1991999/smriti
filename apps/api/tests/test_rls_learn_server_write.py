"""Streak days and concept mastery are owner read, server write (DB_SCHEMA §12, migration
20261101100001): the owner reads its own rows, every client write is refused, and the server
path (service role) still writes. test_rls.py covers other users' rows."""

from __future__ import annotations

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from smriti_api.core.deps import AppServices
from tests.test_rls import _claims, _make_user

# table -> (a row the server writes, a row the client tries to add)
ROWS = {
    "learn.activity_days": (
        "insert into learn.activity_days (user_id, day, xp) values (:u, '2026-10-30', 5)",
        "insert into learn.activity_days (user_id, day, xp) values (:u, '2026-10-31', 500)",
    ),
    "learn.concept_mastery": (
        "insert into learn.concept_mastery (user_id, concept_id, mastery) values (:u, 'rls.c1', 0.5)",
        "insert into learn.concept_mastery (user_id, concept_id, mastery) values (:u, 'rls.c2', 1)",
    ),
}


@pytest.mark.parametrize("table", sorted(ROWS))
async def test_owner_reads_but_cannot_write(services: AppServices, table: str) -> None:
    me = await _make_user(services)
    server_row, client_row = ROWS[table]
    async with services.db.system_tx() as session:
        await session.execute(text(server_row), {"u": me})

    async with services.db.user_tx(_claims(me)) as session:
        mine = (await session.execute(text(f"select count(*) from {table}"))).scalar_one()
    assert mine == 1

    for sql in (
        client_row,
        f"update {table} set user_id = user_id where user_id = :u",
        f"delete from {table} where user_id = :u",
    ):
        with pytest.raises(DBAPIError) as exc:
            async with services.db.user_tx(_claims(me)) as session:
                await session.execute(text(sql), {"u": me})
        assert "permission denied" in str(exc.value.orig), sql

    async with services.db.system_tx() as session:
        left = (
            await session.execute(
                text(f"select count(*) from {table} where user_id = :u"), {"u": me}
            )
        ).scalar_one()
    assert left == 1
