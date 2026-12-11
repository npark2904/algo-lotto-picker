import { describe, expect, it } from 'vitest';
import {
  PREDICTOR_PRESETS,
  stripPersonalCondenser,
  usesPersonalCondenser,
} from '../algorithms/registry';
import noticesData from '../data/notices.json';
import { runWalkForwardBacktest } from '../analytics/backtest';
import {
  optimizeLottoStrategiesAsync,
  rankLottoOptimizerCandidates,
} from '../analytics/strategyOptimizer';
import type { LottoDraw, PredictorEnabledMap, PredictorWeights, PurchasePlan } from '../types/lotto';
import { DEFAULT_COMBINATION_FILTER } from '../utils/combinatorics';
import { PauseAwareEtaTracker, formatDurationCompact } from '../utils/optimizerTiming';

const BALANCED = PREDICTOR_PRESETS.find((p) => p.id === 'balanced')!;
const DEFAULT_WEIGHTS: PredictorWeights = BALANCED.weights;
const ALL_ENABLED: PredictorEnabledMap = {
  meanReversion: true,
  gapHazard: true,
  emaMomentum: true,
  markovSynergy: true,
  hurstSpectral: false,
  windowRule: false,
  analogSegment: false,
  personalCondenser: true,
};

function makeSyntheticDraws(count: number): LottoDraw[] {
  const draws: LottoDraw[] = [];
  let s = 20261207;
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
    const numbers = arr.slice(0, 6).sort((a, b) => a - b);
    const bonus = arr[6];
    draws.push({
      round: i,
      date: `2025-01-${String((i % 28) + 1).padStart(2, '0')}`,
      numbers,
      bonus,
      firstPrizeAmount: 2000000000,
      firstPrizeWinners: 10,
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

describe('Lotto Strategy Optimizer', () => {
  const draws = makeSyntheticDraws(80);

  it('prioritizes Tier 1 (base hits >= average) over lucky upper-rank outlier with poor base hits', () => {
    const { ranked, avgBaseHits } = rankLottoOptimizerCandidates([
      // Lucky outlier: 1x rank3, but 0x rank4 and 1x rank5 (baseHits=1)
      {
        presetIdxs: [0],
        rank1: 0,
        rank2: 0,
        rank3: 1,
        rank4: 0,
        rank5: 1,
        miss: 98,
        totalMatches: 120,
        totalGames: 100,
      },
      // Solid balanced: 0x rank3, 2x rank4, 6x rank5 (baseHits=8 >= avgBaseHits=5.67)
      {
        presetIdxs: [1],
        rank1: 0,
        rank2: 0,
        rank3: 0,
        rank4: 2,
        rank5: 6,
        miss: 92,
        totalMatches: 140,
        totalGames: 100,
      },
      // Strong Tier 1: 1x rank3 + 2x rank4 + 6x rank5 (baseHits=8 >= avgBaseHits)
      {
        presetIdxs: [2],
        rank1: 0,
        rank2: 0,
        rank3: 1,
        rank4: 2,
        rank5: 6,
        miss: 91,
        totalMatches: 145,
        totalGames: 100,
      },
    ]);

    expect(avgBaseHits).toBeCloseTo((1 + 8 + 8) / 3, 5);
    expect(ranked[0].presetIdxs[0]).toBe(2);
    expect(ranked[0].tier).toBe(1);
    expect(ranked[1].presetIdxs[0]).toBe(1);
    expect(ranked[1].tier).toBe(1);
    expect(ranked[2].presetIdxs[0]).toBe(0);
    expect(ranked[2].tier).toBe(2);
  });

  it('runs exhaustive search on small slip count and matches runWalkForwardBacktest 100%', async () => {
    const plan: PurchasePlan = {
      slips: [
        { id: 's1', rows: ['A', 'B'], allowSameNumbersWithOtherSets: false },
        { id: 's2', rows: ['A', 'B'], allowSameNumbersWithOtherSets: false },
      ],
    };

    const output = await optimizeLottoStrategiesAsync({
      allDraws: draws,
      testRoundCount: 8,
      includeBonus: false,
      weights: DEFAULT_WEIGHTS,
      enabledMap: ALL_ENABLED,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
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
      testRoundCount: 8,
      gamesPerRound: 4,
      includeBonus: false,
      weights: DEFAULT_WEIGHTS,
      enabledMap: ALL_ENABLED,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
      purchasePlan: {
        slips: plan.slips.map((slip, idx) => ({
          ...slip,
          presetId: best.presetIds[idx],
        })),
      },
    });

    expect(best.backtestResult.rankCounts).toEqual(verified.rankCounts);
    expect(best.backtestResult.avgMatchesPerGame).toBe(verified.avgMatchesPerGame);
  });

  it('blocks execution with timeout_predicted when estimated duration exceeds maxDurationMs', async () => {
    const plan: PurchasePlan = {
      slips: [
        { id: 's1', rows: ['A', 'B'], allowSameNumbersWithOtherSets: false },
        { id: 's2', rows: ['A', 'B'], allowSameNumbersWithOtherSets: false },
        { id: 's3', rows: ['A', 'B'], allowSameNumbersWithOtherSets: false },
      ],
    };

    const output = await optimizeLottoStrategiesAsync({
      allDraws: draws,
      testRoundCount: 15,
      includeBonus: false,
      weights: DEFAULT_WEIGHTS,
      enabledMap: ALL_ENABLED,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
      purchasePlan: plan,
      maxDurationMs: 1, // Force timeout prediction
    });

    expect(output.status).toBe('timeout_predicted');
    if (output.status === 'timeout_predicted') {
      expect(output.estimatedSeconds).toBeGreaterThanOrEqual(1);
      expect(output.message).toContain('줄여주세요');
    }
  });

  it('applies periodPreset inside backtest (emaMomentum differs between 3m and all)', () => {
    const emaOnly = PREDICTOR_PRESETS.find((p) => p.id === 'only-emaMomentum')!;
    const res3m = runWalkForwardBacktest({
      allDraws: draws,
      testRoundCount: 5,
      gamesPerRound: 5,
      includeBonus: false,
      periodPreset: '3m',
      weights: emaOnly.weights,
      enabledMap: emaOnly.enabled,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
    });
    const resAll = runWalkForwardBacktest({
      allDraws: draws,
      testRoundCount: 5,
      gamesPerRound: 5,
      includeBonus: false,
      periodPreset: 'all',
      weights: emaOnly.weights,
      enabledMap: emaOnly.enabled,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
    });

    expect(res3m.details.map((d) => d.generatedLines)).not.toEqual(
      resAll.details.map((d) => d.generatedLines),
    );
  });

  it('applies manualPickHistory strictly causally (future picks never leak into earlier rounds)', () => {
    const personalOnly = PREDICTOR_PRESETS.find((p) => p.id === 'only-personalCondenser')!;
    const pastPicks = [
      { id: 'm1', createdAt: '2025-01-01', targetRound: 70, groupA: [1, 2, 3, 4, 5, 6], groupB: [] },
      { id: 'm2', createdAt: '2025-01-08', targetRound: 71, groupA: [7, 8, 9, 10, 11, 12], groupB: [] },
    ];
    const withFuturePicks = [
      ...pastPicks,
      { id: 'm3', createdAt: '2025-02-01', targetRound: 80, groupA: draws[79].numbers, groupB: [] },
    ];

    const resPast = runWalkForwardBacktest({
      allDraws: draws,
      testRoundCount: 5,
      gamesPerRound: 5,
      includeBonus: false,
      weights: personalOnly.weights,
      enabledMap: personalOnly.enabled,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
      manualPickHistory: pastPicks,
    });
    const resWithFuture = runWalkForwardBacktest({
      allDraws: draws,
      testRoundCount: 5,
      gamesPerRound: 5,
      includeBonus: false,
      weights: personalOnly.weights,
      enabledMap: personalOnly.enabled,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
      manualPickHistory: withFuturePicks,
    });

    // Round 80 pick has targetRound === 80 (not < 80), so all tested rounds (76..80) must be identical
    expect(resPast.details.map((d) => d.generatedLines)).toEqual(
      resWithFuture.details.map((d) => d.generatedLines),
    );
  });

  it('computes exact totalCost, totalPrize, and roiPct using round prize amounts', () => {
    const customDraws = makeSyntheticDraws(70).map((d, idx) =>
      idx === 69
        ? {
            ...d,
            numbers: [1, 2, 3, 4, 5, 6],
            bonus: 7,
            firstPrizeAmount: 2_000_000_000,
            secondPrizeAmount: 60_000_000,
            thirdPrizeAmount: 1_500_000,
            fourthPrizeAmount: 50_000,
            fifthPrizeAmount: 5_000,
          }
        : d,
    );
    const balanced = PREDICTOR_PRESETS.find((p) => p.id === 'balanced')!;
    const res = runWalkForwardBacktest({
      allDraws: customDraws,
      testRoundCount: 1,
      gamesPerRound: 2,
      includeBonus: false,
      weights: balanced.weights,
      enabledMap: balanced.enabled,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
      purchasePlan: {
        slips: [
          {
            id: 's1',
            rows: ['A', 'B'],
            fixedNumbers: [1, 2, 3, 4, 5],
            excludedNumbers: [6, 7],
          },
        ],
      },
    });

    // Fixed [1,2,3,4,5] with excluded [6,7] guarantees 5 matches (without bonus) = rank 3 on both lines
    expect(res.totalCost).toBe(2000);
    expect(res.rankCounts.rank3).toBe(2);
    expect(res.totalPrize).toBe(3_000_000);
    expect(res.roiPct).toBe(150000);
  });

  it('excludes personalCondenser presets when excludePersonalPresetsIfEmpty is true and Step 1 is empty', async () => {
    const plan: PurchasePlan = {
      slips: [
        { id: 's1', rows: ['A'], allowSameNumbersWithOtherSets: false },
      ],
    };
    const output = await optimizeLottoStrategiesAsync({
      allDraws: draws,
      testRoundCount: 5,
      includeBonus: false,
      weights: DEFAULT_WEIGHTS,
      enabledMap: ALL_ENABLED,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
      purchasePlan: plan,
      candidatePresetIds: ['balanced', 'condenser', 'only-personalCondenser', 'convergence', 'hotCold'],
      excludePersonalPresetsIfEmpty: true,
      skipTimeGuard: true,
    });
    expect(output.status).toBe('completed');
    if (output.status !== 'completed') return;
    // condenser and only-personalCondenser must be excluded; balanced stays with personalCondenser stripped -> 3 presets
    expect(output.evaluatedCount).toBe(3);
    for (const r of output.topResults) {
      expect(['condenser', 'only-personalCondenser']).not.toContain(r.presetIds[0]);
      const balancedIdx = r.presetIds.indexOf('balanced');
      if (balancedIdx >= 0) {
        expect(r.presetLabels[balancedIdx]).toBe('균형 복합 (불운 역전 제외)');
      }
    }
  });

  it('provides clean personalCondenser helpers and keeps notices.json empty', () => {
    const balanced = PREDICTOR_PRESETS.find((p) => p.id === 'balanced')!;
    const convergence = PREDICTOR_PRESETS.find((p) => p.id === 'convergence')!;
    expect(usesPersonalCondenser(balanced.weights, balanced.enabled)).toBe(true);
    expect(usesPersonalCondenser(convergence.weights, convergence.enabled)).toBe(false);
    const stripped = stripPersonalCondenser(balanced.weights, balanced.enabled);
    expect(usesPersonalCondenser(stripped.weights, stripped.enabledMap)).toBe(false);
    expect(stripped.weights.personalCondenser).toBe(0);
    expect(Array.isArray(noticesData)).toBe(true);
    expect(noticesData).toHaveLength(0);
  });

  it('excludes long sleep gaps in PauseAwareEtaTracker and formats durations cleanly', () => {
    const tracker = new PauseAwareEtaTracker(2500);
    // Simulate active work then a 3-minute mobile screen-off pause
    const base = performance.now();
    // Force internal lastTickAt alignment by calling startPhase(base)
    tracker.startPhase(base);
    tracker.tick(base + 500);
    tracker.tick(base + 500 + 180_000); // 3 min pause -> ignored
    tracker.tick(base + 500 + 180_000 + 500); // another 500ms active
    expect(tracker.getElapsedMs()).toBeCloseTo(1000, -1);
    const rem = tracker.estimatePhaseRemainingMs(5, 15, 2, 200);
    expect(rem).toBeCloseTo(2000, -1);
    expect(formatDurationCompact(45_000)).toBe('45초');
    expect(formatDurationCompact(125_000)).toBe('2분 5초');
  });

  it('returns partial conclusion on mid-search abort in strategy optimizer', async () => {
    const plan: PurchasePlan = {
      slips: [
        { id: 's1', rows: ['A'], allowSameNumbersWithOtherSets: false },
        { id: 's2', rows: ['A'], allowSameNumbersWithOtherSets: false },
        { id: 's3', rows: ['A'], allowSameNumbersWithOtherSets: false },
      ],
    };
    let abortFlag = false;
    const output = await optimizeLottoStrategiesAsync(
      {
        allDraws: draws,
        testRoundCount: 5,
        includeBonus: false,
        weights: DEFAULT_WEIGHTS,
        enabledMap: ALL_ENABLED,
        params: DEFAULT_PARAMS,
        filter: DEFAULT_COMBINATION_FILTER,
        purchasePlan: plan,
        candidatePresetIds: ['balanced', 'convergence', 'hotCold', 'gapOnly'],
      },
      (p) => {
        if (p.phase === 'search' && (p.evaluatedCount ?? 0) >= 8) {
          abortFlag = true;
        }
      },
      () => abortFlag,
    );

    expect(output.status).toBe('completed');
    if (output.status !== 'completed') return;
    expect(output.abortedEarly).toBe(true);
    expect(output.evaluatedCount).toBeGreaterThanOrEqual(1);
    expect(output.evaluatedCount).toBeLessThan(64);
    expect(output.topResults.length).toBeGreaterThanOrEqual(1);
  });
});
