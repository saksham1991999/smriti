"""Today's plan (HOME-02, HOME-03; ``docs/contracts/plan.md``).

The plan is built once per local day from data the server already has, stored in
``learn.daily_plans`` and rebuilt only when it goes stale. It uses the item kinds, ids, order and
fitting rule of app-core ``buildLocalPlan`` (``packages/app-core/src/home/plan.ts``), so an app
can show the server plan or its own offline plan and keep the same done ids.

One candidate list per slot (review, topic, drill, mock, daily challenge), best first: the first
candidate is the item, the next ones are its swap alternatives. Each slot reuses an existing rule:
the review queue (memory-labs §5.1, app-core ``buildDailyQueue``), the exam path and the free
Deep Dive rule (learn §6.1, §6.2), weak spots (``practice_views.weak_spots``), MOCK-01's
catalogue and access rule (``mock_paper``), and the daily challenge (``daily_challenge.card``).

Everything runs in ``system_tx`` with an explicit user filter, because the build reads content
and ``daily_challenge.card`` may insert the day's challenge.
"""

from __future__ import annotations

import json
import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any

import structlog
from pydantic import ValidationError
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from smriti_api.core.auth import AuthContext
from smriti_api.core.db import Database
from smriti_api.core.errors import ApiError
from smriti_api.schemas import plan as p
from smriti_api.services import daily_challenge, mock_paper
from smriti_api.services import question_bank as bank
from smriti_api.services.practice import PRACTICE_USES, SERVER_ONLY_USES
from smriti_api.services.practice_views import weak_spots
from smriti_api.services.usage import (
    Flags,
    Learner,
    load_flags,
    load_learner,
    practice_quota,
    sectional_started_this_week,
)

log = structlog.get_logger(__name__)

Item = dict[str, Any]
SLOTS = ("review", "topic", "drill", "mock", "daily_challenge")

# Defaults where the docs are silent (docs/contracts/plan.md); the owner can change them.
EXAM_SOON_DAYS = 60  # the drill is fitted before the new topic this close to the exam
DRILL_QUESTIONS = 5
DRILL_SECONDS_PER_QUESTION = 60
LESSON_SECONDS_PER_CARD = 20  # apps/web/src/lib/content.ts minutesFor
LESSON_MINUTES_FALLBACK = 5  # the mobile fallback when a topic has no bundle row
SWAP_ALTERNATIVES_MAX = 3  # plan.swap_alternatives_max when the flag is cleared
TIME_OPTIONS = [5, 10, 20, 30]  # plan.time_options when the flag is not a list
MOCK_KINDS = ("full", "sectional", "chapter", "pyq_paper")  # live mocks have their own room


# --- the pure part: the same fitting as app-core buildLocalPlan -----------------------------------


def js_round(x: float) -> int:
    """JavaScript ``Math.round`` (halves go up), so minutes match the apps."""
    return math.floor(x + 0.5)


def slot_of(item: Item) -> str:
    kind = str(item["kind"])
    return "topic" if kind in ("learn", "revise") else kind


def alt_key(item: Item) -> str:
    """The alternative id: the item id, except a drill, which is ``drill:<concept>``."""
    if item["kind"] == "drill":
        return f"drill:{item['ref']['concept_ids'][0]}"
    return str(item["id"])


def fit(
    picks: Mapping[str, Item | None],
    budget: int,
    *,
    drill_first: bool = False,
    forced: frozenset[str] | set[str] = frozenset(),
) -> list[Item]:
    """app-core ``buildLocalPlan``: reviews; the topic while time is left (or the list is still
    empty), even if it runs over; the drill and the mock only if they fit; the daily challenge
    always. ``forced`` slots (kept items: done or swapped) are in first and their minutes count
    toward the time before anything else is fitted. ``drill_first`` fits the drill before the topic
    (the exam soon bias); the order on screen stays the same."""
    chosen = {s: item for s in SLOTS if s in forced and (item := picks.get(s)) is not None}
    used = sum(int(i["minutes"]) for i in chosen.values())

    def take(slot: str, item: Item) -> None:
        nonlocal used
        chosen[slot] = item
        used += int(item["minutes"])

    review = picks.get("review")
    if review is not None and "review" not in chosen:
        take("review", review)
    for slot in ("drill", "topic") if drill_first else ("topic", "drill"):
        item = picks.get(slot)
        if item is None or slot in chosen:
            continue
        if slot == "topic" and (used < budget or not chosen):
            take(slot, item)
        elif slot == "drill" and used + int(item["minutes"]) <= budget:
            take(slot, item)
    mock = picks.get("mock")
    if mock is not None and "mock" not in chosen and used + int(mock["minutes"]) <= budget:
        take("mock", mock)
    challenge = picks.get("daily_challenge")
    if challenge is not None and "daily_challenge" not in chosen:
        take("daily_challenge", challenge)
    return [chosen[s] for s in SLOTS if s in chosen]


