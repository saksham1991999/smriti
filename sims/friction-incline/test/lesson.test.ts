import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Reading } from '@smriti/sim-bridge';
import { recordReading } from '@smriti/sim-kit';
import { checkSimTask } from '../../../packages/lesson-core/src/interactive';
import manifest from '../manifest.json';
import { blockForces, blockState, limitingFriction, normalForce, recordedName, slips, type Incline, type Slide } from '../src/model';

type Card = Parameters<typeof checkSimTask>[0];
const lesson = JSON.parse(readFileSync(new URL('../../../content/lessons/phy/laws-of-motion/friction.deep_dive.json', import.meta.url), 'utf8')) as { cards: Array<Card & { sim?: string }> };
const card = lesson.cards.find((c) => c.sim === 'sim.laws-of-motion.friction-incline') as Card;
const unit = Object.fromEntries(manifest.readings.map((r) => [r.name, r.unit]));
const S_MIN = 0.26;

/** The readings main.ts reports for this plank and block (same names, units and model). */
function readings(p: Incline, slide: Slide): Reading[] {
  const f = blockForces(p, blockState(p, slide, S_MIN));
  const v: Record<string, number> = {
    angle: p.angle,
    normal_force: normalForce(p),
    friction: f.friction,
    limiting_friction: limitingFriction(p),
    acceleration: f.acceleration,
    mass: p.mass,
    mu_s: p.muS,
    gravity: p.g,
    slipping: slips(p) ? 1 : 0,
  };
  return Object.entries(v).map(([name, value]) => ({ name, value, unit: unit[name] ?? '' }));
}

const at = (angle: number): Incline => ({ mass: 2, muS: 0.5, muK: 0.4, angle, g: 9.8 });
const resting: Slide = { s: 1.6, v: 0, moving: false };
const sliding: Slide = { s: 1.2, v: 0.4, moving: true };
const stopped: Slide = { s: S_MIN, v: 0, moving: false };

/** Record for a task the way the web lesson host does: the record names the task, none is active. */
const recordFor = (taskId: string, p: Incline, slide: Slide) => {
  const m = recordReading(readings(p, slide), recordedName(taskId));
  if (!m) throw new Error(`nothing recorded for ${taskId}`);
  return checkSimTask(card, taskId, { value: m.value, unit: m.unit });
};

describe('friction-incline in a lesson (card dd:07)', () => {
  it('every card task passes from a record that names it, with no active task', () => {
    expect(card.tasks.map((t) => t.id)).toEqual(['friction-15', 'friction-20', 'slip-angle']);
    expect(recordFor('friction-15', at(15), resting).correct).toBe(true);
    expect(recordFor('friction-20', at(20), resting).correct).toBe(true);
    // The block slips at 26.6°: the card reads the angle, whether it is still sliding or has reached the stop.
    expect(recordFor('slip-angle', at(26.6), sliding).correct).toBe(true);
    expect(recordFor('slip-angle', at(26.6), stopped).correct).toBe(true);
  });

  it('records the card measurement for each task (friction in N, the angle in °)', () => {
    expect(card.tasks.map((t) => recordedName(t.id))).toEqual(card.tasks.map((t) => t.measurement));
    // Recording friction for the slip-angle task (the old behaviour) cannot pass: N is not an angle.
    const m = recordReading(readings(at(26.6), sliding), 'friction');
    expect(checkSimTask(card, 'slip-angle', { value: m?.value ?? 0, unit: m?.unit ?? null }).correct).toBe(false);
  });

  it('a block resting against the stop has no acceleration; friction is at its limit μs N', () => {
    const p = at(30);
    expect(blockState(p, stopped, S_MIN)).toBe('stopped');
    expect(blockForces(p, 'stopped')).toEqual({ friction: limitingFriction(p), acceleration: 0 });
    expect(blockForces(p, 'sliding').acceleration).toBeGreaterThan(0);
    expect(blockState(at(20), stopped, S_MIN)).toBe('rest');
  });
});
