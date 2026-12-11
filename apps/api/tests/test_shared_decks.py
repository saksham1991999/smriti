"""Shared decks (tutor-social B12, R20, R41): moderation before the link works, anonymity,
who may open a link, copies, helpful votes and stopping."""

from __future__ import annotations

import json
import uuid
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from typing import Any

import httpx
from sqlalchemy import text

from smriti_api.ai.fakes import FakeLLMProvider
from smriti_api.ai.interfaces import AIError, ChatMessage, LLMResult
from smriti_api.core.deps import AppServices
from smriti_api.services import shared_decks
from tests.helpers import Session, event, new_guest, post_events
from tests.practice_helpers import flags
from tests.social_helpers import befriend, person

OK = '{"category": "ok"}'


@contextmanager
def fake_llm(services: AppServices, replies: Sequence[str] | None = None) -> Iterator[None]:
    old = services.ai.llm
    services.ai.llm = FakeLLMProvider(replies)
    try:
        yield
    finally:
        services.ai.llm = old


class _DownLLM(FakeLLMProvider):
    async def complete(self, messages: Sequence[ChatMessage], **kw: Any) -> LLMResult:
        raise AIError("down")


@contextmanager
def broken_llm(services: AppServices) -> Iterator[None]:
    old = services.ai.llm
    services.ai.llm = _DownLLM()
    try:
        yield
    finally:
        services.ai.llm = old


async def test_adult_decks_fail_open(client: httpx.AsyncClient, services: AppServices) -> None:
    adult = await person(client, services)
    deck_id = await make_deck(client, adult, cards=1)
    with broken_llm(services):
        r = await share(client, adult, deck_id)
    assert r.json()["share_status"] == "shared"


async def make_deck(client: httpx.AsyncClient, s: Session, cards: int = 4) -> str:
    """A deck the student made on the device, synced as cards (test text, not study content)."""
    deck_id = str(uuid.uuid4())
    events = [
        event(
            "deck_card_upserted",
            {
                "user_card_id": str(uuid.uuid4()),
                "deck_id": deck_id,
                "front": f"Front {i}",
                "back": f"Back {i}",
            },
        )
        for i in range(cards)
    ]
    result = await post_events(client, s, events)
    assert result["rejected"] == [], result
    return deck_id


async def share(
    client: httpx.AsyncClient, s: Session, deck_id: str, title: str = "My cards", **extra: str
) -> httpx.Response:
    return await client.post(
        f"/v1/decks/{deck_id}/share", json={"title": title, **extra}, headers=s.headers
    )


async def test_share_find_copy_and_vote(client: httpx.AsyncClient, services: AppServices) -> None:
    author = await person(client, services, name="Asha Verma", exam="fx-deck-exam")
    friend = await person(client, services, name="Kabir Rao", exam="fx-deck-exam")
    stranger = await person(client, services, name="Meera Iyer", exam="fx-deck-exam")
    await befriend(client, author, friend)
    deck_id = await make_deck(client, author)

    with fake_llm(services):
        r = await share(client, author, deck_id, list_for_exam="fx-deck-exam")
    assert r.status_code == 200, r.text
    shared = r.json()
    assert shared["share_status"] == "shared" and shared["path"] == f"/deck/{shared['share_code']}"
    code = shared["share_code"]

    rows = (await client.get("/v1/shared-decks", headers=friend.headers)).json()
    row = next(x for x in rows if x["code"] == code)
    assert row["shared_by"] == "friend" and row["card_count"] == 4 and row["helpful"] == 0
    assert "Asha" not in json.dumps(rows)

    # Listing for the exam is behind a flag.
    r = await client.get("/v1/shared-decks", params={"scope": "exam"}, headers=stranger.headers)
    assert r.status_code == 404
    async with flags(services, {"social.deck_listing": True}):
        listed = (
            await client.get("/v1/shared-decks", params={"scope": "exam"}, headers=stranger.headers)
        ).json()
    assert next(x for x in listed if x["code"] == code)["shared_by"] == "student"

    # A guest can preview an adult's deck link but must sign in to copy.
    guest = await new_guest(client)
    preview = (await client.get(f"/v1/shared-decks/{code}", headers=guest.headers)).json()
    assert len(preview["sample_cards"]) == 3 and preview["can_copy"] is False
    r = await client.post(f"/v1/shared-decks/{code}/copy", headers=guest.headers)
    assert r.status_code == 401 and r.json()["code"] == "login_required"

    copy = await client.post(f"/v1/shared-decks/{code}/copy", headers=stranger.headers)
    assert copy.status_code == 201, copy.text
    assert len(copy.json()["cards"]) == 4 and copy.json()["deck_id"] != deck_id
    keyed = {**stranger.headers, "Idempotency-Key": "shared-copy-0001"}
    first = await client.post(f"/v1/shared-decks/{code}/copy", headers=keyed)
    again = await client.post(f"/v1/shared-decks/{code}/copy", headers=keyed)
    assert first.status_code == 201 and again.json() == first.json()

    voted = await client.put(
        f"/v1/shared-decks/{code}/helpful", json={"on": True}, headers=stranger.headers
    )
    assert voted.json()["helpful"] == 1 and voted.json()["i_found_helpful"] is True
    again = await client.put(
        f"/v1/shared-decks/{code}/helpful", json={"on": True}, headers=stranger.headers
    )
    assert again.json()["helpful"] == 1
    own = await client.put(
        f"/v1/shared-decks/{code}/helpful", json={"on": True}, headers=author.headers
    )
    assert own.status_code == 409

    report = await client.post(
        "/v1/social/reports",
        json={"target_kind": "deck", "deck_code": code, "reason": "wrong_facts"},
        headers=stranger.headers,
    )
    assert report.status_code == 201

    stopped = await client.delete(f"/v1/decks/{deck_id}/share", headers=author.headers)
    assert stopped.json()["share_status"] == "stopped" and stopped.json()["share_code"] is None
    r = await client.get(f"/v1/shared-decks/{code}", headers=stranger.headers)
    assert r.status_code == 404
    # The copy stays with the receiver.
    assert copy.json()["title"] == "My cards"


