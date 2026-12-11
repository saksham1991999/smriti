import type { PlantSection, StreakSection } from '../sync/types';
import { nextStageAt, stageForPoints } from './plant';

/** A passed test-out counts as one lesson; the server replaces this on the next sync. */
export function optimisticTestOutDay(streak: StreakSection | null, plant: PlantSection | null): { streak: StreakSection; plant: PlantSection | null } | null {
  if (!streak || streak.today_qualified) return null;
  const current = streak.current + 1;
  const days = (plant?.study_days ?? 0) + 1;
  return {
    streak: { ...streak, current, longest: Math.max(streak.longest, current), today_qualified: true, at_risk: false },
    plant: plant ? { ...plant, study_days: days, stage: stageForPoints(days), next_stage_at: nextStageAt(days) } : null,
  };
}
