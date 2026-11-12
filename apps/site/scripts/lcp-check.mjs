#!/usr/bin/env node
// Lab check of the built site against the Astro page budget (TRD §15: LCP under 2.0 s on 4G,
// CLS under 0.05). It serves dist/, loads a short page list in English and Hindi in Chromium
// with phone emulation and Slow 4G throttling, takes the median of a few cold loads, prints a
// table, and exits 1 when a page is over budget. One more unthrottled load per page checks that
// the brand fonts are used: the Latin face loads at weights 500 to 800 and draws the <h1>.
//
//   pnpm build && node scripts/lcp-check.mjs [distDir] [--runs=3] [--json=out.json]
//
// Tool: Playwright's Chromium (already a dev dependency) with the Chrome DevTools Protocol.
// Lighthouse is not used because it is not installed and would be a new dependency; the
// throttle below is the one Lighthouse applies with --throttling-method=devtools.

import { spawn } from "node:child_process";
import { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";

export const BUDGET = {
  lcpMs: 2000,
  cls: 0.05,
  // Allowance for run-to-run noise on shared CI runners, added to the LCP budget only. Three
  // cold loads of the same page on one machine spread by up to about 60 ms, and a shared runner
  // spreads more, so a page on the edge would pass and fail at random. 100 ms is 5% of the
  // budget. CLS does not depend on timing here, so it gets no allowance.
  lcpNoiseMs: 100,
  runs: 3,
};

// Chrome DevTools "Slow 4G" preset: Lighthouse's mobile profile (150 ms RTT, 1.6 Mbps down,
// 750 kbps up) with Lighthouse's devtools adjustment (latency × 3.75, throughput × 0.9),
// plus Lighthouse's 4× CPU slowdown.
export const THROTTLE = { latencyMs: 562.5, downKbps: 1474.56, upKbps: 675, cpuSlowdown: 4 };

// Lighthouse's mobile device: Moto G Power, 412 × 823 CSS px at DPR 1.75.
const PHONE = {
  viewport: { width: 412, height: 823 },
  deviceScaleFactor: 1.75,
  isMobile: true,
  hasTouch: true,
  userAgent:
    "Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
};

const PORTS = [4430, 4431, 4432, 4433, 4434, 4435, 4436, 4437, 4438, 4439];

/** Median of finite numbers; undefined when the list is empty or any value is missing. */
export function median(values) {
  if (values.length === 0 || values.some((v) => typeof v !== "number" || !Number.isFinite(v))) return undefined;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Compares median results ({ page, lang, lcpMs, cls }) with the budget. Returns one message per
 * problem: a metric over budget, or a metric that was not measured (counted as a failure).
 */
export function checkBudget(rows, budget = BUDGET) {
  const problems = [];
  for (const r of rows) {
    const where = `${r.lang} ${r.page}`;
    const lcpLimit = budget.lcpMs + budget.lcpNoiseMs;
    if (typeof r.lcpMs !== "number" || !Number.isFinite(r.lcpMs)) problems.push(`${where}: LCP was not measured`);
    else if (r.lcpMs > lcpLimit) problems.push(`${where}: LCP ${Math.round(r.lcpMs)} ms is over ${lcpLimit} ms`);
    if (typeof r.cls !== "number" || !Number.isFinite(r.cls)) problems.push(`${where}: CLS was not measured`);
    else if (r.cls > budget.cls) problems.push(`${where}: CLS ${r.cls.toFixed(3)} is over ${budget.cls}`);
  }
  return problems;
}

// The brand faces (DESIGN §3) and the weights the site uses (tokens: body 500 to heading 800).
export const BRAND = { latin: "Plus Jakarta Sans", deva: "Noto Sans Devanagari", weights: [500, 600, 700, 800] };

/**
 * Checks that the brand fonts are really used: the Latin face loads for every site weight, and
 * every font the browser drew the page's <h1> with is a brand web font (the Latin one on English
 * pages). Rows carry { page, lang, latinFaces: {weight: count}, h1Fonts: [{ family, custom }] }.
 */
export function checkFonts(rows, brand = BRAND) {
  const problems = [];
  for (const r of rows) {
    const where = `${r.lang} ${r.page}`;
    for (const w of brand.weights) {
      if (!((r.latinFaces?.[w] ?? 0) > 0)) problems.push(`${where}: no ${brand.latin} face loads at weight ${w}`);
    }
    const h1 = r.h1Fonts ?? [];
    if (h1.length === 0) problems.push(`${where}: no font report for the <h1>`);
    for (const f of h1) {
      if (!f.custom || ![brand.latin, brand.deva].includes(f.family)) problems.push(`${where}: <h1> drawn with ${f.family}, not a brand font`);
    }
    if (r.lang === "en" && h1.length > 0 && !h1.some((f) => f.family === brand.latin)) {
      problems.push(`${where}: <h1> does not use ${brand.latin}`);
    }
  }
  return problems;
}

/** The pages to check: home, the first exam page and the first topic page in the build (en path). */
export function pickPages(dist) {
  const dirs = (d) => (existsSync(d) ? readdirSync(d).filter((n) => statSync(join(d, n)).isDirectory()).sort() : []);
  const pages = ["/"];
  const exam = dirs(join(dist, "exams"))[0];
  if (exam) {
    pages.push(`/exams/${exam}/`);
    // exams/<exam>/<subject>/<chapter>/<topic>/
    for (const subject of dirs(join(dist, "exams", exam))) {
      for (const chapter of dirs(join(dist, "exams", exam, subject))) {
        const topic = dirs(join(dist, "exams", exam, subject, chapter))[0];
        if (topic) {
          pages.push(`/exams/${exam}/${subject}/${chapter}/${topic}/`);
          return pages;
        }
      }
    }
  }
  return pages;
}

// Runs in the page before any page script: records LCP, CLS (largest session window: 1 s gap,
// 5 s cap, as Lighthouse and web-vitals do), FCP and long tasks.
function observe() {
  const p = { lcp: undefined, lcpEl: "", cls: 0, fcp: undefined, long: [] };
  window.__perf = p;
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      p.lcp = e.startTime;
      const el = e.element;
      p.lcpEl = el ? `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${el.className ? `.${String(el.className).trim().split(/\s+/).join(".")}` : ""}` : "?";
    }
  }).observe({ type: "largest-contentful-paint", buffered: true });
  let win = 0;
  let first = 0;
  let last = 0;
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      if (e.hadRecentInput) continue;
      if (win > 0 && e.startTime - last < 1000 && e.startTime - first < 5000) win += e.value;
      else {
        win = e.value;
        first = e.startTime;
      }
      last = e.startTime;
      p.cls = Math.max(p.cls, win);
    }
  }).observe({ type: "layout-shift", buffered: true });
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (e.name === "first-contentful-paint") p.fcp = e.startTime;
  }).observe({ type: "paint", buffered: true });
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) p.long.push([e.startTime, e.duration]);
  }).observe({ type: "longtask" });
}

