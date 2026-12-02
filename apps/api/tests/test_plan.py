"""Today's plan (docs/contracts/plan.md) on the fixture course: the fitting parity with app-core,
each generation rule, free and Pro, guests and little learners, the local day, a stable stored
plan, done tracking, time changes and swaps, the stale rules, RLS and the account-merge copy.

The fixture exam path is topic A, B, C, D of one free chapter (Deep Dive 4, 4, 4 and 3 minutes;
Quick Revision 1 minute), sectional mocks of 10 and 20 minutes, a 30-minute full mock and a daily
challenge. A few tests change a content row or a flag for one block and put it back."""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from smriti_api.core.deps import AppServices
from smriti_api.services import accounts
from smriti_api.services.plan import fit
from tests.helpers import Session, event, lesson_completed, new_guest, post_events
from tests.money_helpers import set_profile
from tests.practice_helpers import flags, learner, make_pro
from tests.test_rls import _claims, _make_user

A, B, C, D = (f"fx.chapter-a.topic-{x}" for x in "abcd")
IST = ZoneInfo("Asia/Kolkata")


async def get_plan(client: httpx.AsyncClient, s: Session) -> dict[str, Any]:
    r = await client.get("/v1/plan/today", headers=s.headers)
    assert r.status_code == 200, r.text
    assert r.headers["cache-control"] == "no-store"
    body: dict[str, Any] = r.json()
    return body


async def post_change(
    client: httpx.AsyncClient, s: Session, body: dict[str, Any], key: str | None = None
) -> httpx.Response:
    headers = {**s.headers, **({"Idempotency-Key": key} if key else {})}
    return await client.post("/v1/plan/today/changes", json=body, headers=headers)


def ids(plan: dict[str, Any]) -> list[str]:
    return [i["id"] for i in plan["items"]]


def item(plan: dict[str, Any], item_id: str) -> dict[str, Any]:
    return next(i for i in plan["items"] if i["id"] == item_id)


async def student(client: httpx.AsyncClient, exam: str) -> Session:
    return await learner(client, exam)


async def sql(services: AppServices, statement: str, **params: Any) -> None:
    async with services.db.system_tx() as session:
        await session.execute(text(statement), params)


@asynccontextmanager
async def content_row(services: AppServices, statement: str, undo: str) -> AsyncIterator[None]:
    """Changes one fixture content row for a block, then puts it back."""
    async with services.db.admin_tx() as session:
        await session.execute(text(statement))
    try:
        yield
    finally:
        async with services.db.admin_tx() as session:
            await session.execute(text(undo))


@pytest.fixture(scope="module")
async def blueprint(services: AppServices, content: str) -> AsyncIterator[str]:
    """Like ``test_mocks``: the fixture blueprint is a draft, and mocks use only reviewed ones."""
    update = "update content.exam_blueprints set status = :s where exam_profile_id = :e"
    async with services.db.admin_tx() as session:
        await session.execute(text(update), {"s": "active", "e": content})
    yield content
    async with services.db.admin_tx() as session:
        await session.execute(text(update), {"s": "draft", "e": content})


def locked_deep_dive(services: AppServices) -> Any:
    return content_row(
        services,
        f"update content.content_items set is_free = false where id = '{A}:deep_dive'",
        f"update content.content_items set is_free = true where id = '{A}:deep_dive'",
    )


async def due_cards(services: AppServices, s: Session, n: int, state: int = 2) -> None:
    await sql(
        services,
        "insert into learn.srs_cards (user_id, card_ref, state, due_at, stability, difficulty)"
        " select :u, 'c:plan-test-' || g, :st, now() - interval '1 hour', 1, 5"
        " from generate_series(1, :n) g",
        u=s.user_id,
        n=n,
        st=state,
    )


async def fading_question(services: AppServices, s: Session, question: str) -> None:
    """A question card due in two days: its concept is a weak spot ("fading"), not a review today."""
    await sql(
        services,
        "insert into learn.srs_cards (user_id, card_ref, state, due_at, stability, difficulty)"
        " values (:u, :r, 2, now() + interval '2 days', 1, 5)",
        u=s.user_id,
        r=f"q:{question}",
    )


async def rated_today(services: AppServices, s: Session, n: int) -> None:
    await sql(
        services,
        "insert into learn.srs_reviews (id, user_id, card_ref, rating, state_before, elapsed_days,"
        " scheduled_days, stability_after, difficulty_after, reviewed_at)"
        " select gen_random_uuid(), :u, 'c:plan-test-' || g, 3, 2, 1, 2, 2, 5, now()"
        " from generate_series(1, :n) g",
        u=s.user_id,
        n=n,
    )


