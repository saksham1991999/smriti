# Preset: icon3d

**Use for:** 3D feature icons and subject icons (DESIGN.md §5 Icons): the tab bar, rewards, stats, feature tiles and one icon per subject.

| | |
|---|---|
| Agnes size and ratio | Still: `1K`, `1:1`. Loop: `agnes-video-2.5-flash`, 5 s, `1:1`, the still as first and last frame. |
| Background | A flat mid-grey (`#808080`) backing, removed by an exact matte. Delivered transparent. |
| Composition | One object, three-quarter view, centred, about 60% of the frame. |
| Delivered | `icon3d-{name}.webp` still (192 px, in the app) and `icon3d-{name}.anim.webp` loop (192 px, 24 fps, on the CDN). |

## How

Do not call Agnes by hand for these. Add the icon to `tools/icon3d/icons.json` (object, colour from `packages/tokens/tokens.json`, motion strategy, the Phosphor name it replaces, alt in en and hi), then run, from `tools/icon3d`:

```bash
uv run python -m icon3d still NAME     # review the still first: no text, no symbols, the right region and period
uv run python -m icon3d animate NAME   # only after the still passes review
uv run python -m icon3d finish NAME    # matte, encode, verify, register in the design kit and the TS map
```

Then run `node apps/mobile/scripts/copy-illustrations.mjs` and `node apps/web/scripts/copy-assets.mjs`. The next content publish uploads the loop to R2.

## Extra review points

- [ ] Reads clearly at 24 px (the tab bar) and at 96 px.
- [ ] No letters, numbers or currency signs, including on coins, screens and papers.
- [ ] `finish` reports motion, loop seam and soft alpha as ok. A static render is re-animated, not shipped.
- [ ] The contact sheet (`.dev/icon3d/{name}/contact.png`) shows no halo on light or dark.

The shared review checklist in `../SKILL.md` always applies as well.