def _item(
    id_: str,
    kind: str,
    minutes: int,
    ref: dict[str, Any],
    route: str,
    *,
    subject_id: str | None = None,
    subject_name: Mapping[str, str] | None = None,
    name: Mapping[str, str] | None = None,
    questions: int | None = None,
    needs_internet: bool = False,
    **internal: Any,
) -> Item:
    return {
        "id": id_,
        "kind": kind,
        "minutes": minutes,
        "ref": ref,
        "route": route,
        "subject_id": subject_id,
        "subject_name": dict(subject_name) if subject_name else None,
        "name": dict(name) if name else None,
        "questions": questions,
        "needs_internet": needs_internet,
        **internal,
    }


# --- context ---------------------------------------------------------------------------------------


@dataclass
class _Ctx:
    session: AsyncSession
    learner: Learner
    flags: Flags
    now: datetime
    day: date
    start: datetime
    end: datetime
    goal: int
    exam: str | None
    exam_out: p.PlanExam | None
    self_level: str | None

    @property
    def exam_soon(self) -> bool:
        days = self.exam_out.days_left if self.exam_out else None
        return days is not None and days <= EXAM_SOON_DAYS


async def _context(session: AsyncSession, auth: AuthContext, now: datetime) -> _Ctx:
    learner = await load_learner(session, auth.user_id, auth.is_anonymous)
    if learner.age_band == "u10":
        raise ApiError(403, "plan_not_for_age", "Today's plan is not shown to little learners")
    flags = await load_flags(session)
    goal = (
        await session.execute(
            text("select daily_goal_minutes from app.profiles where user_id = :u"),
            {"u": auth.user_id},
        )
    ).scalar_one()
    day = learner.today(now)
    start, end = learner.day_bounds(now)
    exam = learner.primary_exam
    exam_out: p.PlanExam | None = None
    self_level: str | None = None
    if exam is not None:
        row = (
            await session.execute(
                text(
                    "select ep.name, ue.target_date, ue.self_level from content.exam_profiles ep"
                    " left join app.user_exams ue on ue.exam_profile_id = ep.id and ue.user_id = :u"
                    " where ep.id = :e"
                ),
                {"u": auth.user_id, "e": exam},
            )
        ).one_or_none()
        if row is not None:
            target: date | None = row.target_date
            exam_out = p.PlanExam(
                exam_profile_id=exam,
                exam_name=dict(row.name),
                days_left=(target - day).days if target is not None and target >= day else None,
            )
            self_level = row.self_level
    return _Ctx(
        session, learner, flags, now, day, start, end, int(goal), exam, exam_out, self_level
    )


# --- candidates ------------------------------------------------------------------------------------


@dataclass(frozen=True)
class _Reviews:
    cards: int  # today's capped queue now
    reviewed_today: int
    comeback: bool
    seconds_per_card: int


@dataclass
class _Cands:
    slots: dict[str, list[Item]]
    reviews: _Reviews
    challenge_played: bool


async def _comeback_chunk(ctx: _Ctx, seconds_per_card: int) -> int | None:
    """Today's comeback chunk (R22), or None when no comeback plan covers today. The server keeps
    only the ``comeback_plan_started`` event; missing fields follow app-core ``buildComebackPlan``."""
    row = (
        await ctx.session.execute(
            text(
                "select payload, local_day from learn.sync_events where user_id = :u"
                " and type = 'comeback_plan_started' and status = 'applied'"
                " order by occurred_at desc limit 1"
            ),
            {"u": ctx.learner.user_id},
        )
    ).one_or_none()
    if row is None:
        return None
    payload: dict[str, Any] = dict(row.payload or {})
    start: date = (
        date.fromisoformat(str(payload["start_day"])) if payload.get("start_day") else row.local_day
    )
    cards = int(payload["cards"]) if payload.get("cards") else None
    chunk = int(payload.get("daily_chunk") or 0) or max(
        ctx.flags.int_or("memory.session_size", 20), (ctx.goal * 60) // seconds_per_card
    )
    lengths = sorted(int(n) for n in (ctx.flags.get("memory.comeback.plan_lengths") or [7]))
    days = int(payload.get("plan_days") or 0) or next(
        (n for n in lengths if cards is not None and math.ceil(cards / n) <= chunk), lengths[-1]
    )
    if not start <= ctx.day < start + timedelta(days=days):
        return None
    return math.ceil(cards / days) if cards else chunk


