import { describe, expect, it } from 'vitest';
import { evaluateTask, type TaskSpec } from '@smriti/sim-bridge';
import { checkSimPackage, type SimManifest } from '@smriti/sim-kit';
import manifest from '../manifest.json';
import sim from '../sim.json';
import en from '../strings.en.json';
import hi from '../strings.hi.json';
import { angularAcceleration, kineticEnergy, momentOfInertia, spinAt, torque, work, type Wheel } from '../src/model';

const tasks = manifest.tasks as unknown as TaskSpec[];
const task = (id: string): TaskSpec => {
  const found = tasks.find((x) => x.id === id);
  if (!found) throw new Error(id);
  return found;
};

/** The readings t seconds into a run (the same names and model as main.ts). */
function readings(w: Wheel, t: number, cord = 2): Record<string, number> {
  const s = spinAt(w, t, cord);
  return {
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
}

const disc: Wheel = { mass: 20, radius: 0.2, pull: 25, ring: false };
const passes = (id: string, w: Wheel, t = 0, cord = 2): boolean => evaluateTask(task(id), { current: readings(w, t, cord), recorded: [] }).correct;

describe('flywheel-cord package', () => {
  it('has a complete, valid manifest and matching strings', () => {
    expect(checkSimPackage(manifest as unknown as SimManifest, { en, hi }, [])).toEqual([]);
  });

  it('reports what the lesson card reads, with the card units', () => {
    const units = Object.fromEntries(manifest.readings.map((r) => [r.name, r.unit]));
    expect(units).toMatchObject({ alpha: 'rad/s²', omega: 'rad/s', kinetic_energy: 'J' });
  });

  it('sim.json matches the manifest: version, title, size, concepts and measurements', () => {
    expect([sim.id, sim.version, sim.size_bytes]).toEqual([manifest.id, manifest.version, manifest.size_bytes]);
    expect(sim.title).toEqual(manifest.title);
    expect(sim.concepts).toEqual(manifest.concepts);
    expect(sim.measurements).toEqual(manifest.readings);
    expect(Object.keys(sim.params_schema.properties)).toEqual(Object.keys(manifest.params));
  });

  it('defaults are the card setup: a 20 kg disc of radius 0.2 m, pulled with 25 N over 2 m', () => {
    const p = manifest.params;
    expect([p.mass.default, p.radius.default, p.pull.default, p.ring.default, p.cord_length.default]).toEqual([20, 0.2, 25, 0, 2]);
  });

  it('each task passes for its setup once the cord has been pulled', () => {
    expect(passes('disc', disc, 0.5)).toBe(true);
    expect(passes('energy', disc, 99)).toBe(true);
    expect(passes('ring', { ...disc, ring: true }, 0.5)).toBe(true);
  });

  it('the disc and ring tasks need a pull: the card setup alone, at rest, does not pass', () => {
    expect(passes('disc', disc, 0)).toBe(false);
    expect(passes('ring', { ...disc, ring: true }, 0)).toBe(false);
  });

  it('each task fails for the wrong setup', () => {
    expect(passes('disc', { ...disc, ring: true }, 0.5)).toBe(false);
    expect(passes('ring', disc, 0.5)).toBe(false);
    expect(passes('disc', { ...disc, pull: 30 }, 0.5)).toBe(false);
    // Energy needs the full 2 m unwound.
    expect(passes('energy', disc, 0.5)).toBe(false);
    expect(passes('energy', disc, 99, 3)).toBe(false);
  });
});
