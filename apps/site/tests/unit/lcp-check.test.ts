import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

// The script is plain ESM run by node; the import is untyped on purpose.
const lcp = await import(pathToFileURL(join(__dirname, "..", "..", "scripts", "lcp-check.mjs")).href);
const { BRAND, BUDGET, checkBudget, checkFonts, median, pickPages, totalBlockingTime } = lcp;
const LIMIT = BUDGET.lcpMs + BUDGET.lcpNoiseMs;

describe("lcp-check budget", () => {
  it("passes pages within budget, up to the noise allowance", () => {
    expect(checkBudget([{ page: "/", lang: "hi", lcpMs: 1200, cls: 0 }])).toEqual([]);
    expect(checkBudget([{ page: "/", lang: "hi", lcpMs: LIMIT, cls: BUDGET.cls }])).toEqual([]);
  });

  it("fails a page over the LCP or CLS budget", () => {
    const problems = checkBudget([
      { page: "/", lang: "en", lcpMs: 900, cls: 0 },
      { page: "/exams/neet/", lang: "hi", lcpMs: LIMIT + 1, cls: BUDGET.cls + 0.01 },
    ]);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/^hi \/exams\/neet\/: LCP \d+ ms is over/);
    expect(problems[1]).toMatch(/^hi \/exams\/neet\/: CLS 0\.060 is over 0\.05/);
  });

  it("fails when a metric is missing", () => {
    const problems = checkBudget([{ page: "/", lang: "hi", lcpMs: undefined, cls: Number.NaN }]);
    expect(problems).toEqual(["hi /: LCP was not measured", "hi /: CLS was not measured"]);
  });

  it("takes the median, and none when a run is missing a value", () => {
    expect(median([2100, 1500, 1600])).toBe(1600);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([1500, undefined, 1600])).toBeUndefined();
    expect(median([])).toBeUndefined();
  });

  it("counts blocking time after FCP only", () => {
    // 50→170 ms: 70 ms after FCP (20 blocking); 200→240: short; 300→380: 30 blocking.
    expect(totalBlockingTime(100, [[50, 120], [200, 40], [300, 80]])).toBe(50);
    expect(totalBlockingTime(undefined, [[0, 500]])).toBeUndefined();
  });

  it("checks that the brand fonts load and draw the <h1>", () => {
    const all = Object.fromEntries(BRAND.weights.map((w: number) => [w, 1]));
    const jakarta = { family: BRAND.latin, custom: true };
    const noto = { family: BRAND.deva, custom: true };
    expect(
      checkFonts([
        { page: "/", lang: "en", latinFaces: all, h1Fonts: [jakarta] },
        { page: "/", lang: "hi", latinFaces: all, h1Fonts: [noto, jakarta] },
        { page: "/x/", lang: "hi", latinFaces: all, h1Fonts: [noto] },
      ]),
    ).toEqual([]);
    // The bug this guards: no Latin face matched, and the <h1> fell back to the system font.
    const problems = checkFonts([{ page: "/", lang: "en", latinFaces: { ...all, 800: 0 }, h1Fonts: [{ family: ".SF NS", custom: false }] }]);
    expect(problems).toEqual([
      `en /: no ${BRAND.latin} face loads at weight 800`,
      "en /: <h1> drawn with .SF NS, not a brand font",
      `en /: <h1> does not use ${BRAND.latin}`,
    ]);
    expect(checkFonts([{ page: "/", lang: "hi", latinFaces: undefined, h1Fonts: [] }])).toHaveLength(BRAND.weights.length + 1);
  });

  it("picks home, the first exam and its first topic from the build", () => {
    const dist = mkdtempSync(join(tmpdir(), "lcp-check-"));
    for (const p of ["exams/neet/physics/ch-2/t-1", "exams/neet/physics/ch-1/t-2", "exams/neet/physics/ch-1/t-1", "exams/ssc"]) {
      mkdirSync(join(dist, p), { recursive: true });
    }
    writeFileSync(join(dist, "index.html"), "");
    expect(pickPages(dist)).toEqual(["/", "/exams/neet/", "/exams/neet/physics/ch-1/t-1/"]);
    expect(pickPages(mkdtempSync(join(tmpdir(), "lcp-check-")))).toEqual(["/"]);
  });
});
