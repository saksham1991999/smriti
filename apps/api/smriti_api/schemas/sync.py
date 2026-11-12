"""Wire format of docs/contracts/sync.md. These models are the OpenAPI source of truth."""

from __future__ import annotations

import unicodedata
import uuid
from datetime import date, datetime
from typing import Annotated, Any, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator

from smriti_api.schemas.palaces import PalaceDeleted as PalaceDeleted
from smriti_api.schemas.palaces import PalaceDoc

MAX_EVENTS_PER_BATCH = 200

EVENT_TYPES = (
    "lesson_started",
    "lesson_card_viewed",
    "answer_submitted",
    "lesson_completed",
    "review_rated",
    "practice_session_completed",
    "daily_challenge_completed",
    "mock_section_submitted",
    "pet_care",
    "pet_named",
    "plant_seeded",
    "onboarding_answer",
    "settings_changed",
    "deck_card_upserted",
    "deck_card_deleted",
    "focus_session_completed",
    "quest_claimed",
    "freeze_equipped",
    "rescue_completed",
    "cards_queued",
    "comeback_plan_started",
    "activity_completed",
    "palace_saved",
    "palace_deleted",
    "topic_tested_out",
    "topic_test_out_undone",
    "chapter_reset",
    "placement_checked",
)

SETTINGS_KEYS = (
    "sound",
    "haptics",
    "reduced_motion",
    "theme",
    "mock_dark_mode",
    "content_locale",
    "tutor_locale",
    "analytics_opt_out",
    "start_mode",
    "name_display",
)

Confidence = Literal["sure", "fifty_fifty", "guess"]
Locale = Literal["en", "hi"]
Id = Annotated[str, Field(min_length=1, max_length=200)]
Ms = Annotated[int, Field(ge=0, le=24 * 3600 * 1000)]
Count = Annotated[int, Field(ge=0, le=10_000)]


class _Payload(BaseModel):
    model_config = ConfigDict(extra="ignore")


class LessonStarted(_Payload):
    topic_id: Id
    mode: Literal["deep_dive", "quick_revision", "onboarding", "quick_check"]
    bundle_version: Annotated[str, Field(min_length=1, max_length=128)]
    locale: Locale


class LessonCardViewed(_Payload):
    topic_id: Id
    card_id: Id
    index: Annotated[int, Field(ge=0, le=10_000)]
    ms_on_card: Ms


# A response is option ids, a number or a text key, never free text typed by the student.
ResponseKey = Annotated[str, Field(max_length=64, pattern=r"^[A-Za-z0-9_.:\-]*$")]


class AnswerSubmitted(_Payload):
    topic_id: Id | None = None
    card_id: Id | None = None
    question_id: Id | None = None
    # ``mock`` answers are recorded by the server when an attempt is submitted (v1.3).
    context: Literal[
        "lesson", "check", "fix", "practice", "review", "challenge", "chapter_test", "mock"
    ]
    response: list[ResponseKey] | ResponseKey | float | int | None = None
    correct: bool
    attempt: Literal[1, 2] = 1
    confidence: Confidence | None = None
    ms_to_answer: Ms
    # The submitted mock attempt the answer belongs to; required with ``context: mock``.
    attempt_id: uuid.UUID | None = None

    @model_validator(mode="after")
    def _needs_target(self) -> AnswerSubmitted:
        if not self.card_id and not self.question_id:
            raise ValueError("card_id or question_id is required")
        if self.context == "mock" and (self.attempt_id is None or not self.question_id):
            raise ValueError("a mock answer needs attempt_id and question_id")
        return self


class LessonCompleted(_Payload):
    topic_id: Id
    mode: Literal["deep_dive", "quick_revision", "onboarding", "quick_check"]
    cards_seen: Count
    correct: Count
    total: Count
    ms_total: Ms
    xp: int | None = None  # the client's prediction; the server recomputes


class FsrsStateIn(_Payload):
    due: datetime | None = None
    stability: float | None = None
    difficulty: float | None = None
    elapsed_days: float | None = None
    scheduled_days: float | None = None
    reps: int | None = None
    lapses: int | None = None
    state: int | None = None


CARD_REF_PATTERN = r"^(c|d|q|u):[A-Za-z0-9_.:\-]{1,200}$"
# (v1.5) A rating may also name a memory palace item, ``p:<item_id>`` (rated in a palace quiz or
# as a "Palace spot" review card). Other card_ref lists (``cards_queued``) stay on the v1 set.
REVIEW_CARD_REF_PATTERN = r"^(c|d|q|u|p):[A-Za-z0-9_.:\-]{1,200}$"