def today_ist() -> date:
    return datetime.now(IST).date()


# --- the fitting rule, same as app-core buildLocalPlan -------------------------------------------


def _it(id_: str, kind: str, minutes: int) -> dict[str, Any]:
    return {"id": id_, "kind": kind, "minutes": minutes, "ref": {}}


def test_fit_matches_app_core_local_plan() -> None:
    """packages/app-core/test/home.test.ts 'local plan': goal 15, 30 cards at 10 s (5 min), a
    6-minute topic, a 4-minute drill, a 30-minute mock and the challenge."""
    picks = {
        "review": _it("review", "review", 5),
        "topic": _it("learn:phy.kin.2", "learn", 6),
        "drill": _it("drill", "drill", 4),
        "mock": _it("mock:m1", "mock", 30),
        "daily_challenge": _it("daily_challenge", "daily_challenge", 1),
    }
    plan = fit(picks, 15)
    assert [i["kind"] for i in plan] == ["review", "learn", "drill", "daily_challenge"]
    assert sum(i["minutes"] for i in plan) == 16
    # The topic goes in while time is left, even if it runs over; the drill only if it fits.
    assert [i["kind"] for i in fit(picks, 4)] == ["review", "daily_challenge"]
    assert [i["kind"] for i in fit({"topic": picks["topic"]}, 1)] == ["learn"]
    # The exam soon bias fits the drill first; the order stays the same.
    assert [i["kind"] for i in fit(picks, 9, drill_first=True)] == [
        "review",
        "drill",
        "daily_challenge",
    ]
    # A kept topic (6) counts first: review 5 + topic 6 leave no room for the drill.
    assert [i["kind"] for i in fit(picks, 9, forced={"topic"}, drill_first=True)] == [
        "review",
        "learn",
        "daily_challenge",
    ]


def test_fit_counts_kept_items_first() -> None:
    """Kept items (done or swapped) take their minutes before anything else is fitted."""
    topic = _it("learn:A", "learn", 7)
    drill = _it("drill", "drill", 5)
    mock = _it("mock:M", "mock", 20)
    # A done 20-minute mock kept, time cut to 5: no topic on top of it.
    plan = fit({"topic": topic, "drill": drill, "mock": mock}, 5, forced={"mock"})
    assert [i["id"] for i in plan] == ["mock:M"]
    # Exam soon, a kept 7-minute topic, 10 minutes: the 5-minute drill no longer fits.
    plan = fit({"topic": topic, "drill": drill}, 10, drill_first=True, forced={"topic"})
    assert [i["id"] for i in plan] == ["learn:A"]
    plan = fit({"topic": topic, "drill": drill}, 12, drill_first=True, forced={"topic"})
    assert [i["id"] for i in plan] == ["learn:A", "drill"]


# --- generation ------------------------------------------------------------------------------------


async def test_new_student_gets_the_first_topic_and_the_challenge(
    client: httpx.AsyncClient, content: str
) -> None:
    s = await student(client, content)
    plan = await get_plan(client, s)
    assert plan["source"] == "server"
    assert plan["day"] == today_ist().isoformat()
    assert plan["goal_minutes"] == 10 and plan["minutes"] == 10
    assert ids(plan) == [f"learn:{A}", "daily_challenge"]
    learn = plan["items"][0]
    assert learn == {
        **learn,
        "kind": "learn",
        "minutes": 4,
        "ref": {"topic_id": A, "mode": "deep_dive"},
        "route": "LES-01",
        "subject_id": "fx",
        "needs_internet": False,
        "questions": None,
    }
    assert learn["name"]["en"] and learn["subject_name"]["hi"]
    assert [a["alternative_id"] for a in learn["alternatives"]] == [f"learn:{t}" for t in (B, C, D)]
    challenge = plan["items"][1]
    assert challenge["ref"] == {} and challenge["route"] == "PRC-11"
    assert challenge["needs_internet"] is True and challenge["alternatives"] == []
    assert plan["total_minutes"] == 5
    assert plan["time_options"] == [5, 10, 20, 30]
    assert plan["done_ids"] == [] and plan["rest_day"] is False
    assert plan["exam"] == {
        "exam_profile_id": content,
        "exam_name": plan["exam"]["exam_name"],
        "days_left": None,
    }


