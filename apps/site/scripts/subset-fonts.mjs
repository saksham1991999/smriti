#!/usr/bin/env node
// Post-build: replaces the two preloaded fonts in the build (Noto Sans Devanagari for Hindi, Plus
// Jakarta Sans latin) with subsets holding only the characters the built pages and scripts
// contain, then points every page at them. Preloaded fonts sit on the LCP path (TRD §15: LCP
// under 2.0 s on 4G), and the Hindi pages preload both.
//
//   node scripts/subset-fonts.mjs [distDir]
//
// Tooling: subset-font (BSD-3-Clause) on harfbuzzjs (MIT; HarfBuzz's hb-subset) and wawoff2
// (MIT). HarfBuzz keeps the layout closure of the kept characters, so Devanagari conjuncts,
// matras and reph still shape. Both fonts are under the SIL OFL 1.1 with no reserved font name,
// which allows subsetting; the licences ship in the @fontsource-variable packages.
//
// For each font, the characters kept are those inside its @font-face unicode-range (read from
// the built CSS) that appear in any .html, .js or .css file in dist. The weight axis is kept
// from 500 to 800, the weights the design tokens use (packages/tokens: body 500 to heading 800).
// Every other @font-face of the same family gets the same weight range: Chrome matches weight
// before unicode-range, so a lone 500 800 face next to 200 800 faces was never used. The Noto
// Sans Devanagari Latin faces are dropped; Latin text uses Plus Jakarta Sans.
//
// Devanagari ("exact"): the characters alone pull in every conjunct they could ever form (476
// glyphs for 62 characters). The script shapes each Devanagari run in the build with HarfBuzz,
// keeps only the glyphs shaping touches at any step, and checks that every run still shapes to
// the same outlines and positions. This halves the font (about 52 KB to 23 KB). If the check
// fails, the full character subset ships instead.
//
// Devanagari also gets font-display: optional. Its fallback cannot be size-matched (Apple uses a
// hidden system font, Android uses its own Noto Sans Devanagari), and a late swap re-wraps Hindi
// text (CLS 0.235 on a Hindi topic page on Slow 4G). With optional and the preload, the font is
// used when it arrives in time and is cached for the next page; otherwise the page keeps the
// system Devanagari font, with no swap.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join } from "node:path";
import * as hb from "harfbuzzjs";
import subsetFont from "subset-font";

export const TARGETS = [
  {
    source: /^noto-sans-devanagari-devanagari-wght-normal\.[\w-]+\.woff2$/,
    name: "noto-sans-devanagari-site",
    // ponytail: only text present in dist is shaped. Hindi text made at run time from parts that
    // are not in the build could miss a conjunct glyph (it then shows as half forms). If the site
    // ever renders such text, add it to the shaped runs or set exact to false.
    exact: true,
    display: "optional",
    // Its Latin faces: the site's Latin text uses Plus Jakarta Sans and its metric-matched fallback.
    drop: /noto-sans-devanagari-latin(-ext)?-wght-normal\./,
  },
  { source: /^plus-jakarta-sans-latin-wght-normal\.[\w-]+\.woff2$/, name: "plus-jakarta-sans-site" },
];
export const WEIGHT = { min: 500, max: 800 };
// Kept whenever in range: joiners, the dotted circle the shaper uses for a stray matra, the
// dandas, and the space, so an edge case never falls back to another font mid-word.
const ALWAYS = [0x20, 0xa0, 0x200c, 0x200d, 0x25cc, 0x0964, 0x0965];

/**
 * Parses a CSS unicode-range ("U+900-97F,U+20B9", or the wildcard form "U+??" that the CSS
 * minifier writes for U+0000-00FF) into [from, to] pairs.
 */
export function parseUnicodeRange(css) {
  return css.split(",").map((part) => {
    const [a = "", b] = part.trim().replace(/^U\+/i, "").split("-");
    if (b === undefined && a.includes("?")) {
      return [Number.parseInt(a.replace(/\?/g, "0"), 16), Number.parseInt(a.replace(/\?/g, "F"), 16)];
    }
    const from = Number.parseInt(a, 16);
    return [from, b === undefined ? from : Number.parseInt(b, 16)];
  });
}

/** The characters of `texts` inside `ranges`, plus the always-kept ones that are in range. */
export function usedCodepoints(texts, ranges) {
  const inRange = (cp) => ranges.some(([a, b]) => cp >= a && cp <= b);
  const set = new Set(ALWAYS.filter(inRange));
  for (const t of texts) for (const ch of t) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined && inRange(cp)) set.add(cp);
  }
  return [...set].sort((a, b) => a - b);
}

