import { describe, expect, it } from 'vitest';
import { evaluateTask, type TaskSpec } from '@smriti/sim-bridge';
import { checkSimPackage, type SimManifest } from '@smriti/sim-kit';
import manifest from '../manifest.json';
import sim from '../sim.json';
import en from '../strings.en.json';
import hi from '../strings.hi.json';
import { outcome, type Collision } from '../src/model';

const tasks = manifest.tasks as unknown as TaskSpec[];
const task = (id: string): TaskSpec => {
  const found = tasks.find((x) => x.id === id);
  if (!found) throw new Error(id);
  return found;
};

/** The readings after a collision (the same names and model as main.ts). */
function after(c: Collision): Record<string, number> {
  const r = outcome(c);
  return {
    v1_final: r.v1f,
    v2_final: r.v2f,
    ke_lost: r.keLost,
    momentum: r.pAfter,
    kinetic_energy: r.keAfter,
    mass1: c.m1,
    mass2: c.m2,
    v1_initial: c.v1,
  };
}

const passes = (id: string, c: Collision): boolean =>
  evaluateTask(task(id), {
    current: after(c),
    recorded: [],
    conditions: { collision: (args) => args.is === (c.elastic ? 'elastic' : 'stick') },
  }).correct;
const hit = (m1: number, m2: number, elastic: boolean, v1 = 4): Collision => ({ m1, m2, v1, elastic });

describe('collision-track package', () => {
  it('has a complete, valid manifest and matching strings', () => {
    expect(checkSimPackage(manifest as unknown as SimManifest, { en, hi }, ['collision'])).toEqual([]);
  });

  it('reports what the lesson card reads, in the card units', () => {
    const units = Object.fromEntries(manifest.readings.map((r) => [r.name, r.unit]));
    expect(units).toMatchObject({ v1_final: 'm/s', v2_final: 'm/s', ke_lost: 'J' });
  });

  it('defaults are the card setup: 1 kg hits 3 kg at 4 m/s, elastic', () => {
    const p = manifest.params;
    expect([p.m1.default, p.m2.default, p.v1.default, p.elastic.default]).toEqual([1, 3, 4, 1]);
  });

  it('each task passes for its setup and fails for a near miss', () => {
    expect(passes('equal-masses', hit(1, 1, true))).toBe(true);
    expect(passes('light-on-heavy', hit(1, 3, true))).toBe(true);
    expect(passes('stick', hit(1, 3, false))).toBe(true);
    expect(passes('equal-masses', hit(1, 1, false))).toBe(false);
    expect(passes('light-on-heavy', hit(1, 3, false))).toBe(false);
    expect(passes('stick', hit(1, 3, true))).toBe(false);
    expect(passes('light-on-heavy', hit(1, 3, true, 4.2))).toBe(false);
    expect(passes('equal-masses', hit(1, 1.2, true))).toBe(false);
  });

  it('sim.json matches the bundle manifest', () => {
    expect(sim.id).toBe(manifest.id);
    expect(sim.version).toBe(manifest.version);
    expect(sim.title).toEqual(manifest.title);
    expect(sim.concepts).toEqual(manifest.concepts);
    expect(sim.size_bytes).toBe(manifest.size_bytes);
    expect(sim.measurements).toEqual(manifest.readings);
    expect(Object.keys(sim.params_schema.properties)).toEqual(Object.keys(manifest.params));
  });
});
