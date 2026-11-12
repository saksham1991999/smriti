import { describe, expect, it } from 'vitest';

import { fittingIds, type Plan, type PlanItem } from '../src';

const item = (id: string, kind: PlanItem['kind'], minutes: number): PlanItem => ({ id, kind, minutes, ref: {}, route: 'LES-01' });
const plan: Plan = {
  day: '2026-11-01', goalMinutes: 10, minutes: 10, totalMinutes: 11, source: 'server',
  items: [item('review', 'review', 3), item('learn:t', 'learn', 4), item('drill', 'drill', 3), item('daily_challenge', 'daily_challenge', 1)],
};

describe('fittingIds (server fit rule)', () => {
  it('keeps the review, the topic while time is left, the drill only if it fits', () => {
    expect([...fittingIds(plan, 5, new Set())]).toEqual(['review', 'learn:t', 'daily_challenge']);
  });
  it('counts a done item toward the time', () => {
    expect([...fittingIds(plan, 5, new Set(['drill']))]).toEqual(['drill', 'review', 'daily_challenge']);
  });
});
