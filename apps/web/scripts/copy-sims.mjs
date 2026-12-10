// Copies every built sim bundle (sims/<id>/dist, see skills/sim-builder) into
// public/sims/<id>/<version>/ and writes public/sims/index.json, the list Labs (LAB-01) reads. This
// is the CDN layout too (R2 sims/{id}/{version}/, TRD §7.3): deploy-content.yml uploads this folder
// as is, and phones load sims/{id}/{version}/ from it. A sim without a dist is built first.
// Sims are served from the app's origin but always run in a sandboxed iframe (opaque origin) and
// talk to the app only through @smriti/sim-bridge.
//
//   node scripts/copy-sims.mjs [out] [sims]     (defaults: apps/web/public/sims and the repo's sims/)
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const simsDir = resolve(process.argv[3] ?? join(here, "..", "..", "..", "sims"));
const out = resolve(process.argv[2] || join(here, "..", "public", "sims"));
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const list = [];
for (const id of readdirSync(simsDir).sort()) {
  if (id.startsWith("_") || !existsSync(join(simsDir, id, "manifest.json"))) continue;
  const dir = join(simsDir, id);
  const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  if (m.id !== id || !/^(?=.*[0-9A-Za-z])[0-9A-Za-z.+-]+$/.test(String(m.version))) throw new Error(`sim ${id}: id or version (${m.version}) is not a safe folder name`);
  if (!m.licence || /(^|-)nc(-|$)/i.test(m.licence)) throw new Error(`sim ${id}: licence ${m.licence} is not allowed`);
  if (!existsSync(join(dir, "dist", "index.html"))) {
    const r = spawnSync("npx", ["vite", "build"], { cwd: dir, stdio: "inherit" });
    if (r.status !== 0) throw new Error(`sim ${id} failed to build`);
  }
  cpSync(join(dir, "dist"), join(out, m.id, m.version), { recursive: true });
  list.push({
    id: m.id,
    version: m.version,
    title: m.title,
    subject: m.subject,
    concepts: m.concepts,
    aspect: m.aspect,
    entry: m.entry,
    params: m.params,
    tasks: m.tasks ?? [],
    // Labs names a reading in its task feedback: `{ id, label: { en, hi } }`, from the manifest.
    readings: (m.readings ?? []).map((r) => ({ id: r.name, label: { en: r.label?.en ?? r.name, hi: r.label?.hi ?? r.label?.en ?? r.name } })),
    licence: m.licence,
  });
}
writeFileSync(join(out, "index.json"), JSON.stringify({ sims: list }, null, 1) + "\n");
console.log(`copied ${list.length} sims -> ${out}`);
