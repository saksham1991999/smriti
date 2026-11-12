import { addDays, startOfLocalDay, type LocalDate } from '../time';

/**
 * ME-20 quests on `GET /v1/quests` (me-money §3.7). Titles are the shared catalogue's ME-20
 * templates, picked by the quest's counter; rewards are shown up front. The server decides
 * progress and claims.
 */

/** A `GET /v1/quests` row (api-client `QuestOut`). */
export interface QuestWire {
  id: string;
  period: 'daily' | 'weekly' | 'event';
  counter: string | null;
  /** A catalogue key the server sets for this quest (takes `{n}` = target). */
  title_key?: string | null;
  target: number;
  progress: number;
  reward: Record<string, number>;
  /** Inclusive local date (daily: today, weekly: Sunday). */
  period_end: LocalDate;
  completed: boolean;
  claimed: boolean;
}

/** A catalogue key (`me_money:...`) and its values, for the app's translator. */
export interface QuestCopy {
  key: string;
  values: Record<string, number>;
}

const TITLE_KEY: Record<string, string> = {
  lessons_completed: 'me_money:ME-20.template_lessons',
  cards_reviewed: 'me_money:ME-20.template_reviews',
  reviews: 'me_money:ME-20.template_reviews',
  minutes: 'me_money:ME-20.template_minutes',
  mock_sections: 'me_money:ME-20.template_mock',
  practice_questions: 'me_money:WEB-09.quest_practice',
  correct_answers: 'me_money:WEB-09.quest_correct',
  daily_challenge: 'me_money:WEB-09.quest_challenge',
  focus_sessions: 'me_money:WEB-09.quest_focus',
  xp: 'me_money:WEB-09.quest_xp',
};

export function questTitle(q: Pick<QuestWire, 'counter' | 'target' | 'title_key'>): QuestCopy {
  return { key: q.title_key ?? TITLE_KEY[q.counter ?? ''] ?? 'me_money:WEB-09.quest_other', values: { n: q.target } };
}

/** "+10 gems · +20 XP", or null when the quest gives neither. */
export function questReward(q: Pick<QuestWire, 'reward'>): QuestCopy | null {
  const n = q.reward['gems'] ?? 0;
  const x = q.reward['xp'] ?? 0;
  if (n && x) return { key: 'me_money:ME-20.reward', values: { n, x } };
  if (n) return { key: 'me_money:ME-20.reward.1', values: { n } };
  if (x) return { key: 'me_money:ME-20.reward.2', values: { x } };
  return null;
}

export interface QuestBoard {
  daily: QuestWire[];
  weekly: QuestWire[];
  event: QuestWire[];
  claimable: boolean;
  allClaimed: boolean;
}

/** Groups the quests. Under-10s see daily quests only (ME-20 states). */
export function questBoard<T extends QuestWire>(quests: readonly T[], opts: { under10: boolean }): QuestBoard & { daily: T[]; weekly: T[]; event: T[] } {
  const all = quests.filter((q) => !opts.under10 || q.period === 'daily');
  return {
    daily: all.filter((q) => q.period === 'daily'),
    weekly: all.filter((q) => q.period === 'weekly'),
    event: all.filter((q) => q.period === 'event'),
    claimable: all.some((q) => q.completed && !q.claimed),
    allClaimed: all.length > 0 && all.every((q) => q.claimed),
  };
}

/** Hours and minutes until a period resets: local midnight after its inclusive end date. */
export function untilReset(periodEnd: LocalDate, now: number, timeZone: string): { h: number; m: number } {
  const mins = Math.max(0, Math.floor((startOfLocalDay(addDays(periodEnd, 1), timeZone) - now) / 60_000));
  return { h: Math.floor(mins / 60), m: mins % 60 };
}