async def test_reviews_are_capped_and_new_cards_limited(
    client: httpx.AsyncClient, services: AppServices, content: str
) -> None:
    s = await student(client, content)
    await due_cards(services, s, 30)
    await sql(
        services,
        "insert into learn.srs_cards (user_id, card_ref, state, due_at, stability, difficulty,"
        " suspended) values (:u, 'c:plan-test-suspended', 2, now(), 1, 5, true)",
        u=s.user_id,
    )
    await rated_today(services, s, 5)
    async with flags(services, {"memory.daily_review_cap": 25, "memory.new_cards_per_day": 0}):
        plan = await get_plan(client, s)
    review = plan["items"][0]
    # 25 cap minus 5 rated today = 20 cards, 10 seconds each.
    assert review["id"] == "review" and review["ref"] == {"cards": 20}
    assert review["minutes"] == 4 and review["route"] == "MEM-03"
    assert review["alternatives"] == []


async def test_new_cards_count_up_to_the_daily_limit(
    client: httpx.AsyncClient, services: AppServices, content: str
) -> None:
    s = await student(client, content)
    await due_cards(services, s, 8, state=0)
    async with flags(services, {"memory.new_cards_per_day": 3}):
        plan = await get_plan(client, s)
    assert plan["items"][0]["ref"] == {"cards": 3}


async def test_comeback_plan_gives_todays_chunk(
    client: httpx.AsyncClient, services: AppServices, content: str
) -> None:
    s = await student(client, content)
    await due_cards(services, s, 90)
    payload = {"days_away": 20, "cards": 90, "start_day": today_ist().isoformat(), "plan_days": 3}
    await post_events(client, s, [event("comeback_plan_started", payload)])
    plan = await get_plan(client, s)
    assert plan["comeback_active"] is True
    assert plan["items"][0]["ref"] == {"cards": 30} and plan["items"][0]["route"] == "MEM-02"


async def test_ended_comeback_plan_is_ignored(
    client: httpx.AsyncClient, services: AppServices, content: str
) -> None:
    s = await student(client, content)
    await due_cards(services, s, 12)
    start = (today_ist() - timedelta(days=5)).isoformat()
    payload = {"days_away": 20, "cards": 90, "start_day": start, "plan_days": 3}
    await post_events(client, s, [event("comeback_plan_started", payload)])
    plan = await get_plan(client, s)
    assert plan["comeback_active"] is False
    assert plan["items"][0]["route"] == "MEM-03" and plan["items"][0]["ref"] == {"cards": 12}


async def test_learned_topics_are_skipped_and_all_learned_revises_the_oldest(
    client: httpx.AsyncClient, services: AppServices, content: str
) -> None:
    s = await student(client, content)
    await sql(
        services,
        "insert into learn.topic_status (user_id, topic_id, status, learned_via, updated_at)"
        " values (:u, :a, 'learned', 'lesson', now())",
        u=s.user_id,
        a=A,
    )
    assert ids(await get_plan(client, s))[0] == f"learn:{B}"

    s2 = await student(client, content)
    for days_ago, topic in ((1, A), (3, B), (9, C), (2, D)):
        await sql(
            services,
            "insert into learn.topic_status (user_id, topic_id, status, learned_via, updated_at)"
            " values (:u, :t, 'learned', 'lesson', now() - make_interval(days => :n))",
            u=s2.user_id,
            t=topic,
            n=days_ago,
        )
    plan = await get_plan(client, s2)
    revise = plan["items"][0]
    assert revise["id"] == f"revise:{C}" and revise["route"] == "LRN-07"
    assert revise["ref"] == {"topic_id": C, "mode": "quick_revision"} and revise["minutes"] == 1


async def test_basics_and_revising_skip_all_depth_1_topics(
    client: httpx.AsyncClient, services: AppServices, content: str
) -> None:
    concepts = f"('{A}.sub-1.concept-1', '{A}.sub-1.concept-2')"
    async with content_row(
        services,
        f"update content.exam_concepts set depth = 1 where concept_id in {concepts}",
        f"update content.exam_concepts set depth = 3 where concept_id in {concepts}",
    ):
        for level, first in (("basics", B), ("revising", B), ("starting", A)):
            s = await student(client, content)
            await sql(
                services,
                "update app.user_exams set self_level = :l where user_id = :u",
                u=s.user_id,
                l=level,
            )
            assert ids(await get_plan(client, s))[0] == f"learn:{first}", level