async def test_moderation_blocks_a_deck(client: httpx.AsyncClient, services: AppServices) -> None:
    author = await person(client, services)
    deck_id = await make_deck(client, author, cards=1)
    with fake_llm(services, ['{"category": "sexual"}']):
        r = await share(client, author, deck_id)
    assert r.json()["share_status"] == "blocked" and r.json()["share_code"] is None
    # Personal data never needs the model to block it.
    deck2 = str(uuid.uuid4())
    await post_events(
        client,
        author,
        [
            event(
                "deck_card_upserted",
                {
                    "user_card_id": str(uuid.uuid4()),
                    "deck_id": deck2,
                    "front": "Call me",
                    "back": "9876543210",
                },
            )
        ],
    )
    with fake_llm(services):
        r = await share(client, author, deck2)
    assert r.json()["share_status"] == "blocked"


async def test_minors_and_sharing(client: httpx.AsyncClient, services: AppServices) -> None:
    teen = await person(client, services, band="13_17", scopes=("account", "social"))
    deck_id = await make_deck(client, teen)
    r = await share(client, teen, deck_id)
    assert r.status_code == 403 and r.json()["code"] == "guardian_consent_required"

    sharer = await person(client, services, band="13_17", scopes=("account", "social", "community"))
    friend = await person(client, services)
    stranger = await person(client, services)
    await befriend(client, sharer, friend)
    deck_id = await make_deck(client, sharer)
    # A minor's deck fails closed: no clear answer from the model, no link. It stays
    # "checking" until the deck_moderation job gets a clear answer.
    with broken_llm(services):
        r = await share(client, sharer, deck_id, list_for_exam="fx-deck-exam")
    assert r.json()["share_status"] == "checking" and r.json()["share_code"] is None
    with fake_llm(services, ["not json"]):
        await shared_decks.retry_checking(services.db, services.ai)
    async with services.db.admin_tx() as session:
        status = (
            await session.execute(
                text("select share_status from learn.decks where id = :d"), {"d": deck_id}
            )
        ).scalar_one()
    assert status == "checking"
    with fake_llm(services, [OK] * 50):
        assert await shared_decks.retry_checking(services.db, services.ai) >= 1
    async with services.db.admin_tx() as session:
        code = (
            await session.execute(
                text(
                    "select share_code from learn.decks where id = :d and share_status = 'shared'"
                ),
                {"d": deck_id},
            )
        ).scalar_one()
    assert code
    # A teen's deck opens for the teen's friends only.
    assert (await client.get(f"/v1/shared-decks/{code}", headers=friend.headers)).status_code == 200
    assert (
        await client.get(f"/v1/shared-decks/{code}", headers=stranger.headers)
    ).status_code == 404
    guest = await new_guest(client)
    r = await client.get(f"/v1/shared-decks/{code}", headers=guest.headers)
    assert r.status_code == 401

    child = await person(client, services, band="10_12", scopes=("account", "social", "community"))
    child_deck = await make_deck(client, child)
    r = await share(client, child, child_deck)
    assert r.status_code == 403 and r.json()["code"] == "social_not_available"