def normalize_card_ref(ref: str) -> str:
    """``u:`` is accepted as an alias of ``d:`` (sync contract v1.1); only ``d:`` is stored."""
    return "d:" + ref[2:] if ref.startswith("u:") else ref


class ReviewRated(_Payload):
    card_ref: Annotated[str, Field(pattern=REVIEW_CARD_REF_PATTERN)]
    rating: Literal[1, 2, 3, 4]
    confidence: Confidence | None = None
    ms_to_answer: Ms
    fsrs_state: FsrsStateIn | None = None  # ignored: the server replays the history

    @field_validator("card_ref")
    @classmethod
    def _alias(cls, v: str) -> str:
        if v.startswith("p:"):
            try:
                return f"p:{uuid.UUID(v[2:])}"
            except ValueError as exc:
                raise ValueError("a palace card is p:<item uuid>") from exc
        return normalize_card_ref(v)


class PracticeSessionCompleted(_Payload):
    session_id: uuid.UUID
    kind: Literal["drill", "pyq", "weak_spots"]
    answered: Count
    correct: Count
    ms_total: Ms


class DailyChallengeCompleted(_Payload):
    challenge_date: date
    score: Annotated[int, Field(ge=0, le=10_000)]
    ms_total: Ms


class MockSectionSubmitted(_Payload):
    attempt_id: uuid.UUID
    section_code: Annotated[str, Field(min_length=1, max_length=64)]


class PetCare(_Payload):
    action: Literal["pet", "feed", "play"]
    item_id: Id | None = None


def validate_display_text(value: str, *, min_len: int, max_len: int) -> str:
    """Letters (any script, with combining marks) and single spaces only; no digits or symbols."""
    cleaned = " ".join(value.split())
    if not min_len <= len(cleaned) <= max_len:
        raise ValueError(f"must be {min_len} to {max_len} characters")
    for ch in cleaned:
        cat = unicodedata.category(ch)
        if not (ch == " " or cat.startswith("L") or cat.startswith("M")):
            raise ValueError("only letters and spaces are allowed")
    return cleaned


class PetNamed(_Payload):
    species: Literal["cat", "dog"]
    name: str

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        return validate_display_text(v, min_len=1, max_len=12)


class PlantSeeded(_Payload):
    pass


class OnboardingAnswer(_Payload):
    step: Literal["goal", "class", "birth_year", "exam_date", "level", "daily_goal", "reminder"]
    value: Any = None


class SettingsChanged(_Payload):
    key: Literal[
        "sound",
        "haptics",
        "reduced_motion",
        "theme",
        "mock_dark_mode",
        "content_locale",
        "tutor_locale",
        "analytics_opt_out",
        "start_mode",
        "name_display",
    ]
    value: bool | str | int | None


CardText = Annotated[str, Field(max_length=4000)]


class DeckCardUpserted(_Payload):
    user_card_id: uuid.UUID
    deck_id: uuid.UUID
    front: CardText | dict[str, Any]
    back: CardText | dict[str, Any]


class DeckCardDeleted(_Payload):
    user_card_id: uuid.UUID


class FocusSessionCompleted(_Payload):
    minutes: Annotated[int, Field(ge=1, le=600)]
    rounds: Annotated[int, Field(ge=0, le=100)]


class QuestClaimed(_Payload):
    quest_id: Id


class FreezeEquipped(_Payload):
    slot: Annotated[int, Field(ge=0, le=10)] = 0


# The three v1.1 events are accepted in both shapes in use: the one in docs/contracts/sync.md
# and the one packages/app-core sends (src/sync/types.ts). Only ids and counts, never text.


class RescueCompleted(_Payload):
    """The 2-minute rescue (R23): waters the plant for the day, never a streak day."""

    cards: Count
    ms_total: Ms | None = None
    reached_qualify: bool | None = None


ConceptId = Annotated[str, Field(pattern=r"^[A-Za-z0-9_.:\-]{1,200}$")]
CardRef = Annotated[str, Field(pattern=CARD_REF_PATTERN)]


class CardsQueued(_Payload):
    """memory-labs §5.14 "add cards to reviews". ``card_refs`` are the cards the client queued
    (new ones start due now; started ones are pulled into the queue); ``concept_ids`` say why."""

    source: Literal["lesson", "practice", "comeback", "mock_report", "practice_summary", "solution"]
    concept_ids: Annotated[list[ConceptId], Field(max_length=200)] = Field(default_factory=list)
    card_refs: Annotated[list[CardRef], Field(max_length=500)] = Field(default_factory=list)

    @field_validator("card_refs")
    @classmethod
    def _aliases(cls, v: list[str]) -> list[str]:
        return [normalize_card_ref(r) for r in v]

    @model_validator(mode="after")
    def _not_empty(self) -> CardsQueued:
        if not self.concept_ids and not self.card_refs:
            raise ValueError("concept_ids or card_refs is required")
        return self


