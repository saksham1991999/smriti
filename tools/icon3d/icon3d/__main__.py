"""Smriti 3D icons: Agnes still -> Agnes looping clip -> exact matte -> animated + static WebP.

    cd tools/icon3d
    uv run python -m icon3d still   NAME...   one Agnes still per icon, on a known mid-grey backing
    uv run python -m icon3d sheet   NAME...   contact sheet of the stills, for review before animating
    uv run python -m icon3d animate NAME...   Agnes keyframe clip, the still as first AND last frame
    uv run python -m icon3d finish  NAME...   matte, frame, encode, verify, then register (below)
    uv run python -m icon3d register NAME... register finished outputs again (after parallel finish runs)
    uv run python -m icon3d codegen          rewrite packages/tokens/src/ui/icon3d.generated.ts
    uv run python -m icon3d check            offline self-check

Register: the still goes into the design kit (design/mocks/assets/icon3d-{name}.webp + manifest.json),
which apps/mobile/scripts/copy-illustrations.mjs and apps/web/scripts/copy-assets.mjs copy into the
apps. The loop goes to .dev/media-cache/{sha256}.webp; content publish uploads it to R2 as
assets/{sha256}.webp (immutable on the CDN). loops.json records name -> sha256 and is the list of
finished icons: only those switch from Phosphor to 3D in the app.

Icons are listed in icons.json (object, colour, motion). Work files go to ../../.dev/icon3d/{name}/.
The pipeline is a port of samyost1/3dicon (MIT): its matte, encode, verify and motion modules are
reused as they are; only the providers are Agnes (AGENTS.md: all image generation goes through Agnes).
"""

import json
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO = os.path.dirname(os.path.dirname(HERE))
WORK = os.path.join(REPO, ".dev", "icon3d")
AGNES = os.environ.get("AGNES_CLI", os.path.expanduser("~/.claude/skills/agnes-ai/scripts/agnes.py"))
KIT = os.path.join(REPO, "design", "mocks", "assets")
MEDIA_CACHE = os.path.join(REPO, ".dev", "media-cache")
LOOPS = os.path.join(HERE, "loops.json")
GENERATED = os.path.join(REPO, "packages", "tokens", "src", "ui", "icon3d.generated.ts")
SIZE = 192  # px: the largest display is 96 px, so this is 2x; tab bar and chips downscale
BACKING = "a plain flat solid mid-grey (#808080) background filling the whole frame"

STYLE = (
    "Soft 3D icon in the Smriti house style: rounded, friendly forms with a slight toy-like quality, "
    "smooth soft-touch plastic with a gentle gloss, clean and uncluttered. Soft key light from the top-left, "
    "gentle ambient occlusion. Colours saturated but not neon. One object only, three-quarter view, centred, "
    "about 60% of the frame, generous empty space around it. "
)
NEGATIVE = (
    " No text, no letters, no numbers, no labels, no logos, no watermark. No drop shadow on the background, "
    "no floor, no pedestal, no border, no frame around the image, no other objects."
)


def icons():
    with open(os.path.join(HERE, "icons.json"), encoding="utf-8") as f:
        return {i["name"]: i for i in json.load(f)["icons"]}


def still_prompt(icon):
    return f"{STYLE}A {icon['object']}, mainly {icon['colour']}. On {BACKING}.{NEGATIVE}"


def video_prompt(icon):
    from .motion import compose

    clause = compose(motion=icon.get("motion"), strategy=icon.get("strategy", "event"), emit=icon.get("emit", False), energy=icon.get("energy"))
    return (
        f"A soft 3D icon of a {icon['object']} on {BACKING}. Locked-off camera: no camera movement, no zoom, "
        f"no cut. {clause} The background stays the same flat mid-grey in every frame. No text appears."
    )


def agnes(*args):
    out = subprocess.run([sys.executable, AGNES, *args], capture_output=True, text=True)
    if out.returncode:
        sys.exit(f"agnes failed: {out.stderr.strip()[-800:]}")
    return json.loads(out.stdout.strip().splitlines()[-1])


def cmd_still(names):
    reg = icons()
    for n in names:
        d = os.path.join(WORK, n)
        os.makedirs(d, exist_ok=True)
        r = agnes("image", still_prompt(reg[n]), "--size", "1K", "--ratio", "1:1", "-o", os.path.join(d, "still.png"))
        with open(os.path.join(d, "still.json"), "w") as f:
            json.dump({"url": r["url"], "prompt": still_prompt(reg[n])}, f, indent=1)
        print(f"still {n}: {r['path']}")


