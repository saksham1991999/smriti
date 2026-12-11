"""PDF exports (me-money §3.9; TRD §5 "PDF export").

The API records the request in ``app.exports`` and queues ``render_pdf`` on the ``pdf`` queue. The
job builds HTML from published content (formula sheet) or the student's own numbers (progress
report), renders it with WeasyPrint, stores the file in the private ``uploads`` bucket and pushes
``export_ready``. Labels come from the ``packages/i18n`` catalogues; content text comes from the
published lesson files. Nothing is written for the book (me-money §3.9).

Renderer: WeasyPrint (a worker dependency) rather than the headless Chromium the TRD names. It needs
no browser binary in the worker image, shapes Devanagari through HarfBuzz and Pango, and is much
smaller and faster to start. LaTeX is printed as source text (there is no KaTeX without a JS
engine); the deploy image must carry Noto Sans and Noto Sans Devanagari.
"""

from __future__ import annotations

import html
import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Any

import structlog
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from smriti_api.core.auth import AuthContext
from smriti_api.core.config import REPO_ROOT
from smriti_api.core.db import Database
from smriti_api.core.errors import ApiError
from smriti_api.schemas import exports as x
from smriti_api.services import billing, copy, notify
from smriti_api.services import flags as flag_service

if TYPE_CHECKING:
    from smriti_api.integrations import Integrations
    from smriti_api.services.jobs import JobDeps, JobQueue

log = structlog.get_logger(__name__)

# Defaults for the proposed flags ``export.books_per_day`` and ``export.expiry_days`` (me-money §3.9).
BOOKS_PER_DAY = 5
EXPIRES_DAYS = 30
SIGNED_URL_TTL_S = 15 * 60
DATA_EXPORTS_PER_DAY = 1

# The DPDP data export (PRD §16.4): every table that holds this user's personal data, as
# ``(schema.table, user columns (any-of) or None, row cap, custom where or None)``. The user
# column is checked against information_schema at render time, so a table that has moved on is
# skipped, never fatal; a custom where reaches rows the user owns indirectly. Big histories are
# capped so one export stays a download, not a warehouse dump.
DATA_EXPORT_TABLES: tuple[tuple[str, tuple[str, ...] | None, int, str | None], ...] = (
    ("app.profiles", ("user_id",), 1, None),
    ("app.user_exams", ("user_id",), 100, None),
    ("app.devices", ("user_id",), 100, None),
    ("app.guardian_links", ("guardian_user_id", "learner_user_id"), 100, None),
    ("app.guardian_consents", ("user_id", "guardian_user_id"), 100, None),
    ("app.exports", ("user_id",), 100, None),
    ("app.data_requests", ("user_id",), 100, None),
    ("learn.activity_days", ("user_id",), 2000, None),
    ("learn.concept_mastery", ("user_id",), 5000, None),
    ("learn.lesson_progress", ("user_id",), 5000, None),
    ("learn.topic_status", ("user_id",), 5000, None),
    ("learn.daily_plans", ("user_id",), 400, None),
    ("learn.srs_cards", ("user_id",), 5000, None),
    ("learn.srs_reviews", ("user_id",), 5000, None),
    ("learn.question_attempts", ("user_id",), 5000, None),
    ("learn.practice_sessions", ("user_id",), 2000, None),
    ("learn.mock_attempts", ("user_id",), 500, None),
    ("learn.mock_registrations", ("user_id",), 200, None),
    ("learn.bookmarks", ("user_id",), 2000, None),
    ("learn.notes", ("user_id",), 2000, None),
    ("learn.emotion_tags", ("user_id",), 2000, None),
    ("learn.mind_maps", ("user_id",), 500, None),
    ("learn.decks", ("owner_user_id",), 500, None),
    ("learn.cards", ("owner_user_id",), 5000, None),
    ("learn.user_mnemonics", ("user_id",), 2000, None),
    ("learn.palaces", ("user_id",), 200, None),
    (
        "learn.palace_rooms",
        None,
        500,
        "palace_id in (select id from learn.palaces where user_id = :u)",
    ),
    (
        "learn.palace_items",
        None,
        2000,
        "palace_id in (select id from learn.palaces where user_id = :u)",
    ),
    ("learn.weak_area_alerts", ("user_id",), 500, None),
    ("game.user_stats", ("user_id",), 1, None),
    ("game.xp_ledger", ("user_id",), 5000, None),
    ("game.gem_ledger", ("user_id",), 5000, None),
    ("game.inventory", ("user_id",), 1000, None),
    ("game.pets", ("user_id",), 10, None),
    ("game.plants", ("user_id",), 10, None),
    ("game.plant_history", ("user_id",), 2000, None),
    ("game.user_quests", ("user_id",), 2000, None),
    ("game.user_badges", ("user_id",), 500, None),
    ("game.user_collection_items", ("user_id",), 5000, None),
    ("game.streak_freezes", ("user_id",), 500, None),
    ("social.friendships", ("user_a", "user_b"), 1000, None),
    ("social.duos", ("user_a", "user_b"), 100, None),
    ("social.nudges", ("from_user", "to_user"), 1000, None),
    ("social.squad_members", ("user_id",), 100, None),
    ("billing.subscriptions", ("user_id",), 100, None),
    (
        "billing.payments",
        None,
        500,
        "subscription_id in (select id from billing.subscriptions where user_id = :u)",
    ),
    ("ai.tutor_sessions", ("user_id",), 500, None),
    ("ai.tutor_messages", ("user_id",), 2000, None),
)

