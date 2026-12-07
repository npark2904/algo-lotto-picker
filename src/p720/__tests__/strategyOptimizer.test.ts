import { describe, expect, it } from 'vitest';
import {
  PREDICTOR_PRESETS,
  stripPersonalCondenser,
  usesPersonalCondenser,
} from '../algorithms/registry';
import { runWalkForwardBacktest } from '../analytics/backtest';
import {
  optimizeP720StrategiesAsync,
  rankP720OptimizerCandidates,
} from '../analytics/strategyOptimizer';
import type { PensionDraw, PredictorEnabledMap, PredictorWeights, PurchasePlan } from '../types/p720';
import { DEFAULT_PENSION_FILTER } from '../utils/pensionRules';

const BALANCED = PREDICTOR_PRESETS.find((p) => p.id === 'balanced')!;
const DEFAULT_WEIGHTS: PredictorWeights = BALANCED.weights;
const ALL_ENABLED: PredictorEnabledMap = {
  meanReversion: true,
  gapHazard: true,
  emaMomentum: true,
  markovSynergy: true,
  metaAdaptive: true,
  personalCondenser: true,
};

function makeSyntheticP720Draws(count: number): PensionDraw[] {
  const draws: PensionDraw[] = [];
  let s = 72012345;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 1; i <= count; i += 1) {
    draws.push({
      round: i,
      date: `2025-02-${String((i % 28) + 1).padStart(2, '0')}`,
      group: 1 + Math.floor(rand() * 5),
      digits: [
        Math.floor(rand() * 10),
        Math.floor(rand() * 10),
        Math.floor(rand() * 10),
        Math.floor(rand() * 10),
        Math.floor(rand() * 10),
        Math.floor(rand() * 10),
      ],
      bonusDigits: [
        Math.floor(rand() * 10),
        Math.floor(rand() * 10),
        Math.floor(rand() * 10),
        Math.floor(rand() * 10),
        Math.floor(rand() * 10),
        Math.floor(rand() * 10),
      ],
    });
  }
  return draws;
}

const DEFAULT_PARAMS = {
  tolerancePct: 2.5,
  convergenceWindowOverride: null,
  emaHalfLife: 12,
  markovBlend: 0.7,
};

