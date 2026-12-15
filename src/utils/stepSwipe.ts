/** Swipe-between-wizard-steps decisions (pure, tested in stepSwipe.test.ts). */

/** Movement (px) before a touch is classified as horizontal or vertical. */
export const SWIPE_LOCK_DISTANCE = 10;
/** Share of the content width that commits a step change on release. */
export const SWIPE_COMMIT_RATIO = 0.22;
/** Flick speed (px/ms) that commits a step change even when the distance is short. */
export const SWIPE_FLICK_VELOCITY = 0.45;
/** Minimum distance (px) a flick must still travel. */
export const SWIPE_FLICK_MIN_DISTANCE = 30;
/** Touches starting this close to the screen edge are left to the OS back gesture. */
export const SWIPE_EDGE_GUTTER = 18;

export type SwipeAxis = 'pending' | 'horizontal' | 'vertical';

/** Decide which way a touch is going once it has moved far enough. */
export function classifySwipe(dx: number, dy: number): SwipeAxis {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax < SWIPE_LOCK_DISTANCE && ay < SWIPE_LOCK_DISTANCE) return 'pending';
  return ax > ay * 1.3 ? 'horizontal' : 'vertical';
}

/**
 * Content offset for a finger movement. Pulling past the first or last step only
 * moves a quarter as far, so the edge is felt without a step change.
 */
export function swipeOffset(dx: number, canPrev: boolean, canNext: boolean): number {
  if ((dx > 0 && !canPrev) || (dx < 0 && !canNext)) return dx * 0.25;
  return dx;
}

/** -1 = previous step, 1 = next step, 0 = snap back. */
export function decideSwipe(
  dx: number,
  width: number,
  velocity: number,
  canPrev: boolean,
  canNext: boolean,
): -1 | 0 | 1 {
  if (width <= 0) return 0;
  const far = Math.abs(dx) >= width * SWIPE_COMMIT_RATIO;
  const flick =
    Math.abs(velocity) >= SWIPE_FLICK_VELOCITY &&
    Math.abs(dx) >= SWIPE_FLICK_MIN_DISTANCE &&
    Math.sign(velocity) === Math.sign(dx);
  if (!far && !flick) return 0;
  if (dx < 0) return canNext ? 1 : 0;
  return canPrev ? -1 : 0;
}
