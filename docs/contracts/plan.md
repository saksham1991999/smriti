# Today's plan contract (HOME-02, HOME-03)

Status: v1.1, 1 Nov 2026. Shared by the apps and `apps/api`. The Pydantic models in `apps/api/smriti_api/schemas/plan.py` are the OpenAPI source; `packages/api-client` is generated from them. Flow: `docs/flows/learn.md` §8, §9 and gap G5. Screens: `docs/ux/learn.md` HOME-02 and HOME-03. Offline twin: `packages/app-core/src/home/plan.ts` (`buildLocalPlan`).

The server plan and the local plan use the same item kinds, item ids, item order and fitting rule, so an app can show either one and keep the same done ids.

## Who can call

| Check | Answer when it fails |
|---|---|
| Bearer token (guest or signed in, `current_user`) | 401 `unauthorized`, 401 `session_ended`, 409 `account_deletion_scheduled` |
| Little learner (`age_band = u10`): HOME-06 has no plan screen | 403 `plan_not_for_age` |

Guests get a plan like everyone else. A guest on streak day 2 gets the same plan; the soft-login prompt belongs to HOME-01 and never blocks this endpoint.

Errors are RFC 7807 problem details (`core/errors.py`, content type `application/problem+json`): `type`, `title`, `status`, `code`, `trace_id` (null when tracing is off), and extra fields. The error bodies are in "Error bodies" below.

## The day

- The plan is for the student's local day in the profile time zone (`app.profiles.timezone`).
- When the zone is missing or not valid, the server uses `Asia/Kolkata` (`services/recompute.zone`, `DEFAULT_TZ`).
- The server clock decides the day. There is no `tz` or `day` parameter.
- One row per student per day: `learn.daily_plans (user_id, day)`.

## `GET /v1/plan/today`

No body, no query parameters. The plan follows the primary exam (`app.user_exams.is_primary`, switched in HOME-04).

The first call of the day builds the plan and stores it. Later calls return the stored plan with fresh done ids. The plan is rebuilt only by the rules in "When a stored plan is stale".

Headers: `Cache-Control: no-store`. The app keeps its own copy in `session_state` (learn flow §9).

Response `200`:

```json
{
  "day": "2026-11-01",
  "source": "server",
  "goal_minutes": 10,
  "minutes": 10,
  "total_minutes": 12,
  "generated_at": "2026-11-01T03:12:40.120Z",
  "exam": { "exam_profile_id": "jee-main-2027", "exam_name": { "en": "…", "hi": "…" }, "days_left": 152 },
  "items": [
    {
      "id": "review",
      "kind": "review",
      "minutes": 4,
      "ref": { "cards": 24 },
      "route": "MEM-03",
      "subject_id": null,
      "subject_name": null,
      "name": null,
      "questions": null,
      "needs_internet": false,
      "alternatives": [],
      "swapped": false
    },
    {
      "id": "learn:phy.kin.2",
      "kind": "learn",
      "minutes": 7,
      "ref": { "topic_id": "phy.kin.2", "mode": "deep_dive" },
      "route": "LES-01",
      "subject_id": "physics",
      "subject_name": { "en": "…", "hi": "…" },
      "name": { "en": "…", "hi": "…" },
      "questions": null,
      "needs_internet": false,
      "alternatives": [
        {
          "alternative_id": "learn:phy.kin.3",
          "kind": "learn",
          "minutes": 6,
          "ref": { "topic_id": "phy.kin.3", "mode": "deep_dive" },
          "route": "LES-01",
          "subject_id": "physics",
          "subject_name": { "en": "…", "hi": "…" },
          "name": { "en": "…", "hi": "…" },
          "questions": null,
          "needs_internet": false
        }
      ],
      "swapped": false
    },
    {
      "id": "daily_challenge",
      "kind": "daily_challenge",
      "minutes": 1,
      "ref": {},
      "route": "PRC-11",
      "subject_id": null,
      "subject_name": null,
      "name": null,
      "questions": null,
      "needs_internet": true,
      "alternatives": [],
      "swapped": false
    }
  ],
  "done_ids": ["review"],
  "time_options": [5, 10, 20, 30],
  "rest_day": false,
  "comeback_active": false
}
```

### Plan fields