async def test_free_student_gets_quick_revision_for_a_locked_deep_dive(
    client: httpx.AsyncClient, services: AppServices, content: str
) -> None:
    async with locked_deep_dive(services):
        free = await student(client, content)
        plan = await get_plan(client, free)
        assert ids(plan)[0] == f"revise:{A}"
        alternatives = [a["alternative_id"] for a in plan["items"][0]["alternatives"]]
        assert alternatives == [f"learn:{t}" for t in (B, C, D)]

        pro = await student(client, content)
        await make_pro(services, pro)
        assert ids(await get_plan(client, pro))[0] == f"learn:{A}"

        async with flags(services, {"free.rotating_chapters": ["fx.chapter-a"]}):
            rotating = await student(client, content)
            assert ids(await get_plan(client, rotating))[0] == f"learn:{A}"


async def test_drill_on_a_weak_concept_and_the_free_question_cap(
    client: httpx.AsyncClient, services: AppServices, content: str
) -> None:
    s = await student(client, content)
    await fading_question(services, s, f"q.{D}.0001")
    plan = await get_plan(client, s)
    assert ids(plan) == [f"learn:{A}", "drill", "daily_challenge"]
    drill = item(plan, "drill")
    assert drill["route"] == "PRC-03" and drill["questions"] == 5 and drill["minutes"] == 5
    assert drill["ref"]["concept_ids"][0].startswith(D)
    assert drill["name"]["en"] and drill["subject_id"] == "fx"

    async with flags(services, {"free.practice_questions_per_day": 2}):
        capped = await student(client, content)
        await fading_question(services, capped, f"q.{D}.0001")
        drill = item(await get_plan(client, capped), "drill")
        assert drill["questions"] == 2 and drill["minutes"] == 2

    async with flags(services, {"free.practice_questions_per_day": 0}):
        none_left = await student(client, content)
        await fading_question(services, none_left, f"q.{D}.0001")
        assert "drill" not in ids(await get_plan(client, none_left))


async def test_exam_soon_fits_the_drill_before_the_topic(
    client: httpx.AsyncClient, services: AppServices, content: str
) -> None:
    for days, expected in (
        (30, ["drill", "daily_challenge"]),
        (90, [f"learn:{A}", "daily_challenge"]),
    ):
        s = await student(client, content)
        await set_profile(services, s.user_id, daily_goal_minutes=5)
        await sql(
            services,
            "update app.user_exams set target_date = :d where user_id = :u",
            u=s.user_id,
            d=today_ist() + timedelta(days=days),
        )
        await fading_question(services, s, f"q.{D}.0001")
        plan = await get_plan(client, s)
        assert plan["exam"]["days_left"] == days
        assert ids(plan) == expected, days


async def test_mock_fits_only_with_time_and_free_sectional_quota(
    client: httpx.AsyncClient, services: AppServices, blueprint: str
) -> None:
    content = blueprint
    s = await student(client, content)
    r = await post_change(client, s, {"kind": "time", "minutes": 20})
    assert r.status_code == 200, r.text
    plan = r.json()
    mock = plan["items"][1]
    assert mock["kind"] == "mock" and mock["minutes"] == 10 and mock["route"] == "MOCK-02"
    assert mock["id"] == f"mock:{mock['ref']['mock_id']}" and mock["needs_internet"] is True
    assert mock["alternatives"] == []  # the 20-minute section does not fit the time left

    r = await post_change(client, s, {"kind": "time", "minutes": 30})
    alternatives = r.json()["items"][1]["alternatives"]
    assert [a["minutes"] for a in alternatives] == [20]  # the full 30-minute mock is Pro-only

    async with flags(services, {"free.sectional_mocks_per_week": 0}):
        none_left = await student(client, content)
        r = await post_change(client, none_left, {"kind": "time", "minutes": 30})
        assert all(i["kind"] != "mock" for i in r.json()["items"])
        pro = await student(client, content)
        await make_pro(services, pro)
        r = await post_change(client, pro, {"kind": "time", "minutes": 30})
        assert any(i["kind"] == "mock" for i in r.json()["items"])


async def test_countdown_and_no_exam(
    client: httpx.AsyncClient, services: AppServices, content: str
) -> None:
    s = await student(client, content)
    await sql(
        services,
        "update app.user_exams set target_date = :d where user_id = :u",
        u=s.user_id,
        d=today_ist() - timedelta(days=1),
    )
    assert (await get_plan(client, s))["exam"]["days_left"] is None

    curious = await new_guest(client)  # "Just curious": no exam, nothing to plan
    plan = await get_plan(client, curious)
    assert plan["exam"] is None and plan["items"] == [] and plan["total_minutes"] == 0


