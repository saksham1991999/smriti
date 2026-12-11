"""Reads the published question bank (``content.questions`` and friends) for practice, mocks, the
daily challenge and the tutor. Bodies come from ``content.question_bodies`` (service only) and are
cut down to what a caller may see: no key or solution before the answer is in.

Nothing here writes study content: questions are selected from what ``tools/content-publish``
published, never generated.
"""

from __future__ import annotations

import hashlib
import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Literal

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from smriti_api.schemas.practice import QuestionMath, QuestionMedia

Difficulty = Literal["easy", "medium", "hard"]
LEVELS: tuple[Difficulty, ...] = ("easy", "medium", "hard")
LOCALES = ("en", "hi")
# Fields a student sees only after answering (content-format §8).
_HIDDEN = frozenset({"answer", "solution", "hints", "common_traps"})


@dataclass(frozen=True)
class BankQuestion:
    id: str
    type: str
    difficulty: str | None
    ideal_time_s: int | None
    source: str
    bundle_ref: str | None
    uses: tuple[str, ...]
    concepts: tuple[str, ...]
    topic_id: str
    chapter_id: str
    subject_id: str
    weights: Mapping[str, float] = field(default_factory=dict)


_POOL_SQL = """
select q.id, q.type, q.difficulty_label, q.ideal_time_s, q.source, q.bundle_ref, b.uses,
       array_agg(distinct qc.concept_id order by qc.concept_id) as concepts,
       jsonb_object_agg(qc.concept_id, qc.weight) as weights,
       min(t.id) as topic_id, min(ch.id) as chapter_id, min(ch.subject_id) as subject_id
  from content.questions q
  join content.question_bodies b on b.question_id = q.id
  join content.question_concepts qc on qc.question_id = q.id
  join content.concepts c on c.id = qc.concept_id
  join content.subtopics st on st.id = c.subtopic_id
  join content.topics t on t.id = st.topic_id
  join content.chapters ch on ch.id = t.chapter_id
 where q.status = 'published'
   and q.type <> 'paragraph'
   -- paragraph children are answered under their passage, never on their own
   and not exists (
     select 1 from content.question_bodies p
      where p.body ->> 'type' = 'paragraph'
        and p.body -> 'children' @> jsonb_build_array(jsonb_build_object('id', q.id)))
   and (cast(:exam as text) is null or exists (
     select 1 from content.exam_concepts ec
      where ec.exam_profile_id = :exam and ec.concept_id = qc.concept_id))
   and (cast(:uses as text[]) is null or b.uses && cast(:uses as text[]))
   and (cast(:exclude_uses as text[]) is null or not (b.uses && cast(:exclude_uses as text[])))
   and (cast(:concepts as text[]) is null or qc.concept_id = any(cast(:concepts as text[])))
   and (cast(:topic as text) is null or t.id = :topic)
   and (cast(:chapter as text) is null or ch.id = :chapter)
   and (cast(:subject as text) is null or ch.subject_id = :subject)
   and (cast(:ids as text[]) is null or q.id = any(cast(:ids as text[])))
   and (cast(:types as text[]) is null or q.type = any(cast(:types as text[])))
   and (cast(:source as text) is null or q.source = :source)
 group by q.id, q.type, q.difficulty_label, q.ideal_time_s, q.source, q.bundle_ref, b.uses
 order by q.id
"""


async def pool(
    session: AsyncSession,
    *,
    exam: str | None = None,
    uses: Sequence[str] | None = None,
    exclude_uses: Sequence[str] | None = None,
    concepts: Sequence[str] | None = None,
    topic: str | None = None,
    chapter: str | None = None,
    subject: str | None = None,
    ids: Sequence[str] | None = None,
    types: Sequence[str] | None = None,
    source: str | None = None,
) -> list[BankQuestion]:
    rows = (
        await session.execute(
            text(_POOL_SQL),
            {
                "exam": exam,
                "uses": list(uses) if uses is not None else None,
                "exclude_uses": list(exclude_uses) if exclude_uses is not None else None,
                "concepts": list(concepts) if concepts is not None else None,
                "topic": topic,
                "chapter": chapter,
                "subject": subject,
                "ids": list(ids) if ids is not None else None,
                "types": list(types) if types is not None else None,
                "source": source,
            },
        )
    ).all()
    return [
        BankQuestion(
            id=r.id,
            type=r.type,
            difficulty=r.difficulty_label,
            ideal_time_s=r.ideal_time_s,
            source=r.source,
            bundle_ref=r.bundle_ref,
            uses=tuple(r.uses or ()),
            concepts=tuple(r.concepts or ()),
            topic_id=r.topic_id,
            chapter_id=r.chapter_id,
            subject_id=r.subject_id,
            weights={k: float(v) for k, v in (r.weights or {}).items()},
        )
        for r in rows
    ]


