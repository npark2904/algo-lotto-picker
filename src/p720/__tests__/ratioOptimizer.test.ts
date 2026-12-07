import { describe, expect, it } from 'vitest';
import { runWalkForwardBacktest } from '../analytics/backtest';
import {
  optimizeP720RatiosAsync,
  rankP720RatioCandidates,
} from '../analytics/ratioOptimizer';
import type { PensionDraw } from '../types/p720';
import { DEFAULT_PENSION_FILTER } from '../utils/pensionRules';

function makeSyntheticP720Draws(count: number): PensionDraw[] {
  const draws: PensionDraw[] = [];
  let s = 72099999;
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

describe('P720 Ratio Optimizer (5% Step)', () => {
  const draws = makeSyntheticP720Draws(80);

  it('runs 5% exhaustive search on subset and matches runWalkForwardBacktest 100%', async () => {
    const output = await optimizeP720RatiosAsync({
      allDraws: draws,
      testRoundCount: 5,
      combosPerRound: 2,
      unitMode: 'allGroupsSet',
      includeBonus: false,
      periodPreset: '1y',
      params: DEFAULT_PARAMS,
      filter: DEFAULT_PENSION_FILTER,
      selectedPredictorIds: ['meanReversion', 'gapHazard'],
      skipTimeGuard: true,
    });

    expect(output.status).toBe('completed');
    if (output.status !== 'completed') return;
    expect(output.mode).toBe('exhaustive');
    expect(output.evaluatedCount).toBe(21);
    expect(output.topResults.length).toBeGreaterThanOrEqual(1);

    const best = output.topResults[0];
    const verified = runWalkForwardBacktest({
      allDraws: draws,
      testRoundCount: 5,
      combosPerRound: 2,
      unitMode: 'allGroupsSet',
      includeBonus: false,
      periodPreset: '1y',
      weights: best.weights,
      enabledMap: best.enabledMap,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_PENSION_FILTER,
    });

    expect(best.backtestResult.rankCounts).toEqual(verified.rankCounts);
    expect(best.backtestResult.totalPrize).toBe(verified.totalPrize);
    expect(best.backtestResult.totalCost).toBe(verified.totalCost);
  });

  it('locks personalCondenser to 0% (OFF) when Step 1 markings are empty', async () => {
    const output = await optimizeP720RatiosAsync({
      allDraws: draws,
      testRoundCount: 4,
      combosPerRound: 2,
      unitMode: 'allGroupsSet',
      includeBonus: false,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_PENSION_FILTER,
      selectedPredictorIds: ['meanReversion', 'gapHazard', 'personalCondenser'],
      skipTimeGuard: true,
    });

    expect(output.status).toBe('completed');
    if (output.status !== 'completed') return;
    expect(output.personalLockedOff).toBe(true);
    for (const res of output.topResults) {
      expect(res.weights.personalCondenser).toBe(0);
      expect(res.enabledMap.personalCondenser).toBe(false);
    }
  });

  it('prefers Tier 1 and cleaner/even ratios on plateau ties', () => {
    const { ranked } = rankP720RatioCandidates([
      // Tier 2 outlier
      {
        vec: [100, 0, 0],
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
      // Tier 1, 5%-step skewed
      {
        vec: [75, 25, 0],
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
      // Tier 1, identical score, cleaner 10%-multiples & even distribution
      {
        vec: [40, 30, 30],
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
    ]);

    expect(ranked[0].vec).toEqual([40, 30, 30]);
    expect(ranked[0].tier).toBe(1);
    expect(ranked[1].vec).toEqual([75, 25, 0]);
    expect(ranked[2].tier).toBe(2);
  });

  it('returns timeout_predicted when estimated duration exceeds maxDurationMs', async () => {
    const output = await optimizeP720RatiosAsync({
      allDraws: draws,
      testRoundCount: 15,
      combosPerRound: 2,
      unitMode: 'allGroupsSet',
      includeBonus: false,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_PENSION_FILTER,
      selectedPredictorIds: ['meanReversion', 'gapHazard', 'emaMomentum'],
      maxDurationMs: 1,
    });

    expect(output.status).toBe('timeout_predicted');
    if (output.status === 'timeout_predicted') {
      expect(output.estimatedSeconds).toBeGreaterThanOrEqual(1);
      expect(output.message).toContain('줄여주세요');
    }
  });

  it('returns partial conclusion on mid-search abort when maxDurationMs is omitted', async () => {
    let abortFlag = false;
    const output = await optimizeP720RatiosAsync(
      {
        allDraws: draws,
        testRoundCount: 4,
        combosPerRound: 2,
        unitMode: 'allGroupsSet',
        includeBonus: false,
        params: DEFAULT_PARAMS,
        filter: DEFAULT_PENSION_FILTER,
        selectedPredictorIds: ['meanReversion', 'gapHazard', 'emaMomentum'],
      },
      (p) => {
        if (p.phase === 'search' && (p.evaluatedCount ?? 0) >= 10) {
          abortFlag = true;
        }
      },
      () => abortFlag,
    );

    expect(output.status).toBe('completed');
    if (output.status !== 'completed') return;
    expect(output.abortedEarly).toBe(true);
    expect(output.evaluatedCount).toBeGreaterThanOrEqual(1);
    expect(output.evaluatedCount).toBeLessThan(231);
    expect(output.topResults.length).toBeGreaterThanOrEqual(1);
  });
});
