import { describe, expect, it } from 'vitest';
import { evaluateTask, type TaskSpec } from '@smriti/sim-bridge';
import { checkSimPackage, type SimManifest } from '@smriti/sim-kit';
import manifest from '../manifest.json';
import sim from '../sim.json';
import en from '../strings.en.json';
import hi from '../strings.hi.json';
import { kineticFriction, limitingFriction, normalForce, slideAcceleration, slips, staticFriction, type Incline } from '../src/model';

const tasks = manifest.tasks as unknown as TaskSpec[];
const task = (id: string): TaskSpec => {
  const found = tasks.find((x) => x.id === id);
  if (!found) throw new Error(id);
  return found;
};

/** The readings for a block on the plank (the same names and model as main.ts). */
function readings(p: Incline): Record<string, number> {
  const sliding = slips(p);
  return {
    angle: p.angle,
    normal_force: normalForce(p),
    friction: sliding ? kineticFriction(p) : staticFriction(p),
    limiting_friction: limitingFriction(p),
    acceleration: sliding ? slideAcceleration(p) : 0,
    mass: p.mass,
    mu_s: p.muS,
    gravity: p.g,
    slipping: sliding ? 1 : 0,
  };
}

const at = (angle: number, o: Partial<Incline> = {}): Incline => ({ mass: 2, muS: 0.5, muK: 0.4, angle, g: 9.8, ...o });
const passes = (id: string, p: Incline): boolean => evaluateTask(task(id), { current: readings(p), recorded: [] }).correct;

describe('friction-incline package', () => {
  it('has a complete, valid manifest and matching strings', () => {
    expect(checkSimPackage(manifest as unknown as SimManifest, { en, hi }, [])).toEqual([]);
  });

  it('reports what the lesson card reads, with the card units (friction N, angle °)', () => {
    const units = Object.fromEntries(manifest.readings.map((r) => [r.name, r.unit]));
    expect(units).toMatchObject({ friction: 'N', normal_force: 'N', angle: '°' });
  });

  it('sim.json matches the manifest: version, title, size, concepts and measurements', () => {
    expect([sim.id, sim.version, sim.size_bytes]).toEqual([manifest.id, manifest.version, manifest.size_bytes]);
    expect(sim.title).toEqual(manifest.title);
    expect(sim.concepts).toEqual(manifest.concepts);
    expect(sim.measurements).toEqual(manifest.readings);
    expect(Object.keys(sim.params_schema.properties)).toEqual(Object.keys(manifest.params));
  });

  it('defaults are the card setup: 2 kg, μs 0.5, μk 0.4, a level plank, g = 9.8', () => {
    const p = manifest.params;
    expect([p.mass.default, p.mu_s.default, p.mu_k.default, p.angle.default, p.g.default]).toEqual([2, 0.5, 0.4, 0, 9.8]);
  });

  it('each task passes for its angle and fails for a wrong one', () => {
    expect(passes('friction-15', at(15))).toBe(true);
    expect(passes('friction-20', at(20))).toBe(true);
    expect(passes('slip-angle', at(26.6))).toBe(true);
    expect(passes('friction-15', at(20))).toBe(false);
    expect(passes('friction-20', at(15))).toBe(false);
    // Just below the slip angle the block holds; well above it the angle is off.
    expect(passes('slip-angle', at(26.5))).toBe(false);
    expect(passes('slip-angle', at(28))).toBe(false);
  });

  it('tasks need the card mass and μs', () => {
    expect(passes('friction-15', at(15, { mass: 2.5 }))).toBe(false);
    expect(passes('slip-angle', at(26.6, { muS: 0.45 }))).toBe(false);
  });
});
