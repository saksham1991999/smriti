"""The DPDP data export (PRD §16.4, AUTH-13's "export your data"): one JSON file with every
table's rows for this user, on the same ``app.exports`` row and ``export_ready`` push."""

from __future__ import annotations

import json
import uuid
from urllib.parse import urlsplit

import httpx
from sqlalchemy import text

from smriti_api.core.deps import AppServices
from smriti_api.services.jobs import InlineJobQueue
from tests.money_helpers import signed_in


def key() -> dict[str, str]:
    return {"Idempotency-Key": f"data-export-{uuid.uuid4().hex}"}


async def test_data_export_is_a_json_download(
    client: httpx.AsyncClient, services: AppServices
) -> None:
    s = await signed_in(client)
    r = await client.post("/v1/exports/data", headers={**s.headers, **key()})
    assert r.status_code == 202, r.text
    export = r.json()
    assert export["kind"] == "data_export" and export["status"] == "queued"
    assert isinstance(services.jobs, InlineJobQueue)
    await services.jobs.drain()
    got = (await client.get(f"/v1/exports/{export['id']}", headers=s.headers)).json()
    assert got["status"] == "ready" and got["pages"] is None and got["bytes"] > 0
    url = urlsplit(got["url"])
    raw = await client.get(f"{url.path}?{url.query}")
    assert raw.status_code == 200 and raw.headers["content-type"].startswith("application/json")
    payload = json.loads(raw.content)
    assert payload["kind"] == "data_export"
    profile = payload["tables"]["app.profiles"]
    assert profile[0]["user_id"] == str(s.user_id)
    # The listing can filter by kind, and the push points at the exports screen now.
    listing = (await client.get("/v1/exports?kind=data_export", headers=s.headers)).json()
    assert [e["id"] for e in listing["exports"]] == [export["id"]]
    async with services.db.admin_tx() as session:
        kinds = (
            await session.execute(
                text("select kind, payload from notify.outbox where user_id = :u"),
                {"u": s.user_id},
            )
        ).all()
    # The data copy pushes its own kind, with the same export link.
    assert [(k.kind, k.payload["export_id"]) for k in kinds] == [
        ("data_export_ready", export["id"])
    ]


async def test_the_daily_data_export_limit(
    client: httpx.AsyncClient, services: AppServices
) -> None:
    s = await signed_in(client)
    first = await client.post("/v1/exports/data", headers={**s.headers, **key()})
    assert first.status_code == 202, first.text
    second = await client.post("/v1/exports/data", headers={**s.headers, **key()})
    assert second.status_code == 429, second.text
    assert second.json()["code"] == "export_limit"