| Field | Meaning |
|---|---|
| `day` | The local day of this plan (ISO date). |
| `source` | Always `server`. The local plan has `local`. |
| `goal_minutes` | The profile daily goal (`app.profiles.daily_goal_minutes`). The plan never changes it. |
| `minutes` | The time the plan is fitted to: the HOME-03 "Time I have today" value, or `goal_minutes` when the student did not change it. HOME-03 preselects the segment with this value. When `minutes` is not in `time_options` (for example the owner changed the flag), HOME-03 preselects no segment. It does not move the selection to the nearest option; the student picks one to send a time change. |
| `total_minutes` | Sum of item minutes (can be more than `minutes`, as in `buildLocalPlan`). |
| `generated_at` | When the item list was last built (first build or a rebuild). Not changed by a swap or by new done ids. |
| `exam` | `null` when the student has no exam ("Just curious"). `days_left` is `null` when there is no target date ("Not sure yet") or the date has passed. HOME-02 shows the countdown only when `days_left` is a number. |
| `items` | Ordered items. Order is always review, topic (learn or revise), drill, mock, daily challenge. |
| `done_ids` | Ids of items done today (see "Done tracking"). |
| `time_options` | The `plan.time_options` flag, for the HOME-03 segmented control. |
| `rest_day` | Today is a rest day (`learn.activity_days.rest_day`). Information only; the plan is the same. |
| `comeback_active` | A comeback plan covers today. The review item then opens MEM-02. |

### Item fields

| Field | Meaning |
|---|---|
| `id`, `kind`, `minutes`, `ref`, `route` | The app-core `PlanItem` (see the mapping table). |
| `subject_id`, `subject_name` | The subject of the topic, concept or chapter mock. `null` for review, daily challenge and multi-subject mocks. For the meta line "{minutes} min · {subject_name}". |
| `name` | The name in the title, localised `{en, hi}`: the topic name (learn, revise), the concept name (drill), the mock title (mock). `null` for review and daily challenge. The app picks the copy key by `kind` (HOME-02 copy table) and fills `{topic_title}`, `{concept_name}` or `{mock_title}` with `name[locale]`. The server sends data, never copy. |
| `questions` | Drill only: the number of questions to start in PRC-03. `null` for other kinds. |
| `needs_internet` | `true` when the item always needs the network (mock, daily challenge). For learn, revise and drill the app also checks its own bundles (HOME-02 "Needs internet"). |
| `alternatives` | Up to `plan.swap_alternatives_max` swap choices for HOME-03, from the same generator. Empty for review, daily challenge and done items; the app hides [Swap] when it is empty. Each alternative has the item fields except `id`, `alternatives` and `swapped`, plus `alternative_id`. |
| `swapped` | `true` when the student swapped this item in today (HOME-03), else `false`. A rebuild keeps a swapped item while the generator still offers it, so an offline rebuild in app-core should keep it too. |

### Mapping to app-core `Plan` and `PlanItem`

The wire is snake_case like the rest of the API. A mapper in app-core converts it.

| Wire | app-core |
|---|---|
| `day`, `source`, `items` | `day`, `source`, `items` |
| `goal_minutes` | `goalMinutes` (the profile goal) |
| `total_minutes` | `totalMinutes` |
| `items[].id`, `kind`, `minutes`, `route` | same names |
| `items[].ref.topic_id`, `concept_ids`, `mock_id`, `cards`, `mode` | `ref.topicId`, `conceptIds`, `mockId`, `cards`, `mode` |
| `done_ids` | the `doneIds` set for `firstOpenItem` and `planDone` |

`ref` keys that do not apply are left out, as in app-core.

### Item ids, kinds and routes

Same rules as `buildLocalPlan`:

| Kind | `id` | `ref` | `route` |
|---|---|---|---|
| `review` | `review` | `cards` | `MEM-02` when `comeback_active`, else `MEM-03` |
| `learn` | `learn:<topic_id>` | `topic_id`, `mode: deep_dive` | `LES-01` |
| `revise` | `revise:<topic_id>` | `topic_id`, `mode: quick_revision` | `LRN-07` |
| `drill` | `drill` | `concept_ids` | `PRC-03` |
| `mock` | `mock:<mock_id>` | `mock_id` | `MOCK-02` |
| `daily_challenge` | `daily_challenge` | `{}` | `PRC-11` |

Alternative ids are `<kind>:<key>`: `learn:<topic_id>`, `revise:<topic_id>`, `drill:<concept_id>`, `mock:<mock_id>`. After a swap the new item takes the item id from this table (a swapped drill is still `drill`).

