/**
 * A block on a plank tilted by θ (no air resistance, rigid block). Pure functions shared by the scene and tests.
 *
 *   Normal force         N = m g cos θ
 *   Pull down the slope  m g sin θ
 *   Limiting friction    fs,max = μs N
 *
 * At rest, static friction is self-adjusting: f = m g sin θ, as long as m g sin θ ≤ μs N, that is
 * tan θ ≤ μs. Past that the block slips. While it slides, friction is kinetic: f = μk N, and the block
 * speeds up down the slope with a = g (sin θ − μk cos θ). The block slips first at θ = arctan μs.
 */

export interface Incline {
  /** Mass of the block (kg). */
  mass: number;
  /** Coefficient of static friction. */
  muS: number;
  /** Coefficient of kinetic friction (never above μs; the model uses min(μk, μs)). */
  muK: number;
  /** Tilt of the plank above the horizontal (degrees). */
  angle: number;
  /** Gravity (m/s²). */
  g: number;
}

const rad = (deg: number): number => (deg * Math.PI) / 180;

function check(p: Incline): void {
  if (!(p.g > 0) || !Number.isFinite(p.g)) throw new Error('g must be > 0');
  if (!(p.mass > 0) || !Number.isFinite(p.mass)) throw new Error('mass must be > 0');
  if (!(p.muS >= 0) || !(p.muK >= 0)) throw new Error('friction coefficients must be ≥ 0');
  if (!(p.angle >= 0 && p.angle < 90)) throw new Error('angle must be 0 to below 90 degrees');
}

/** μk as the model uses it: kinetic friction is never stronger than static friction. */
export function muK(p: Incline): number {
  return Math.min(p.muK, p.muS);
}

/** Weight m g (N). */
export function weight(p: Incline): number {
  check(p);
  return p.mass * p.g;
}

/** N = m g cos θ. */
export function normalForce(p: Incline): number {
  return weight(p) * Math.cos(rad(p.angle));
}

/** m g sin θ, the part of the weight that pulls the block down the slope. */
export function slopePull(p: Incline): number {
  return weight(p) * Math.sin(rad(p.angle));
}

/** fs,max = μs N, the most static friction can give. */
export function limitingFriction(p: Incline): number {
  return p.muS * normalForce(p);
}

/** True when static friction cannot hold the block: m g sin θ > μs N (tan θ > μs). */
export function slips(p: Incline): boolean {
  // A small margin, so tan θ = μs exactly (for example 45° with μs = 1) counts as holding.
  return slopePull(p) > limitingFriction(p) + 1e-9 * weight(p);
}

/** The angle at which the block first slips: θ = arctan μs (degrees). */
export function slipAngle(muS: number): number {
  return (Math.atan(muS) * 180) / Math.PI;
}

/** Kinetic friction μk N, while the block slides. */
export function kineticFriction(p: Incline): number {
  return muK(p) * normalForce(p);
}

/** Friction on a block at rest: it matches m g sin θ (0 on a level plank). Only valid when the block holds. */
export function staticFriction(p: Incline): number {
  return slopePull(p);
}

/** Acceleration down the slope while sliding: a = g (sin θ − μk cos θ). Negative means the slide slows. */
export function slideAcceleration(p: Incline): number {
  check(p);
  return p.g * (Math.sin(rad(p.angle)) - muK(p) * Math.cos(rad(p.angle)));
}

/** The block's motion along the plank. `s` is the distance of its centre from the foot (m), `v` its speed down the slope (m/s). */
export interface Slide {
  s: number;
  v: number;
  moving: boolean;
}

/**
 * Advance the block by dt seconds. A block at rest starts to slide when it slips. A moving block
 * keeps sliding while a > 0, slows when a < 0 and stops when its speed reaches 0. `sMin` is the stop at the foot.
 */
export function stepSlide(p: Incline, state: Slide, dt: number, sMin: number): Slide {
  let { s, v, moving } = state;
  if (!moving && slips(p) && s > sMin) moving = true;
  if (!moving) return { s, v: 0, moving: false };
  const a = slideAcceleration(p);
  const v1 = v + a * dt;
  if (v1 <= 0) {
    // Slows to a stop inside this step: travel v² / 2|a| at most.
    const travel = a < 0 ? (v * v) / (-2 * a) : 0;
    return { s: Math.max(sMin, s - travel), v: 0, moving: false };
  }
  const s1 = s - ((v + v1) / 2) * dt;
  if (s1 <= sMin) return { s: sMin, v: 0, moving: false };
  return { s: s1, v: v1, moving: true };
}

/**
 * What the block does: at rest on its own, sliding (or about to, when it slips), or stopped
 * against the stop at the foot while it would still slip.
 */
export type BlockState = 'rest' | 'sliding' | 'stopped';

export function blockState(p: Incline, slide: Slide, sMin: number): BlockState {
  if (slide.moving) return 'sliding';
  if (!slips(p)) return 'rest';
  return slide.s <= sMin + 1e-9 ? 'stopped' : 'sliding';
}

/**
 * Friction and acceleration down the slope for the block's state.
 *   rest:     f = m g sin θ (static, self-adjusting), a = 0
 *   sliding:  f = μk N (kinetic), a = g (sin θ − μk cos θ)
 *   stopped:  at rest against the stop, so a = 0. Static friction is at its limit μs N and the stop
 *             pushes back the rest of m g sin θ.
 */
export function blockForces(p: Incline, state: BlockState): { friction: number; acceleration: number } {
  if (state === 'sliding') return { friction: kineticFriction(p), acceleration: slideAcceleration(p) };
  if (state === 'stopped') return { friction: limitingFriction(p), acceleration: 0 };
  return { friction: staticFriction(p), acceleration: 0 };
}

/** The reading each lesson task records (the card's `measurement`); friction for any other task. */
export const RECORDS: Readonly<Record<string, string>> = { 'friction-15': 'friction', 'friction-20': 'friction', 'slip-angle': 'angle' };

export function recordedName(taskId: string | undefined): string {
  return (taskId !== undefined ? RECORDS[taskId] : undefined) ?? 'friction';
}
