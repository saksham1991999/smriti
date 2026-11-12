import { describe, expect, it } from 'vitest';
import {
  kineticFriction,
  limitingFriction,
  muK,
  normalForce,
  slideAcceleration,
  slipAngle,
  slips,
  staticFriction,
  stepSlide,
  type Incline,
  type Slide,
} from '../src/model';

const at = (angle: number, o: Partial<Incline> = {}): Incline => ({ mass: 2, muS: 0.5, muK: 0.4, angle, g: 9.8, ...o });
const near = (actual: number, expected: number, tol: number): void => {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tol);
};

describe('friction on an incline', () => {
  it('the card case (2 kg, μs 0.5, g 9.8): friction at rest is 5.07 N at 15° and 6.70 N at 20°', () => {
    near(staticFriction(at(15)), 5.07, 0.01);
    near(staticFriction(at(20)), 6.7, 0.01);
    // f = m g sin θ exactly.
    expect(staticFriction(at(15))).toBeCloseTo(2 * 9.8 * Math.sin(Math.PI / 12), 12);
    expect(slips(at(15))).toBe(false);
    expect(slips(at(20))).toBe(false);
  });

  it('the card case: the block first slips at 26.6° (tan θ = μs = 0.5)', () => {
    near(slipAngle(0.5), 26.6, 0.05);
    expect(slips(at(26.5))).toBe(false);
    expect(slips(at(26.6))).toBe(true);
  });

  it('NCERT Example 4.8: a 4 kg block that starts to slide at 15° has μs = tan 15° = 0.27', () => {
    const mu = Math.tan((15 * Math.PI) / 180);
    expect(Number(mu.toFixed(2))).toBe(0.27);
    expect(slipAngle(mu)).toBeCloseTo(15, 10);
    expect(slips(at(14.9, { mass: 4, muS: mu, muK: 0.2 }))).toBe(false);
    expect(slips(at(15.1, { mass: 4, muS: mu, muK: 0.2 }))).toBe(true);
    // The slip angle does not depend on the mass.
    expect(slips(at(15.1, { mass: 0.5, muS: mu, muK: 0.2 }))).toBe(true);
  });

  it('static friction is self-adjusting: it equals m g sin θ and grows with θ up to μs N', () => {
    let last = -1;
    for (let a = 0; a <= 26.5; a += 0.5) {
      const p = at(a);
      expect(staticFriction(p)).toBeGreaterThan(last);
      expect(staticFriction(p)).toBeLessThanOrEqual(limitingFriction(p) + 1e-12);
      last = staticFriction(p);
    }
    expect(staticFriction(at(0))).toBe(0);
    expect(normalForce(at(0))).toBeCloseTo(19.6, 12);
    expect(limitingFriction(at(0))).toBeCloseTo(9.8, 12);
  });

  it('sliding: f = μk N and a = g (sin θ − μk cos θ)', () => {
    const p = at(30);
    const c = Math.cos(Math.PI / 6);
    expect(kineticFriction(p)).toBeCloseTo(0.4 * 2 * 9.8 * c, 12);
    expect(slideAcceleration(p)).toBeCloseTo(9.8 * (0.5 - 0.4 * c), 12);
    // m a = m g sin θ − f (Newton's second law along the slope).
    expect(2 * slideAcceleration(p)).toBeCloseTo(2 * 9.8 * 0.5 - kineticFriction(p), 10);
  });

  it('μk is never above μs', () => {
    expect(muK(at(30, { muS: 0.3, muK: 0.6 }))).toBe(0.3);
  });

  it('a slipping block covers a t² / 2 from rest', () => {
    const p = at(30);
    let s: Slide = { s: 1.6, v: 0, moving: false };
    for (let i = 0; i < 500; i += 1) s = stepSlide(p, s, 0.001, 0.2);
    expect(s.moving).toBe(true);
    near(1.6 - s.s, (slideAcceleration(p) * 0.25) / 2, 1e-6);
    near(s.v, slideAcceleration(p) * 0.5, 1e-9);
  });

  it('stops at the foot; a block at rest that holds stays put', () => {
    let s: Slide = { s: 1.6, v: 0, moving: false };
    for (let i = 0; i < 1000; i += 1) s = stepSlide(at(45), s, 0.01, 0.2);
    expect(s).toEqual({ s: 0.2, v: 0, moving: false });
    expect(stepSlide(at(20), { s: 1, v: 0, moving: false }, 0.1, 0.2)).toEqual({ s: 1, v: 0, moving: false });
  });

  it('once moving, the block keeps sliding while tan θ > μk, and stops when tan θ < μk', () => {
    // tan 24° = 0.445: between μk = 0.4 and μs = 0.5, so it holds from rest but keeps sliding once moving.
    expect(slips(at(24))).toBe(false);
    const going = stepSlide(at(24), { s: 1, v: 0.5, moving: true }, 0.1, 0.2);
    expect(going.moving).toBe(true);
    expect(going.v).toBeGreaterThan(0.5);
    // tan 15° = 0.27 < μk: the slide slows and stops.
    let s: Slide = { s: 1.5, v: 0.5, moving: true };
    for (let i = 0; i < 200; i += 1) s = stepSlide(at(15), s, 0.01, 0.2);
    expect(s.moving).toBe(false);
    expect(s.v).toBe(0);
    // Distance to stop: v² / 2|a|.
    near(1.5 - s.s, 0.25 / (2 * -slideAcceleration(at(15))), 0.01);
  });

  it('refuses non-physical input', () => {
    expect(() => normalForce(at(15, { g: 0 }))).toThrow();
    expect(() => normalForce(at(15, { mass: 0 }))).toThrow();
    expect(() => normalForce(at(95))).toThrow();
  });
});
