import { describe, expect, it } from 'vitest';
import { runWalkForwardBacktest } from '../analytics/backtest';
import {
  optimizeLottoRatiosAsync,
  rankLottoRatioCandidates,
} from '../analytics/ratioOptimizer';
import type { LottoDraw } from '../types/lotto';
import { DEFAULT_COMBINATION_FILTER } from '../utils/combinatorics';

function makeSyntheticDraws(count: number): LottoDraw[] {
  const draws: LottoDraw[] = [];
  let s = 20261208;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 1; i <= count; i += 1) {
    const picked = new Set<number>();
    while (picked.size < 7) {
      picked.add(1 + Math.floor(rand() * 45));
    }
    const arr = Array.from(picked);
    draws.push({
      round: i,
      date: `2025-01-${String((i % 28) + 1).padStart(2, '0')}`,
      numbers: arr.slice(0, 6).sort((a, b) => a - b),
      bonus: arr[6],
      firstPrizeAmount: 2_000_000_000,
      firstPrizeWinners: 10,
      secondPrizeAmount: 55_000_000,
      thirdPrizeAmount: 1_450_000,
      fourthPrizeAmount: 50_000,
      fifthPrizeAmount: 5_000,
    });
  }
  return draws;
}

const DEFAULT_PARAMS = {
  tolerancePct: 2.5,
  convergenceWindowOverride: null,
  emaHalfLife: 10,
  markovBlend: 0.5,
};

describe('Lotto Ratio Optimizer (5% Step)', () => {
  const draws = makeSyntheticDraws(80);

  it('runs 5% exhaustive search on subset and matches runWalkForwardBacktest 100%', async () => {
    const output = await optimizeLottoRatiosAsync({
      allDraws: draws,
      testRoundCount: 6,
      gamesPerRound: 5,
      includeBonus: false,
      periodPreset: '1y',
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
      selectedPredictorIds: ['meanReversion', 'gapHazard', 'emaMomentum'],
      skipTimeGuard: true,
    });

    expect(output.status).toBe('completed');
    if (output.status !== 'completed') return;
    expect(output.mode).toBe('exhaustive');
    // C(20 + 3 - 1, 2) = 231 combinations
    expect(output.evaluatedCount).toBe(231);
    expect(output.topResults.length).toBeGreaterThanOrEqual(1);

    const best = output.topResults[0];
    const verified = runWalkForwardBacktest({
      allDraws: draws,
      testRoundCount: 6,
      gamesPerRound: 5,
      includeBonus: false,
      periodPreset: '1y',
      weights: best.weights,
      enabledMap: best.enabledMap,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
    });

    expect(best.backtestResult.rankCounts).toEqual(verified.rankCounts);
    expect(best.backtestResult.totalPrize).toBe(verified.totalPrize);
    expect(best.backtestResult.totalCost).toBe(verified.totalCost);
  });

  it('locks personalCondenser to 0% (OFF) when Step 1 markings are empty', async () => {
    const output = await optimizeLottoRatiosAsync({
      allDraws: draws,
      testRoundCount: 5,
      gamesPerRound: 5,
      includeBonus: false,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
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
    const { ranked } = rankLottoRatioCandidates([
      // Tier 2 outlier
      {
        vec: [100, 0, 0],
        rank1: 0,
        rank2: 0,
        rank3: 1,
        rank4: 0,
        rank5: 1,
        miss: 98,
        totalMatches: 120,
        totalGames: 100,
      },
      // Tier 1, 5%-step skewed
      {
        vec: [75, 25, 0],
        rank1: 0,
        rank2: 0,
        rank3: 0,
        rank4: 2,
        rank5: 6,
        miss: 92,
        totalMatches: 140,
        totalGames: 100,
      },
      // Tier 1, exact same score, cleaner 10%-multiples & lower sumSquares
      {
        vec: [40, 30, 30],
        rank1: 0,
        rank2: 0,
        rank3: 0,
        rank4: 2,
        rank5: 6,
        miss: 92,
        totalMatches: 140,
        totalGames: 100,
      },
    ]);

    expect(ranked[0].vec).toEqual([40, 30, 30]);
    expect(ranked[0].tier).toBe(1);
    expect(ranked[1].vec).toEqual([75, 25, 0]);
    expect(ranked[2].tier).toBe(2);
  });

  it('returns timeout_predicted when estimated duration exceeds maxDurationMs', async () => {
    const output = await optimizeLottoRatiosAsync({
      allDraws: draws,
      testRoundCount: 15,
      gamesPerRound: 10,
      includeBonus: false,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
      selectedPredictorIds: ['meanReversion', 'gapHazard', 'emaMomentum', 'markovSynergy'],
      maxDurationMs: 1,
    });

    expect(output.status).toBe('timeout_predicted');
    if (output.status === 'timeout_predicted') {
      expect(output.estimatedSeconds).toBeGreaterThanOrEqual(1);
      expect(output.message).toContain('줄여주세요');
    }
  });

  it('starts without blocking when maxDurationMs is omitted and returns partial conclusion on mid-search abort', async () => {
    let abortFlag = false;
    const output = await optimizeLottoRatiosAsync(
      {
        allDraws: draws,
        testRoundCount: 5,
        gamesPerRound: 5,
        includeBonus: false,
        params: DEFAULT_PARAMS,
        filter: DEFAULT_COMBINATION_FILTER,
        selectedPredictorIds: ['meanReversion', 'gapHazard', 'emaMomentum'],
      },
      (p) => {
        if (p.phase === 'search' && (p.evaluatedCount ?? 0) >= 15) {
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

  it('switches automatically to zoom_grid when all 6 predictors (including hurstSpectral + personalCondenser) are active', async () => {
    const output = await optimizeLottoRatiosAsync({
      allDraws: draws,
      testRoundCount: 3,
      gamesPerRound: 5,
      includeBonus: false,
      periodPreset: '1y',
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
      personalInput: {
        enabled: true,
        groupA: [3, 11, 18, 25, 34, 42],
        groupB: [5, 14, 29, 38],
        excluded: [],
        pickMinA: 1,
        pickMaxA: 2,
        pickMinB: 1,
        pickMaxB: 2,
        condensedLines: 3,
        hedgeLines: 2,
      },
      selectedPredictorIds: [
        'meanReversion',
        'gapHazard',
        'emaMomentum',
        'markovSynergy',
        'hurstSpectral',
        'personalCondenser',
      ],
      skipTimeGuard: true,
    });

    expect(output.status).toBe('completed');
    if (output.status !== 'completed') return;
    expect(output.mode).toBe('zoom_grid');
    // C(20 + 6 - 1, 5) = 53,130 theoretical 5%-step combinations
    expect(output.totalTheoreticalCombos).toBe(53130);
    expect(output.topResults.length).toBeGreaterThanOrEqual(1);
  });
});