def cmd_sheet(names):
    from PIL import Image, ImageDraw

    cell = 200
    sheet = Image.new("RGB", (cell * min(len(names), 6), cell * ((len(names) + 5) // 6)), (255, 255, 255))
    for i, n in enumerate(names):
        im = Image.open(os.path.join(WORK, n, "still.png")).convert("RGB").resize((cell - 8, cell - 24))
        sheet.paste(im, ((i % 6) * cell + 4, (i // 6) * cell + 20))
        ImageDraw.Draw(sheet).text(((i % 6) * cell + 6, (i // 6) * cell + 4), n, fill=(0, 0, 0))
    path = os.path.join(WORK, "stills-sheet.png")
    sheet.save(path)
    print(path)


def cmd_animate(names):
    reg = icons()
    for n in names:
        d = os.path.join(WORK, n)
        url = json.load(open(os.path.join(d, "still.json")))["url"]
        prompt = video_prompt(reg[n])
        r = agnes("video", prompt, "--first-frame", url, "--last-frame", url, "--ratio", "1:1", "--seconds", "5", "-o", os.path.join(d, "clip.mp4"))
        with open(os.path.join(d, "clip.json"), "w") as f:
            json.dump({"url": r.get("url"), "prompt": prompt}, f, indent=1)
        print(f"clip {n}: {r['path']}")


def cmd_finish(names, size=SIZE):
    from PIL import Image

    from . import encode, matte, verify

    failed = []
    for n in names:
        d = os.path.join(WORK, n)
        frames = matte.extract(os.path.join(d, "clip.mp4"), os.path.join(d, "frames"))
        num, den = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=r_frame_rate", "-of", "csv=p=0", os.path.join(d, "clip.mp4")], capture_output=True, text=True, check=True).stdout.strip().split("/")
        fps = round(float(num) / float(den), 3)  # encode at the source rate (3dicon: lower rates judder)
        A, C = matte.matte(frames, progress=False)
        master = os.path.join(d, "master")
        matte.normalize_framing(A, C, master)
        reports = {"motion": verify.motion_report(master), "loop seam": verify.loop_report(master)}
        if reports["motion"]["ok"] and not reports["loop seam"]["ok"]:
            close_loop(master)
            reports["loop seam"] = verify.loop_report(master)
        loaded = encode.load(master)
        anim = os.path.join(d, f"icon3d-{n}.anim.webp")
        encode.webp(loaded, anim, fps=fps, size=size)
        reports["webp"] = verify.webp_report(anim)
        # Static = the loop's first frame, so the still and the loop line up exactly when swapped.
        static = os.path.join(d, f"icon3d-{n}.webp")
        loaded[0].resize((size, size), Image.LANCZOS).save(static, "WEBP", quality=80, method=6)
        verify.contact_sheet(master, os.path.join(d, "contact.png"))
        print(f"{n}: {os.path.getsize(anim) // 1024} KB loop, {os.path.getsize(static) // 1024} KB still, {len(loaded)} frames @ {fps:g} fps")
        for title, r in reports.items():
            verify.print_report(title, r)
        if not all(r["ok"] for r in reports.values()):
            failed.append(n)
            continue
        register(icons()[n], static, anim)
    cmd_codegen()
    if failed:
        sys.exit(f"not registered, re-animate: {', '.join(failed)}")


def close_loop(master, n=12):
    """Agnes clips often drift off the first frame. Crossfade the last n frames into the first n
    (premultiplied, so edges stay clean), then drop the first n: the wrap becomes one normal step."""
    import glob

    import numpy as np
    from PIL import Image

    files = sorted(glob.glob(os.path.join(master, "*.png")))
    fs = [np.asarray(Image.open(f).convert("RGBA"), dtype=np.float32) / 255 for f in files]
    for f in fs:
        f[..., :3] *= f[..., 3:]
    L = len(fs)
    for k in range(n):
        t = (k + 1) / (n + 1)
        fs[L - n + k] = (1 - t) * fs[L - n + k] + t * fs[k]
    out = fs[n:]
    # Start the closed cycle at its quietest step: a resting first frame (it is also the still).
    q = min(range(len(out)), key=lambda i: float(np.abs(out[i] - out[i - 1]).mean()))
    out = out[q:] + out[:q]
    for f in files:
        os.remove(f)
    for i, f in enumerate(out):
        a = f[..., 3:]
        rgb = np.where(a > 0, f[..., :3] / np.maximum(a, 1e-6), 0)
        px = np.clip(np.concatenate([rgb, a], axis=-1) * 255 + 0.5, 0, 255).astype(np.uint8)
        Image.fromarray(px, "RGBA").save(os.path.join(master, f"{i:04d}.png"))


def sha256(path):
    import hashlib

    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def register(icon, static, anim):
    import datetime

    n = icon["name"]
    shutil.copy(static, os.path.join(KIT, f"icon3d-{n}.webp"))
    os.makedirs(MEDIA_CACHE, exist_ok=True)
    loop_sha = sha256(anim)
    shutil.copy(anim, os.path.join(MEDIA_CACHE, f"{loop_sha}.webp"))
    mp = os.path.join(KIT, "manifest.json")
    m = json.load(open(mp, encoding="utf-8"))
    d = os.path.join(WORK, n)
    entry = {
        "file": f"icon3d-{n}.webp",
        "preset": "icon3d",
        "prompt": json.load(open(os.path.join(d, "still.json")))["prompt"],
        "motion_prompt": json.load(open(os.path.join(d, "clip.json")))["prompt"],
        "ratio": "1:1",
        "size": "1K",
        "model": "agnes-image-2.5-flash + agnes-video-2.5-flash",
        "generated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
        "source": "agnes",
        "licence": "owned",
        "pipeline": "tools/icon3d (port of samyost1/3dicon, MIT)",
        "status": "draft (not approved)",
        "alt": icon["alt"],
        "transparent": True,
        "delivered_px": [SIZE, SIZE],
        "bytes": os.path.getsize(static),
        "sha256": sha256(static),
        "loop": {"sha256": loop_sha, "bytes": os.path.getsize(anim), "key": f"assets/{loop_sha}.webp"},
    }
    m["images"] = [i for i in m["images"] if i["file"] != entry["file"]] + [entry]
    m["count"] = len(m["images"])
    with open(mp, "w", encoding="utf-8") as f:
        f.write(json.dumps(m, ensure_ascii=False, indent=2) + "\n")
    loops = json.load(open(LOOPS)) if os.path.exists(LOOPS) else {}
    loops[n] = loop_sha
    with open(LOOPS, "w") as f:
        f.write(json.dumps(dict(sorted(loops.items())), indent=1) + "\n")


def cmd_register(names):
    for n in names:
        d = os.path.join(WORK, n)
        register(icons()[n], os.path.join(d, f"icon3d-{n}.webp"), os.path.join(d, f"icon3d-{n}.anim.webp"))
    cmd_codegen()


def cmd_codegen():
    reg = icons()
    loops = json.load(open(LOOPS)) if os.path.exists(LOOPS) else {}
    done = [n for n in reg if n in loops]
    by_icon = {reg[n]["phosphor"]: n for n in done if "phosphor" in reg[n]}
    lines = [
        "// Generated by tools/icon3d (python -m icon3d codegen) from tools/icon3d/icons.json and loops.json. Do not edit.",
        "// Only finished 3D icons are listed: every other icon stays Phosphor.",
        'import type { IconName } from "./icons";',
        "",
        f"export const icon3dNames = {json.dumps(done)} as const;",
        "export type Icon3dName = (typeof icon3dNames)[number];",
        "",
        "/** The Phosphor icon each 3D feature icon replaces. */",
        "export const icon3dByIcon: Partial<Record<IconName, Icon3dName>> = " + json.dumps(by_icon, indent=2) + ";",
        "",
        "/** sha256 of each loop: served from the content CDN as assets/{sha256}.webp. */",
        "export const icon3dLoops: Record<Icon3dName, string> = " + json.dumps({n: loops[n] for n in done}, indent=2) + ";",
        "",
    ]
    with open(GENERATED, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))
    subprocess.run(["npx", "--no-install", "prettier", "--write", GENERATED], cwd=REPO, capture_output=True)
    print(f"codegen: {len(done)} finished icons -> {os.path.relpath(GENERATED, REPO)}")


def cmd_check():
    reg = icons()
    for n, i in reg.items():
        assert {"name", "object", "colour", "strategy", "alt"} <= i.keys() and set(i["alt"]) == {"en", "hi"}, n
        assert ("phosphor" in i) != n.startswith("subject-"), n  # a feature icon replaces one Phosphor name
        assert "#808080" in still_prompt(i) and "no camera movement" in video_prompt(i), n
    print(f"icon3d self-check ok: {len(reg)} icons")


def main(argv):
    if not argv:
        sys.exit(__doc__)
    cmd, names = argv[0], argv[1:]
    if cmd == "check":
        return cmd_check()
    if cmd == "codegen":
        return cmd_codegen()
    if names == ["all"]:
        names = list(icons())
    unknown = [n for n in names if n not in icons()]
    if unknown or not names:
        sys.exit(f"unknown or missing icon names: {unknown}")
    {"still": cmd_still, "sheet": cmd_sheet, "animate": cmd_animate, "finish": cmd_finish, "register": cmd_register}[cmd](names)


if __name__ == "__main__":
    main(sys.argv[1:])