async def test_rest_day_flag(
    client: httpx.AsyncClient, services: AppServices, content: str
) -> None:
    s = await student(client, content)
    await sql(
        services,
        "insert into learn.activity_days (user_id, day, rest_day) values (:u, :d, true)",
        u=s.user_id,
        d=today_ist(),
    )
    assert (await get_plan(client, s))["rest_day"] is True


# --- who can call, the day ---------------------------------------------------------------------------


async def test_auth_guest_little_learner_and_no_token(
    client: httpx.AsyncClient, services: AppServices, content: str
) -> None:
    r = await client.get("/v1/plan/today")
    assert r.status_code == 401 and r.json()["code"] == "unauthorized"
    s = await student(client, content)
    await set_profile(services, s.user_id, age_band="u10")
    r = await client.get("/v1/plan/today", headers=s.headers)
    assert r.status_code == 403 and r.json()["code"] == "plan_not_for_age"
    r = await post_change(client, s, {"kind": "time", "minutes": 20})
    assert r.status_code == 403 and r.json()["code"] == "plan_not_for_age"


async def test_the_day_is_the_profile_local_day(
    client: httpx.AsyncClient, services: AppServices, content: str
) -> None:
    zone = "Pacific/Kiritimati"  # UTC+14: the local date is ahead of UTC for most of the day
    s = await student(client, content)
    await set_profile(services, s.user_id, timezone=zone)
    plan = await get_plan(client, s)
    local_today = datetime.now(ZoneInfo(zone)).date()
    assert plan["day"] == local_today.isoformat()
    # A lesson finished just before local midnight belongs to yesterday: not done today.
    midnight = datetime.combine(local_today, datetime.min.time(), ZoneInfo(zone))
    await post_events(client, s, [lesson_completed(A, at=midnight - timedelta(minutes=1), tz=zone)])
    assert (await get_plan(client, s))["done_ids"] == []
    await post_events(client, s, [lesson_completed(A, at=datetime.now(UTC), tz=zone)])
    assert f"learn:{A}" in (await get_plan(client, s))["done_ids"]


# --- a stable stored plan ------------------------------------------------------------------------------


async def test_get_is_stable_and_concurrent_first_calls_make_one_row(
    client: httpx.AsyncClient, services: AppServices, content: str
) -> None:
    s = await student(client, content)
    first, second = await asyncio.gather(get_plan(client, s), get_plan(client, s))
    assert first == second
    third = await get_plan(client, s)
    assert third == first
    async with services.db.system_tx() as session:
        rows = (
            await session.execute(
                text("select count(*) from learn.daily_plans where user_id = :u"),
                {"u": s.user_id},
            )
        ).scalar_one()
    assert rows == 1


# --- done tracking ---------------------------------------------------------------------------------


async def test_done_ids_come_from_server_data_and_never_shrink(
    client: httpx.AsyncClient, services: AppServices, blueprint: str
) -> None:
    content = blueprint
    s = await student(client, content)
    await due_cards(services, s, 6)
    await fading_question(services, s, f"q.{D}.0001")
    r = await post_change(client, s, {"kind": "time", "minutes": 30})
    plan = r.json()
    assert ids(plan) == ["review", f"learn:{A}", "drill", ids(plan)[3], "daily_challenge"]
    mock_id = plan["items"][3]["ref"]["mock_id"]

    await rated_today(services, s, 6)  # reviews: 6 rated since the build
    await post_events(client, s, [lesson_completed(A)])
    await post_events(
        client,
        s,
        [
            event(
                "practice_session_completed",
                {
                    "session_id": str(uuid.uuid4()),
                    "kind": "drill",
                    "answered": 3,
                    "correct": 2,
                    "ms_total": 60000,
                },
            )
        ],
    )
    async with services.db.system_tx() as session:
        bp = (
            await session.execute(
                text("select id from content.exam_blueprints where exam_profile_id = :e limit 1"),
                {"e": content},
            )
        ).scalar_one()
        await session.execute(
            text(
                "insert into learn.mock_attempts (id, user_id, mock_id, blueprint_id, language,"
                " status, started_at, submitted_at, server_deadline_at)"
                " values (gen_random_uuid(), :u, :m, :bp, 'en', 'submitted', now(), now(), now())"
            ),
            {"u": s.user_id, "m": mock_id, "bp": bp},
        )
        await session.execute(
            text(
                "insert into game.daily_challenge_results (challenge_id, user_id, correct, time_ms)"
                " select id, :u, true, 1000 from game.daily_challenges where exam_profile_id = :e"
                " order by day desc limit 1"
            ),
            {"u": s.user_id, "e": content},
        )
    plan = await get_plan(client, s)
    assert set(plan["done_ids"]) == set(ids(plan))
    assert all(i["alternatives"] == [] for i in plan["items"])
    # Stored, and kept when the source goes away.
    await sql(services, "delete from learn.srs_reviews where user_id = :u", u=s.user_id)
    again = await get_plan(client, s)
    assert set(again["done_ids"]) >= set(plan["done_ids"])
    async with services.db.system_tx() as session:
        stored = (
            await session.execute(
                text("select done_items from learn.daily_plans where user_id = :u"),
                {"u": s.user_id},
            )
        ).scalar_one()
    assert set(stored) == set(plan["done_ids"])


