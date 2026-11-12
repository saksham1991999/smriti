#!/usr/bin/env -S npx tsx
/**
 * pnpm --filter @smriti/content-schema content:check [--root <dir>]... [--out <file>]
 *   [--write-coverage] [--strict] [--quiet] [--chapter <subject>/<chapter>]... [--allow <code>]...
 *
 * Validates content against the schemas, checks references, the concept graph, bilingual
 * completeness and blueprints, computes the coverage report per exam profile, writes a JSON
 * report, and exits non-zero on any error (or any warning with --strict).
 *
 * --chapter judges only findings in that chapter's files (graph, lessons, questions, extras,
 * mnemonics, media requests, inventory), so one chapter agent is not failed by another chapter.
 * --allow drops a finding code from the verdict, e.g. `--allow media_not_approved` while images
 * wait for a person's approval. The whole tree is still loaded, so references are checked fully.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { findRepoRoot, runContentCheck } from "./index.js";

interface Args {
  roots: string[];
  out: string | null;
  writeCoverage: boolean;
  strict: boolean;
  quiet: boolean;
  chapters: string[];
  allow: string[];
}

function parseArgs(argv: string[]): Args {
  const args: Args = { roots: [], out: null, writeCoverage: false, strict: false, quiet: false, chapters: [], allow: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "--root") args.roots.push(resolve(process.env.INIT_CWD ?? process.cwd(), next()));
    else if (a === "--out") args.out = resolve(process.env.INIT_CWD ?? process.cwd(), next());
    else if (a === "--write-coverage") args.writeCoverage = true;
    else if (a === "--strict") args.strict = true;
    else if (a === "--quiet") args.quiet = true;
    else if (a === "--chapter") args.chapters.push(next().replace(/^\/+|\/+$/g, ""));
    else if (a === "--allow") args.allow.push(next());
    else if (a === "--help" || a === "-h") {
      console.log(
        "content:check [--root <dir>]... [--out <report.json>] [--write-coverage] [--strict] [--quiet] [--chapter <subject>/<chapter>]... [--allow <code>]...",
      );
      process.exit(0);
    } else throw new Error(`unknown argument ${a}`);
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
/** A chapter's files: `.../{subject}/{chapter}.json` or `.../{subject}/{chapter}/...`. */
const inChapter = (file: string) => args.chapters.some((c) => file.includes(`${c}/`) || file.endsWith(`${c}.json`));
const counts = (f: { code: string; file: string }) => !args.allow.includes(f.code) && (!args.chapters.length || inChapter(f.file));
const repoRoot = findRepoRoot();
const report = runContentCheck({
  repoRoot,
  ...(args.roots.length ? { roots: args.roots } : {}),
  strict: args.strict,
});

const out = args.out ?? join(repoRoot, "packages", "content-schema", ".reports", "content-check.json");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);

if (args.writeCoverage) {
  for (const root of report.roots) {
    for (const cov of root.coverage) {
      const file = join(repoRoot, root.root, "coverage", `${cov.exam_profile}.json`);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify(cov, null, 2)}\n`);
    }
  }
}

for (const root of report.roots) {
  console.log(`\n${root.root}${root.fixture ? " (fixture course)" : ""}: ${root.files} files, ${root.errors} errors, ${root.warnings} warnings`);
  for (const cov of root.coverage) {
    console.log(
      `  coverage ${cov.exam_profile}: ${cov.totals.percent}% of ${cov.totals.concepts} concepts, syllabus ${cov.syllabus.percent}%, inventory ${cov.inventory.percent}%`,
    );
    for (const s of cov.subjects) {
      console.log(`    ${s.id}: ${s.tally.percent}%${s.released ? " (released)" : ""}${s.ready ? " ready" : " not ready"}`);
    }
  }
  const judged = root.findings.filter(counts);
  const shown = args.quiet ? judged.filter((f) => f.severity === "error") : judged;
  for (const f of shown) {
    console.log(`  ${f.severity === "error" ? "ERROR" : "warn "} ${f.code} ${f.file}${f.path ? ` ${f.path}` : ""}: ${f.message}`);
  }
}
// The verdict: the whole report, or only the findings in --chapter files and not in --allow.
const judgedAll = report.roots.flatMap((r) => r.findings.filter(counts));
const ok = args.chapters.length || args.allow.length
  ? judgedAll.every((f) => f.severity !== "error" && !(args.strict && f.severity === "warning"))
  : report.ok;
console.log(`\nreport: ${out}`);
console.log(ok ? "content check passed" : "content check FAILED");
process.exit(ok ? 0 : 1);