async def bodies(session: AsyncSession, ids: Iterable[str]) -> dict[str, dict[str, Any]]:
    """Full source bodies (with keys). Service-role sessions only."""
    wanted = sorted(set(ids))
    if not wanted:
        return {}
    rows = (
        await session.execute(
            text(
                "select question_id, body from content.question_bodies where question_id = any(:ids)"
            ),
            {"ids": wanted},
        )
    ).all()
    return {r.question_id: dict(r.body) for r in rows}


async def find_body(session: AsyncSession, question_id: str) -> dict[str, Any] | None:
    """A question or a paragraph child (children have rows of their own), by id."""
    return (await bodies(session, [question_id])).get(question_id)


async def concepts_of(session: AsyncSession, ids: Iterable[str]) -> dict[str, list[str]]:
    wanted = sorted(set(ids))
    if not wanted:
        return {}
    rows = (
        await session.execute(
            text(
                "select question_id, array_agg(concept_id order by concept_id) as cs"
                " from content.question_concepts where question_id = any(:ids) group by question_id"
            ),
            {"ids": wanted},
        )
    ).all()
    return {r.question_id: list(r.cs) for r in rows}


def localize(value: Any, locale: str) -> Any:
    """Turn ``{en, hi}`` texts into one locale's text (falling back to English), recursively.
    Lists of accepted blank texts per locale become that locale's list, as in bundles."""
    if isinstance(value, dict):
        keys = set(value)
        if keys and keys <= set(LOCALES) and all(isinstance(v, str | list) for v in value.values()):
            return value.get(locale, value.get("en"))
        return {k: localize(v, locale) for k, v in value.items()}
    if isinstance(value, list):
        return [localize(v, locale) for v in value]
    return value


def public_body(body: Mapping[str, Any], locale: str | None = None) -> dict[str, Any]:
    """A question as a student may see it before answering: no key, hints or solution. With no
    locale both languages stay, for the per-question EN/HI toggle (R44)."""

    def strip(node: Any) -> Any:
        if isinstance(node, dict):
            return {k: strip(v) for k, v in node.items() if k not in _HIDDEN}
        if isinstance(node, list):
            return [strip(v) for v in node]
        return node

    out: dict[str, Any] = strip(dict(body))
    for f in ("use", "exam_styles"):
        out.pop(f, None)
    result: dict[str, Any] = localize(out, locale) if locale else out
    return result


def solution_view(body: Mapping[str, Any], locale: str | None = None) -> dict[str, Any]:
    """Key, hints and solution, shown after the answer is in (PRC-05, MOCK-22)."""
    out: dict[str, Any] = {
        "question_id": body.get("id"),
        "answer": body.get("answer"),
        "solution": body.get("solution"),
        "hints": body.get("hints"),
    }
    if body.get("type") == "paragraph":
        out["children"] = [solution_view(c, locale) for c in body.get("children") or []]
    return localize(out, locale) if locale else out


# content-schema's MEDIA_REF (packages/content-schema/src/check/walk.ts).
_MEDIA_REF = re.compile(
    r"^(img|anim|sim|m3d|pano|audio)\.[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)*$"
)
# The publisher's asset keys, assets/{sha256}.{ext} (tools/content-publish/src/media.ts).
_EXT = {
    "image/webp": "webp",
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/svg+xml": "svg",
    "image/avif": "avif",
    "audio/mpeg": "mp3",
    "audio/ogg": "ogg",
    "audio/aac": "aac",
    "application/json": "json",
    "model/gltf-binary": "glb",
}
# content.media_assets.kind and media ref prefixes back to the bundle's MediaKind.
_ASSET_KIND = {
    "svg": "image",
    "audio": "audio_tts",
    "lottie": "animation_lottie",
    "rive": "animation_rive",
}
_REF_KIND = {
    "img": "image",
    "anim": "animation_lottie",
    "sim": "sim",
    "m3d": "model3d",
    "pano": "pano360",
    "audio": "audio_tts",
}