# --- changes -----------------------------------------------------------------------------------------


async def test_time_change_rebuilds_and_keeps_the_daily_goal(
    client: httpx.AsyncClient, services: AppServices, blueprint: str
) -> None:
    content = blueprint
    s = await student(client, content)
    before = await get_plan(client, s)
    r = await post_change(client, s, {"kind": "time", "minutes": 20}, key="plan-time-0001")
    assert r.status_code == 200, r.text
    after = r.json()
    assert after["minutes"] == 20 and after["goal_minutes"] == 10
    assert len(after["items"]) == len(before["items"]) + 1
    async with services.db.system_tx() as session:
        goal = (
            await session.execute(
                text("select daily_goal_minutes from app.profiles where user_id = :u"),
                {"u": s.user_id},
            )
        ).scalar_one()
    assert goal == 10
    # The same key replays the first answer; the same change without a key changes nothing.
    replay = await post_change(client, s, {"kind": "time", "minutes": 20}, key="plan-time-0001")
    assert replay.json() == after
    same = await post_change(client, s, {"kind": "time", "minutes": 20})
    assert same.json()["generated_at"] == after["generated_at"]
    assert (await get_plan(client, s))["minutes"] == 20

    bad = await post_change(client, s, {"kind": "time", "minutes": 7})
    assert bad.status_code == 422
    assert bad.json()["code"] == "invalid_minutes" and bad.json()["time_options"] == [5, 10, 20, 30]
    shape = await post_change(client, s, {"kind": "nap"})
    assert shape.status_code == 422 and shape.json()["code"] == "validation_error"


async def test_swap_rules(client: httpx.AsyncClient, content: str) -> None:
    s = await student(client, content)
    await get_plan(client, s)
    swap = {"kind": "swap", "item_id": f"learn:{A}", "alternative_id": f"learn:{C}"}
    r = await post_change(client, s, swap)
    assert r.status_code == 200, r.text
    plan = r.json()
    assert ids(plan) == [f"learn:{C}", "daily_challenge"]
    assert [i["swapped"] for i in plan["items"]] == [True, False]
    assert [a["alternative_id"] for a in plan["items"][0]["alternatives"]] == [
        f"learn:{t}" for t in (A, B, D)
    ]
    # A retried swap changes nothing.
    assert (await post_change(client, s, swap)).json()["items"] == plan["items"]
    # A swapped item stays through a later time change.
    r = await post_change(client, s, {"kind": "time", "minutes": 20})
    assert ids(r.json())[0] == f"learn:{C}" and r.json()["items"][0]["swapped"] is True
    assert (await get_plan(client, s))["items"][0]["swapped"] is True

    r = await post_change(
        client, s, {"kind": "swap", "item_id": f"learn:{C}", "alternative_id": "learn:nope"}
    )
    assert r.status_code == 422 and r.json()["code"] == "unknown_alternative"
    r = await post_change(
        client, s, {"kind": "swap", "item_id": "learn:nope", "alternative_id": f"learn:{B}"}
    )
    assert r.status_code == 404 and r.json()["code"] == "unknown_item"
    await post_events(client, s, [lesson_completed(C)])
    r = await post_change(
        client, s, {"kind": "swap", "item_id": f"learn:{C}", "alternative_id": f"learn:{B}"}
    )
    assert r.status_code == 409 and r.json()["code"] == "item_done"


