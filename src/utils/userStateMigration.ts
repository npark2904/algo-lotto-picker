import type { UserState } from '../types/lotto';

/**
 * `activePreset` saved while the removed "매주 자동 적응" was on (Phase 5, removed in Phase 7 G1).
 * The ratio it last computed is already in `weights` / `enabledMap`.
 */
export const LEGACY_ADAPTIVE_PRESET_ID = 'adaptive';

/**
 * Brings a user state loaded from the server up to the current feature set, before it is
 * normalized. Pure: returns a new object and never touches the input.
 * - 'adaptive' preset → 'custom': the last computed ratio stays as manual values.
 */
export function migrateLoadedUserState(state: UserState): UserState {
  let next = state;
  if (next.activePreset === LEGACY_ADAPTIVE_PRESET_ID) {
    next = { ...next, activePreset: 'custom' };
  }
  return next;
}
