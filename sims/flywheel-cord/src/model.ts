/**
 * A wheel on a fixed, frictionless axle, turned from rest by a steady pull F on a cord wound round its rim.
 * Pure functions shared by the scene and tests.
 *
 *   Moment of inertia   I = M R² / 2 (uniform disc),  I = M R² (thin ring)
 *   Torque              τ = F R
 *   Angular accel.      α = τ / I
 *   Angle turned        θ = s / R         (s = length of cord unwound)
 *   Angular speed       ω² = 2 α θ,  ω = α t
 *   Kinetic energy      K = I ω² / 2
 *   Work by the pull    W = F s,  and K = W at every moment (no friction).
 */

export interface Wheel {
  /** Mass of the wheel (kg). */
  mass: number;
  /** Radius (m). */
  radius: number;
  /** Steady pull on the cord (N). */
  pull: number;
  /** True for a thin ring, false for a uniform disc. */
  ring: boolean;
}

function check(w: Wheel): void {
  if (!(w.mass > 0) || !Number.isFinite(w.mass)) throw new Error('mass must be > 0');
  if (!(w.radius > 0) || !Number.isFinite(w.radius)) throw new Error('radius must be > 0');
  if (!(w.pull >= 0) || !Number.isFinite(w.pull)) throw new Error('pull must be ≥ 0');
}

/** I = M R² for a ring, M R² / 2 for a disc. */
export function momentOfInertia(w: Wheel): number {
  check(w);
  return (w.ring ? 1 : 0.5) * w.mass * w.radius * w.radius;
}

/** τ = F R. */
export function torque(w: Wheel): number {
  check(w);
  return w.pull * w.radius;
}

/** α = τ / I. */
export function angularAcceleration(w: Wheel): number {
  return torque(w) / momentOfInertia(w);
}

/** Time to unwind a length s of cord from rest: s = R α t² / 2, so t = √(2 s / (R α)). */
export function timeToUnwind(w: Wheel, s: number): number {
  const a = angularAcceleration(w);
  return a > 0 ? Math.sqrt((2 * s) / (w.radius * a)) : Number.POSITIVE_INFINITY;
}

/** ω after a length s of cord has unwound from rest: ω² = 2 α θ with θ = s / R. */
export function omegaAfter(w: Wheel, s: number): number {
  return Math.sqrt((2 * angularAcceleration(w) * s) / w.radius);
}

/** K = I ω² / 2. */
export function kineticEnergy(w: Wheel, omega: number): number {
  return 0.5 * momentOfInertia(w) * omega * omega;
}

/** W = F s. */
export function work(w: Wheel, s: number): number {
  check(w);
  return w.pull * s;
}

export interface Spin {
  /** Time since the pull started (s). */
  t: number;
  /** Angle turned (rad). */
  theta: number;
  /** Angular speed (rad/s). */
  omega: number;
  /** Cord unwound (m). */
  unwound: number;
}

/** The wheel t seconds after the pull starts from rest, until a length `cord` has unwound (then the run stops). */
export function spinAt(w: Wheel, t: number, cord: number): Spin {
  const a = angularAcceleration(w);
  const tt = Math.min(Math.max(0, t), timeToUnwind(w, cord));
  const theta = (a * tt * tt) / 2;
  return { t: tt, theta, omega: a * tt, unwound: Math.min(cord, theta * w.radius) };
}

/** The reading each lesson task records (the card's `measurement`); α for any other task. */
export const RECORDS: Readonly<Record<string, string>> = { disc: 'alpha', energy: 'kinetic_energy', ring: 'alpha' };

export function recordedName(taskId: string | undefined): string {
  return (taskId !== undefined ? RECORDS[taskId] : undefined) ?? 'alpha';
}