CSS = """
@page { size: A4; margin: 18mm 16mm; @bottom-center { content: counter(page); font-size: 9pt; } }
body { font-family: "Noto Sans", "Noto Sans Devanagari", "DejaVu Sans", sans-serif; font-size: 11pt;
       line-height: 1.45; }
h1 { font-size: 20pt; margin: 0 0 8mm; }
h2 { font-size: 14pt; margin: 8mm 0 3mm; page-break-after: avoid; }
.card { border: 0.6pt solid #999; border-radius: 3pt; padding: 3mm 4mm; margin: 0 0 3mm;
        page-break-inside: avoid; }
.title { font-weight: bold; }
code { font-family: "DejaVu Sans Mono", monospace; font-size: 10pt; }
table { border-collapse: collapse; width: 100%; }
td, th { border-bottom: 0.4pt solid #bbb; padding: 1.5mm 2mm; text-align: left; }
.hi { font-family: "Noto Sans Devanagari", "Noto Sans", sans-serif; }
"""


def _t(value: Any, lang: str) -> str:
    """One language of an i18n field, or both side by side."""
    if not isinstance(value, dict):
        return html.escape(str(value or ""))
    if lang == "both":
        en = html.escape(str(value.get("en") or ""))
        hi = html.escape(str(value.get("hi") or ""))
        return f'{en}<br><span class="hi">{hi}</span>' if hi and hi != en else en
    return html.escape(str(value.get(lang) or value.get("en") or ""))


def _doc(title: str, body: str, lang: str) -> str:
    return (
        f'<!doctype html><html lang="{"hi" if lang == "hi" else "en"}"><head><meta charset="utf-8">'
        f"<title>{html.escape(title)}</title><style>{CSS}</style></head>"
        f"<body><h1>{html.escape(title)}</h1>{body}</body></html>"
    )


def _content_file(source_path: str) -> dict[str, Any] | None:
    root = (REPO_ROOT / "content").resolve()
    path = (REPO_ROOT / source_path).resolve()
    if root not in path.parents or not path.is_file():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def formula_cards_html(lesson: dict[str, Any], lang: str) -> str:
    parts: list[str] = []
    for card in lesson.get("cards") or []:
        kind = card.get("type")
        if kind == "formula":
            rows = "".join(
                f"<tr><td><code>{html.escape(str(s.get('symbol', '')))}</code></td>"
                f"<td>{_t(s.get('meaning'), lang)}</td><td>{html.escape(str(s.get('unit') or ''))}</td></tr>"
                for s in card.get("symbols") or []
            )
            cond = card.get("conditions")
            parts.append(
                f'<div class="card"><div class="title">{_t(card.get("title"), lang)}</div>'
                f"<p><code>{html.escape(str(card.get('latex', '')))}</code></p>"
                + (f"<table>{rows}</table>" if rows else "")
                + (f"<p>{_t(cond, lang)}</p>" if cond else "")
                + "</div>"
            )
        elif kind == "summary":
            points = "".join(f"<li>{_t(p, lang)}</li>" for p in card.get("points") or [])
            if points:
                parts.append(f'<div class="card"><ul>{points}</ul></div>')
    return "".join(parts)


