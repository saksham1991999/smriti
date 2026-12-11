"""AI-21 role play language (docs/contracts/roleplay.md): the chat uses the lesson's language
from `POST /v1/roleplay/chats` for the opening line, the replies and the model's language rule,
and keeps it for the whole chat. Without it, the chat uses the tutor language, as before."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from typing import Any

import httpx
import pytest
from sqlalchemy import text

from smriti_api.core.config import REPO_ROOT
from smriti_api.core.deps import AppServices
from smriti_api.services import card_index, roleplay, tutor
from tests.helpers import Session
from tests.money_helpers import set_profile
from tests.practice_helpers import learner
from tests.test_tutor import fake_llm

CARD = "fx.chapter-a.topic-c:dd:10"
OPENING = {"en": "Fixture line C10", "hi": "फ़िक्स्चर पंक्ति C10"}
REPLY_1 = {"en": "Fixture reply 1", "hi": "फ़िक्स्चर जवाब 1"}
SAID = '{"reply": "Answer", "goals_met": [], "step_out": false}'


@pytest.fixture
async def scripts(services: AppServices, content: str) -> AsyncIterator[None]:
    lessons = list(card_index.read_lessons(REPO_ROOT / "content" / "fixtures"))
    async with services.db.admin_tx() as session:
        await roleplay.index_scripts(session, lessons)
    yield


async def adult(
    client: httpx.AsyncClient, services: AppServices, content: str, tutor_locale: str
) -> Session:
    s = await learner(client, content)
    await set_profile(services, s.user_id, age_band="18p")
    async with services.db.admin_tx() as session:
        await session.execute(
            text(
                "update app.profiles set settings = settings || jsonb_build_object('tutor_locale', cast(:l as text))"
                " where user_id = :u"
            ),
            {"u": s.user_id, "l": tutor_locale},
        )
    return s


async def start(client: httpx.AsyncClient, s: Session, **body: Any) -> dict[str, Any]:
    r = await client.post("/v1/roleplay/chats", json={"card_id": CARD, **body}, headers=s.headers)
    assert r.status_code == 200, r.text
    chat: dict[str, Any] = r.json()
    return chat


async def reply(client: httpx.AsyncClient, s: Session, chat: dict[str, Any]) -> dict[str, Any]:
    r = await client.post(
        f"/v1/roleplay/chats/{chat['session_id']}/turns",
        json={"client_message_id": str(uuid.uuid4()), "reply_index": 0},
        headers=s.headers,
    )
    assert r.status_code == 200, r.text
    out: dict[str, Any] = r.json()
    return out


@pytest.mark.parametrize(("lesson", "tutor_locale"), [("en", "hi"), ("hi", "en")])
async def test_the_lesson_language_holds_for_the_whole_chat(
    client: httpx.AsyncClient,
    services: AppServices,
    content: str,
    scripts: None,
    lesson: str,
    tutor_locale: str,
) -> None:
    s = await adult(client, services, content, tutor_locale)
    with fake_llm(services, [SAID]) as fake:
        chat = await start(client, s, locale=lesson)
        assert chat["locale"] == lesson
        assert chat["messages"][0]["text"] == OPENING[lesson]
        turn = await reply(client, s, chat)
        assert turn["locale"] == lesson
        assert [m["text"] for m in turn["messages"]][-2:] == [REPLY_1[lesson], "Answer"]
        system = str(fake.calls[0][1][0].content)
        assert tutor._language_rule(lesson) in system
    # Reading the chat again, or wrapping it up, keeps its language.
    r = await client.get(f"/v1/roleplay/chats/{chat['session_id']}", headers=s.headers)
    assert r.json()["locale"] == lesson
    r = await client.post(f"/v1/roleplay/chats/{chat['session_id']}/wrap-up", headers=s.headers)
    assert r.json()["locale"] == lesson and r.json()["summary"] is not None


async def test_without_a_locale_the_tutor_language_is_used_and_kept(
    client: httpx.AsyncClient, services: AppServices, content: str, scripts: None
) -> None:
    s = await adult(client, services, content, "hi")
    chat = await start(client, s)
    assert chat["locale"] == "hi" and chat["messages"][0]["text"] == OPENING["hi"]
    # The open chat keeps its language when asked again in another one, and when the tutor
    # language changes mid-way.
    again = await start(client, s, locale="en")
    assert again["session_id"] == chat["session_id"] and again["locale"] == "hi"
    async with services.db.admin_tx() as session:
        await session.execute(
            text(
                'update app.profiles set settings = settings || \'{"tutor_locale": "en"}\''
                " where user_id = :u"
            ),
            {"u": s.user_id},
        )
    with fake_llm(services, [SAID]):
        turn = await reply(client, s, chat)
    assert turn["locale"] == "hi" and turn["messages"][-2]["text"] == REPLY_1["hi"]


async def test_an_unknown_locale_is_refused(
    client: httpx.AsyncClient, services: AppServices, content: str, scripts: None
) -> None:
    s = await adult(client, services, content, "en")
    r = await client.post(
        "/v1/roleplay/chats", json={"card_id": CARD, "locale": "fr"}, headers=s.headers
    )
    assert r.status_code == 422 and r.json()["code"] == "validation_error"