async def test_a_change_for_another_day_changes_nothing(
    client: httpx.AsyncClient, content: str
) -> None:
    s = await student(client, content)
    before = await get_plan(client, s)
    today = before["day"]
    yesterday = (date.fromisoformat(today) - timedelta(days=1)).isoformat()
    swap = {"kind": "swap", "item_id": f"learn:{A}", "alternative_id": f"learn:{B}"}
    for body in ({"kind": "time", "minutes": 20}, swap):
        r = await post_change(client, s, {**body, "day": yesterday})
        assert r.status_code == 409, r.text
        assert r.json()["code"] == "plan_day_mismatch" and r.json()["day"] == today
    assert await get_plan(client, s) == before
    r = await post_change(client, s, {"kind": "time", "minutes": 20, "day": today})
    assert r.status_code == 200 and r.json()["minutes"] == 20
    r = await post_change(client, s, {**swap, "day": today})
    assert r.status_code == 200 and ids(r.json())[0] == f"learn:{B}"
    r = await post_change(client, s, {"kind": "time", "minutes": 30})  # no day: as before
    assert r.status_code == 200 and r.json()["minutes"] == 30


async def test_drill_swap_keeps_the_drill_id(
    client: httpx.AsyncClient, services: AppServices, content: str
) -> None:
    s = await student(client, content)
    await fading_question(services, s, f"q.{D}.0001")
    await fading_question(services, s, f"q.{B}.0001")
    drill = item(await get_plan(client, s), "drill")
    alternative = drill["alternatives"][0]
    assert alternative["alternative_id"].startswith("drill:")
    swap = {"kind": "swap", "item_id": "drill", "alternative_id": alternative["alternative_id"]}
    plan = (await post_change(client, s, swap)).json()
    swapped = item(plan, "drill")
    assert swapped["ref"] == alternative["ref"]
    assert (await post_change(client, s, swap)).status_code == 200  # retried: no-op


# --- stale plans ---------------------------------------------------------------------------------------


async def test_goal_change_rebuilds_and_keeps_done_items(
    client: httpx.AsyncClient, services: AppServices, blueprint: str
) -> None:
    content = blueprint
    s = await student(client, content)
    first = await get_plan(client, s)
    await post_events(client, s, [lesson_completed(A)])
    await set_profile(services, s.user_id, daily_goal_minutes=20)
    plan = await get_plan(client, s)
    assert plan["generated_at"] != first["generated_at"]
    assert plan["minutes"] == 20 and plan["goal_minutes"] == 20
    assert ids(plan)[0] == f"learn:{A}" and f"learn:{A}" in plan["done_ids"]
    assert any(i["kind"] == "mock" for i in plan["items"])


async def test_pro_change_and_missing_basis_rebuild(
    client: httpx.AsyncClient, services: AppServices, content: str
) -> None:
    async with locked_deep_dive(services):
        s = await student(client, content)
        free = await get_plan(client, s)
        assert ids(free)[0] == f"revise:{A}"
        await make_pro(services, s)
        pro = await get_plan(client, s)
        assert ids(pro)[0] == f"learn:{A}" and pro["generated_at"] != free["generated_at"]

    await sql(services, "update learn.daily_plans set basis = null where user_id = :u", u=s.user_id)
    rebuilt = await get_plan(client, s)
    assert rebuilt["generated_at"] != pro["generated_at"]


async def test_exam_removed_keeps_done_items_only(client: httpx.AsyncClient, content: str) -> None:
    s = await student(client, content)
    await get_plan(client, s)
    await post_events(client, s, [lesson_completed(A)])
    r = await client.put("/v1/me/exams", json={"exam_profile_ids": []}, headers=s.headers)
    assert r.status_code == 200, r.text
    plan = await get_plan(client, s)
    assert plan["exam"] is None
    assert ids(plan) == [f"learn:{A}"] and plan["done_ids"] == [f"learn:{A}"]


# --- RLS and the account merge -------------------------------------------------------------------------