async def _reviews(ctx: _Ctx) -> _Reviews:
    """app-core ``buildDailyQueue`` on the server's copy of the cards (memory-labs §5.1). Sibling
    burying and bundle availability are device facts and are not applied here."""
    s, u = ctx.session, ctx.learner.user_id
    queue = (
        await s.execute(
            text(
                "select count(*) filter (where state <> 0 and due_at < :end) as due,"
                " count(*) filter (where state = 0) as fresh"
                " from learn.srs_cards where user_id = :u and not suspended"
                " and (buried_until is null or buried_until <= :day)"
            ),
            {"u": u, "end": ctx.end, "day": ctx.day},
        )
    ).one()
    today = (
        await s.execute(
            text(
                "select count(*) as n, count(*) filter (where state_before = 0) as fresh"
                " from learn.srs_reviews where user_id = :u"
                " and reviewed_at >= :s and reviewed_at < :e"
            ),
            {"u": u, "s": ctx.start, "e": ctx.end},
        )
    ).one()
    timed = (
        await s.execute(
            text(
                "select count(duration_ms) as n,"
                " percentile_cont(0.5) within group (order by duration_ms) as median"
                " from learn.srs_reviews where user_id = :u and duration_ms is not null"
            ),
            {"u": u},
        )
    ).one()
    # app-core secondsPerCard: the median of timed reviews once there are 50, else the flag.
    seconds = (
        max(1, js_round(float(timed.median) / 1000))
        if int(timed.n) >= 50
        else ctx.flags.int_or("memory.default_seconds_per_card", 10)
    )
    chunk = await _comeback_chunk(ctx, seconds)
    new_slots = (
        0
        if chunk is not None
        else max(0, ctx.flags.int_or("memory.new_cards_per_day", 15) - int(today.fresh))
    )
    room = max(0, ctx.flags.int_or("memory.daily_review_cap", 200) - int(today.n))
    cards = min(int(queue.due) + min(int(queue.fresh), new_slots), room)
    if chunk is not None:
        cards = min(cards, chunk)
    return _Reviews(cards, int(today.n), chunk is not None, seconds)


_PATH_SQL = """
with path as (
  select t.id as topic_id, t.name, ch.id as chapter_id, s.id as subject_id,
         s.name as subject_name, s.sort as s_sort, ch.sort as c_sort, t.sort as t_sort,
         bool_and(ec.depth = 1) as all_l1
    from content.topics t
    join content.chapters ch on ch.id = t.chapter_id
    join content.subjects s on s.id = ch.subject_id
    join content.subtopics st on st.topic_id = t.id
    join content.concepts c on c.subtopic_id = st.id
    join content.exam_concepts ec on ec.concept_id = c.id and ec.exam_profile_id = :exam
   group by t.id, t.name, ch.id, ch.sort, s.id, s.name, s.sort, t.sort
)
select p.*, (dd.id is not null) as has_dd, coalesce(dd.is_free, false) as dd_free,
       (qr.id is not null) as has_qr, ddc.n as dd_cards, qrc.n as qr_cards,
       ts.status, ts.updated_at as status_at
  from path p
  left join lateral (
    select i.id, i.is_free from content.content_items i
     where i.topic_id = p.topic_id and i.kind = 'lesson' and i.mode = 'deep_dive'
       and i.status = 'published' order by i.is_free desc, i.id limit 1) dd on true
  left join lateral (
    select i.id from content.content_items i
     where i.topic_id = p.topic_id and i.kind = 'lesson' and i.mode = 'quick_revision'
       and i.status = 'published' order by i.id limit 1) qr on true
  left join lateral (
    select coalesce(max(b.card_count) filter (where b.locale = :loc), max(b.card_count)) as n
      from content.bundles b where b.topic_id = p.topic_id and b.mode = 'deep_dive') ddc on true
  left join lateral (
    select coalesce(max(b.card_count) filter (where b.locale = :loc), max(b.card_count)) as n
      from content.bundles b where b.topic_id = p.topic_id and b.mode = 'quick_revision') qrc on true
  left join learn.topic_status ts on ts.user_id = :u and ts.topic_id = p.topic_id
 where dd.id is not null or qr.id is not null
 order by p.s_sort, p.c_sort, p.t_sort, p.topic_id
"""