/** Total blocking time after FCP, as Lighthouse counts it: each long task's time past 50 ms. */
export function totalBlockingTime(fcp, tasks) {
  if (fcp === undefined) return undefined;
  let tbt = 0;
  for (const [start, dur] of tasks) {
    const clipped = start + dur - Math.max(start, fcp);
    if (clipped > 50) tbt += clipped - 50;
  }
  return tbt;
}

async function freePort() {
  for (const port of PORTS) {
    const ok = await new Promise((done) => {
      const s = createServer()
        .once("error", () => done(false))
        .listen(port, "127.0.0.1", () => s.close(() => done(true)));
    });
    if (ok) return port;
  }
  throw new Error(`lcp-check: no free port in ${PORTS[0]}-${PORTS.at(-1)}`);
}

async function serve(dist, port) {
  const server = spawn(process.execPath, [join(import.meta.dirname, "serve-dist.mjs"), String(port), dist], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise((ok, fail) => {
    const t = setTimeout(() => fail(new Error("lcp-check: server did not start")), 30000);
    server.stdout.on("data", (d) => {
      if (String(d).includes(String(port))) {
        clearTimeout(t);
        ok();
      }
    });
    server.on("exit", (c) => fail(new Error(`lcp-check: server exited ${c}`)));
  });
  return server;
}

async function measure(browser, url) {
  const ctx = await browser.newContext({ ...PHONE, colorScheme: "light" });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: THROTTLE.latencyMs,
    downloadThroughput: (THROTTLE.downKbps * 1024) / 8,
    uploadThroughput: (THROTTLE.upKbps * 1024) / 8,
  });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: THROTTLE.cpuSlowdown });
  const types = new Map();
  const bytes = { total: 0, font: 0, script: 0, image: 0, document: 0 };
  let requests = 0;
  cdp.on("Network.requestWillBeSent", (e) => {
    if (!e.request.url.startsWith("data:")) requests++;
  });
  cdp.on("Network.responseReceived", (e) => types.set(e.requestId, e.type));
  cdp.on("Network.loadingFinished", (e) => {
    const kind = String(types.get(e.requestId) ?? "").toLowerCase();
    bytes.total += e.encodedDataLength;
    if (kind in bytes) bytes[kind] += e.encodedDataLength;
  });
  await page.addInitScript(observe);
  await page.goto(url, { waitUntil: "networkidle", timeout: 60000 });
  // A quiet second after the network settles, so a late shift or long task is counted.
  await page.waitForTimeout(1000);
  const p = await page.evaluate(() => window.__perf);
  await ctx.close();
  return { lcpMs: p.lcp, lcpEl: p.lcpEl, cls: p.cls, fcpMs: p.fcp, tbtMs: totalBlockingTime(p.fcp, p.long), requests, bytes };
}

