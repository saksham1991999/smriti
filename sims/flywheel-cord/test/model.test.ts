import { describe, expect, it } from 'vitest';
import { angularAcceleration, kineticEnergy, momentOfInertia, omegaAfter, spinAt, timeToUnwind, torque, work, type Wheel } from '../src/model';

const disc: Wheel = { mass: 20, radius: 0.2, pull: 25, ring: false };
const ring: Wheel = { ...disc, ring: true };

describe('flywheel and cord', () => {
  it('NCERT Example 6.12 (20 kg, 0.2 m, 25 N): τ = 5 N m, I = 0.4 kg m², α = 12.5 rad/s²', () => {
    expect(torque(disc)).toBeCloseTo(5, 12);
    expect(momentOfInertia(disc)).toBeCloseTo(0.4, 12);
    expect(angularAcceleration(disc)).toBeCloseTo(12.5, 12);
  });

  it('NCERT Example 6.12: after 2 m of cord, W = 50 J and K = 50 J (ω² = 250)', () => {
    const w = omegaAfter(disc, 2);
    expect(w * w).toBeCloseTo(250, 10);
    expect(work(disc, 2)).toBeCloseTo(50, 12);
    expect(kineticEnergy(disc, w)).toBeCloseTo(50, 10);
  });

  it('a ring of the same mass and radius has twice the moment of inertia, so half the angular acceleration: 6.25 rad/s²', () => {
    expect(momentOfInertia(ring)).toBeCloseTo(2 * momentOfInertia(disc), 12);
    expect(angularAcceleration(ring)).toBeCloseTo(6.25, 12);
  });

  it('K = W at every moment of the pull, for any wheel', () => {
    for (const w of [disc, ring, { mass: 3, radius: 0.07, pull: 41, ring: false }]) {
      const end = timeToUnwind(w, 3);
      for (const f of [0.1, 0.35, 0.8, 1]) {
        const s = spinAt(w, end * f, 3);
        expect(kineticEnergy(w, s.omega)).toBeCloseTo(work(w, s.unwound), 9);
      }
    }
  });

  it('the run follows θ = α t² / 2 and ω = α t, and stops when the set cord length has unwound', () => {
    const s = spinAt(disc, 0.5, 2);
    expect(s.theta).toBeCloseTo((12.5 * 0.25) / 2, 12);
    expect(s.omega).toBeCloseTo(6.25, 12);
    expect(s.unwound).toBeCloseTo(s.theta * 0.2, 12);
    const end = spinAt(disc, 99, 2);
    expect(end.t).toBeCloseTo(timeToUnwind(disc, 2), 12);
    expect(end.unwound).toBeCloseTo(2, 12);
    expect(end.omega).toBeCloseTo(Math.sqrt(250), 10);
    expect(spinAt(disc, 0, 2)).toEqual({ t: 0, theta: 0, omega: 0, unwound: 0 });
  });

  it('refuses non-physical input', () => {
    expect(() => torque({ ...disc, radius: 0 })).toThrow();
    expect(() => momentOfInertia({ ...disc, mass: -1 })).toThrow();
    expect(() => torque({ ...disc, pull: Number.NaN })).toThrow();
  });
});