def _lesson_minutes(cards: int | None) -> int:
    return (
        max(1, js_round(cards * LESSON_SECONDS_PER_CARD / 60)) if cards else LESSON_MINUTES_FALLBACK
    )


async def _topics(ctx: _Ctx) -> list[Item]:
    """Rule 2: the next unlearned topics of the exam path, as learn (Deep Dive) or revise."""
    if ctx.exam is None:
        return []
    rows = (
        await ctx.session.execute(
            text(_PATH_SQL),
            {"exam": ctx.exam, "loc": ctx.learner.locale, "u": ctx.learner.user_id},
        )
    ).all()
    rotating = set(ctx.flags.str_list("free.rotating_chapters"))
    skip_l1 = ctx.self_level in ("basics", "revising")

    def make(r: Any, deep: bool) -> Item:
        kind = "learn" if deep else "revise"
        return _item(
            f"{kind}:{r.topic_id}",
            kind,
            _lesson_minutes(r.dd_cards if deep else r.qr_cards),
            {"topic_id": r.topic_id, "mode": "deep_dive" if deep else "quick_revision"},
            "LES-01" if deep else "LRN-07",
            subject_id=r.subject_id,
            subject_name=r.subject_name,
            name=r.name,
        )

    out: list[Item] = []
    for r in rows:
        if r.status == "learned" or (skip_l1 and r.all_l1):
            continue
        if r.has_dd and (ctx.learner.is_pro or r.dd_free or r.chapter_id in rotating):
            out.append(make(r, True))
        elif r.has_qr:  # a Pro-gated Deep Dive opens on Quick Revision (learn §6.1)
            out.append(make(r, False))
    if not out:  # every topic learned: revise the one learned longest ago
        learned = [r for r in rows if r.status == "learned" and r.has_qr]
        out = [make(r, False) for r in sorted(learned, key=lambda r: r.status_at)]
    return out


async def _subject_names(session: AsyncSession) -> dict[str, dict[str, str]]:
    rows = (await session.execute(text("select id, name from content.subjects"))).all()
    return {r.id: dict(r.name) for r in rows}


async def _drills(ctx: _Ctx, subjects: Mapping[str, Mapping[str, str]]) -> list[Item]:
    """Rule 3: one drill per weak concept (PRC-02's rank), only concepts with practice questions.
    Free students get at most the questions left today, and no drill when none are left."""
    if ctx.exam is None:
        return []
    quota = await practice_quota(ctx.session, ctx.learner, ctx.flags, ctx.now)
    if not quota.allowed:
        return []
    size = DRILL_QUESTIONS if quota.remaining is None else min(DRILL_QUESTIONS, quota.remaining)
    spots = (await weak_spots(ctx.session, ctx.learner, ctx.flags, ctx.exam, ctx.now)).items
    if not spots:
        return []
    pool = await bank.pool(
        ctx.session,
        exam=ctx.exam,
        uses=list(PRACTICE_USES),
        exclude_uses=list(SERVER_ONLY_USES),
        concepts=[w.concept_id for w in spots],
    )
    subject_of: dict[str, str] = {}
    for q in pool:
        for concept in q.concepts:
            subject_of.setdefault(concept, q.subject_id)
    minutes = math.ceil(size * DRILL_SECONDS_PER_QUESTION / 60)
    return [
        _item(
            "drill",
            "drill",
            minutes,
            {"concept_ids": [w.concept_id]},
            "PRC-03",
            subject_id=subject_of[w.concept_id],
            subject_name=subjects.get(subject_of[w.concept_id]),
            name=w.concept_name,
            questions=size,
        )
        for w in spots
        if w.concept_id in subject_of
    ]