async def formula_sheet_html(session: AsyncSession, spec: dict[str, Any], locale: str) -> str:
    lang = str(spec.get("language") or locale)
    ui = "hi" if lang == "hi" else "en"
    topic_ids = list(spec.get("topic_ids") or [])
    rows = (
        await session.execute(
            text(
                "select t.id, t.name, t.sort, ci.source_path from content.topics t"
                " join content.content_items ci on ci.topic_id = t.id"
                " where t.id = any(:ids) and ci.kind = 'lesson' and ci.mode = 'deep_dive'"
                " and ci.status = 'published' order by t.chapter_id, t.sort"
            ),
            {"ids": topic_ids},
        )
    ).all()
    sections: list[str] = []
    for r in rows:
        lesson = _content_file(r.source_path)
        if lesson is None:
            continue
        cards = formula_cards_html(lesson, lang)
        if cards:
            sections.append(f"<h2>{_t(r.name, lang)}</h2>{cards}")
    return _doc(copy.text("me_money", "ME-01.pdf_books", ui), "".join(sections), lang)


async def progress_report_html(
    session: AsyncSession, user_id: uuid.UUID, locale: str, now: datetime
) -> str:
    ui = "hi" if locale == "hi" else "en"
    stats = (
        await session.execute(
            text("select xp_total, current_streak from game.user_stats where user_id = :u"),
            {"u": user_id},
        )
    ).one_or_none()
    since = (now - timedelta(days=7)).date()
    days = (
        await session.execute(
            text(
                "select day, minutes, lessons_completed, cards_reviewed, xp from learn.activity_days"
                " where user_id = :u and day > :since order by day"
            ),
            {"u": user_id, "since": since},
        )
    ).all()
    acc = (
        await session.execute(
            text(
                "select count(*) as n, count(*) filter (where is_correct) as ok from learn.question_attempts"
                " where user_id = :u and answered_at > :since"
            ),
            {"u": user_id, "since": now - timedelta(days=7)},
        )
    ).one()
    minutes = sum(int(d.minutes) for d in days)
    lessons = sum(int(d.lessons_completed) for d in days)
    streak = int(stats.current_streak) if stats else 0
    accuracy = f"{round(100 * int(acc.ok) / int(acc.n))}%" if int(acc.n) else "-"
    summary = copy.text(
        "me_money", "NTF-12.report_preview", ui, min=minutes, lessons=lessons, streak=streak
    )
    tiles = [
        ("ME-01.stat_streak", str(streak)),
        ("ME-01.stat_xp", str(int(stats.xp_total) if stats else 0)),
        ("ME-01.stat_lessons", str(lessons)),
        ("ME-01.stat_accuracy", accuracy),
    ]
    table = "".join(
        f"<tr><th>{html.escape(copy.text('me_money', k, ui))}</th><td>{html.escape(v)}</td></tr>"
        for k, v in tiles
    )
    daily = "".join(
        f"<tr><td>{d.day.strftime('%d/%m')}</td><td>{int(d.minutes)}</td>"
        f"<td>{int(d.lessons_completed)}</td><td>{int(d.cards_reviewed)}</td><td>{int(d.xp)}</td></tr>"
        for d in days
    )
    body = f"<p>{html.escape(summary)}</p><table>{table}</table>" + (
        f"<h2>{html.escape(copy.text('me_money', 'SET-14.weekly_report', ui))}</h2><table>{daily}</table>"
        if daily
        else ""
    )
    return _doc(copy.text("me_money", "SET-14.weekly_report", ui), body, ui)


def render_pdf(document: str) -> tuple[bytes, int]:
    """HTML to PDF with WeasyPrint. Imported lazily: it is a worker dependency."""
    from weasyprint import HTML  # type: ignore[import-untyped]

    doc = HTML(string=document, base_url=None).render()
    return doc.write_pdf(), len(doc.pages)


# --- API side ---------------------------------------------------------------------------------------


def _out(row: Any, url: str | None = None) -> x.ExportOut:
    spec = row.spec if isinstance(row.spec, dict) else {}
    return x.ExportOut(
        id=row.id,
        kind=row.kind,
        template=spec.get("template"),
        status=row.status,
        pages=row.pages,
        bytes=row.bytes,
        requested_at=row.requested_at,
        completed_at=row.completed_at,
        expires_at=row.expires_at,
        url=url,
    )


