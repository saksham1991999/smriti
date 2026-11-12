import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Reading } from '@smriti/sim-bridge';
import { recordReading } from '@smriti/sim-kit';
import { checkSimTask } from '../../../packages/lesson-core/src/interactive';
import manifest from '../manifest.json';
import { outcome, recordedName, type Collision } from '../src/model';

type Card = Parameters<typeof checkSimTask>[0];
const lesson = JSON.parse(readFileSync(new URL('../../../content/lessons/phy/work-energy-power/collisions.deep_dive.json', import.meta.url), 'utf8')) as { cards: Array<Card & { sim?: string }> };
const card = lesson.cards.find((c) => c.sim === 'sim.work-energy-power.collision-track') as Card;
const unit = Object.fromEntries(manifest.readings.map((r) => [r.name, r.unit]));

/** The readings main.ts reports after a collision (same names, units and model). */
function after(c: Collision): Reading[] {
  const r = outcome(c);
  const v: Record<string, number> = {
    v1_final: r.v1f,
    v2_final: r.v2f,
    ke_lost: r.keLost,
    momentum: r.pAfter,
    kinetic_energy: r.keAfter,
    mass1: c.m1,
    mass2: c.m2,
    v1_initial: c.v1,
  };
  return Object.entries(v).map(([name, value]) => ({ name, value, unit: unit[name] ?? '' }));
}

/** Record for a task the way the web lesson host does: the record names the task, none is active. */
const recordFor = (taskId: string, c: Collision) => {
  const m = recordReading(after(c), recordedName(taskId));
  if (!m) throw new Error(`nothing recorded for ${taskId}`);
  return checkSimTask(card, taskId, { value: m.value, unit: m.unit });
};

describe('collision-track in a lesson (card dd:07)', () => {
  it('every card task passes from a record that names it, with no active task', () => {
    expect(card.tasks.map((t) => t.id)).toEqual(['equal-masses', 'light-on-heavy', 'stick']);
    expect(recordFor('equal-masses', { m1: 1, m2: 1, v1: 4, elastic: true }).correct).toBe(true);
    expect(recordFor('light-on-heavy', { m1: 1, m2: 3, v1: 4, elastic: true }).correct).toBe(true);
    expect(recordFor('stick', { m1: 1, m2: 3, v1: 4, elastic: false }).correct).toBe(true);
  });

  it('records the card measurement for each task', () => {
    expect(card.tasks.map((t) => recordedName(t.id))).toEqual(card.tasks.map((t) => t.measurement));
    // The old behaviour, v2 for every task, fails both later tasks: +2 m/s is not −2 m/s, and m/s is not J.
    const v2 = recordReading(after({ m1: 1, m2: 3, v1: 4, elastic: true }), 'v2_final');
    expect(checkSimTask(card, 'light-on-heavy', { value: v2?.value ?? 0, unit: v2?.unit ?? null }).correct).toBe(false);
    const stuck = recordReading(after({ m1: 1, m2: 3, v1: 4, elastic: false }), 'v2_final');
    expect(checkSimTask(card, 'stick', { value: stuck?.value ?? 0, unit: stuck?.unit ?? null }).correct).toBe(false);
  });
});
