"""Server search (HOME-05, TRD §9.5): published concepts, topics and PYQs by full text.

The concept and topic half is the tutor's own retrieval (services/tutor_retrieval.py), so the
web app's search agrees with the tutor's citations on what a word means, and the ``simple``
configuration matches Hindi and English alike. PYQs match ``content.questions.search``, the
stem tsvector the publisher writes. Formula search waits for a formula index; until then the
web app searches topics, concepts, labs (on device) and these server hits.
"""

from __future__ import annotations

from sqlalchemy import text

from smriti_api.core.auth import AuthContext
from smriti_api.core.db import Database
from smriti_api.schemas import search as s
from smriti_api.services import tutor_retrieval
from smriti_api.services.practice_views import _exam_id
from smriti_api.services.usage import Learner, load_learner

BODY_CHARS = 280


def _learner_exam(learner: Learner, exam: str | None) -> str | None:
    """The exam profile to scope PYQ hits to; no error when the learner has none."""
    return exam or learner.primary_exam or (learner.exams[0] if learner.exams else None)


async def search(
    db: Database,
    auth: AuthContext,
    *,
    q: str,
    locale: str | None,
    exam: str | None,
    limit: int,
) -> s.SearchOut:
    tsq = tutor_retrieval.or_query(q)
    async with db.system_tx() as session:
        learner = await load_learner(session, auth.user_id, auth.is_anonymous)
        hits: list[s.SearchHit] = []
        if tsq is not None:
            profile = _learner_exam(learner, exam)
            # PYQs are scoped by exam id (content.pyq_papers.exam_id), not by profile id.
            exam_id = await _exam_id(session, profile) if profile is not None else None
            passages = await tutor_retrieval.FullTextRetriever().search(
                session, q, exam=exam_id, locale=locale or learner.locale, limit=limit
            )
            hits = [
                s.SearchHit(
                    ref_kind=p.kind,
                    ref_id=p.id,
                    title=p.title,
                    body=p.body[:BODY_CHARS],
                    score=p.score,
                )
                for p in passages
            ]
            if exam_id is not None:
                rows = (
                    await session.execute(
                        text(
                            """
                            with fts as (select to_tsquery('simple', :tsq) as tsq)
                            select pq.question_id, pq.paper_id, pq.number, pp.year, pp.session_label,
                                   ts_rank(qq.search, fts.tsq) as score
                              from content.questions qq
                              join content.pyq_questions pq on pq.question_id = qq.id
                              join content.pyq_papers pp on pp.id = pq.paper_id, fts
                             where qq.search @@ fts.tsq and pp.exam_id = :exam
                               and qq.status in ('review', 'published')
                             order by score desc, pp.year desc, pq.number
                             limit :n
                            """
                        ),
                        {"tsq": tsq, "exam": exam_id, "n": limit},
                    )
                ).all()
            else:
                rows = []
            hits += [
                s.SearchHit(
                    ref_kind="pyq",
                    ref_id=r.question_id,
                    title=f"Q{r.number} · {r.year}",
                    body=str(r.session_label or ""),
                    score=float(r.score),
                    paper_id=r.paper_id,
                    number=r.number,
                    year=r.year,
                    session_label=r.session_label,
                )
                for r in rows
            ]
    hits.sort(key=lambda h: h.score, reverse=True)
    return s.SearchOut(query=q, hits=hits[:limit])