How the app opens each item:

- `learn`: LES-01 with `topic_id`, Deep Dive.
- `revise`: LRN-07 with `topic_id`.
- `review`: MEM-03, or MEM-02 for a comeback plan.
- `drill`: PRC-03 with `POST /v1/practice/sessions` `{ "concepts": ref.concept_ids, "count": questions, "source": "plan" }`. The drill counts toward the free practice cap, which PRC-03 shows.
- `mock`: MOCK-02 with `mock_id`.
- `daily_challenge`: PRC-11.

## Generation rules

The server collects one candidate per slot and then fits them exactly like `buildLocalPlan`:

1. Review: added when `cards > 0`. `minutes = max(1, ceil(cards × seconds_per_card / 60))`.
2. Topic: added when `used < minutes` or the list is still empty. It may go over the time.
3. Drill: added when `used + drill minutes <= minutes`.
4. Mock: added when `used + mock minutes <= minutes`.
5. Daily challenge: always added when there is one today, 1 minute.

`used` is the running total. `minutes` is the plan's time (`minutes` field).

**Exam soon bias (default, owner can change).** When `exam.days_left <= 60`, the drill is fitted before the topic: the drill is added when `review minutes + drill minutes <= minutes`, then the topic when `used < minutes` or the list is empty. The item order on screen does not change. `buildLocalPlan` has no exam date, so offline plans do not apply this bias (open item for app-core).

### Rule 1: reviews due

Reuses the rules of app-core `buildDailyQueue` (memory-labs §5.1) over `learn.srs_cards` and `learn.srs_reviews`:

- Due: not suspended, not buried past today (`buried_until`), `state <> 0`, `due_at` before the end of the local day.
- New: `state = 0` cards, up to `memory.new_cards_per_day` minus new cards first rated today (`state_before = 0`). No new cards while a comeback plan is active.
- Cap: at most `memory.daily_review_cap` minus reviews rated today. Same cap as `services/card_index.queue_for_concepts`.
- `cards` = the capped count.
- Comeback: active when the latest applied `comeback_plan_started` event in `learn.sync_events` covers today. Its window starts at `payload.start_day` (else the event's local day) and lasts `payload.plan_days` days. When `plan_days` is missing, the server uses app-core `buildComebackPlan`: the first length in `memory.comeback.plan_lengths` where `ceil(cards / length) <= daily_chunk`, else the longest; `daily_chunk = max(memory.session_size, floor(goal × 60 / seconds_per_card))`. While active, `cards = min(capped count, ceil(payload.cards / plan_days))` and the route is MEM-02.
- `seconds_per_card`: app-core `secondsPerCard`: the median `duration_ms` of the student's timed reviews when there are at least 50, else `memory.default_seconds_per_card` (10).
- Sibling burying and bundle availability are device-only facts; the server does not apply them. The server count can be a little higher than the device count.

### Rule 2: one new or revise topic

The exam path: topics that have a concept in `content.exam_concepts` for the primary exam and a published lesson (`content.content_items`, `kind = 'lesson'`, `status = 'published'`), ordered by `content.subjects.sort`, `content.chapters.sort`, `content.topics.sort`, then id.

1. Skip learned topics (`learn.topic_status.status = 'learned'`).
2. For students whose `app.user_exams.self_level` is `basics` or `revising`, skip topics whose concepts in this exam are all depth 1 (`content.exam_concepts.depth = 1`). Learn flow §8.
3. The first topic left is the candidate:
   - `learn` (Deep Dive) when the topic has a published Deep Dive and the student can open it: Pro, or the lesson is free (`content.content_items.is_free`, the first chapters of each subject), or its chapter is in `free.rotating_chapters`.
   - Else `revise` (Quick Revision, always free) when the topic has a published Quick Revision. This is learn flow §6.1: a Pro-gated Deep Dive for a free student opens on Quick Revision.
   - Else the next topic.
4. When every topic is learned: `revise` the learned topic with a published Quick Revision that was learned longest ago (`learn.topic_status.updated_at`, oldest first). Default; owner can change.

Minutes: from the topic's bundle card count (`content.bundles.card_count` for that mode, in the student's locale, else any locale), `max(1, round(card_count × 20 / 60))`. This is the web rule (`apps/web/src/lib/content.ts` `minutesFor`). No bundle row: 5 minutes (the mobile fallback).

Alternatives: the next candidates from the same list, skipping topics already in the plan.

