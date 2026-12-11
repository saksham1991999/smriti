/**
 * Head-on (one-dimensional) collision on a level track with no friction: cart 1 (mass m1, velocity v1)
 * hits cart 2 (mass m2) at rest. Velocities are signed, positive in cart 1's starting direction.
 *
 * Momentum is kept in every collision:  m1 v1 = m1 v1f + m2 v2f.
 *
 * Elastic (kinetic energy is kept too):
 *   v1f = (m1 − m2) v1 / (m1 + m2),   v2f = 2 m1 v1 / (m1 + m2).
 *
 * Perfectly inelastic (the carts stick and move together):
 *   v1f = v2f = m1 v1 / (m1 + m2),
 *   kinetic energy lost = m1 v1² / 2 − (m1 + m2) v1f² / 2 = m1 m2 v1² / (2 (m1 + m2)).
 *
 * Momentum p = m v (kg m/s), kinetic energy K = m v² / 2 (J). Pure functions shared by the scene and tests.
 */

export interface Collision {
  /** Mass of cart 1 (kg). */
  m1: number;
  /** Mass of cart 2 (kg). */
  m2: number;
  /** Velocity of cart 1 before the collision (m/s). Cart 2 starts at rest. */
  v1: number;
  /** True: elastic. False: the carts stick together. */
  elastic: boolean;
}

export interface Outcome {
  /** Velocity of cart 1 after the collision (m/s, signed). */
  v1f: number;
  /** Velocity of cart 2 after the collision (m/s, signed). */
  v2f: number;
  /** Total momentum before and after (kg m/s). */
  pBefore: number;
  pAfter: number;
  /** Total kinetic energy before and after (J). */
  keBefore: number;
  keAfter: number;
  /** Kinetic energy lost in the collision (J). Zero for an elastic collision. */
  keLost: number;
}

function check(c: Collision): void {
  if (!(c.m1 > 0) || !Number.isFinite(c.m1)) throw new Error('m1 must be > 0');
  if (!(c.m2 > 0) || !Number.isFinite(c.m2)) throw new Error('m2 must be > 0');
  if (!(c.v1 >= 0) || !Number.isFinite(c.v1)) throw new Error('v1 must be ≥ 0');
}

/** Values within this of zero are zero, so float noise never shows as "−0.00" or a tiny loss. */
export function clean(v: number): number {
  return Math.abs(v) < 1e-9 ? 0 : v;
}

export const momentum = (m: number, v: number): number => m * v;
export const kineticEnergy = (m: number, v: number): number => 0.5 * m * v * v;

export function outcome(c: Collision): Outcome {
  check(c);
  const { m1, m2, v1 } = c;
  const v1f = c.elastic ? ((m1 - m2) * v1) / (m1 + m2) : (m1 * v1) / (m1 + m2);
  const v2f = c.elastic ? (2 * m1 * v1) / (m1 + m2) : v1f;
  const keBefore = kineticEnergy(m1, v1);
  const keAfter = kineticEnergy(m1, v1f) + kineticEnergy(m2, v2f);
  return {
    v1f: clean(v1f),
    v2f: clean(v2f),
    pBefore: momentum(m1, v1),
    pAfter: momentum(m1, v1f) + momentum(m2, v2f),
    keBefore,
    keAfter,
    keLost: clean(keBefore - keAfter),
  };
}

/** The reading each lesson task records (the card's `measurement`); v2 after the collision for any other task. */
export const RECORDS: Readonly<Record<string, string>> = { 'equal-masses': 'v2_final', 'light-on-heavy': 'v1_final', stick: 'ke_lost' };

export function recordedName(taskId: string | undefined): string {
  return (taskId !== undefined ? RECORDS[taskId] : undefined) ?? 'v2_final';
}