async def _mocks(ctx: _Ctx, subjects: Mapping[str, Mapping[str, str]]) -> list[Item]:
    """Rule 4: MOCK-01 mocks the student may start now and never submitted, shortest first."""
    if ctx.exam is None:
        return []
    s, u = ctx.session, ctx.learner.user_id
    refs = await mock_paper.catalogue(s, ctx.exam, ctx.day)
    sectional = await sectional_started_this_week(s, u, ctx.now, ctx.flags)
    submitted = set(
        (
            await s.execute(
                text(
                    "select distinct mock_id from learn.mock_attempts where user_id = :u"
                    " and mock_id is not null and status in ('submitted', 'auto_submitted')"
                ),
                {"u": u},
            )
        ).scalars()
    )
    chapter_ids = sorted({r.chapter_id for r in refs if r.chapter_id})
    chapter_subject: dict[str, str] = {}
    if chapter_ids:
        chapter_subject = {
            r.id: r.subject_id
            for r in (
                await s.execute(
                    text("select id, subject_id from content.chapters where id = any(:ids)"),
                    {"ids": chapter_ids},
                )
            ).all()
        }
    out: list[Item] = []
    for ref in refs:
        if ref.kind not in MOCK_KINDS or ref.id in submitted:
            continue
        if (ref.window_start and ref.window_start > ctx.now) or (
            ref.window_end and ref.window_end <= ctx.now
        ):
            continue
        access = mock_paper.access(
            ref.kind,
            ctx.learner,
            ctx.flags,
            is_free_sample=ref.is_free,
            paper_id=ref.paper_id,
            sectional_started=sectional,
        )
        if not access.allowed:
            continue
        section = ref.blueprint.section(ref.section_code) if ref.section_code else None
        seconds = (
            mock_paper.section_duration_s(ref.blueprint, section)
            if section is not None
            else int(ref.blueprint.spec["duration_min"]) * 60
        )
        subject = chapter_subject.get(ref.chapter_id) if ref.chapter_id else None
        out.append(
            _item(
                f"mock:{ref.id}",
                "mock",
                max(1, seconds // 60),
                {"mock_id": ref.id},
                "MOCK-02",
                subject_id=subject,
                subject_name=subjects.get(subject) if subject else None,
                name=ref.title,
                needs_internet=True,
            )
        )
    out.sort(key=lambda i: (i["minutes"], i["ref"]["mock_id"]))
    return out


async def _candidates(ctx: _Ctx) -> _Cands:
    reviews = await _reviews(ctx)
    review = (
        _item(
            "review",
            "review",
            max(1, math.ceil(reviews.cards * reviews.seconds_per_card / 60)),
            {"cards": reviews.cards},
            "MEM-02" if reviews.comeback else "MEM-03",
            base=reviews.reviewed_today,  # done counts reviews after the build
        )
        if reviews.cards > 0
        else None
    )
    challenge: Item | None = None
    played = False
    if ctx.exam is not None:
        card = await daily_challenge.card(ctx.session, ctx.learner, ctx.exam, ctx.now)
        if card.state != "unavailable":
            challenge = _item(
                "daily_challenge", "daily_challenge", 1, {}, "PRC-11", needs_internet=True
            )
            played = card.state == "played"
    subjects = await _subject_names(ctx.session)
    return _Cands(
        slots={
            "review": [review] if review else [],
            "topic": await _topics(ctx),
            "drill": await _drills(ctx, subjects),
            "mock": await _mocks(ctx, subjects),
            "daily_challenge": [challenge] if challenge else [],
        },
        reviews=reviews,
        challenge_played=played,
    )


# --- done tracking ---------------------------------------------------------------------------------


async def _derive_done(ctx: _Ctx, cands: _Cands, items: Sequence[Item]) -> set[str]:
    """Done ids from data the server already has for the local day (contract "Done tracking")."""
    s, u = ctx.session, ctx.learner.user_id
    done: set[str] = set()
    topics = [i["ref"]["topic_id"] for i in items if slot_of(i) == "topic"]
    finished: set[str] = set()
    if topics:
        finished = set(
            (
                await s.execute(
                    text(
                        "select distinct payload ->> 'topic_id' from learn.sync_events"
                        " where user_id = :u and status = 'applied' and local_day = :d"
                        " and type in ('lesson_completed', 'activity_completed')"
                        " and coalesce(payload ->> 'mode', '') <> 'quick_check'"
                        " and payload ->> 'topic_id' = any(:t)"
                    ),
                    {"u": u, "d": ctx.day, "t": topics},
                )
            ).scalars()
        )
    mock_ids = [i["ref"]["mock_id"] for i in items if i["kind"] == "mock"]
    mocked: set[str] = set()
    if mock_ids:
        mocked = set(
            (
                await s.execute(
                    text(
                        "select distinct mock_id from learn.mock_attempts where user_id = :u"
                        " and mock_id = any(:m) and status in ('submitted', 'auto_submitted')"
                        " and submitted_at >= :s and submitted_at < :e"
                    ),
                    {"u": u, "m": mock_ids, "s": ctx.start, "e": ctx.end},
                )
            ).scalars()
        )
    drilled = False
    if any(i["kind"] == "drill" for i in items):
        drilled = bool(
            (
                await s.execute(
                    text(
                        "select exists (select 1 from learn.practice_sessions where user_id = :u"
                        " and kind in ('drill', 'weak_spots') and answered > 0"
                        " and ended_at >= :s and ended_at < :e)"
                    ),
                    {"u": u, "s": ctx.start, "e": ctx.end},
                )
            ).scalar_one()
        )
    reviews = cands.reviews
    for i in items:
        kind = i["kind"]
        if kind == "review":
            ok = (
                reviews.reviewed_today - int(i.get("base", 0)) >= int(i["ref"]["cards"])
                or reviews.cards == 0
            )
        elif kind in ("learn", "revise"):
            ok = i["ref"]["topic_id"] in finished
        elif kind == "drill":
            ok = drilled
        elif kind == "mock":
            ok = i["ref"]["mock_id"] in mocked
        else:
            ok = cands.challenge_played
        if ok:
            done.add(str(i["id"]))
    return done


# --- the stored plan -------------------------------------------------------------------------------


@dataclass
class _State:
    items: list[Item]
    done: list[str]
    basis: dict[str, Any]
    generated_at: datetime


def _basis(ctx: _Ctx, minutes: int | None) -> dict[str, Any]:
    return {"exam": ctx.exam, "minutes": minutes, "goal": ctx.goal, "is_pro": ctx.learner.is_pro}


def _budget(ctx: _Ctx, basis: Mapping[str, Any]) -> int:
    return int(basis.get("minutes") or ctx.goal)


def _stale(ctx: _Ctx, basis: Any) -> bool:
    if not isinstance(basis, dict) or not basis:
        return True  # built before the column, or copied by an account merge
    return (
        basis.get("exam") != ctx.exam
        or bool(basis.get("is_pro")) != ctx.learner.is_pro
        or (basis.get("minutes") is None and basis.get("goal") != ctx.goal)
    )


def _build(ctx: _Ctx, cands: _Cands, budget: int, keep: Mapping[str, Item]) -> list[Item]:
    picks = {slot: keep.get(slot) or next(iter(cands.slots[slot]), None) for slot in SLOTS}
    return fit(picks, budget, drill_first=ctx.exam_soon, forced=set(keep))


def _rebuild(ctx: _Ctx, cands: _Cands, state: _State, minutes: int | None) -> None:
    """Keep done items, and swapped items the generator still offers; refill the rest."""
    offered = {alt_key(c) for slot in cands.slots.values() for c in slot}
    done = set(state.done)
    keep = {
        slot_of(i): i
        for i in state.items
        if i["id"] in done or (i.get("swapped") and alt_key(i) in offered)
    }
    state.basis = _basis(ctx, minutes)
    state.items = _build(ctx, cands, _budget(ctx, state.basis), keep)
    state.generated_at = ctx.now


async def _refresh_done(ctx: _Ctx, cands: _Cands, state: _State) -> bool:
    """Adds newly done ids (they only grow). True when something was added."""
    derived = await _derive_done(ctx, cands, state.items)
    new = [str(i["id"]) for i in state.items if i["id"] in derived and i["id"] not in state.done]
    state.done.extend(new)
    return bool(new)


async def _select(ctx: _Ctx) -> Any:
    return (
        await ctx.session.execute(
            text(
                "select items, done_items, generated_at, basis from learn.daily_plans"
                " where user_id = :u and day = :d for update"
            ),
            {"u": ctx.learner.user_id, "d": ctx.day},
        )
    ).one_or_none()


def _params(ctx: _Ctx, state: _State) -> dict[str, Any]:
    return {
        "u": ctx.learner.user_id,
        "d": ctx.day,
        "i": json.dumps(state.items),
        "done": json.dumps(state.done),
        "g": state.generated_at,
        "b": json.dumps(state.basis),
    }


async def _update(ctx: _Ctx, state: _State) -> None:
    await ctx.session.execute(
        text(
            "update learn.daily_plans set items = cast(:i as jsonb), done_items = cast(:done as jsonb),"
            " generated_at = :g, basis = cast(:b as jsonb) where user_id = :u and day = :d"
        ),
        _params(ctx, state),
    )


_REF_NEEDS = {
    "review": "cards",
    "learn": "topic_id",
    "revise": "topic_id",
    "drill": "concept_ids",
    "mock": "mock_id",
}


def _expected_id(item: Item) -> str:
    kind, ref = str(item["kind"]), item["ref"]
    if kind in ("learn", "revise"):
        return f"{kind}:{ref['topic_id']}"
    if kind == "mock":
        return f"mock:{ref['mock_id']}"
    return kind


def _parse(row: Any) -> _State | None:
    """The stored row, checked against the shapes this service writes. None when it is not one of
    them (an old or damaged row): the caller builds the plan again instead of failing."""
    raw, done, basis = row.items, row.done_items, row.basis
    if not isinstance(raw, list) or not isinstance(done, list):
        return None
    if not all(isinstance(d, str) for d in done):
        return None
    if basis is not None and not isinstance(basis, dict):
        return None
    minutes = (basis or {}).get("minutes")
    if minutes is not None and (
        isinstance(minutes, bool) or not isinstance(minutes, int) or not 1 <= minutes <= 600
    ):
        return None
    items: list[Item] = []
    for raw_item in raw:
        if not isinstance(raw_item, dict):
            return None
        base = raw_item.get("base", 0)
        if isinstance(base, bool) or not isinstance(base, int):
            return None
        try:
            checked = p.PlanItem.model_validate({**raw_item, "alternatives": []})
        except ValidationError:
            return None
        item: Item = checked.model_dump(exclude={"alternatives"})
        if "base" in raw_item:
            item["base"] = base
        need = _REF_NEEDS.get(item["kind"])
        if (need and not item["ref"].get(need)) or item["id"] != _expected_id(item):
            return None
        items.append(item)
    if len({slot_of(i) for i in items}) != len(items):
        return None
    return _State(items, list(done), dict(basis or {}), row.generated_at)


async def _current(ctx: _Ctx, cands: _Cands) -> _State:
    """Today's stored plan: built on the first call, rebuilt when stale, done ids grown. A call
    that finds nothing new writes nothing."""
    row = await _select(ctx)
    if row is None:
        state = _State(_build(ctx, cands, ctx.goal, {}), [], _basis(ctx, None), ctx.now)
        await _refresh_done(ctx, cands, state)
        inserted = (
            await ctx.session.execute(
                text(
                    "insert into learn.daily_plans (user_id, day, items, done_items, generated_at, basis)"
                    " values (:u, :d, cast(:i as jsonb), cast(:done as jsonb), :g, cast(:b as jsonb))"
                    " on conflict (user_id, day) do nothing returning 1"
                ),
                _params(ctx, state),
            )
        ).scalar_one_or_none()
        if inserted is not None:
            return state
        row = await _select(ctx)  # another device built it at the same time: use that one
        assert row is not None
    parsed = _parse(row)
    if parsed is None:  # not a plan this server wrote: build today's plan again
        log.warning("plan_row_rebuilt")
        state = _State(_build(ctx, cands, ctx.goal, {}), [], _basis(ctx, None), ctx.now)
        await _refresh_done(ctx, cands, state)
        await _update(ctx, state)
        return state
    state = parsed
    grown = await _refresh_done(ctx, cands, state)
    if _stale(ctx, state.basis):
        _rebuild(ctx, cands, state, state.basis.get("minutes"))
        await _refresh_done(ctx, cands, state)
        await _update(ctx, state)
    elif grown:
        await _update(ctx, state)
    return state


# --- the answer ------------------------------------------------------------------------------------


def _time_options(flags: Flags) -> list[int]:
    value = flags.get("plan.time_options")
    if isinstance(value, list) and value and all(isinstance(v, int) for v in value):
        return [int(v) for v in value]
    return list(TIME_OPTIONS)


def _alternatives(ctx: _Ctx, cands: _Cands, state: _State, item: Item) -> list[Item]:
    slot = slot_of(item)
    if slot in ("review", "daily_challenge") or item["id"] in state.done:
        return []
    taken = {alt_key(i) for i in state.items}
    total = sum(int(i["minutes"]) for i in state.items)
    room = _budget(ctx, state.basis) - (total - int(item["minutes"]))
    most = ctx.flags.int_or("plan.swap_alternatives_max", SWAP_ALTERNATIVES_MAX)
    out: list[Item] = []
    for c in cands.slots[slot]:
        if len(out) >= most:
            break
        if alt_key(c) in taken or (slot == "mock" and int(c["minutes"]) > room):
            continue
        out.append(c)
    return out


async def _answer(ctx: _Ctx, cands: _Cands, state: _State) -> p.TodayPlan:
    rest_day = (
        await ctx.session.execute(
            text("select rest_day from learn.activity_days where user_id = :u and day = :d"),
            {"u": ctx.learner.user_id, "d": ctx.day},
        )
    ).scalar_one_or_none()
    items = [
        p.PlanItem.model_validate(
            {
                **i,
                "alternatives": [
                    {**a, "alternative_id": alt_key(a)} for a in _alternatives(ctx, cands, state, i)
                ],
            }
        )
        for i in state.items
    ]
    return p.TodayPlan(
        day=ctx.day,
        goal_minutes=ctx.goal,
        minutes=_budget(ctx, state.basis),
        total_minutes=sum(i.minutes for i in items),
        generated_at=state.generated_at,
        exam=ctx.exam_out,
        items=items,
        done_ids=list(state.done),
        time_options=_time_options(ctx.flags),
        rest_day=bool(rest_day),
        comeback_active=cands.reviews.comeback,
    )


# --- endpoints -------------------------------------------------------------------------------------


async def today(db: Database, auth: AuthContext, now: datetime | None = None) -> p.TodayPlan:
    """``GET /v1/plan/today``."""
    now = now or datetime.now(UTC)
    async with db.system_tx() as session:
        ctx = await _context(session, auth, now)
        cands = await _candidates(ctx)
        state = await _current(ctx, cands)
        return await _answer(ctx, cands, state)


def _swap(ctx: _Ctx, cands: _Cands, state: _State, body: p.PlanSwapChange) -> bool:
    """Puts the alternative in the item's slot. False when the swap is already applied."""
    if any(alt_key(i) == body.alternative_id for i in state.items):
        return False  # a retried swap
    item = next((i for i in state.items if i["id"] == body.item_id), None)
    if item is None:
        raise ApiError(404, "unknown_item", "This item is not in today's plan")
    if item["id"] in state.done:
        raise ApiError(409, "item_done", "This item is already done")
    pick = next(
        (a for a in _alternatives(ctx, cands, state, item) if alt_key(a) == body.alternative_id),
        None,
    )
    if pick is None:
        raise ApiError(422, "unknown_alternative", "This swap is not offered for the item")
    state.items = [{**pick, "swapped": True} if i is item else i for i in state.items]
    return True


async def change(
    db: Database, auth: AuthContext, body: p.PlanChange, now: datetime | None = None
) -> p.TodayPlan:
    """``POST /v1/plan/today/changes``: a time change or a swap. The daily goal never changes."""
    now = now or datetime.now(UTC)
    async with db.system_tx() as session:
        ctx = await _context(session, auth, now)
        if body.day is not None and body.day != ctx.day:
            # A change made for another day (offline before midnight, sent after): change nothing.
            raise ApiError(
                409, "plan_day_mismatch", "This change is for another day", day=ctx.day.isoformat()
            )
        cands = await _candidates(ctx)
        state = await _current(ctx, cands)
        changed = False
        if isinstance(body, p.PlanTimeChange):
            options = _time_options(ctx.flags)
            if body.minutes not in options:
                raise ApiError(
                    422, "invalid_minutes", "Pick one of the time options", time_options=options
                )
            if state.basis.get("minutes") != body.minutes:
                _rebuild(ctx, cands, state, body.minutes)
                changed = True
        else:
            changed = _swap(ctx, cands, state, body)
        if changed:
            await _refresh_done(ctx, cands, state)
            await _update(ctx, state)
        return await _answer(ctx, cands, state)
