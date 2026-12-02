"""Server search (HOME-05): published concepts, topics and PYQs by full text (TRD §9.5)."""

from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Query

from smriti_api.core.deps import CurrentUser, Services
from smriti_api.schemas import search as x
from smriti_api.services import search as search_service

router = APIRouter(prefix="/v1", tags=["search"])

Exam = Annotated[str | None, Query(max_length=200, description="Exam profile; default: primary")]


@router.get(
    "/search",
    response_model=x.SearchOut,
    summary="Full-text search over published concepts, topics and PYQs",
)
async def search(
    services: Services,
    auth: CurrentUser,
    q: Annotated[str, Query(min_length=2, max_length=200)],
    locale: Annotated[Literal["en", "hi"] | None, Query()] = None,
    exam: Exam = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> x.SearchOut:
    return await search_service.search(
        services.db, auth, q=q, locale=locale, exam=exam, limit=limit
    )
