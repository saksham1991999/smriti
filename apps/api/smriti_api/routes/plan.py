"""``/v1/plan/today`` (HOME-02, HOME-03): today's plan and its changes. Contract:
``docs/contracts/plan.md``; the logic is in ``services/plan``."""

from __future__ import annotations

from fastapi import APIRouter, Response
from fastapi.responses import JSONResponse

from smriti_api.core.deps import CurrentUser, IdempotencyKey, Services
from smriti_api.routes._idempotent import idempotent
from smriti_api.schemas import plan as p
from smriti_api.services import plan as plan_service

router = APIRouter(prefix="/v1/plan", tags=["plan"])


@router.get(
    "/today",
    response_model=p.TodayPlan,
    summary="Today's plan: built on the first call of the local day, then stored",
)
async def get_today(response: Response, services: Services, auth: CurrentUser) -> p.TodayPlan:
    response.headers["Cache-Control"] = "no-store"
    return await plan_service.today(services.db, auth)


@router.post(
    "/today/changes",
    response_model=p.TodayPlan,
    summary="Change today's time or swap an item (HOME-03); answers the whole plan",
)
async def post_change(
    body: p.PlanChange, services: Services, auth: CurrentUser, key: IdempotencyKey
) -> JSONResponse:
    response = await idempotent(
        services,
        scope="plan_change",
        subject=auth.user_id,
        key=key,
        body=body,
        fn=lambda: plan_service.change(services.db, auth, body),
    )
    response.headers["Cache-Control"] = "no-store"
    return response
