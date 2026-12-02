import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Reading } from '@smriti/sim-bridge';
import { recordReading } from '@smriti/sim-kit';
import { checkSimTask } from '../../../packages/lesson-core/src/interactive';
import manifest from '../manifest.json';
import { angularAcceleration, kineticEnergy, momentOfInertia, recordedName, spinAt, torque, work, type Wheel } from '../src/model';

type Card = Parameters<typeof checkSimTask>[0];
const lesson = JSON.parse(readFileSync(new URL('../../../content/lessons/phy/rotational-motion/rotational-dynamics.deep_dive.json', import.meta.url), 'utf8')) as { cards: Array<Card & { sim?: string }> };
const card = lesson.cards.find((c) => c.sim === 'sim.rotational-motion.flywheel-cord') as Card;
const unit = Object.fromEntries(manifest.readings.map((r) => [r.name, r.unit]));

/** The readings main.ts reports t seconds into a pull (same names, units and model). */
function readings(w: Wheel, t: number, cord = 2): Reading[] {
  const s = spinAt(w, t, cord);
  const v: Record<string, number> = {
    torque: torque(w),
    moment_of_inertia: momentOfInertia(w),
    alpha: angularAcceleration(w),
    unwound: s.unwound,
    omega: s.omega,
    work: work(w, s.unwound),
    kinetic_energy: kineticEnergy(w, s.omega),
    mass: w.mass,
    radius: w.radius,
    pull: w.pull,
    ring: w.ring ? 1 : 0,
  };
  return Object.entries(v).map(([name, value]) => ({ name, value, unit: unit[name] ?? '' }));
}

const disc: Wheel = { mass: 20, radius: 0.2, pull: 25, ring: false };

/** Record for a task the way the web lesson host does: the record names the task, none is active. */
const recordFor = (taskId: string, w: Wheel, t: number) => {
  const m = recordReading(readings(w, t), recordedName(taskId));
  if (!m) throw new Error(`nothing recorded for ${taskId}`);
  return checkSimTask(card, taskId, { value: m.value, unit: m.unit });
};

describe('flywheel-cord in a lesson (card dd:11)', () => {
  it('every card task passes from a record that names it, with no active task', () => {
    expect(card.tasks.map((t) => t.id)).toEqual(['disc', 'energy', 'ring']);
    expect(recordFor('disc', disc, 0.5).correct).toBe(true);
    // After the whole 2 m has unwound.
    expect(recordFor('energy', disc, 99).correct).toBe(true);
    expect(recordFor('ring', { ...disc, ring: true }, 0.5).correct).toBe(true);
  });

  it('records the card measurement for each task', () => {
    expect(card.tasks.map((t) => recordedName(t.id))).toEqual(card.tasks.map((t) => t.measurement));
    // The old behaviour, α for the energy task, cannot pass: rad/s² is not J.
    const alpha = recordReading(readings(disc, 99), 'alpha');
    expect(checkSimTask(card, 'energy', { value: alpha?.value ?? 0, unit: alpha?.unit ?? null }).correct).toBe(false);
  });
});
