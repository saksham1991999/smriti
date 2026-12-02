import type { PetCareAction } from '../rules/pet';

/**
 * ME-04 pet room on `GET /v1/pet` (me-money §3.3). The server decides every cap; these helpers
 * only predict what the care buttons show. Web and mobile share them.
 */

/** The state words ME-04 has copy for (`me_money:ME-04.state_*`). */
export const PET_ROOM_STATES = ['happy', 'content', 'sleepy', 'tired', 'missing_you', 'resting'] as const;
export type PetRoomState = (typeof PET_ROOM_STATES)[number];

/** The server's `pet.state`, or `content` for a state this build has no copy for. */
export function petRoomState(state: string | null | undefined): PetRoomState {
  return (PET_ROOM_STATES as readonly string[]).includes(state ?? '') ? (state as PetRoomState) : 'content';
}

/** The illustration mood per state (DESIGN.md §6.3: sad and unwell are always gentle). */
export const PET_ROOM_MOOD = {
  happy: 'happy',
  content: 'happy',
  sleepy: 'sleepy',
  tired: 'tired',
  missing_you: 'sadButHopeful',
  resting: 'resting',
} as const satisfies Record<PetRoomState, string>;

export type CareCounts = Record<PetCareAction, number>;

/** What the server counted today (`care_today`; a treat is sent as `feed`). */
export function careUsed(careToday: Record<string, number> | null | undefined): CareCounts {
  const c = careToday ?? {};
  return { pet: c['pet'] ?? 0, play: c['play'] ?? 0, treat: c['feed'] ?? 0 };
}

/** Care left today from the config caps (petting is capped by the mood it may add). */
export function careLeft(used: CareCounts, caps: { moodCap: number; petGain: number; plays: number; treats: number }): CareCounts {
  const pets = caps.petGain > 0 ? Math.ceil(caps.moodCap / caps.petGain) : 0;
  return {
    pet: Math.max(0, pets - used.pet),
    play: Math.max(0, caps.plays - used.play),
    treat: Math.max(0, caps.treats - used.treat),
  };
}
