"""Server search (HOME-05): concepts, topics and PYQs by full text."""

from __future__ import annotations

import httpx
from sqlalchemy import text

from smriti_api.core.deps import AppServices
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


async def test_search_hides_pyqs_that_are_not_published(
    client: httpx.AsyncClient, services: AppServices, content: str
) -> None:
    s = await learner(client, content)
    async with services.db.admin_tx() as db:
        await db.execute(
            text(
                "insert into content.questions (id, type, locales, difficulty_label, ideal_time_s,"
                " source, status, version, search) values ('q.fx.review-only', 'mcq_single',"
                " ARRAY['en']::text[], 'medium', 60, 'pyq', 'review', 1,"
                " to_tsvector('simple', 'zzreviewonly stem'))"
            )
        )
        await db.execute(
            text(
                "insert into content.pyq_questions (paper_id, number, question_id)"
                " values ('fx-exam-2025-s1', 99, 'q.fx.review-only')"
            )
        )
    try:
        out = await client.get("/v1/search", params={"q": "zzreviewonly"}, headers=s.headers)
        assert out.status_code == 200, out.text
        assert out.json()["hits"] == []
    finally:
        async with services.db.admin_tx() as db:
            await db.execute(
                text(
                    "delete from content.pyq_questions where paper_id = 'fx-exam-2025-s1' and number = 99"
                )
            )
            await db.execute(text("delete from content.questions where id = 'q.fx.review-only'"))


async def test_search_keeps_concepts_of_the_learners_exam(
    client: httpx.AsyncClient, content: str
) -> None:
    s = await learner(client, content)
    out = await client.get("/v1/search", params={"q": "fixture concept A1"}, headers=s.headers)
    assert out.status_code == 200, out.text
    concepts = {h["ref_id"] for h in out.json()["hits"] if h["ref_kind"] == "concept"}
    assert "fx.chapter-a.topic-a.sub-1.concept-1" in concepts