class ComebackPlanStarted(_Payload):
    """memory-labs §5.2: mirrors the comeback plan so a second device shows the same plan."""

    days_away: Annotated[int, Field(ge=0, le=3650)] | None = None
    cards: Count | None = None
    start_day: date | None = None
    plan_days: Annotated[int, Field(ge=1, le=60)] | None = None
    daily_chunk: Annotated[int, Field(ge=0, le=1000)] | None = None
    relearn_topics: Annotated[list[Id], Field(max_length=100)] = Field(default_factory=list)


class ActivityCompleted(_Payload):
    """(v1.4) A little learner finished a story, song or play activity (lesson-core
    ``ActivityCompletion``). Counted as a completed lesson; ids and counts only."""

    kind: Literal["story", "song", "play"]
    activity_id: Id
    topic_id: Id
    concept_ids: Annotated[list[Id], Field(max_length=50)] = Field(default_factory=list)
    bundle_version: Id
    locale: Locale
    stars: Annotated[int, Field(ge=0, le=100)]
    ms_total: Ms
    completed_at: AwareDatetime


class TopicTestedOut(_Payload):
    """(v1.6) LES-13 after a Test out (learn §6.4): the topics the check passed. Each is marked
    learned with ``learned_via = test_out`` unless it is already learned. ``check_id`` names the
    check so LES-13's "Undo this" can take back exactly its marks."""

    check_id: uuid.UUID
    kind: Literal["test_out"] = "test_out"
    chapter_id: Id
    topic_ids: Annotated[list[Id], Field(min_length=1, max_length=100)]


class UndoneTopic(_Payload):
    topic_id: Id
    # The row the check replaced (app-core ``TestOutMark.previous``); null when there was none.
    previous_status: Literal["not_started", "in_progress"] | None = None


class TopicTestOutUndone(_Payload):
    """(v1.6) LES-13 "Undo this": the marks of one ``topic_tested_out`` go back to what they were."""

    check_id: uuid.UUID
    topics: Annotated[list[UndoneTopic], Field(min_length=1, max_length=100)]


class PlacementChecked(_Payload):
    """(v1.7) LES-13 after Find my level (learn §6.5): the topics the check pre-marks learned
    (lesson-core ``PlacementResult.premarkTopics``, the first topic of each chapter answered right
    and tagged Sure). A redo replaces the subject's earlier placement marks that no lesson has
    confirmed since, so an empty list takes them all back."""

    check_id: uuid.UUID
    subject_id: Id
    topic_ids: Annotated[list[Id], Field(max_length=100)]


class ChapterReset(_Payload):
    """(v1.6) LRN-02 "Reset chapter progress" (X13): every topic of the chapter goes back to not
    started, whatever marked it learned. Review cards, XP and the streak stay."""

    chapter_id: Id


PalaceSaved = PalaceDoc
"""(v1.5) A memory palace, whole (``schemas.palaces.PalaceDoc``); the newest ``updated_at`` wins."""

PAYLOAD_MODELS: dict[str, type[BaseModel]] = {
    "lesson_started": LessonStarted,
    "lesson_card_viewed": LessonCardViewed,
    "answer_submitted": AnswerSubmitted,
    "lesson_completed": LessonCompleted,
    "review_rated": ReviewRated,
    "practice_session_completed": PracticeSessionCompleted,
    "daily_challenge_completed": DailyChallengeCompleted,
    "mock_section_submitted": MockSectionSubmitted,
    "pet_care": PetCare,
    "pet_named": PetNamed,
    "plant_seeded": PlantSeeded,
    "onboarding_answer": OnboardingAnswer,
    "settings_changed": SettingsChanged,
    "deck_card_upserted": DeckCardUpserted,
    "deck_card_deleted": DeckCardDeleted,
    "focus_session_completed": FocusSessionCompleted,
    "quest_claimed": QuestClaimed,
    "freeze_equipped": FreezeEquipped,
    "rescue_completed": RescueCompleted,
    "cards_queued": CardsQueued,
    "comeback_plan_started": ComebackPlanStarted,
    "activity_completed": ActivityCompleted,
    "palace_saved": PalaceSaved,
    "palace_deleted": PalaceDeleted,
    "topic_tested_out": TopicTestedOut,
    "topic_test_out_undone": TopicTestOutUndone,
    "chapter_reset": ChapterReset,
    "placement_checked": PlacementChecked,
}


