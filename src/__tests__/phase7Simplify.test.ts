import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { completeEnabledMap, completePredictorWeights, PREDICTOR_PRESETS } from '../algorithms/registry';
import { runWalkForwardBacktest } from '../analytics/backtest';
import type { LottoDraw, PurchasePlan, UserState } from '../types/lotto';
import { DEFAULT_COMBINATION_FILTER } from '../utils/combinatorics';
import { DEFAULT_PARAMS } from '../utils/defaults';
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
      const migrated = migrateLoadedUserState(loaded);
      expect(migrated.activePreset).toBe(id);
      expect(migrated.weights).toEqual(weights);
      expect(migrated.enabledMap).toEqual(enabledMap);
    }
  });
});

describe('Phase 7 G2: saved per-slip strategies', () => {
  const draws = (
    JSON.parse(fs.readFileSync(new URL('../../data/lotto_draws.json', import.meta.url), 'utf8')) as {
      draws: LottoDraw[];
    }
  ).draws
    .slice()
    .sort((a, b) => a.round - b.round)
    .slice(-200);
  const balanced = PREDICTOR_PRESETS.find((p) => p.id === 'balanced')!;
  const legacyPlan = {
    slips: [
      {
        id: 's1',
        rows: ['A', 'B', 'C'],
        presetId: 'slip-custom',
        customWeights: completePredictorWeights({ gapHazard: 100 }),
        customEnabled: completeEnabledMap({ gapHazard: true }),
        customParams: { ...DEFAULT_PARAMS, tolerancePct: 9 },
        customFilterConfig: { ...DEFAULT_COMBINATION_FILTER },
        fixedNumbers: [7],
        excludedNumbers: [1, 2],
      },
      { id: 's2', rows: ['A', 'A', 'B'], presetId: 'only-emaMomentum', allowSameNumbersWithOtherSets: true },
    ],
    arrangement: { mode: 'spread', poolSize: 24 },
  } as PurchasePlan;

  it('every slip follows the main strategy after loading; numbers, groups and arrangement stay', () => {
    const migrated = migrateLoadedUserState(savedState({ purchasePlan: legacyPlan }));
    for (const slip of migrated.purchasePlan.slips) {
      expect(slip.presetId).toBe('current');
      expect(slip.customWeights).toBeUndefined();
      expect(slip.customEnabled).toBeUndefined();
      expect(slip.customParams).toBeUndefined();
      expect(slip.customFilterConfig).toBeUndefined();
    }
    const [s1, s2] = migrated.purchasePlan.slips;
    expect(s1.rows).toEqual(['A', 'B', 'C']);
    expect(s1.fixedNumbers).toEqual([7]);
    expect(s1.excludedNumbers).toEqual([1, 2]);
    expect(s2.rows).toEqual(['A', 'A', 'B']);
    expect(s2.allowSameNumbersWithOtherSets).toBe(true);
    expect(migrated.purchasePlan.arrangement).toEqual({ mode: 'spread', poolSize: 24 });
    expect(legacyPlan.slips[0].presetId).toBe('slip-custom'); // input untouched
  });

  it('the validation backtest of the migrated plan equals the same plan written without slip strategies', () => {
    const migratedPlan = migrateLoadedUserState(savedState({ purchasePlan: legacyPlan })).purchasePlan;
    const plainPlan: PurchasePlan = {
      slips: legacyPlan.slips.map((s) => ({
        id: s.id,
        rows: s.rows,
        fixedNumbers: s.fixedNumbers,
        excludedNumbers: s.excludedNumbers,
        allowSameNumbersWithOtherSets: s.allowSameNumbersWithOtherSets,
      })),
      arrangement: legacyPlan.arrangement,
    };
    const base = {
      allDraws: draws,
      testRoundCount: 10,
      gamesPerRound: 6,
      includeBonus: false,
      periodPreset: '1y' as const,
      weights: balanced.weights,
      enabledMap: balanced.enabled,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
    };
    const a = runWalkForwardBacktest({ ...base, purchasePlan: migratedPlan });
    const b = runWalkForwardBacktest({ ...base, purchasePlan: plainPlan });
    expect(a.hitRounds).toBe(b.hitRounds);
    expect(a.rankCounts).toEqual(b.rankCounts);
    expect(a.details.map((d) => d.generatedLines)).toEqual(b.details.map((d) => d.generatedLines));
  });
});
