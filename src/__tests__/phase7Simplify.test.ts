import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { completeEnabledMap, completePredictorWeights, PREDICTOR_PRESETS } from '../algorithms/registry';
import { runWalkForwardBacktest } from '../analytics/backtest';
import {
  applySimplicityBand,
  optimizeLottoRatiosAsync,
  simplicityBandWidth,
} from '../analytics/ratioOptimizer';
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

describe('Phase 7 G7: single-algorithm baselines and the simplicity band', () => {
  it('band width is half a binomial standard deviation, at least 1', () => {
    expect(simplicityBandWidth(50, 27)).toBe(2); // p ≈ 0.55 (30 games)
    expect(simplicityBandWidth(50, 10)).toBe(1); // p = 0.2 (5 games)
    expect(simplicityBandWidth(50, 0)).toBe(1);
    expect(simplicityBandWidth(0, 0)).toBe(1);
    expect(simplicityBandWidth(200, 100)).toBe(4);
  });

  it('inside the band fewer active algorithms come first; outside it the order is kept', () => {
    const ranked = [
      { vec: [50, 30, 20], hitRounds: 30 },
      { vec: [60, 40, 0], hitRounds: 29 },
      { vec: [100, 0, 0], hitRounds: 28 },
      { vec: [0, 100, 0], hitRounds: 27 }, // 3 below the leader: outside d = 2
      { vec: [40, 40, 20], hitRounds: 26 },
    ];
    const out = applySimplicityBand(ranked, 50);
    expect(out.map((c) => c.vec.join(','))).toEqual(['100,0,0', '60,40,0', '50,30,20', '0,100,0', '40,40,20']);
    expect(ranked[0].vec).toEqual([50, 30, 20]); // input untouched
  });

  it('the search reports each selected algorithm at 100% and orders its results by the band', async () => {
    const all = (
      JSON.parse(fs.readFileSync(new URL('../../data/lotto_draws.json', import.meta.url), 'utf8')) as {
        draws: LottoDraw[];
      }
    ).draws
      .slice()
      .sort((a, b) => a.round - b.round)
      .slice(-150);
    const ROUNDS = 8;
    const plan: PurchasePlan = {
      slips: [{ id: 's1', rows: ['A', 'B', 'C', 'D', 'E'] }],
      arrangement: { mode: 'spread', poolSize: 24 },
    };
    const ids = ['meanReversion', 'gapHazard', 'emaMomentum'] as const;
    const out = await optimizeLottoRatiosAsync({
      allDraws: all,
      testRoundCount: ROUNDS,
      gamesPerRound: 5,
      includeBonus: false,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
      selectedPredictorIds: [...ids],
      purchasePlan: plan,
      skipTimeGuard: true,
      preferSimpleRatios: true,
    });
    if (out.status !== 'completed') throw new Error(out.status);
    expect(out.singleBaselines?.map((b) => b.id)).toEqual([...ids]);
    for (const b of out.singleBaselines ?? []) {
      const bt = runWalkForwardBacktest({
        allDraws: all,
        testRoundCount: ROUNDS,
        gamesPerRound: 5,
        includeBonus: false,
        weights: b.weights,
        enabledMap: b.enabledMap,
        params: DEFAULT_PARAMS,
        filter: DEFAULT_COMBINATION_FILTER,
        purchasePlan: plan,
        customPresets: [],
      });
      expect(b.hitRounds).toBe(bt.hitRounds);
      expect(b.testedRounds).toBe(ROUNDS);
    }
    const res = out.topResults;
    const leader = Math.max(...res.map((r) => r.backtestResult.hitRounds));
    const d = simplicityBandWidth(ROUNDS, leader);
    const active = (r: (typeof res)[number]) => r.summaryParts.length;
    for (let i = 1; i < res.length; i += 1) {
      const a = res[i - 1];
      const b = res[i];
      if (b.backtestResult.hitRounds >= leader - d && a.backtestResult.hitRounds >= leader - d) {
        expect(active(a)).toBeLessThanOrEqual(active(b));
      }
    }
  });
});
