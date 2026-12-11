import { describe, expect, it } from 'vitest';
import { completeEnabledMap, completePredictorWeights } from '../algorithms/registry';
import type { UserState } from '../types/lotto';
import { DEFAULT_PERSONAL_INPUT } from '../utils/personalInput';
import { DEFAULT_PURCHASE_PLAN } from '../utils/purchasePlan';
import { LEGACY_ADAPTIVE_PRESET_ID, migrateLoadedUserState } from '../utils/userStateMigration';

function savedState(overrides: Partial<UserState>): UserState {
  return {
    savedTickets: [],
    manualPickHistory: [],
    customPresets: [],
    activePreset: 'balanced',
    weights: completePredictorWeights(null),
    personalInput: DEFAULT_PERSONAL_INPUT,
    purchasePlan: DEFAULT_PURCHASE_PLAN,
    ...overrides,
  };
}

describe('Phase 7 G1: saved state from the removed adaptive mode', () => {
  const weights = completePredictorWeights({ meanReversion: 40, gapHazard: 35, emaMomentum: 25 });
  const enabledMap = completeEnabledMap({ meanReversion: true, gapHazard: true, emaMomentum: true });

  it("'adaptive' becomes 'custom' and keeps the last computed ratio", () => {
    const loaded = savedState({ activePreset: LEGACY_ADAPTIVE_PRESET_ID, weights, enabledMap });
    const migrated = migrateLoadedUserState(loaded);
    expect(migrated.activePreset).toBe('custom');
    expect(migrated.weights).toEqual(weights);
    expect(migrated.enabledMap).toEqual(enabledMap);
    expect(loaded.activePreset).toBe(LEGACY_ADAPTIVE_PRESET_ID); // input untouched
  });

  it('other presets are left as they are', () => {
    for (const id of ['balanced', 'custom', 'only-gapHazard', 'my-preset-1']) {
      const loaded = savedState({ activePreset: id, weights, enabledMap });
      expect(migrateLoadedUserState(loaded)).toEqual(loaded);
    }
  });
});