async def create_pdf(
    db: Database, jobs: JobQueue, auth: AuthContext, body: x.PdfExportCreate
) -> x.ExportOut:
    if body.template == "formula_sheet" and not body.topic_ids:
        raise ApiError(422, "topics_required", "Pick at least one topic")
    now = datetime.now(UTC)
    async with db.system_tx() as session:
        if body.template == "formula_sheet":
            # PDF books are Pro (PRD §5.6, §11.1); books already made stay until they expire.
            ent = await billing.compute_entitlement(session, auth.user_id, now)
            if not ent.active:
                raise ApiError(
                    403, "pro_required", "PDF books are part of Pro", source="pdf_export"
                )
        today = (
            await session.execute(
                text(
                    "select count(*) from app.exports where user_id = :u and kind = 'pdf_book'"
                    " and requested_at > :since"
                ),
                {"u": auth.user_id, "since": now - timedelta(days=1)},
            )
        ).scalar_one()
        limit = await flag_service.server_pos_int(session, "export.books_per_day", BOOKS_PER_DAY)
        if int(today) >= limit:
            raise ApiError(429, "export_limit", "That's the most books for today", limit=limit)
        row = (
            await session.execute(
                text(
                    "insert into app.exports (user_id, kind, spec, status) values"
                    " (:u, 'pdf_book', cast(:spec as jsonb), 'queued') returning *"
                ),
                {"u": auth.user_id, "spec": body.model_dump_json()},
            )
        ).one()
    await jobs.enqueue("render_pdf", str(row.id), job_id=f"render_pdf:{row.id}")
    return _out(row)


async def create_data_export(db: Database, jobs: JobQueue, auth: AuthContext) -> x.ExportOut:
    """``POST /v1/exports/data``: a machine-readable copy of the student's data (DPDP §16.4,
    AUTH-13's "export your data"). Free, once a day, on the same ``export_ready`` push."""
    now = datetime.now(UTC)
    async with db.system_tx() as session:
        today = (
            await session.execute(
                text(
                    "select count(*) from app.exports where user_id = :u and kind = 'data_export'"
                    " and requested_at > :since"
                ),
                {"u": auth.user_id, "since": now - timedelta(days=1)},
            )
        ).scalar_one()
        limit = await flag_service.server_pos_int(
            session, "export.data_exports_per_day", DATA_EXPORTS_PER_DAY
        )
        if int(today) >= limit:
            raise ApiError(
                429, "export_limit", "That's the most data exports for today", limit=limit
            )
        row = (
            await session.execute(
                text(
                    "insert into app.exports (user_id, kind, spec, status) values"
                    " (:u, 'data_export', cast(:spec as jsonb), 'queued') returning *"
                ),
                {"u": auth.user_id, "spec": "{}"},
            )
        ).one()
    await jobs.enqueue("render_data_export", str(row.id), job_id=f"render_data_export:{row.id}")
    return _out(row)


async def data_export_payload(
    session: AsyncSession, user_id: uuid.UUID, now: datetime
) -> dict[str, Any]:
    """The student's personal data, table by table (DATA_EXPORT_TABLES). A table whose user
    column has moved on is skipped rather than failing the whole export."""
    tables: dict[str, list[Any]] = {}
    for key, cols, cap, custom in DATA_EXPORT_TABLES:
        schema, _, table = key.partition(".")
        known = {
            r[0]
            for r in await session.execute(
                text(
                    "select column_name from information_schema.columns"
                    " where table_schema = :s and table_name = :t"
                ),
                {"s": schema, "t": table},
            )
        }
        where = custom
        if where is None:
            matches = [c for c in cols or () if c in known]
            if not matches:
                continue
            where = " or ".join(f"{c} = :u" for c in matches)
        rows = (
            await session.execute(
                text(
                    f"select to_jsonb(t) as row from {schema}.{table} t where {where} limit :cap"  # noqa: S608
                ),
                {"u": user_id, "cap": cap},
            )
        ).all()
        if rows:
            tables[key] = [r.row for r in rows]
    return {"kind": "data_export", "generated_at": now.isoformat(), "tables": tables}


async def get_export(
    db: Database, ints: Integrations | None, auth: AuthContext, export_id: uuid.UUID
) -> x.ExportOut:
    async with db.user_tx(auth.claims) as session:
        row = (
            await session.execute(
                text("select * from app.exports where id = :id and user_id = :u"),
                {"id": export_id, "u": auth.user_id},
            )
        ).one_or_none()
    if row is None:
        raise ApiError(404, "not_found", "No such export")
    url = None
    if row.status == "ready" and row.r2_key and ints is not None:
        if row.expires_at is not None and row.expires_at <= datetime.now(UTC):
            return _out(row).model_copy(update={"status": "expired"})
        url = ints.storage.signed_url("uploads", row.r2_key, SIGNED_URL_TTL_S)
    return _out(row, url)