### Rule 3: drill on weak concepts

- Weak concepts: `services/practice_views.weak_spots()` for the primary exam, in its rank order (PRC-02). Its rules:
  - `low_accuracy`: at least `practice.weak_min_attempts` answers and accuracy below `practice.weak_accuracy_below`.
  - `overconfident`: at least `practice.weak_sure_wrong_min` wrong answers marked "sure".
  - `fading`: a question card (`q:`) of the concept falls due within `FADING_DAYS = 3` days.
  - `missed_in_mock`: in the "fix next" list of the last `practice.weak_recent_mocks` mock reports.
  - These four flags are owner flags with no default, so today only `fading` is on. A rule whose flag is not set is skipped (practice §9.2).
- Only concepts with at least one practice question (`question_bank.pool` with the practice uses) count.
- The drill is the top weak concept: `ref.concept_ids = [concept]`, `name` = its concept name.
- Size: 5 questions (default, owner can change). `minutes = ceil(questions × 60 / 60)` at 60 seconds per question (default, owner can change).
- Free students: the drill has at most the questions left in `free.practice_questions_per_day` (`usage.practice_quota`). With none left, there is no drill item. It is never shown as a gate.
- No weak concept: no drill.
- Alternatives: the next weak concepts, one drill each.

### Rule 4: mock