/** The @font-face block that points at `file`, and its unicode-range. */
export function fontFaceFor(texts, file) {
  for (const t of texts) {
    for (const m of t.matchAll(/@font-face\s*\{[^}]*\}/g)) {
      if (!m[0].includes(file)) continue;
      const range = /unicode-range:\s*([^;}]+)/.exec(m[0]);
      if (range) return parseUnicodeRange(range[1]);
    }
  }
  return undefined;
}

const FACE = /@font-face\s*\{[^}]*\}/g;
const familyOf = (face) => /font-family:\s*([^;}]+)/.exec(face)?.[1].trim();

/**
 * Rewrites the @font-face rules of the family whose face points at `name`: every face of the
 * family gets the same weight range (Chrome matches weight before unicode-range, so one face at
 * 500 800 next to others at 200 800 was never picked), faces whose src matches `drop` go, and
 * the `name` face gets `display` when one is given.
 */
export function fixFaces(css, { name, display, drop }) {
  const family = [...css.matchAll(FACE)].map((m) => m[0]).find((f) => f.includes(name));
  if (!family) return css;
  const fam = familyOf(family);
  return css.replace(FACE, (face) => {
    if (familyOf(face) !== fam) return face;
    if (drop?.test(face)) return "";
    const f = face.replace(/font-weight:\s*\d+(\s+\d+)?/, `font-weight:${WEIGHT.min} ${WEIGHT.max}`);
    return display && f.includes(name) ? f.replace(/font-display:\s*\w+/, `font-display:${display}`) : f;
  });
}

/**
 * The distinct runs a browser shapes with this font: the longest stretches of characters inside
 * its unicode-range. A space or Latin punctuation goes to the Latin font first in the stack, so
 * it ends a run, as in the browser.
 */
export function shapingRuns(texts, ranges) {
  const inRange = (cp) => ranges.some(([a, b]) => cp >= a && cp <= b);
  const runs = new Set();
  for (const t of texts) {
    let run = "";
    for (const ch of t) {
      if (inRange(ch.codePointAt(0) ?? -1)) run += ch;
      else if (run) {
        runs.add(run);
        run = "";
      }
    }
    if (run) runs.add(run);
  }
  return [...runs];
}

const require = createRequire(import.meta.url);
let subsetWasm;
const HB_SUBSET_SETS_GLYPH_INDEX = 0;
const HB_SUBSET_SETS_LAYOUT_FEATURE_TAG = 6;
const HB_SUBSET_FLAGS_NO_LAYOUT_CLOSURE = 0x200;

/** HarfBuzz subset of a TrueType font to these glyph ids and code points, with no layout closure. */
async function subsetToGlyphs(ttf, glyphs, codepoints) {
  if (!subsetWasm) {
    const wasm = readFileSync(require.resolve("harfbuzzjs/dist/harfbuzz-subset.wasm"));
    subsetWasm = (await WebAssembly.instantiate(wasm)).instance.exports;
    subsetWasm._initialize();
  }
  const w = subsetWasm;
  const ptr = w.malloc(ttf.byteLength);
  new Uint8Array(w.memory.buffer).set(ttf, ptr);
  const blob = w.hb_blob_create(ptr, ttf.byteLength, 2 /* writable */, 0, 0);
  const face = w.hb_face_create(blob, 0);
  w.hb_blob_destroy(blob);
  const input = w.hb_subset_input_create_or_fail();
  const features = w.hb_subset_input_set(input, HB_SUBSET_SETS_LAYOUT_FEATURE_TAG);
  w.hb_set_clear(features);
  w.hb_set_invert(features); // keep every layout feature
  const gids = w.hb_subset_input_set(input, HB_SUBSET_SETS_GLYPH_INDEX);
  for (const g of glyphs) w.hb_set_add(gids, g);
  const unicodes = w.hb_subset_input_unicode_set(input);
  for (const cp of codepoints) w.hb_set_add(unicodes, cp);
  w.hb_subset_input_set_flags(input, w.hb_subset_input_get_flags(input) | HB_SUBSET_FLAGS_NO_LAYOUT_CLOSURE);
  const out = w.hb_subset_or_fail(face, input);
  w.hb_subset_input_destroy(input);
  try {
    if (out === 0) throw new Error("subset-fonts: hb_subset_or_fail failed");
    const res = w.hb_face_reference_blob(out);
    const at = w.hb_blob_get_data(res, 0);
    const bytes = Buffer.from(new Uint8Array(w.memory.buffer).subarray(at, at + w.hb_blob_get_length(res)));
    w.hb_blob_destroy(res);
    return bytes;
  } finally {
    if (out !== 0) w.hb_face_destroy(out);
    w.hb_face_destroy(face);
    w.free(ptr);
  }
}

