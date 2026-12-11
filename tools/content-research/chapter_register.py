"""Register one chapter in the files that every chapter shares, safely while other agents do the same.

    python3 -I tools/content-research/chapter_register.py <fragment.json>
    python3 -I tools/content-research/chapter_register.py --check

A chapter agent writes its own files (graph/{subject}/{chapter}.json, lessons, questions, extras,
mnemonics, media requests, inventory) and never edits a shared file. It writes one fragment instead:

    {"curriculum": "05-history",            the folder under the root subjects/ tree
     "chapter": "sources-historiography",   the chapter slug (folder name without NN-)
     "subject_name": {"en": "History", "hi": "इतिहास"},
     "exam_map": {"ssc-cgl-2026": [{"id": "<concept id>", "depth": 3, "priority": "core", "weightage": null, "pyq_count": null}]},
     "syllabus": {"ssc-cgl-2026": {"<syllabus line ref>": ["<concept id>", ...]}}}

Under a lock, this script:
  - creates or updates content/graph/{subject}/subject.json: one unit `{subject}.core`, chapters in
    curriculum folder order, colour family from packages/tokens/tokens.json subjectMap;
  - replaces this chapter's concepts in content/exam-maps/{profile}.json;
  - replaces this chapter's concepts on each listed line of content/coverage/syllabus/{profile}.json.
Re-running a fragment gives the same result.
"""

# ruff: noqa: E501
import datetime
import fcntl
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
CONTENT = os.path.join(REPO, "content")
SUBJECTS = os.path.join(os.path.dirname(REPO), "subjects")
LOCK = os.path.join(REPO, ".dev", "chapter-register.lock")

# Root curriculum folder -> app subject id (a key of subjectMap in packages/tokens/tokens.json).
# 13-16 are absent on purpose: phy/chem/bio/math already have an NCERT graph, and the video chapters
# join it through a crosswalk, not through this script.
SUBJECT_ID = {
    "01-reasoning": "reasoning",
    "02-quantitative-aptitude": "quant",
    "03-english": "english",
    "04-computer-awareness": "computer",
    "05-history": "history",
    "06-geography": "geography",
    "07-polity": "polity",
    "08-economy": "economy",
    "09-environment-ecology": "environment",
    "10-science-technology": "science-tech",
    "11-static-gk": "gk",
    "12-current-affairs": "current-affairs",
    "17-international-relations": "international-relations",
    "18-indian-society": "society",
    "19-ethics-integrity": "ethics",
    "20-state-specific": "state",
}


