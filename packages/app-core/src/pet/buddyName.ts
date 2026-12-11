/** The study buddy's name: 1 to 12 characters of letters (any script, with marks) and single spaces. */
export const BUDDY_NAME_MAX = 12;

export type BuddyNameError = 'empty' | 'too_long' | 'letters';

/** The reason a name cannot be saved, or null. The same rule as the API (PetNamed). */
export function buddyNameError(raw: string): BuddyNameError | null {
  const name = raw.trim().split(/\s+/).filter(Boolean).join(' ');
  if (!name) return 'empty';
  if ([...name].length > BUDDY_NAME_MAX) return 'too_long';
  return /^[\p{L}\p{M}]+(?: [\p{L}\p{M}]+)*$/u.test(name) ? null : 'letters';
}