- Candidates: MOCK-01's catalogue for the primary exam (`services/mock_paper.catalogue`), with the access rule of `services/mocks._ref_access` (app-core `mockAccess`).
- Kept: kinds `full`, `sectional`, `chapter`, `pyq_paper` that the student may start now (`access.allowed`, and inside the mock's window when it has one), that the student has not submitted before (`learn.mock_attempts`), and whose duration fits (`used + duration_min <= minutes`). Live mocks are not planned; they have their own room and reminders.
- The mock is the shortest candidate, then by id. `minutes` = the mock duration.
- Free students: a full mock that is not a free sample is not allowed by `mockAccess`, so it never appears. A sectional or chapter mock appears only while `free.sectional_mocks_per_week` has room.
- With the default goals (5 to 30 minutes), most mocks do not fit, so a mock item is rare.
- Alternatives: the next candidates that also fit.

### Rule 5: daily challenge

- `services/daily_challenge.card()` for the primary exam. An item when the state is not `unavailable`.
- The challenge day is the IST day (practice flow). For a student outside IST the challenge can belong to a different date than `day` near midnight. This is the existing rule.
- No alternatives.

### Free and Pro

- No item and no alternative is Pro-only for a free student. The generator replaces it (Deep Dive to Quick Revision, a locked mock is skipped) or leaves the slot empty. It never adds a gate.
- Entitlement is read at build time from `services/state.entitlement_state` (through `usage.load_learner`).

### Empty content

The server never invents items. When nothing can be planned (no due cards, no published lesson in the exam path, no weak concept, no mock, no daily challenge, or no exam), `items` is `[]` with `200`. The app then shows its onboarding-based local plan from the seed pack with the footer "Plan made on this device" (HOME-02 empty state). So the screen is never empty.

## Done tracking

The server works out `done_ids` from data it already has for the local day. No new client event and no sync contract change.

| Kind | Done when (inside today's local bounds) |
|---|---|
| `review` | Reviews rated today since the item was built (`learn.srs_reviews`) reach `ref.cards`, or no card is left in today's queue. |
| `learn`, `revise` | An applied `lesson_completed` (any mode except `quick_check`) or `activity_completed` event for `ref.topic_id` in `learn.sync_events`. |
| `drill` | A practice session of kind `drill` or `weak_spots` ended today (`learn.practice_sessions.ended_at`) with at least one answer. Online and synced sessions both count. |
| `mock` | An attempt of `ref.mock_id` was submitted today (`learn.mock_attempts.status` in `submitted`, `auto_submitted`). |
| `daily_challenge` | `daily_challenge.card()` is `played`. |

- Done ids only grow. The server stores them in `learn.daily_plans.done_items`, and a done item stays done for the day. The `done_ids` that `GET` returns are always a superset of the stored `done_items`; they never shrink.
- `GET` writes only three things: the first build of the day, a stale rebuild, and new done ids added to `done_items`. A `GET` that finds nothing new writes nothing.
- Work done offline counts when its events sync. The next `GET` shows it.
- A done item is never removed by a rebuild, a time change or a swap.

## `POST /v1/plan/today/changes`

HOME-03 [Update plan]. Body is one change:

```json
{ "kind": "time", "minutes": 20, "day": "2026-11-01" }
```

```json
{ "kind": "swap", "item_id": "learn:phy.kin.2", "alternative_id": "learn:phy.kin.3", "day": "2026-11-01" }
```

`day` is optional: the `day` of the plan the change was made on. When it is present and is not the server's local day for the student, the answer is 409 `plan_day_mismatch` and nothing changes (the body carries the server's `day`). The app sends it on every change, so a change made offline before midnight and sent after it is dropped, not applied to the new day's plan. Without `day`, the change applies to today's plan.

The answer is the whole updated plan, the same shape as `GET`.

`Idempotency-Key` is optional. With a key, a retry gets the first answer back (`routes/_idempotent.idempotent`, 24 hours). Without a key, the change is still idempotent: the same time again gives the same plan, and a swap that is already applied returns the plan unchanged.

When HOME-03 changes both the time and some items, the app sends the time change first, then each swap.

### Time change

- `minutes` must be one of `plan.time_options`, else 422 `invalid_minutes`.
- The plan is rebuilt for `minutes` with the "Rebuild" rule. Done items and swapped items stay.
- `app.profiles.daily_goal_minutes` does not change ("Your daily goal stays the same."). `goal_minutes` in the answer is still the profile goal.
- The chosen time is kept for the rest of the day.

### Swap

- `item_id` must be an item of today's plan, else 404 `unknown_item`. Exception: when the item with the alternative's id is already in its place, the server returns the plan unchanged (a retried swap).
- A done item cannot be swapped: 409 `item_done`.
- `alternative_id` must be one of the item's current alternatives, else 422 `unknown_alternative`.
- The alternative takes the item's place in the same slot, with the item id from the table above. It is marked as swapped, so a later rebuild keeps it while the generator still offers it (see "Rebuild").
- `total_minutes` changes with the new item. The other items do not move and are not re-fitted.

### Error bodies

One example for each plan error code. `trace_id` is a 32-character hex id when tracing is on.

`401 unauthorized` (no token, both endpoints):

```json
{ "type": "unauthorized", "title": "Sign-in token required", "status": 401, "code": "unauthorized", "trace_id": null }
```

`403 plan_not_for_age` (a little learner, both endpoints):

```json
{ "type": "plan_not_for_age", "title": "Today's plan is not shown to little learners", "status": 403, "code": "plan_not_for_age", "trace_id": null }
```

`422 invalid_minutes` (time change, `minutes` not in `time_options`):

```json
{ "type": "invalid_minutes", "title": "Pick one of the time options", "status": 422, "code": "invalid_minutes", "trace_id": null, "time_options": [5, 10, 20, 30] }
```

`404 unknown_item` (swap, `item_id` not in today's plan):

```json
{ "type": "unknown_item", "title": "This item is not in today's plan", "status": 404, "code": "unknown_item", "trace_id": null }
```

`422 unknown_alternative` (swap, `alternative_id` not offered for the item):

```json
{ "type": "unknown_alternative", "title": "This swap is not offered for the item", "status": 422, "code": "unknown_alternative", "trace_id": null }
```

`409 item_done` (swap of a done item):

```json
{ "type": "item_done", "title": "This item is already done", "status": 409, "code": "item_done", "trace_id": null }
```

`409 plan_day_mismatch` (a change whose `day` is not today; nothing changed):

```json
{ "type": "plan_day_mismatch", "title": "This change is for another day", "status": 409, "code": "plan_day_mismatch", "trace_id": null, "day": "2026-11-01" }
```

A body that does not match either change shape gets the usual `422 validation_error` with `errors` (location and type only).

### Offline changes

Offline, HOME-03 changes the local plan only. When the app is back online on the same local day, it sends each change it made to this endpoint with the `Idempotency-Key` it made offline and the `day` of the plan it changed. It drops changes for a past day, and a 409 `plan_day_mismatch` answer means the same. A plan change is not progress (no XP, no streak), so it does not go through `POST /v1/sync/events`. This replaces "changes as events" in learn flow §9 and gap G5.

## When a stored plan is stale

On each `GET`, the server compares the stored plan's basis with now:

| Change since the build | Action |
|---|---|
| Primary exam changed (HOME-04) | Rebuild |
| Pro started or ended (`entitlement_state`) | Rebuild |
| Daily goal changed and the student did not set a time today | Rebuild for the new goal |
| Basis missing (a row copied by an account merge) | Rebuild |
| The stored row is not a plan this server writes (wrong shape, unknown kind, an id that does not match its kind and ref, done ids that are not text, a time outside 1 to 600) | Build today's plan again from nothing (done ids are derived again). Never a 500. |
| New due cards, new weak spots, new content during the day | No rebuild. The plan stays stable for the day. |

**Rebuild.** Keep every done item and every swapped item in its slot. A swapped item that is not done and that the generator no longer offers (for example Pro-only after a Pro lapse, or a topic learned another way) is not kept. Fill the other slots with fresh candidates and fit them with the generation rules. Kept items go in first, and their minutes count toward `used` before any other item is fitted. For example, a done 20-minute mock kept with 5 minutes of time leaves no room for a topic. `generated_at` changes.

A new local day (midnight, or a profile time zone change) is a new row and a new plan. Old rows stay.

## Storage

- `learn.daily_plans.items`: the ordered items (without `alternatives`), each with internal fields: `swapped` and, for review, the reviews rated before the build.
- `learn.daily_plans.done_items`: the done ids (a JSON array of strings).
- New nullable column `learn.daily_plans.basis jsonb` (one new migration): `{ "exam": "…", "minutes": 20 | null, "goal": 10, "is_pro": false }`. `minutes` is the time the student set today; `null` means the daily goal.
- Alternatives are computed on each request and never stored.
- Writes run in `system_tx` with an explicit `user_id` filter, because the build also reads content and calls `daily_challenge.card()`, which can insert the day's challenge (as `practice_views.hub` does). RLS is owner read, server write (migration `20261101120001`, like `learn.activity_days`): a student's own token can read only their rows and cannot insert, update or delete any row, so the server can trust what it stored.
- First build: `insert … on conflict (user_id, day) do nothing`, then read the row. Two devices that call at the same time get the same plan. Changes lock the row (`select … for update`), so the last change wins.
- Account merge (`services/accounts.py`) copies `items`, `done_items` and `generated_at` for days the target does not have. It does not copy `basis`, so the next `GET` rebuilds the copied plan for the target account and keeps its done items.

## Flags

| Flag | Default | Use |
|---|---|---|
| `plan.time_options` | `[5, 10, 20, 30]` (already set, proposed) | HOME-03 choices; `minutes` must be one of them |
| `plan.swap_alternatives_max` | `3` (new default, proposed; today an owner flag with no default) | Alternatives per item |

Also read (not changed): `memory.daily_review_cap`, `memory.new_cards_per_day`, `memory.default_seconds_per_card`, `memory.session_size`, `memory.comeback.plan_lengths`, `free.practice_questions_per_day`, `free.sectional_mocks_per_week`, `free.rotating_chapters`, `free.pyq_papers_free`, `practice.weak_*`, `live.enabled`.

## Defaults where the docs are silent

The owner can change each of these.

| Default | Value |
|---|---|
| Exam soon window (drill fitted before the topic) | 60 days |
| Drill size | 5 questions |
| Drill time per question | 60 seconds |
| Topic when all topics are learned | Revise the one learned longest ago |
| Lesson minutes | `round(card_count × 20 / 60)`, at least 1 (web rule); 5 with no bundle |
| Mock choice | Shortest allowed mock that fits and was never submitted |
| Swap alternatives | Same slot only (topic for topic, drill for drill, mock for mock); none for review and daily challenge |
| Little learners | 403 `plan_not_for_age` |
| "Revising" students | Same modes as everyone; `self_level` only skips all-depth-1 topics (the docs say no more) |

## Analytics (clients only)

The server sends no analytics for the plan. The apps send these catalogue events (`packages/analytics/catalogue.json`), names unchanged:

| Event | When | Props |
|---|---|---|
| `plan_viewed` | HOME-02 opens (or the inline plan on web ≥ 600 px renders) | none |
| `plan_item_started` | [Start] on an item | `item_kind` (the item `kind`), `position` (1-based row number) |
| `plan_changed` | Each change sent from HOME-03 (online or replayed) | `change_kind` (`time` or `swap`), `minutes` (the plan's `minutes` after the change) |

## Edge cases

- **Guest, day 2:** same plan; guests are never asked to sign in here.
- **Rest day:** same plan, `rest_day: true`. Studying cancels the rest day (me+money §3.5, done by sync).
- **Comeback plan active:** the review item has today's chunk and opens MEM-02; no new cards.
- **No content:** `items: []`; the app shows the local seed plan.
- **Pro lapse during the day:** the next `GET` rebuilds. Done items stay. A not-done Deep Dive outside the free chapters becomes Quick Revision of the same topic; a Pro-only mock is dropped. No gate.
- **Clock skew:** the server's clock and the profile zone set `day`. The app caches the plan under `day` and still shows it when its own clock shows another date.
- **Two devices:** one row per day; both see the same plan; changes from one device show on the other's next `GET`.
- **Exam switched mid-day:** rebuild for the new exam; done items stay.
- **Exam date passed:** `days_left` is `null`, so no countdown.
- **Mock in progress:** not a special case; the mock rule skips mocks that do not fit.

## Test list (`apps/api/tests/test_plan*.py`)

1. Fitting parity: the pure fitting function gives the same kinds, ids, minutes, routes and total as app-core's `local plan` test case (`packages/app-core/test/home.test.ts`).
2. Reviews: capped by `memory.daily_review_cap` minus today's reviews; new cards limited by `memory.new_cards_per_day`; suspended and buried cards left out; seconds per card from the median after 50 timed reviews.
3. Comeback: an active `comeback_plan_started` gives MEM-02, today's chunk and no new cards; an ended window gives MEM-03.
4. Topic: first unlearned topic in path order; learned topics skipped; `basics` and `revising` skip all-depth-1 topics, `starting` does not; all learned gives `revise` of the oldest learned.
5. Free and Pro: a locked Deep Dive gives `revise` for free and `learn` for Pro; a free chapter and a rotating chapter give `learn`; no full mock for free; a sectional mock only within the weekly quota; drill size capped by the practice quota; no drill when the quota is used up.
6. Drill: from `weak_spots` (fading); concepts without questions skipped; exam within 60 days fits the drill before the topic.
7. Mock: shortest allowed fitting mock; a submitted mock skipped; no mock when none fits.
8. Daily challenge: present when one exists, absent when unavailable, done when played.
9. Exam countdown: `days_left` from the target date; `null` with no date or a past date; `exam: null` with no exam.
10. Auth: a guest token works; `u10` gets 403 `plan_not_for_age`; no token gets 401.
11. Time zone: a student whose local date differs from the UTC date gets the local day; a lesson finished before local midnight does not mark the next day's item.
12. Idempotent `GET`: a second call returns the same items and `generated_at`; two concurrent first calls make one row.
13. Done tracking for each kind; done ids stay after the source changes; stored in `done_items`.
14. Time change: rebuilds to the minutes; `daily_goal_minutes` unchanged; 422 `invalid_minutes`; the same change twice gives the same plan; `Idempotency-Key` replay.
15. Swap: the alternative takes the slot; kept after a later time change; 422 `unknown_alternative`; 404 `unknown_item`; 409 `item_done`; a repeated swap is a no-op.
16. Stale rules: exam switch, goal change without a set time, Pro lapse (Pro-only item replaced, done item kept), missing basis.
17. `rest_day` flag.
18. Empty content gives `items: []` with 200.
19. RLS: with `user_tx`, a student reads only their own `learn.daily_plans` rows, and every client insert, update and delete is refused with "permission denied", even on their own row.
20. Merge: the existing copy in `services/accounts.py` still runs; the target's row wins on conflict; a copied row rebuilds on the next `GET` and keeps its done items.
21. Fitting: kept items count first (a kept 20-minute mock with 5 minutes of time; a kept 7-minute topic with the exam soon and 10 minutes).
22. `swapped` is true for a swapped item, also after a time change and on the next `GET`.
23. `day` on a change: today applies, another day gives 409 `plan_day_mismatch` and changes nothing, no `day` applies.
24. A damaged stored row is built again, not a 500.

## Changelog

- v1.1 (1 Nov 2026): `swapped` on each item; optional `day` on both change bodies with 409 `plan_day_mismatch`; kept items count toward the time before fitting; `learn.daily_plans` is owner read, server write (migration `20261101120001`); a damaged stored row is built again instead of a 500. Additive for clients.
- v1.0 (1 Nov 2026): first version. `GET /v1/plan/today`, `POST /v1/plan/today/changes`, done ids derived from server data, `learn.daily_plans.basis`, `plan.swap_alternatives_max` default 3.