def read(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def write(path, doc):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = f"{path}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(json.dumps(doc, ensure_ascii=False, indent=2) + "\n")
    os.replace(tmp, path)


def chapter_order(curriculum):
    """Chapter slugs in folder order (NN-slug)."""
    names = sorted(n for n in os.listdir(os.path.join(SUBJECTS, curriculum)) if re.match(r"^\d+-", n))
    return [re.sub(r"^\d+-", "", n) for n in names]


def register(frag, content=CONTENT, today=None):
    today = today or datetime.date.today().isoformat()
    curriculum, chapter = frag["curriculum"], frag["chapter"]
    if curriculum not in SUBJECT_ID:
        raise ValueError(f"{curriculum}: no subject id here (13-16 join the NCERT graph by crosswalk)")
    subject = SUBJECT_ID[curriculum]
    families = read(os.path.join(REPO, "packages", "tokens", "tokens.json"))["subjectMap"]
    if subject not in families:
        raise ValueError(f"{subject}: add it to subjectMap in packages/tokens/tokens.json first")
    chapter_id = f"{subject}.{chapter}"
    prefix = f"{chapter_id}."
    if not os.path.exists(os.path.join(content, "graph", subject, f"{chapter}.json")):
        raise ValueError(f"{chapter_id}: write graph/{subject}/{chapter}.json before registering it")

    # subject.json
    sp = os.path.join(content, "graph", subject, "subject.json")
    order = chapter_order(curriculum)
    if os.path.exists(sp):
        doc = read(sp)
    else:
        doc = {
            "schema": "subject@1",
            "status": "review",
            "sources": [{"kind": "other", "ref": f"Smriti video curriculum: subjects/_meta/curriculum/{curriculum}.json (chapter and topic list)"}],
            "authored_by": "skill:syllabus-mapper",
            "reviewed_by": None,
            "updated": today,
            "hi_source": "translation",
            "id": subject,
            "name": frag["subject_name"],
        }
    doc["color_family"] = families[subject]
    doc["sort"] = 4 + int(curriculum.split("-", 1)[0])  # after phy, chem, math, bio (1-4)
    doc["units"] = [{"id": f"{subject}.core", "name": doc["name"]}]
    chapters = set(doc.get("chapters", [])) | {chapter_id}
    doc["chapters"] = sorted(chapters, key=lambda c: order.index(c.split(".", 1)[1]) if c.split(".", 1)[1] in order else len(order))
    doc["updated"] = today
    write(sp, doc)

    # exam maps
    for profile, entries in frag.get("exam_map", {}).items():
        bad = [e["id"] for e in entries if not e["id"].startswith(prefix)]
        if bad:
            raise ValueError(f"exam_map {profile}: not in {chapter_id}: {bad[:3]}")
        ep = os.path.join(content, "exam-maps", f"{profile}.json")
        em = read(ep)
        em["concepts"] = sorted([c for c in em["concepts"] if not c["id"].startswith(prefix)] + entries, key=lambda c: c["id"])
        em["updated"] = today
        write(ep, em)

    # syllabus lines
    for profile, lines in frag.get("syllabus", {}).items():
        yp = os.path.join(content, "coverage", "syllabus", f"{profile}.json")
        sy = read(yp)
        refs = {line["ref"]: line for line in sy["lines"]}
        unknown = [r for r in lines if r not in refs]
        if unknown:
            raise ValueError(f"syllabus {profile}: unknown line refs {unknown[:3]}")
        for line in sy["lines"]:
            keep = [c for c in line.get("concepts", []) if not c.startswith(prefix)]
            line["concepts"] = sorted(set(keep + [c for c in lines.get(line["ref"], []) if c.startswith(prefix)]))
        write(yp, sy)
    return chapter_id


def _check():
    """Two registrations into a scratch copy: idempotent, ordered, and no cross-chapter loss."""
    import shutil
    import tempfile

    tmp = tempfile.mkdtemp()
    try:
        for d in ("graph/history", "exam-maps", "coverage/syllabus"):
            os.makedirs(os.path.join(tmp, d))
        for name in ("sources-historiography", "vedic-age"):
            write(os.path.join(tmp, "graph", "history", f"{name}.json"), {})
        write(os.path.join(tmp, "exam-maps", "p.json"), {"concepts": [{"id": "phy.x.y"}]})
        write(os.path.join(tmp, "coverage", "syllabus", "p.json"), {"lines": [{"ref": "L1", "concepts": ["phy.x.y"]}]})
        name = {"en": "History", "hi": "इतिहास"}

        def frag(ch):
            c = f"history.{ch}.t.s.c"
            return {"curriculum": "05-history", "chapter": ch, "subject_name": name, "exam_map": {"p": [{"id": c}]}, "syllabus": {"p": {"L1": [c]}}}

        register(frag("vedic-age"), tmp, "2026-01-01")
        register(frag("sources-historiography"), tmp, "2026-01-01")
        register(frag("vedic-age"), tmp, "2026-01-01")
        s = read(os.path.join(tmp, "graph", "history", "subject.json"))
        assert s["chapters"] == ["history.sources-historiography", "history.vedic-age"], s["chapters"]
        assert s["units"] == [{"id": "history.core", "name": name}]
        em = [c["id"] for c in read(os.path.join(tmp, "exam-maps", "p.json"))["concepts"]]
        assert em == ["history.sources-historiography.t.s.c", "history.vedic-age.t.s.c", "phy.x.y"], em
        line = read(os.path.join(tmp, "coverage", "syllabus", "p.json"))["lines"][0]["concepts"]
        assert line == ["history.sources-historiography.t.s.c", "history.vedic-age.t.s.c", "phy.x.y"], line
    finally:
        shutil.rmtree(tmp)
    print("chapter_register self-check ok")


if __name__ == "__main__":
    if sys.argv[1:] == ["--check"]:
        _check()
        sys.exit(0)
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    os.makedirs(os.path.dirname(LOCK), exist_ok=True)
    with open(LOCK, "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)  # one registration at a time across all chapter agents
        print("registered", register(read(sys.argv[1])))
