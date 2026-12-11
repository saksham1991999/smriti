"""Response models for ``/v1/search`` (HOME-05)."""

from __future__ import annotations

from pydantic import BaseModel


class SearchHit(BaseModel):
    """One result. ``ref_kind`` is ``concept``, ``topic`` (the tutor's retrieval kinds) or
    ``pyq``; a ``pyq`` hit carries the paper fields the PRC-08 browser needs to open it."""

    ref_kind: str
    ref_id: str
    title: str
    body: str
    score: float
    paper_id: str | None = None
    number: int | None = None
    year: int | None = None
    session_label: str | None = None


class SearchOut(BaseModel):
    query: str
    hits: list[SearchHit]
