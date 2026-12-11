# Chapter brief: video curriculum chapter → app content

One agent turns one chapter of the root video curriculum (`../subjects/NN-subject/NN-chapter/`) into app content under `content/`. Many agents run at the same time, one chapter each. Follow this brief exactly. It comes from the pilot chapter `history.sources-historiography` (5 Nov 2026), which passed every gate.

Read first: `AGENTS.md` (rules 1, 2, 3, 7), `skills/README.md`, `skills/_shared/content-format.md`, `skills/_shared/quality-bar.md`, `DESIGN.md` §6.1.

## 0. What you own

- You own only your chapter: `content/{graph,lessons,questions,extras,mnemonics,media/requests,coverage/inventory}/{subject}/{chapter}…` and your fragment `.dev/fan-out/fragments/{subject}.{chapter}.json`.
- Never edit a shared file by hand: `graph/{subject}/subject.json`, `exam-maps/*.json`, `coverage/syllabus/*.json`, `coverage/{profile}.json`. Step 7 registers your chapter in them.
- Do not run `content:check --write-coverage`. Do not commit. Do not approve media.
- In the video tree you may edit only your chapter's `facts.md` and `content.json`, and only as step 3 says.

## 1. IDs

- Subject id: from `SUBJECT_ID` in `tools/content-research/chapter_register.py` (for example `05-history` → `history`). Curriculum folders 13 to 16 (physics, chemistry, biology, mathematics) are not in this brief.
- Chapter id: `{subject}.{chapter-slug}`, where the slug is the folder name without `NN-`.
- Topic id: `{chapter id}.{topic-slug}`, the same rule for topic folders. A topic with subtopic folders keeps one topic. Its subtopics become subtopics in the graph.
- Unit: always `{subject}.core`.

## 2. Inputs per topic folder

`content.json` (sections, blocks, `recall`, `covers` fact ids), `facts.md` (facts with sources), `scope.md`, `content-img/*.png`, `work/images/*.png` (video stills), `index.json` (`exams`), and `explainer.{en,hi}.vtt`. The chapter may also have `_shared/facts.md`. If a topic has no `content.json` or `facts.md`, research it from scratch (step 3).

## 3. Facts

- Take facts from `facts.md` and `content.json`. Put the `## Sources` entries into `FileMeta.sources` (`kind`, `ref`, `url`, `retrieved` = the "checked" date). A source with a public URL must carry it.
- Every new fact needs two independent reliable sources (NCERT, an official site, a standard text), checked with WebSearch and WebFetch. Never invent.
- Have a separate agent (the content-qa skill, run as a subagent) re-check every number, date, name and answer key against the sources.
- When a `facts.md` row or a `content.json` fact is wrong:
  1. Copy the file first to `../work/fact-fix-backups/{YYYY-MM-DD}/{path from the root}`, unless that copy already exists.
  2. Fix the row.
  3. Append one JSON line to `../work/fact-fixes.jsonl`: `{"date", "unit": "<folder path>", "fact": "F…", "old", "new", "sources": [urls], "video_affected": true|false}`.

## 4. Graph and exam fragment

- `content/graph/{subject}/{chapter}.json` (`chapter@1`, `unit: "{subject}.core"`). Each concept has a summary and key points in en and hi.
- `content/coverage/inventory/{subject}/{chapter}.json`: one item per `facts.md` row.
- Fragment `.dev/fan-out/fragments/{subject}.{chapter}.json`, in the format of the docstring in `chapter_register.py`:
  - `exam_map`: `ssc-cgl-2026` for every concept, with `depth: 3`, `priority: "core"`, `weightage: null`, `pyq_count: null`. Other exams are mapped in a later pass.
  - `syllabus`: the SSC CGL line refs that cover the subject. Find them in `content/coverage/syllabus/ssc-cgl-2026.json`. General Awareness subjects use `ssc-cgl-2026:tier-1:unit-2:item-1` and `ssc-cgl-2026:tier-2-paper-1:unit-4:item-1`.

## 5. Lessons, questions, extras

Run the skills in this order: lesson-author, then question-author, then mnemonic-maker (for lists, dates and sequences).

- Per topic: `{topic}.deep_dive.json` and `{topic}.quick_revision.json`, `questions/…/{topic}.json` with 15 single-answer MCQs, and `extras/…/{topic}.cheat-sheet.json`. Per chapter: `extras/…/revision-sheet.json` and `mnemonics/{subject}/{chapter}.json`.
- The video text was written for narration. Rewrite it as card text. Facts stay the same.
- **MCQ answers:** rotate the correct option across a, b, c and d about evenly. Never let one letter dominate.
- **Hindi:**
  - Standard Devanagari, using NCERT terms (for example हिंद-यूनानी, हख़ामनी, काठ-कोयला).
  - Write the English term in brackets on first use.
  - Century ordinals use digits (6ठी, 2री, 1ली), so number parity passes.
  - Set `hi_source: "translation"`.
- **Video card:** add one in each deep dive, only when `../work/youtube-upload-state.json` `rows[]` has a `video_id` for `subjects/…/{topic folder}/explainer.{en,hi}.16x9.mp4`.
  - `youtube_id`: `{"en": id, "hi": id}`. Use a plain string if only one language has an id.
  - `start_s`: 0. `end_s`: the later last-cue end of the two VTTs, rounded up.
  - `title`: the topic name.
  - No id: no video card.
- Status on every file: `status: "review"`, `reviewed_by: null`.

## 6. Images

- Every explainer card needs `media`. Aim for at least 4 distinct images per deep dive.
- **Reuse first.** Use `content-img/*.png`, then the video stills in `work/images/`. These are flat cut-paper art, which DESIGN.md §6.1 allows for exam subjects. Keep one style in one lesson.
- **Reject** any image with text baked in. This includes renders of SVG diagrams.
- **Ingest:** `python3 -I tools/content-research/media_ingest.py <png>...`. Put the printed result in the media request `result`, with `licence: "owned"`, `alt` in en and hi, and `status: "generated"`.
- **New images** come from Agnes only, through the visual-director skill. Review each one: no letters or letter-like marks, the period and setting right, people's features right for the region. Then ingest it the same way.
- Record each Agnes prompt in the request `brief`.

## 7. Register and gates

Run from `smriti/`. Fix every failure in your own files, then run the gates again until they pass.

```bash
python3 -I tools/content-research/chapter_register.py .dev/fan-out/fragments/{subject}.{chapter}.json
pnpm --filter @smriti/content-schema content:check --strict --chapter {subject}/{chapter} --allow media_not_approved
python3 -I tools/content-research/qa.py --chapter {subject}/{chapter}     # no blockers; "source without URL" only for sources that have no public URL
CONTENT_PUBLISH_ENV=staging pnpm --filter @smriti/content-publish publish:dry-run
```

Then run the content-qa skill on the chapter. Fix all blockers and majors, and run step 7 again.

## 8. Report (short)

Report these items:

- Files written.
- Cards per topic, by type.
- Images reused, generated and rejected.
- Gate output: the last line of each command.
- Fact fixes: their count and the `fact-fixes.jsonl` lines.
- Facts you could not verify.
- Anything in this brief that did not work.