async def test_rls_owner_read_server_write(services: AppServices) -> None:
    """Owner read, server write (migration 20261101120001): the student reads only their own
    row, and every client write is refused, even on their own row."""
    me, other = await _make_user(services), await _make_user(services)
    for user in (me, other):
        await sql(
            services,
            "insert into learn.daily_plans (user_id, day, items) values (:u, current_date, '[]')",
            u=user,
        )
    async with services.db.user_tx(_claims(me)) as session:
        seen = (await session.execute(text("select user_id from learn.daily_plans"))).scalars()
        assert list(seen) == [me]
    for statement in (
        "insert into learn.daily_plans (user_id, day, items) values (:u, current_date + 1, '[]')",
        "update learn.daily_plans set basis = '{}' where user_id = :u",
        "delete from learn.daily_plans where user_id = :u",
    ):
        with pytest.raises(DBAPIError) as exc:
            async with services.db.user_tx(_claims(me)) as session:
                await session.execute(text(statement), {"u": me})
        assert "permission denied" in str(exc.value.orig), statement
    async with services.db.system_tx() as session:
        rows = (
            await session.execute(
                text("select count(*) from learn.daily_plans where user_id = :u"), {"u": me}
            )
        ).scalar_one()
    assert rows == 1


_FIELDS = '"subject_id": null, "subject_name": null, "name": null, "questions": null'
_DAMAGED = {
    "items not a list": ('"not a list"', None, "[]"),
    "unknown kind": ('[{"id": "learn:x", "kind": "nap"}]', None, "[]"),
    "drill without concepts": (
        '[{"id": "drill", "kind": "drill", "minutes": 5, "ref": {}, "route": "PRC-03", '
        + _FIELDS
        + ', "needs_internet": false}]',
        None,
        "[]",
    ),
    "id that does not match": (
        '[{"id": "learn:other", "kind": "learn", "minutes": 4, "route": "LES-01", "ref": '
        + f'{{"topic_id": "{A}", "mode": "deep_dive"}}, '
        + _FIELDS
        + ', "needs_internet": false}]',
        None,
        "[]",
    ),
    "forged time": ("[]", '{"exam": "fx-exam-2027", "minutes": 9999, "goal": 10}', "[]"),
    "done ids not text": ("[]", None, "[1]"),
}


@pytest.mark.parametrize("case", sorted(_DAMAGED))
async def test_a_damaged_row_is_rebuilt_not_a_500(
    client: httpx.AsyncClient, services: AppServices, content: str, case: str
) -> None:
    items, basis, done = _DAMAGED[case]
    s = await student(client, content)
    first = await get_plan(client, s)
    await sql(
        services,
        "update learn.daily_plans set items = cast(:i as jsonb), basis = cast(:b as jsonb),"
        " done_items = cast(:d as jsonb) where user_id = :u",
        u=s.user_id,
        i=items,
        b=basis,
        d=done,
    )
    plan = await get_plan(client, s)
    assert ids(plan) == ids(first) and plan["done_ids"] == [] and plan["minutes"] == 10
    assert plan["generated_at"] != first["generated_at"]
    r = await post_change(client, s, {"kind": "time", "minutes": 20})
    assert r.status_code == 200, r.text


async def test_merge_copy_still_runs_and_the_copy_rebuilds(
    client: httpx.AsyncClient, services: AppServices, content: str
) -> None:
    (copy_sql,) = [q for q in accounts._MERGE_UPSERTS if "learn.daily_plans" in q]
    guest = await student(client, content)
    target = await student(client, content)
    keeper = await student(client, content)
    guest_plan = await get_plan(client, guest)
    keeper_plan = await get_plan(client, keeper)
    async with services.db.system_tx() as session:
        await session.execute(text(copy_sql), {"a": guest.user_id, "b": target.user_id})
        await session.execute(text(copy_sql), {"a": guest.user_id, "b": keeper.user_id})
        basis = (
            await session.execute(
                text("select basis from learn.daily_plans where user_id = :u"),
                {"u": target.user_id},
            )
        ).scalar_one()
    assert basis is None
    copied = await get_plan(client, target)
    assert copied["generated_at"] != guest_plan["generated_at"]
    assert ids(copied) == ids(guest_plan)
    assert (await get_plan(client, keeper)) == keeper_plan  # the target's own row wins


def test_contract_error_titles_match() -> None:
    """The error bodies in docs/contracts/plan.md use these titles."""
    from smriti_api.core.config import REPO_ROOT

    doc = (REPO_ROOT / "docs" / "contracts" / "plan.md").read_text("utf-8")
    for title in (
        "Today's plan is not shown to little learners",
        "Pick one of the time options",
        "This item is not in today's plan",
        "This swap is not offered for the item",
        "This item is already done",
        "This change is for another day",
    ):
        assert f'"title": "{title}"' in doc, title