def media_refs(node: Any, key: str | None = None) -> set[str]:
    """Every media request id in a body (``media`` on a question or a paragraph child)."""
    if isinstance(node, str):
        return {node} if key != "id" and _MEDIA_REF.match(node) else set()
    if isinstance(node, dict):
        return set().union(*(media_refs(v, k) for k, v in node.items()))
    if isinstance(node, list):
        return set().union(*(media_refs(v, key) for v in node))
    return set()


async def resolve_media(
    session: AsyncSession, bodies: Iterable[Mapping[str, Any]]
) -> dict[str, QuestionMedia]:
    """The bodies' media refs, resolved the way a bundle's ``media`` map is: an approved, published
    asset is ``ready`` with its CDN-relative url; anything else is ``unavailable`` and the player
    shows its neutral tile. Assets come from ``content.media_assets`` (the publisher tags each with
    its request id)."""
    refs = sorted(set().union(*(media_refs(b) for b in bodies)))
    if not refs:
        return {}
    rows = (
        await session.execute(
            text(
                "select tags, sha256, kind, mime, bytes, width, height, alt from content.media_assets"
                " where status = 'approved' and visibility = 'public' and tags && cast(:refs as text[])"
            ),
            {"refs": refs},
        )
    ).all()
    found = {t: r for r in rows for t in r.tags}
    out: dict[str, QuestionMedia] = {}
    for ref in refs:
        r = found.get(ref)
        if r is None:
            out[ref] = QuestionMedia(
                ref=ref, kind=_REF_KIND[ref.split(".", 1)[0]], status="unavailable"
            )
            continue
        out[ref] = QuestionMedia(
            ref=ref,
            kind=_ASSET_KIND.get(r.kind, r.kind),
            status="ready",
            url=f"assets/{r.sha256}.{_EXT.get(r.mime, 'bin')}",
            sha256=r.sha256,
            mime=r.mime,
            bytes=r.bytes,
            width=r.width,
            height=r.height,
            alt=dict(r.alt) if r.alt else None,
        )
    return out


def _strings(node: Any) -> Iterable[str]:
    if isinstance(node, str):
        yield node
    elif isinstance(node, Mapping):
        for v in node.values():
            yield from _strings(v)
    elif isinstance(node, list | tuple):
        for v in node:
            yield from _strings(v)


async def resolve_math(
    session: AsyncSession, ids: Iterable[str], shown: Any
) -> dict[str, QuestionMath]:
    """The questions' pre-rendered maths (``content.question_bodies.math``, written by the
    publisher) for what the caller is shown. An entry is kept only when its TeX occurs in a string
    of ``shown``, so the map never carries a solution's maths before the answer is in, and a
    one-language view gets that language's maths only."""
    wanted = sorted(set(ids))
    if not wanted:
        return {}
    rows = (
        await session.execute(
            text("select math from content.question_bodies where question_id = any(:ids)"),
            {"ids": wanted},
        )
    ).all()
    # NUL never occurs in TeX, so a match cannot span two strings.
    blob = "\0".join(_strings(shown))
    return {
        key: QuestionMath.model_validate(m)
        for r in rows
        for key, m in (r.math or {}).items()
        if m.get("tex") and m["tex"] in blob
    }


def level_for_mastery(mastery: float | None) -> Difficulty:
    """practice §5.3 rule 1: low → easy, middle → medium, high → hard; no mastery → medium."""
    if mastery is None:
        return "medium"
    if mastery < 0.4:
        return "easy"
    if mastery < 0.7:
        return "medium"
    return "hard"


def nearest_levels(level: str) -> list[str]:
    """The level first, then the nearest ones (practice §5.3 rule 5)."""
    i = LEVELS.index(level) if level in LEVELS else 1
    return sorted(LEVELS, key=lambda lvl: (abs(LEVELS.index(lvl) - i), LEVELS.index(lvl)))


def stable_rank(seed: str, item: str) -> str:
    """A deterministic shuffle key: the same seed gives the same order on every server."""
    return hashlib.sha256(f"{seed}|{item}".encode()).hexdigest()
