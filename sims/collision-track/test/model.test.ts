import { describe, expect, it } from 'vitest';
import { kineticEnergy, outcome, type Collision } from '../src/model';

const hit = (m1: number, m2: number, v1: number, elastic: boolean): Collision => ({ m1, m2, v1, elastic });

describe('collision model', () => {
  it('the card case: equal masses, elastic, 4 m/s: the carts swap velocities (v2f = 4, v1f = 0)', () => {
    const r = outcome(hit(1, 1, 4, true));
    expect(r.v2f).toBeCloseTo(4, 12);
    expect(r.v1f).toBe(0);
    expect(r.keLost).toBe(0);
  });

  it('the card case: 1 kg on 3 kg, elastic, 4 m/s: cart 1 bounces back at 2 m/s', () => {
    const r = outcome(hit(1, 3, 4, true));
    expect(r.v1f).toBeCloseTo(-2, 12);
    expect(r.v2f).toBeCloseTo(2, 12);
    expect(r.keAfter).toBeCloseTo(8, 12);
  });

  it('the card case: 1 kg and 3 kg stick at 4 m/s: both move at 1 m/s and 6 J of the 8 J is lost', () => {
    const r = outcome(hit(1, 3, 4, false));
    expect(r.v1f).toBeCloseTo(1, 12);
    expect(r.v2f).toBeCloseTo(1, 12);
    expect(r.keBefore).toBeCloseTo(8, 12);
    expect(r.keLost).toBeCloseTo(6, 12);
    // Closed form: m1 m2 v1² / (2 (m1 + m2)).
    expect(r.keLost).toBeCloseTo((1 * 3 * 16) / (2 * 4), 12);
  });

  it('NCERT Example 5.11: elastic, m2 = 2 m1: cart 1 keeps 1/9 of its kinetic energy, cart 2 gets 8/9', () => {
    const m1 = 1.5;
    const v1 = 3;
    const r = outcome(hit(m1, 2 * m1, v1, true));
    const k1i = kineticEnergy(m1, v1);
    expect(kineticEnergy(m1, r.v1f) / k1i).toBeCloseTo(1 / 9, 12);
    expect(kineticEnergy(2 * m1, r.v2f) / k1i).toBeCloseTo(8 / 9, 12);
  });

  it('momentum is kept in every collision; kinetic energy only in the elastic one', () => {
    for (const m1 of [0.5, 1, 2.3, 5]) {
      for (const m2 of [0.5, 1, 3, 5]) {
        for (const v1 of [0.5, 4, 8]) {
          const e = outcome(hit(m1, m2, v1, true));
          const s = outcome(hit(m1, m2, v1, false));
          expect(e.pAfter).toBeCloseTo(e.pBefore, 10);
          expect(s.pAfter).toBeCloseTo(s.pBefore, 10);
          expect(e.keAfter).toBeCloseTo(e.keBefore, 10);
          expect(e.keLost).toBe(0);
          expect(s.keLost).toBeGreaterThan(0);
          expect(s.keLost).toBeCloseTo((m1 * m2 * v1 * v1) / (2 * (m1 + m2)), 10);
          // Elastic: the relative speed of separation equals the speed of approach.
          expect(e.v2f - e.v1f).toBeCloseTo(v1, 10);
        }
      }
    }
  });

  it('a heavy cart hitting a light one keeps going forward; a light one bounces back', () => {
    expect(outcome(hit(5, 1, 4, true)).v1f).toBeGreaterThan(0);
    expect(outcome(hit(1, 5, 4, true)).v1f).toBeLessThan(0);
  });

  it('refuses non-physical input', () => {
    expect(() => outcome(hit(0, 1, 4, true))).toThrow();
    expect(() => outcome(hit(1, -1, 4, true))).toThrow();
    expect(() => outcome(hit(1, 1, -4, true))).toThrow();
    expect(() => outcome(hit(1, 1, Number.NaN, false))).toThrow();
  });
});