describe('P720 Strategy Optimizer', () => {
  const draws = makeSyntheticP720Draws(80);

  it('prioritizes Tier 1 (5th-7th + bonus >= average) over lucky upper-rank outlier', () => {
    const { ranked } = rankP720OptimizerCandidates([
      // Lucky outlier: 1x rank4, very few base hits (1)
      {
        presetIdxs: [0],
        rank1: 0,
        rank2: 0,
        rank3: 0,
        rank4: 1,
        rank5: 0,
        rank6: 0,
        rank7: 1,
        bonus: 0,
        totalCost: 100000,
        totalPrize: 101000,
      },
      // Solid Tier 1: 0x rank4, good base hits (12)
      {
        presetIdxs: [1],
        rank1: 0,
        rank2: 0,
        rank3: 0,
        rank4: 0,
        rank5: 0,
        rank6: 2,
        rank7: 10,
        bonus: 0,
        totalCost: 100000,
        totalPrize: 30000,
      },
      // Strong Tier 1: 1x rank4 + good base hits (12)
      {
        presetIdxs: [2],
        rank1: 0,
        rank2: 0,
        rank3: 0,
        rank4: 1,
        rank5: 0,
        rank6: 2,
        rank7: 10,
        bonus: 0,
        totalCost: 100000,
        totalPrize: 130000,
      },
    ]);

    expect(ranked[0].presetIdxs[0]).toBe(2);
    expect(ranked[0].tier).toBe(1);
    expect(ranked[1].presetIdxs[0]).toBe(1);
    expect(ranked[1].tier).toBe(1);
    expect(ranked[2].presetIdxs[0]).toBe(0);
    expect(ranked[2].tier).toBe(2);
  });

  it('runs exhaustive search on small slot count and matches runWalkForwardBacktest 100%', async () => {
    const plan: PurchasePlan = {
      slots: [
        { id: 'slot-1', mode: 'allGroupsSet', count: 1, allowSameNumbersWithOtherSets: false },
        { id: 'slot-2', mode: 'allGroupsSet', count: 1, allowSameNumbersWithOtherSets: false },
      ],
    };

    const output = await optimizeP720StrategiesAsync({
      allDraws: draws,
      testRoundCount: 6,
      includeBonus: false,
      weights: DEFAULT_WEIGHTS,
      enabledMap: ALL_ENABLED,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_PENSION_FILTER,
      purchasePlan: plan,
      candidatePresetIds: ['balanced', 'convergence', 'hotCold'],
      skipTimeGuard: true,
    });

    expect(output.status).toBe('completed');
    if (output.status !== 'completed') return;
    expect(output.mode).toBe('exhaustive');
    expect(output.evaluatedCount).toBe(9);
    expect(output.topResults.length).toBeGreaterThanOrEqual(1);

    const best = output.topResults[0];
    const verified = runWalkForwardBacktest({
      allDraws: draws,
      testRoundCount: 6,
      combosPerRound: 2,
      includeBonus: false,
      weights: DEFAULT_WEIGHTS,
      enabledMap: ALL_ENABLED,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_PENSION_FILTER,
      purchasePlan: {
        slots: plan.slots.map((slot, idx) => ({
          ...slot,
          presetId: best.presetIds[idx],
        })),
      },
    });

    expect(best.backtestResult.rankCounts).toEqual(verified.rankCounts);
    expect(best.backtestResult.totalPrize).toBe(verified.totalPrize);
  });

  it('blocks execution with timeout_predicted when estimated duration exceeds maxDurationMs', async () => {
    const plan: PurchasePlan = {
      slots: [
        { id: 'slot-1', mode: 'allGroupsSet', count: 1, allowSameNumbersWithOtherSets: false },
        { id: 'slot-2', mode: 'allGroupsSet', count: 1, allowSameNumbersWithOtherSets: false },
      ],
    };

    const output = await optimizeP720StrategiesAsync({
      allDraws: draws,
      testRoundCount: 15,
      includeBonus: false,
      weights: DEFAULT_WEIGHTS,
      enabledMap: ALL_ENABLED,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_PENSION_FILTER,
      purchasePlan: plan,
      maxDurationMs: 1,
    });

    expect(output.status).toBe('timeout_predicted');
    if (output.status === 'timeout_predicted') {
      expect(output.estimatedSeconds).toBeGreaterThanOrEqual(1);
      expect(output.message).toContain('줄여주세요');
    }
  });

  it('excludes personalCondenser presets when excludePersonalPresetsIfEmpty is true and Step 1 is empty', async () => {
    const plan: PurchasePlan = {
      slots: [
        { id: 'slot-1', mode: 'allGroupsSet', count: 1, allowSameNumbersWithOtherSets: false },
      ],
    };

    const output = await optimizeP720StrategiesAsync({
      allDraws: draws,
      testRoundCount: 4,
      includeBonus: false,
      weights: DEFAULT_WEIGHTS,
      enabledMap: ALL_ENABLED,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_PENSION_FILTER,
      purchasePlan: plan,
      candidatePresetIds: ['balanced', 'condenser', 'only-personalCondenser', 'convergence', 'hotCold'],
      excludePersonalPresetsIfEmpty: true,
      skipTimeGuard: true,
    });

    expect(output.status).toBe('completed');
    if (output.status !== 'completed') return;
    expect(output.evaluatedCount).toBe(3);
    for (const r of output.topResults) {
      expect(['condenser', 'only-personalCondenser']).not.toContain(r.presetIds[0]);
      const balancedIdx = r.presetIds.indexOf('balanced');
      if (balancedIdx >= 0) {
        expect(r.presetLabels[balancedIdx]).toBe('균형 복합 (불운 역전 제외)');
      }
    }
    const stripped = stripPersonalCondenser(BALANCED.weights, ALL_ENABLED);
    expect(usesPersonalCondenser(stripped.weights, stripped.enabledMap)).toBe(false);
  });
});
