"""Turn source images (Agnes PNG/JPG/WebP) into app assets: WebP, at most 1280 px wide.

    python3 -I tools/content-research/media_ingest.py <image>...        prints one JSON result per line

Each result is the `result` block of a media request (content-format §11):
    {"source": ..., "sha256": ..., "mime": "image/webp", "bytes": ..., "width": ..., "height": ..., "reused": false}

The WebP is written to .dev/media-cache/{sha256}.webp (git-ignored). The next content publish
uploads it to the R2 assets bucket (tools/content-publish/src/media.ts, MEDIA_CACHE), so the app
reads it from the CDN at assets/{sha256}.webp. SVG is refused: lesson art comes from Agnes only.
"""

import hashlib
import io
import json
import os
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
CACHE = os.path.join(REPO, ".dev", "media-cache")
MAX_WIDTH = 1280
QUALITY = 75


def ingest(path: str) -> dict:
    if path.lower().endswith(".svg"):
        raise ValueError(f"{path}: SVG is not lesson art; regenerate it with Agnes (visual-director)")
    with Image.open(path) as im:
        im.load()
        im = im.convert("RGBA" if im.mode in ("RGBA", "LA", "P") else "RGB")
        if im.width > MAX_WIDTH:
            im = im.resize((MAX_WIDTH, round(im.height * MAX_WIDTH / im.width)), Image.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, "WEBP", quality=QUALITY, method=6)
        width, height = im.size
    data = buf.getvalue()
    sha = hashlib.sha256(data).hexdigest()
    os.makedirs(CACHE, exist_ok=True)
    out = os.path.join(CACHE, f"{sha}.webp")
    if not os.path.exists(out):
        with open(out, "wb") as f:
            f.write(data)
    return {"source": path, "sha256": sha, "mime": "image/webp", "bytes": len(data), "width": width, "height": height, "reused": False}


def _self_check() -> None:
    tmp = os.path.join(CACHE, "_check.png")
    os.makedirs(CACHE, exist_ok=True)
    Image.new("RGB", (2000, 1000), (200, 120, 40)).save(tmp)
    try:
        r = ingest(tmp)
        assert (r["width"], r["height"]) == (1280, 640), r
        with open(os.path.join(CACHE, f"{r['sha256']}.webp"), "rb") as f:
            assert hashlib.sha256(f.read()).hexdigest() == r["sha256"]
        assert ingest(tmp)["sha256"] == r["sha256"], "same input must give the same asset"
    finally:
        os.remove(tmp)
    print("media_ingest self-check ok")


if __name__ == "__main__":
    if sys.argv[1:] == ["--check"]:
        _self_check()
        sys.exit(0)
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    failed = False
    for p in sys.argv[1:]:
        try:
            print(json.dumps(ingest(p)))
        except Exception as e:  # report every bad file, then fail
            print(f"error: {e}", file=sys.stderr)
            failed = True
    sys.exit(1 if failed else 0)