// One load with no throttling, so the fonts arrive: which faces load, and what drew the <h1>.
async function brandFonts(browser, url) {
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: "networkidle" });
  const latinFaces = await page.evaluate(
    async ([family, weights]) => {
      await document.fonts.ready;
      const out = {};
      for (const w of weights) out[w] = (await document.fonts.load(`${w} 40px "${family} Variable"`, "F")).length;
      return out;
    },
    [BRAND.latin, BRAND.weights],
  );
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument");
  const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "h1" });
  const h1Fonts = nodeId
    ? (await cdp.send("CSS.getPlatformFontsForNode", { nodeId })).fonts.map((f) => ({ family: f.familyName, custom: f.isCustomFont }))
    : [];
  await ctx.close();
  return { latinFaces, h1Fonts };
}

const kb = (n) => (n === undefined ? "?" : `${(n / 1024).toFixed(1)}`);
const ms = (n) => (n === undefined ? "?" : String(Math.round(n)));

async function main() {
  const args = process.argv.slice(2);
  const dist = resolve(args.find((a) => !a.startsWith("--")) ?? "dist");
  const runs = Number(args.find((a) => a.startsWith("--runs="))?.slice(7) ?? BUDGET.runs);
  const jsonOut = args.find((a) => a.startsWith("--json="))?.slice(7);
  if (!existsSync(join(dist, "index.html"))) {
    console.error(`lcp-check: ${dist}/index.html not found. Run \`pnpm --filter @smriti/site build\` first.`);
    process.exit(2);
  }
  const pages = pickPages(dist);
  const { chromium } = await import("@playwright/test");
  const port = await freePort();
  const server = await serve(dist, port);
  const browser = await chromium.launch();
  const rows = [];
  try {
    for (const path of pages) {
      for (const lang of ["en", "hi"]) {
        const url = `http://127.0.0.1:${port}${lang === "hi" ? `/hi${path}` : path}`;
        const all = [];
        for (let i = 0; i < runs; i++) all.push(await measure(browser, url));
        const med = (f) => median(all.map(f));
        rows.push({
          page: path,
          lang,
          lcpMs: med((r) => r.lcpMs),
          cls: med((r) => r.cls),
          tbtMs: med((r) => r.tbtMs),
          fcpMs: med((r) => r.fcpMs),
          kb: med((r) => r.bytes.total),
          fontKb: med((r) => r.bytes.font),
          jsKb: med((r) => r.bytes.script),
          imgKb: med((r) => r.bytes.image),
          htmlKb: med((r) => r.bytes.document),
          requests: med((r) => r.requests),
          lcpEl: all.map((r) => r.lcpEl).join(" | "),
          lcpRuns: all.map((r) => Math.round(r.lcpMs ?? Number.NaN)),
          ...(await brandFonts(browser, url)),
        });
      }
    }
  } finally {
    await browser.close();
    server.kill();
  }

  console.log(
    `lcp-check: median of ${runs} cold loads, phone 412×823 @1.75x, latency ${THROTTLE.latencyMs} ms, ` +
      `${THROTTLE.downKbps} kbps down, CPU ×${THROTTLE.cpuSlowdown}. Sizes in KB transferred.`,
  );
  console.table(
    rows.map((r) => ({
      page: `${r.lang} ${r.page}`,
      "LCP ms": ms(r.lcpMs),
      "LCP runs": r.lcpRuns.join(","),
      CLS: r.cls?.toFixed(3) ?? "?",
      "TBT ms": ms(r.tbtMs),
      "FCP ms": ms(r.fcpMs),
      KB: kb(r.kb),
      req: r.requests,
      "html KB": kb(r.htmlKb),
      "font KB": kb(r.fontKb),
      "js KB": kb(r.jsKb),
      "img KB": kb(r.imgKb),
      "LCP element": r.lcpEl.split(" | ")[0],
      "h1 fonts": r.h1Fonts.map((f) => f.family).join(", "),
    })),
  );
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify(rows, null, 2));
  const problems = [...checkBudget(rows), ...checkFonts(rows)];
  if (problems.length > 0) {
    console.error(`lcp-check: failed (LCP ${BUDGET.lcpMs} ms + ${BUDGET.lcpNoiseMs} ms noise allowance, CLS ${BUDGET.cls}, brand fonts):`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`lcp-check: all ${rows.length} pages within budget and drawn with the brand fonts.`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