def _listed(ints: Integrations | None, row: Any) -> x.ExportOut:
    """A list row with its signed link, as get_export gives it."""
    if row.status != "ready" or not row.r2_key or ints is None:
        return _out(row)
    if row.expires_at is not None and row.expires_at <= datetime.now(UTC):
        return _out(row).model_copy(update={"status": "expired"})
    return _out(row, ints.storage.signed_url("uploads", row.r2_key, SIGNED_URL_TTL_S))


async def list_exports(
    db: Database, ints: Integrations | None, auth: AuthContext, kind: str | None
) -> x.ExportList:
    async with db.user_tx(auth.claims) as session:
        rows = (
            await session.execute(
                text(
                    "select * from app.exports where user_id = :u and (cast(:k as text) is null or kind = :k)"
                    " order by requested_at desc limit 50"
                ),
                {"u": auth.user_id, "k": kind},
            )
        ).all()
    return x.ExportList(exports=[_listed(ints, r) for r in rows])


# --- the job ----------------------------------------------------------------------------------------


async def render_export(deps: JobDeps, export_id: str) -> dict[str, Any]:
    ints = deps.integrations
    if ints is None:
        raise RuntimeError("render_export needs integrations (storage, push)")
    now = datetime.now(UTC)
    document: str | None = None
    body: bytes | None = None
    content_type: str | None = None
    pages: int | None = None
    kind = "pdf_book"
    async with deps.db.system_tx() as session:
        row = (
            await session.execute(
                text(
                    "update app.exports set status = 'rendering' where id = :id"
                    " and status in ('queued','rendering') returning *"
                ),
                {"id": export_id},
            )
        ).one_or_none()
        if row is None:
            return {"status": "skipped"}
        kind = row.kind
        locale = (
            await session.execute(
                text("select locale from app.profiles where user_id = :u"), {"u": row.user_id}
            )
        ).scalar_one_or_none() or "en"
        spec = row.spec if isinstance(row.spec, dict) else {}
        if kind == "data_export":
            payload = await data_export_payload(session, row.user_id, now)
            body = json.dumps(payload, ensure_ascii=False, default=str, sort_keys=True).encode()
            content_type = "application/json"
        elif spec.get("template") == "progress_report":
            document = await progress_report_html(session, row.user_id, locale, now)
        else:
            document = await formula_sheet_html(session, spec, locale)
    if body is None:
        try:
            pdf, pages = render_pdf(document or "")
        except Exception:
            log.exception("pdf_render_failed", export=export_id)
            async with deps.db.system_tx() as session:
                await session.execute(
                    text(
                        "update app.exports set status = 'failed', completed_at = :now where id = :id"
                    ),
                    {"id": export_id, "now": now},
                )
            return {"status": "failed"}
        body, content_type = pdf, "application/pdf"
    assert body is not None and content_type is not None
    ext = "json" if content_type == "application/json" else "pdf"
    key = f"exports/{row.user_id}/{export_id}.{ext}"
    await ints.storage.put("uploads", key, body, content_type)
    async with deps.db.system_tx() as session:
        expiry_days = await flag_service.server_pos_int(session, "export.expiry_days", EXPIRES_DAYS)
        await session.execute(
            text(
                "update app.exports set status = 'ready', r2_key = :k, pages = :p, bytes = :b,"
                " completed_at = :now, expires_at = :exp where id = :id"
            ),
            {
                "id": export_id,
                "k": key,
                "p": pages,
                "b": len(body),
                "now": now,
                "exp": now + timedelta(days=expiry_days),
            },
        )
        await notify.enqueue(
            session,
            user_id=row.user_id,
            # A data copy gets its own line of copy; a PDF book the book's.
            kind="data_export_ready" if kind == "data_export" else "export_ready",
            payload={"export_id": export_id},
            dedupe_key=f"export_ready:{export_id}",
        )
    log.info("export_rendered", export=export_id, kind=kind, bytes=len(body), pages=pages)
    return {"status": "ready", "pages": pages, "bytes": len(body)}
