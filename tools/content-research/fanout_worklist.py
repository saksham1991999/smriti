"""List the video-curriculum topics that have no app content yet, in batches for the chapter fan-out.

    python3 -I tools/content-research/fanout_worklist.py [curriculum ...] > .dev/fan-out/worklist.json

With no argument it lists every curriculum folder in chapter_register.SUBJECT_ID.
One item per chapter that still has work:
    {"folder", "subject", "chapter", "topics_total", "built": [...], "batches": [[slug, slug], ...],
     "has_sources": bool, "youtube_rows": int}
A topic counts as built when its deep dive AND its question file exist.
"""

import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # -I drops the script dir
from chapter_register import CONTENT, SUBJECT_ID, SUBJECTS  # noqa: E402

BATCH = 2  # topics per builder agent; one agent with 7+ topics ran out of room before writing files
LEDGER = os.path.join(os.path.dirname(SUBJECTS), "work", "youtube-upload-state.json")


def slug(name):
    return re.sub(r"^\d+-", "", name)


def numbered_dirs(path):
    return sorted(n for n in os.listdir(path) if re.match(r"^\d+-", n) and os.path.isdir(os.path.join(path, n)))


def main(curricula):
    rows = json.load(open(LEDGER, encoding="utf-8"))["rows"] if os.path.exists(LEDGER) else []
    out = []
    for cur in curricula:
        subject = SUBJECT_ID[cur]
        for ch in numbered_dirs(os.path.join(SUBJECTS, cur)):
            folder = f"subjects/{cur}/{ch}"
            topics = numbered_dirs(os.path.join(SUBJECTS, cur, ch))
            built, todo = [], []
            for t in topics:
                s = slug(t)
                done = os.path.exists(os.path.join(CONTENT, "lessons", subject, slug(ch), f"{s}.deep_dive.json")) and os.path.exists(
                    os.path.join(CONTENT, "questions", subject, slug(ch), f"{s}.json")
                )
                (built if done else todo).append(s)
            if not todo:
                continue
            has_sources = any(
                os.path.exists(os.path.join(SUBJECTS, cur, ch, t, f)) for t in topics for f in ("facts.md", "content.json")
            )
            out.append(
                {
                    "folder": folder,
                    "subject": subject,
                    "chapter": slug(ch),
                    "topics_total": len(topics),
                    "built": built,
                    "batches": [todo[i : i + BATCH] for i in range(0, len(todo), BATCH)],
                    "has_sources": has_sources,
                    "youtube_rows": sum(1 for r in rows if r.get("video_id") and r.get("file", "").startswith(folder + "/")),
                }
            )
    return out


if __name__ == "__main__":
    picked = sys.argv[1:] or list(SUBJECT_ID)
    unknown = [c for c in picked if c not in SUBJECT_ID]
    if unknown:
        sys.exit(f"unknown curriculum folder: {unknown}")
    print(json.dumps(main(picked), ensure_ascii=False, indent=1))
