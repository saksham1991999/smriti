/** Screens where a lesson card, mock section or challenge is running: it finishes first (me-money §4.7). */
const IN_ACTIVITY = /^\/(lesson|attempt|challenge|lab\/[^/]+\/play)(\/|$)/;
/** Screens the limit never interrupts: SET-19 itself and the way to a parent. */
const EXEMPT = /^\/(times-up|grown-ups|parent)/;

export const isActivityPath = (path: string): boolean => IN_ACTIVITY.test(path);
export const isExemptPath = (path: string): boolean => EXEMPT.test(path);
