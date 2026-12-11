"""Server search (HOME-05): concepts, topics and PYQs by full text."""

from __future__ import annotations

import httpx

from tests.practice_helpers import learner


async def test_search_finds_topics_and_pyqs(client: httpx.AsyncClient, content: str) -> None:
    s = await learner(client, content)
    out = await client.get("/v1/search", params={"q": "fixture topic"}, headers=s.headers)
    assert out.status_code == 200, out.text
    body = out.json()
    assert body["query"] == "fixture topic"
    kinds = {h["ref_kind"] for h in body["hits"]}
    assert "topic" in kinds and "pyq" in kinds
    pyq = next(h for h in body["hits"] if h["ref_kind"] == "pyq")
    assert pyq["ref_id"] == "q.fx.chapter-a.topic-a.0005"
    assert pyq["paper_id"] == "fx-exam-2025-s1" and pyq["year"] == 2025 and pyq["number"] == 1


async def test_search_validates_and_scopes(client: httpx.AsyncClient, content: str) -> None:
    s = await learner(client, content)
    short = await client.get("/v1/search", params={"q": "a"}, headers=s.headers)
    assert short.status_code == 422
    # A wrong exam is a 404, like every other exam-scoped route.
    out = await client.get(
        "/v1/search", params={"q": "fixture topic", "exam": "no-such-exam"}, headers=s.headers
    )
    assert out.status_code == 404, out.text
    # A nonsense query returns no hits, not an error.
    miss = await client.get("/v1/search", params={"q": "zzzznothing"}, headers=s.headers)
    assert miss.json()["hits"] == []