class SyncEventIn(BaseModel):
    event_id: uuid.UUID
    type: Annotated[str, Field(min_length=1, max_length=64)]
    occurred_at: AwareDatetime
    tz: Annotated[
        str,
        Field(
            min_length=1,
            max_length=64,
            description="IANA zone of the device when the event happened; places it on the local day",
        ),
    ]
    payload: dict[str, Any] = Field(default_factory=dict)


class SyncEventsRequest(BaseModel):
    device_id: uuid.UUID
    events: Annotated[list[SyncEventIn], Field(max_length=MAX_EVENTS_PER_BATCH)]


class RejectedEvent(BaseModel):
    event_id: uuid.UUID
    code: str
    detail: str | None = None


class SyncEventsResponse(BaseModel):
    accepted: list[uuid.UUID]
    rejected: list[RejectedEvent]
    state_version: int


# ---------------------------------------------------------------------------------------------
# GET /v1/sync/state


class ProfileState(BaseModel):
    id: uuid.UUID
    display_name: str | None
    locale: str
    is_guest: bool
    age_band: str | None
    exam_profile_ids: list[str]
    daily_goal_minutes: int
    timezone: str
    primary_exam_profile_id: str | None
    settings: dict[str, Any]
    onboarding_completed: bool


class StreakState(BaseModel):
    current: int
    longest: int
    today_qualified: bool
    freezes_equipped: int
    freezes_available: int
    rest_day: date | None
    at_risk: bool
    # (v1.4) ENT-08's freeze and incident variants: the missed days since the last studied day
    # that a freeze covered, and those our outage covered (R28). Empty when nothing was missed.
    freeze_used_days: list[date] = Field(default_factory=list)
    incident_days_covered: list[date] = Field(default_factory=list)
    # When this month's grant arrives (R36): the first day of next month, local time; null when
    # the plan gets no monthly freeze.
    next_free_freeze_on: date | None = None


class PlantState(BaseModel):
    stage: Literal["seed", "sprout", "sapling", "flowering", "tree"]
    health: Literal["thriving", "droopy", "dry", "wilted", "dormant"]
    study_days: int
    next_stage_at: int | None
    revival_progress: int = 0
    revival_target: int | None = None
    # The same number under the name packages/app-core reads (PlantSection.revival_days).
    revival_days: int | None = None
    species: str = "tulsi"


class PetState(BaseModel):
    species: Literal["cat", "dog"]
    name: str
    mood: int
    energy: int
    state: str


class WalletState(BaseModel):
    xp_total: int
    xp_today: int
    gems: int


class SrsCardState(BaseModel):
    card_ref: str
    topic_id: str | None = None
    concept_ids: list[str] | None = None
    sibling_key: str | None = None
    due: datetime
    stability: float
    difficulty: float
    state: int
    reps: int
    lapses: int
    last_review: datetime | None


class SrsState(BaseModel):
    cards: list[SrsCardState]
    deleted: list[str]


class TopicProgressState(BaseModel):
    topic_id: str
    status: Literal["not_started", "in_progress", "learned"]
    percent: int
    # (v1.6) How the topic became learned, so a pull keeps a Test out mark as it is.
    learned_via: Literal["lesson", "test_out", "placement", "chapter_test"] | None = None


class EntitlementState(BaseModel):
    plan: Literal["free", "pro"]
    pro_until: datetime | None
    # The optional fields app-core's EntitlementSection knows (me-money §5.1 "Server truth").
    status: (
        Literal["active", "trialing", "grace", "on_hold", "cancelled", "expired", "pending"] | None
    ) = None
    grace_until: datetime | None = None
    cancel_at_period_end: bool = False
    is_intro: bool = False
    source: Literal["razorpay", "play", "app_store", "promo", "family"] | None = None
    # (sync v1.4) Who can manage the plan, so the app sends Manage plan to the right place:
    # "web" (Razorpay in this app), "play", "app_store", "parent" (PAY-17: a guardian pays and
    # only they manage it), "family" (a seat on someone else's family plan), "none" (free or promo).
    managed_in: Literal["web", "play", "app_store", "parent", "family", "none"] = "none"


class SyncStateResponse(BaseModel):
    """Sections that did not change since ``since`` are omitted."""

    state_version: int
    profile: ProfileState | None = None
    streak: StreakState | None = None
    plant: PlantState | None = None
    pet: PetState | None = None
    wallet: WalletState | None = None
    srs: SrsState | None = None
    topic_progress: list[TopicProgressState] | None = None
    entitlement: EntitlementState | None = None
