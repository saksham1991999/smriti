"""Today's plan (HOME-02, HOME-03): the wire shapes of ``docs/contracts/plan.md``. Each item maps
1:1 to app-core ``PlanItem`` (``packages/app-core/src/home/plan.ts``) in snake_case."""

from __future__ import annotations

from datetime import date, datetime
from typing import Annotated, Literal, TypedDict

from pydantic import BaseModel, Field

I18nText = dict[str, str]
PlanItemKind = Literal["review", "learn", "revise", "drill", "mock", "daily_challenge"]
PlanRoute = Literal["MEM-02", "MEM-03", "LES-01", "LRN-07", "PRC-03", "MOCK-02", "PRC-11"]


class PlanItemRef(TypedDict, total=False):
    """app-core ``PlanItem.ref``. Keys that do not apply to the kind are left out (a TypedDict,
    so the OpenAPI schema stays typed and absent keys stay absent)."""

    topic_id: str
    concept_ids: list[str]
    mock_id: str
    cards: int
    mode: Literal["deep_dive", "quick_revision"]


class PlanEntry(BaseModel):
    kind: PlanItemKind
    minutes: int
    ref: PlanItemRef
    route: PlanRoute
    subject_id: str | None
    subject_name: I18nText | None
    name: I18nText | None = Field(
        description="The topic, concept or mock named in the title; the app picks the copy key"
    )
    questions: int | None = Field(description="Drill only: questions to start")
    needs_internet: bool


class PlanAlternative(PlanEntry):
    alternative_id: str = Field(description="Send as `alternative_id` in a swap change")


class PlanItem(PlanEntry):
    id: str
    alternatives: list[PlanAlternative]
    swapped: bool = Field(
        default=False,
        description="The student swapped this item in today; a rebuild keeps it while offered",
    )


class PlanExam(BaseModel):
    exam_profile_id: str
    exam_name: I18nText
    days_left: int | None = Field(description="null: no target date, or the date has passed")


class TodayPlan(BaseModel):
    day: date
    source: Literal["server"] = "server"
    goal_minutes: int = Field(description="The profile daily goal; the plan never changes it")
    minutes: int = Field(description="The time the plan is fitted to (HOME-03 'Time I have today')")
    total_minutes: int
    generated_at: datetime
    exam: PlanExam | None
    items: list[PlanItem]
    done_ids: list[str]
    time_options: list[int]
    rest_day: bool
    comeback_active: bool


_DAY_HELP = "The plan day this change was made for; another day answers 409 plan_day_mismatch"


class PlanTimeChange(BaseModel):
    kind: Literal["time"]
    minutes: Annotated[int, Field(ge=1, le=600)]
    day: date | None = Field(default=None, description=_DAY_HELP)


class PlanSwapChange(BaseModel):
    kind: Literal["swap"]
    item_id: Annotated[str, Field(min_length=1, max_length=200)]
    alternative_id: Annotated[str, Field(min_length=1, max_length=200)]
    day: date | None = Field(default=None, description=_DAY_HELP)


# Like ``practice.AnswerIn``: each member's ``kind`` is a literal, so the union resolves on it,
# without an OpenAPI ``discriminator`` (openapi-typescript rewrites those in place).
PlanChange = PlanTimeChange | PlanSwapChange
