#!/usr/bin/env node
// Builds every sim with SIM_SIZE_CHECK=1 and fails when a committed manifest's `size_bytes`
// differs from what the build produces (the build would otherwise rewrite it silently).
//   node sims/_kit/check-sizes.mjs            all sims
//   node sims/_kit/check-sizes.mjs ohms-law-circuit simple-pendulum
// Run by this package's `lint`, so `pnpm lint` in CI catches a stale size.
//
// It also keeps every sim version immutable. Phones keep a version's files once downloaded
// (apps/mobile/src/services/labs.ts) and the CDN serves sims/{id}/{version}/ in place, so a
// changed sim under the same version would never reach them. sims/versions.lock.json records a
// sha256 of each version's source (`sourceHash`: the same on every OS; sims/_kit and sim-bridge
// are left out, so a kit change does not force every sim to bump). A changed source for a
// recorded version fails: bump `version` in the sim's manifest.json. A local run records a new
// version (commit the lock); in CI an unrecorded version fails.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const simsDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const lockPath = join(simsDir, 'versions.lock.json');
const lock = existsSync(lockPath) ? JSON.parse(readFileSync(lockPath, 'utf8')) : {};
let lockChanged = false;

/** JSON with sorted keys, so formatting never changes a hash. */
const canonical = (v) =>
  Array.isArray(v) ? `[${v.map(canonical).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}` : JSON.stringify(v);
/** Generated fields, left out of the hash: sizes and hashes the build writes, package.json's own version. */
const GENERATED = new Set(['size_bytes', 'hash', 'sha256']);

/**
 * sha256 over the files that define a sim version, in sorted path order: src/**, index.html,
 * strings.*.json, vite.config.ts, and package.json, manifest.json and sim.json without generated
 * fields. Line endings are normalised to LF.
 */
function sourceHash(dir) {
  const files = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) statSync(join(d, name)).isDirectory() ? walk(join(d, name)) : files.push(join(d, name));
  };
  if (existsSync(join(dir, 'src'))) walk(join(dir, 'src'));
  for (const name of readdirSync(dir)) if (/^(index\.html|vite\.config\.ts|package\.json|manifest\.json|sim\.json|strings\..+\.json)$/.test(name)) files.push(join(dir, name));
  const h = createHash('sha256');
  for (const rel of files.map((p) => relative(dir, p).split('\\').join('/')).sort()) {
    let text = readFileSync(join(dir, rel), 'utf8').replace(/\r\n/g, '\n');
    if (['package.json', 'manifest.json', 'sim.json'].includes(rel)) {
      const json = JSON.parse(text);
      for (const k of Object.keys(json)) if (GENERATED.has(k) || (rel === 'package.json' && k === 'version')) delete json[k];
      text = canonical(json);
    }
    h.update(`${rel}\0${text}\0`);
  }
  return h.digest('hex');
}
const only = process.argv.slice(2);
const sims = readdirSync(simsDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith('_') && !d.name.startsWith('.'))
  .map((d) => d.name)
  .filter((id) => existsSync(join(simsDir, id, 'manifest.json')) && existsSync(join(simsDir, id, 'vite.config.ts')))
  .filter((id) => only.length === 0 || only.includes(id));

const failed = [];
for (const id of sims) {
  const dir = join(simsDir, id);
  const before = readFileSync(join(dir, 'manifest.json'), 'utf8');
  try {
    execFileSync('pnpm', ['exec', 'vite', 'build', '--logLevel', 'error'], {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, SIM_SIZE_CHECK: '1' },
    });
    console.log(`sims:check ${id}: ok (${JSON.parse(before).size_bytes} bytes)`);
  } catch (err) {
    const out = `${err.stdout ?? ''}${err.stderr ?? ''}`;
    const line = out.split('\n').find((l) => l.includes('size_bytes')) ?? out.trim().split('\n').slice(-3).join('\n');
    console.error(`sims:check ${id}: FAILED\n  ${line}`);
    failed.push(id);
    continue;
  }
  const { version } = JSON.parse(before);
  const hash = sourceHash(dir);
  const recorded = lock[id]?.[version];
  if (recorded === hash) continue;
  if (recorded) {
    console.error(`sims:check ${id}: FAILED\n  version ${version} was recorded with a different source. Bump "version" in sims/${id}/manifest.json: phones keep a version once downloaded.`);
    failed.push(id);
  } else if (process.env.CI === 'true') {
    console.error(`sims:check ${id}: FAILED\n  version ${version} is not in sims/versions.lock.json. Run node sims/_kit/check-sizes.mjs ${id} and commit the lock.`);
    failed.push(id);
  } else {
    lock[id] = { ...lock[id], [version]: hash };
    lockChanged = true;
    console.warn(`sims:check ${id}: recorded version ${version} in sims/versions.lock.json; commit it.`);
  }
}
if (lockChanged) {
  const sorted = Object.fromEntries(Object.keys(lock).sort().map((id) => [id, lock[id]]));
  writeFileSync(lockPath, `${JSON.stringify(sorted, null, 2)}\n`);
}
if (failed.length > 0) process.exit(1);