const hbFont = (ttf) => new hb.Font(new hb.Face(new hb.Blob(ttf)));
const shaped = (font, text) => {
  const buf = new hb.Buffer();
  buf.addText(text);
  buf.guessSegmentProperties();
  return buf;
};

/** What each run draws at one weight: per glyph, its cluster, outline and position. */
function drawn(ttf, runs, wght) {
  const font = hbFont(ttf);
  font.setVariations([new hb.Variation("wght", wght)]);
  return runs.map((run) => {
    const buf = shaped(font, run);
    hb.shape(font, buf);
    const pos = buf.getGlyphPositions();
    return buf
      .getGlyphInfos()
      .map((g, i) => `${g.cluster}:${font.glyphToPath(g.codepoint)}:${pos[i].xAdvance},${pos[i].xOffset},${pos[i].yOffset}`)
      .join("|");
  });
}

/**
 * Cuts `ttf` (a character subset with its full layout closure) down to the glyphs that shaping
 * `runs` touches at any GSUB step. Returns undefined unless every run draws the same outlines at
 * the same positions at both ends of the weight range.
 */
export async function exactSubset(ttf, runs, codepoints) {
  const glyphs = new Set([0]);
  const font = hbFont(ttf);
  for (const run of runs) {
    for (const step of hb.shapeWithTrace(font, shaped(font, run), [], 0, hb.TracePhase.DONT_STOP)) {
      if (step.glyphs) for (const g of step.t) glyphs.add(g.g);
    }
  }
  const small = await subsetToGlyphs(ttf, glyphs, codepoints);
  // The same pass that writes the woff2 below, so the check covers the font that ships.
  const shipped = await subsetFont(small, String.fromCodePoint(...codepoints), { targetFormat: "truetype" });
  for (const wght of [WEIGHT.min, WEIGHT.max]) {
    const want = drawn(ttf, runs, wght);
    const got = drawn(shipped, runs, wght);
    if (want.some((d, i) => d !== got[i])) return undefined;
  }
  return shipped;
}

const walk = (d) =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

async function main(dist) {
  const files = walk(dist);
  const textFiles = files.filter((f) => /\.(html|js|css)$/.test(f));
  const texts = textFiles.map((f) => readFileSync(f, "utf8"));
  const kb = (n) => `${(n / 1024).toFixed(1)} KB`;

  for (const target of TARGETS) {
    const source = files.find((f) => target.source.test(basename(f)));
    if (!source) {
      console.log(`subset-fonts: ${target.name}: not in the build, skipped`);
      continue;
    }
    const from = basename(source);
    const ranges = fontFaceFor(texts, from);
    if (!ranges) throw new Error(`subset-fonts: no @font-face with a unicode-range points at ${from}`);
    const codepoints = usedCodepoints(texts, ranges);
    const chars = String.fromCodePoint(...codepoints);
    const original = readFileSync(source);
    let subset;
    let how = "";
    if (target.exact) {
      const closure = await subsetFont(original, chars, { targetFormat: "truetype", variationAxes: { wght: WEIGHT } });
      const exact = await exactSubset(closure, shapingRuns(texts, ranges), codepoints);
      if (!exact) console.warn(`subset-fonts: ${target.name}: the glyph subset shaped some text differently; shipping the full character subset`);
      subset = await subsetFont(exact ?? closure, chars, { targetFormat: "woff2" });
      how = exact ? ", glyphs used by shaping" : ", full layout closure";
    } else {
      subset = await subsetFont(original, chars, { targetFormat: "woff2", variationAxes: { wght: WEIGHT } });
    }
    const hash = createHash("sha256").update(subset).digest("base64url").slice(0, 8);
    const name = `${target.name}.${hash}.woff2`;
    writeFileSync(join(source, "..", name), subset);

    let rewritten = 0;
    texts.forEach((t, i) => {
      if (!t.includes(from)) return;
      // The weight descriptor follows the clamped axis, so the browser never synthesises a weight.
      texts[i] = fixFaces(t.split(from).join(name), { name, display: target.display, drop: target.drop });
      writeFileSync(textFiles[i], texts[i]);
      rewritten++;
    });
    console.log(
      `subset-fonts: ${target.name}: ${codepoints.length} characters${how}, ${kb(original.length)} -> ${kb(subset.length)}, ${rewritten} files updated`,
    );
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main(process.argv[2] ?? "dist");
