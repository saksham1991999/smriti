#!/usr/bin/env node
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(join(fileURLToPath(new URL(".", import.meta.url)), "../.."));
const screenIndex = readFileSync(join(root, "docs", "SCREENS.md"), "utf8");
const analyticsCatalogue = new Set(Object.keys(JSON.parse(readFileSync(join(root, "packages", "analytics", "catalogue.json"), "utf8")).events ?? {}));
const mockRoot = join(root, "design", "mocks");
const sourceRoots = { mobile: [join(root, "apps", "mobile", "app"), join(root, "apps", "mobile", "src")], web: [join(root, "apps", "web", "src")] };

function collectSourceReferences(directory, references = new Map()) {
  if (!existsSync(directory)) return references;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) collectSourceReferences(path, references);
    if (!entry.isFile() || !/\.(?:ts|tsx|js|jsx)$/.test(entry.name)) continue;
    const source = readFileSync(path, "utf8");
    for (const match of source.matchAll(/\b(?:data-testid|testID|nativeID)\s*=\s*\{?\s*["'`]([A-Za-z]+-\d+)/g)) {
      const id = match[1].toUpperCase();
      references.set(id, (references.get(id) ?? 0) + 1);
    }
  }
  return references;
}

const sourceReferences = Object.fromEntries(Object.entries(sourceRoots).map(([platform, roots]) => [platform, roots.reduce((map, rootDir) => collectSourceReferences(rootDir, map), new Map())]));
const outputPath = join(root, "docs", "screen-quality-matrix.json");
const contractFramePath = join(root, "docs", "ux-contract-frames.html");
const states = ["ready", "loading", "empty", "error", "offline", "proLocked", "minorGuardianGate", "permissionDenied", "signedOut", "notFound"];
const retiredRedirects = {
  "HOME-07": { target: "SET-19", route: "/contract/set-19", action: "Open SET-19 Time's up" },
  "SET-20": { target: "AUTH-25", route: "/contract/auth-25", action: "Open AUTH-25 Who's learning?" },
};
let fallbackOutputDir;
function writeArtifact(path, data) {
  try {
    writeFileSync(path, data);
  } catch (error) {
    if (!error || !["EACCES", "EPERM", "EROFS"].includes(error.code)) throw error;
    fallbackOutputDir ??= resolve(process.env.UX_QA_OUTPUT_DIR || "/tmp/smriti-ux-qa");
    mkdirSync(fallbackOutputDir, { recursive: true });
    writeFileSync(join(fallbackOutputDir, basename(path)), data);
  }
}

const specSections = new Map();
for (const file of readdirSync(join(root, "docs", "ux"))) {
  if (!file.endsWith(".md")) continue;
  const source = readFileSync(join(root, "docs", "ux", file), "utf8");
  for (const match of source.matchAll(/^### ([A-Z]+-\d+)(?: ·|\s)/gm)) {
    const start = match.index ?? 0;
    const next = source.slice(start + match[0].length).search(/^### /m);
    specSections.set(match[1], source.slice(start, next < 0 ? source.length : start + match[0].length + next));
  }
}

function stateApplicability(section) {
  const explicit = section.match(/\*\*States:\*\*\s*([\s\S]*?)(?=\n\s*\n|\n\*\*[^\n]*?:\*\*|$)/i)?.[1] ?? "";
  const text = explicit.toLowerCase();
  const result = Object.fromEntries(states.map((state) => [state, "not_applicable"]));
  result.ready = "required";
  if (/\bload(?:ing|s)?\b/.test(text)) result.loading = "required";
  if (/\bempty\b|no results|nothing yet|none yet/.test(text)) result.empty = "required";
  if (/\berror\b|try again|failed/.test(text)) result.error = "required";
  if (/\boffline\b|without internet|needs internet/.test(text)) result.offline = "required";
  if (/\bpro\b[^;.\n]*\b(?:gated|lapsed)\b|\bunlock with pro\b|\bpro[- ]only\b|\bsee pro\b|(?<!\bno )\bpro (?:chip|badge)s?\b|\block (?:card|badges?)\b|\bshows the upsell\b|\bopens? (?:the )?pay-01\b|\bpay-01 (?:first|trigger)\b|\bp2\b/.test(text)) result.proLocked = "required";
  if (/guardian|minor|under-18|under 18/.test(text)) result.minorGuardianGate = "required";
  if (/permission denied|permission ask|camera permission|microphone permission/.test(text)) result.permissionDenied = "required";
  if (/signed out|session ended|logged out/.test(text)) result.signedOut = "required";
  if (/not found|retired|unknown route|unavailable/.test(text)) result.notFound = "required";
  return result;
}

function specValue(section, label, fallback) {
  const match = section.match(new RegExp(`\\*\\*${label}:\\*\\*\\s*([^\\n]+)`));
  return match?.[1]?.trim() || fallback;
}

function analyticsEvents(section) {
  const events = new Set();
  const token = /`([a-z][a-z0-9]*(?:_[a-z0-9]+)+)\s*`/g;
  for (const line of section.matchAll(/^\*\*Analytics:\*\*([^\n]*)/gim)) {
    const text = line[1].replace(/\{[^}]*\}/g, "");
    // Names in parentheses are often properties, so keep them only when the catalogue knows them.
    for (const match of text.replace(/\([^)]*\)/g, "").matchAll(token)) events.add(match[1]);
    for (const match of text.matchAll(token)) if (analyticsCatalogue.has(match[1])) events.add(match[1]);
  }
  return [...events];
}

// shortcut: MEM-10 has no mobile route in this PR, so it is web-only; derive platforms from docs/PARITY.md when this script reads it.
const webOnlyScreenIds = new Set(["MEM-10"]);
const screens = [];
let area = "";
for (const line of screenIndex.split("\n")) {
  const heading = line.match(/^## (.+)$/);
  if (heading) area = heading[1];
  const row = line.match(/^\| ([A-Z]+-\d+) \| (.+?) \| ?([^|]*) \| ?([^|]*) \|$/);
  if (!row) continue;
  const [, id, name, phase, mock] = row;
  const spec = specSections.get(id) ?? "";
  const redirect = retiredRedirects[id] ?? null;
  screens.push({
    id,
    area,
    name,
    phase: phase.trim() || "1",
    mockPriority: mock.trim() || null,
    route: redirect?.route ?? `/contract/${id.toLowerCase()}`,
    platforms: webOnlyScreenIds.has(id) ? ["web"] : ["mobile", "web"],
    locales: ["en", "hi"],
    primaryAction: redirect?.action ?? specValue(spec, "Main action", `Open ${name}`),
    entryPath: redirect ? `Retired alias → ${redirect.target} (${redirect.route})` : specValue(spec, "Entry → exits", "App launch or shared navigation"),
    deepLinks: [...spec.matchAll(/(?:`|\s)(\/(?:[A-Za-z0-9_{}?=&.-]+(?:\/[A-Za-z0-9_{}?=&.-]+)*))/g)].map((match) => match[1]),
    redirect,
    analyticsEvents: analyticsEvents(spec),
    undeclaredAnalyticsEvents: analyticsEvents(spec).filter((event) => !analyticsCatalogue.has(event)),
    assetSlots: ["subject", "pet", "neutral"],
    states: stateApplicability(spec),
    hasMock: false,
    mockVariants: 0,
    contractFrame: null,
    sourceCoverage: { mobile: 0, web: 0, referenced: false },
    implementationStatus: "untracked",
  });
}

const mockCounts = new Map();
function collectMocks(directory) {
  if (!existsSync(directory)) return;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) collectMocks(path);
    if (!entry.isFile() || !entry.name.endsWith(".html")) continue;
    const source = readFileSync(path, "utf8");
    for (const match of source.matchAll(/data-id="([A-Z]+-\d+)(?:-[^"]+)?"/g)) {
      mockCounts.set(match[1], (mockCounts.get(match[1]) ?? 0) + 1);
    }
  }
}
collectMocks(join(mockRoot, "screens"));

for (const screen of screens) {
  screen.mockVariants = mockCounts.get(screen.id) ?? 0;
  screen.hasMock = screen.mockVariants > 0;
  if (!screen.hasMock) screen.contractFrame = `ux-contract-frames.html#${screen.id}`;
  screen.sourceCoverage = { mobile: sourceReferences.mobile.get(screen.id) ?? 0, web: sourceReferences.web.get(screen.id) ?? 0, referenced: Boolean(sourceReferences.mobile.get(screen.id) || sourceReferences.web.get(screen.id)) };
  screen.implementationStatus = screen.sourceCoverage.referenced ? "source_referenced" : screen.contractFrame ? "contract_only" : screen.hasMock ? "mock_only" : "untracked";
}

assert.equal(new Set(screens.map((screen) => screen.id)).size, screens.length, "docs/SCREENS.md contains duplicate IDs");
assert.equal(screens.length, 315, `expected 315 screens, found ${screens.length}`);

const result = {
  generatedBy: "node tools/ux-qa/screen-quality.mjs",
  screenCount: screens.length,
  mockScreenCount: screens.filter((screen) => screen.hasMock).length,
  missingMockCount: screens.filter((screen) => !screen.hasMock).length,
  contractFrameCount: screens.filter((screen) => screen.contractFrame).length,
  sourceReferencedCount: screens.filter((screen) => screen.sourceCoverage.referenced).length,
  sourceCoverageBasis: "literal data-testid, testID, and nativeID props only",
  implementationStatusCounts: Object.fromEntries([...new Set(screens.map((screen) => screen.implementationStatus))].map((status) => [status, screens.filter((screen) => screen.implementationStatus === status).length])),
  evidencePlan: {
    webScreenshotViewports: [390, 600, 1024, 1440],
    locales: ["en", "hi"],
    themes: ["light", "dark"],
    playwrightSpec: "apps/web/e2e/screens.spec.ts",
    maestroDirectory: "apps/mobile/maestro",
    providerEvidence: "device/provider verification remains external to this repository run",
  },
  screens,
};

const esc = (value) => String(value).replace(/[&<>\"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '\"': "&quot;" }[character]));
const contractFrames = screens
  .filter((screen) => screen.contractFrame)
  .map((screen) => {
    const applicable = states.filter((state) => screen.states[state] !== "not_applicable").map((state) => `<span class="state" data-state="${state}">${state}</span>`).join("");
    const redirect = screen.redirect ? `<dt>Redirect target</dt><dd data-component="RouteResolver"><strong>${esc(screen.redirect.target)}</strong> <code>${esc(screen.redirect.route)}</code></dd>` : "";
    return `<article id="${screen.id}" data-id="${screen.id}" data-state="ready"><header><span class="id">${screen.id}</span><h2>${esc(screen.name)}</h2><span class="phase">Phase ${esc(screen.phase)}</span></header><div class="chrome" data-component="ScreenFrame"><span data-component="Brand">Smriti</span><span data-component="SearchButton">Search</span><span data-component="ProfileButton">Profile</span></div><dl><dt>Primary action</dt><dd data-component="Button">${esc(screen.primaryAction)}</dd><dt>Route and entry</dt><dd data-component="RouteResolver"><code>${esc(screen.route)}</code><br>${esc(screen.entryPath)}</dd>${redirect}<dt>Asset slots</dt><dd data-assets="subject,pet,neutral" data-components="Illustration,PetAvatar,NeutralFallback">Subject art · pet · neutral fallback</dd></dl><div class="copy"><section><h3>English</h3><p>${esc(screen.name)}. Continue when ready.</p></section><section lang="hi"><h3>हिन्दी</h3><p>इस स्क्रीन पर आगे बढ़ें। यह अनुबंध कॉपी का स्थानापन्न पाठ है।</p></section></div><div class="states"><strong>Applicable states</strong>${applicable}</div></article>`;
  })
  .join("\n");
writeArtifact(contractFramePath, `<!doctype html><meta charset="utf-8"><title>Smriti contract frames</title><style>body{font:16px system-ui;margin:0;background:#f7f8fa;color:#17202a}main{max-width:1100px;margin:auto;padding:24px}article{background:white;border:1px solid #dce2e8;border-radius:16px;padding:20px;margin:16px 0}header,.chrome,.copy,.states{display:flex;gap:12px;align-items:center;flex-wrap:wrap}h2{margin:0;flex:1}.id,.phase,.state{padding:4px 8px;border-radius:999px;background:#eaf0ff}.phase{background:#f0f2f5}.chrome{justify-content:space-between;border-block:1px solid #e5e8ed;padding:10px 0;margin:16px 0}dl{display:grid;grid-template-columns:150px 1fr;gap:8px;margin:0}.copy{align-items:stretch;margin-top:16px}.copy section{flex:1;background:#f6f8fb;border-radius:12px;padding:12px}.copy h3{margin:0 0 6px}.copy p{margin:0}.states{margin-top:16px}.states strong{margin-right:4px}.state[data-state="ready"]{background:#dff5e7}</style><main><h1>Smriti contract frames</h1><p>Generated from docs/SCREENS.md and docs/ux. Each frame is a testable contract for a screen without a high-fidelity mock.</p>${contractFrames}</main>\n`);

if (fallbackOutputDir) {
  for (const screen of screens) {
    if (screen.contractFrame) screen.contractFrame = `${join(fallbackOutputDir, basename(contractFramePath))}#${screen.id}`;
  }
}
for (const screen of screens) {
  if (screen.contractFrame) assert.ok(screen.contractFrame.endsWith(`#${screen.id}`), `${screen.id} contract frame has no screen fragment`);
}

writeArtifact(outputPath, `${JSON.stringify(result, null, 2)}\n`);
if (fallbackOutputDir) console.warn(`screen quality outputs written to ${fallbackOutputDir}`);
console.log(`screen quality matrix: ${result.screenCount} screens, ${result.mockScreenCount} with mocks, ${result.missingMockCount} missing mocks`);
