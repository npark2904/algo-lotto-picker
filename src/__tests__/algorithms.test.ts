import { describe, expect, it } from 'vitest';
import { hurstSpectralPredictor } from '../algorithms/hurstSpectral';
import { personalCondenserPredictor } from '../algorithms/personalCondenser';
import { evaluateComposite, PREDICTOR_LIST, PREDICTOR_PRESETS } from '../algorithms/registry';
import { generateTickets } from '../algorithms/ticketGenerator';
import { runWalkForwardBacktest, runWalkForwardBacktestAsync } from '../analytics/backtest';
import { analyzeConvergence } from '../analytics/convergence';
import { computeNumberFrequencies } from '../analytics/frequency';
import type {
  LottoDraw,
  PersonalCondenserInput,
  PredictorContext,
  PredictorEnabledMap,
  PredictorWeights,
} from '../types/lotto';
import {
  calculateAC,
  DEFAULT_COMBINATION_FILTER,
  passesCombinationFilter,
} from '../utils/combinatorics';
import { normalizePersonalInput } from '../utils/personalInput';
import {
  canonicalizeSlipRows,
  groupTicketsBySlip,
  normalizePurchasePlan,
  summarizePurchasePlan,
} from '../utils/purchasePlan';
import { createSecureHybridRng, pickSecureRandomLottoNumbers } from '../utils/secureRng';
import { computeStrategyRatios } from '../utils/strategyRatio';

function makeSyntheticDraws(count = 220): LottoDraw[] {
  let seed = 42;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const draws: LottoDraw[] = [];
  for (let i = 0; i < count; i += 1) {
    const pool = Array.from({ length: 45 }, (_, k) => k + 1);
    for (let j = pool.length - 1; j > 0; j -= 1) {
      const k = Math.floor(rand() * (j + 1));
      [pool[j], pool[k]] = [pool[k], pool[j]];
    }
    draws.push({
      round: i + 1,
      date: `2022-01-${String((i % 28) + 1).padStart(2, '0')}`,
      numbers: pool.slice(0, 6).sort((a, b) => a - b),
      bonus: pool[6],
      firstPrizeAmount: 2000000000,
      firstPrizeWinners: 10,
    });
  }
  return draws;
}

const DEFAULT_WEIGHTS: PredictorWeights = {
  meanReversion: 35,
  gapHazard: 25,
  emaMomentum: 15,
  markovSynergy: 15,
  hurstSpectral: 0,
  windowRule: 0,
  analogSegment: 0,
  separatedChain: 0,
  personalCondenser: 10,
};

const ALL_ENABLED: PredictorEnabledMap = {
  meanReversion: true,
  gapHazard: true,
  emaMomentum: true,
  markovSynergy: true,
  hurstSpectral: false,
  windowRule: false,
  analogSegment: false,
  separatedChain: false,
  personalCondenser: true,
};

const EMPTY_PERSONAL: PersonalCondenserInput = {
  enabled: false,
  groupA: [],
  groupB: [],
  excluded: [],
  pickMinA: 1,
  pickMaxA: 2,
  pickMinB: 1,
  pickMaxB: 2,
  condensedLines: 0,
  hedgeLines: 5,
};

describe('LottoPGC analytics and algorithms', () => {
  const draws = makeSyntheticDraws(220);

  it('computes accurate number frequencies with and without bonus', () => {
    const recent52 = draws.slice(-52);
    const statsNoBonus = computeNumberFrequencies(recent52, false, draws);
    expect(statsNoBonus).toHaveLength(45);
    const sumCountsNoBonus = statsNoBonus.reduce((a, s) => a + s.count, 0);
    expect(sumCountsNoBonus).toBe(52 * 6);
    expect(statsNoBonus[0].expectedRatePct).toBeCloseTo((6 / 45) * 100, 5);

    const statsWithBonus = computeNumberFrequencies(recent52, true, draws);
    const sumCountsWithBonus = statsWithBonus.reduce((a, s) => a + s.count, 0);
    expect(sumCountsWithBonus).toBe(52 * 7);
    expect(statsWithBonus[0].expectedRatePct).toBeCloseTo((7 / 45) * 100, 5);
  });

  it('shows decreasing MAD with larger windows and derives finite W*', () => {
    const conv = analyzeConvergence(draws, false, 2.5);
    expect(conv.points.length).toBeGreaterThan(5);
    expect(conv.points[0].empiricalMAD).toBeGreaterThan(
      conv.points[conv.points.length - 1].empiricalMAD,
    );
    expect(conv.convergedWindow).toBeGreaterThan(0);
    expect(Number.isFinite(conv.avgOverallReturnDraws)).toBe(true);
  });

  it('evaluates all 5 predictors cleanly with [0, 100] finite scores', () => {
    const conv = analyzeConvergence(draws, false, 2.5);
    const ctx: PredictorContext = {
      allDraws: draws,
      filteredDraws: draws.slice(-52),
      includeBonus: false,
      convergence: conv,
      personalInput: {
        ...EMPTY_PERSONAL,
        enabled: true,
        groupA: [3, 11, 18, 25, 34, 42],
        groupB: [5, 14, 29, 38],
      },
      personalLuck: null,
      params: {
        tolerancePct: 2.5,
        convergenceWindowOverride: null,
        emaHalfLife: 10,
        markovBlend: 0.7,
      },
    };

    for (const predictor of PREDICTOR_LIST) {
      const res = predictor.evaluate(ctx);
      for (let num = 1; num <= 45; num += 1) {
        const s = res.scores[num];
        expect(Number.isFinite(s)).toBe(true);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(100);
      }
    }
  });

  it('enforces Group A quota (1~2), trap exclusion, and full covering across condensed lines', () => {
    const conv = analyzeConvergence(draws, false, 2.5);
    const personalInput: PersonalCondenserInput = {
      enabled: true,
      groupA: [2, 9, 17, 24, 33, 41],
      groupB: [6, 15, 28, 39],
      excluded: [44, 45],
      pickMinA: 1,
      pickMaxA: 2,
      pickMinB: 1,
      pickMaxB: 2,
      condensedLines: 3,
      hedgeLines: 2,
    };

    const evaluation = evaluateComposite(
      {
        allDraws: draws,
        filteredDraws: draws.slice(-52),
        includeBonus: false,
        convergence: conv,
        personalInput,
        personalLuck: null,
        params: {
          tolerancePct: 2.5,
          convergenceWindowOverride: null,
          emaHalfLife: 10,
          markovBlend: 0.7,
        },
      },
      DEFAULT_WEIGHTS,
      ALL_ENABLED,
    );

    const tickets = generateTickets(evaluation, personalInput, DEFAULT_COMBINATION_FILTER, {
      samplingMode: 'weighted',
      seed: 12345,
      drawsForSynergy: draws,
      includeBonus: false,
    });

    expect(tickets).toHaveLength(5);
    const condensed = tickets.filter((t) => t.mode === 'condensed');
    expect(condensed).toHaveLength(3);

    const coveredA = new Set<number>();
    for (const t of condensed) {
      expect(t.numbers).toHaveLength(6);
      expect(new Set(t.numbers).size).toBe(6);
      expect(t.numbers.some((n) => personalInput.excluded.includes(n))).toBe(false);

      const hitsA = t.numbers.filter((n) => personalInput.groupA.includes(n));
      const hitsB = t.numbers.filter((n) => personalInput.groupB.includes(n));
      expect(hitsA.length).toBeGreaterThanOrEqual(1);
      expect(hitsA.length).toBeLessThanOrEqual(2);
      expect(hitsB.length).toBeGreaterThanOrEqual(1);
      expect(hitsB.length).toBeLessThanOrEqual(2);
      hitsA.forEach((n) => coveredA.add(n));

      expect(passesCombinationFilter(t.numbers, DEFAULT_COMBINATION_FILTER)).toBe(true);
    }

    // All 6 numbers from Group A should be distributed across the 3 condensed lines
    expect(coveredA.size).toBe(6);
    expect(calculateAC([1, 2, 3, 4, 5, 6])).toBe(0);
  });

  it('prevents future data leakage in walk-forward backtest', () => {
    // Modify the very last draw to an extreme synthetic signature; earlier round predictions must remain identical
    const baseRes = runWalkForwardBacktest({
      allDraws: draws.slice(0, 120),
      testRoundCount: 10,
      gamesPerRound: 3,
      includeBonus: false,
      weights: DEFAULT_WEIGHTS,
      enabledMap: ALL_ENABLED,
      params: {
        tolerancePct: 2.5,
        convergenceWindowOverride: null,
        emaHalfLife: 10,
        markovBlend: 0.7,
      },
      filter: DEFAULT_COMBINATION_FILTER,
    });

    const extendedDraws = [
      ...draws.slice(0, 120),
      {
        round: 121,
        date: '2026-12-05',
        numbers: [1, 2, 3, 4, 5, 6],
        bonus: 7,
        firstPrizeAmount: 9999999999,
        firstPrizeWinners: 1,
      },
    ];

    const extRes = runWalkForwardBacktest({
      allDraws: extendedDraws,
      testRoundCount: 11,
      gamesPerRound: 3,
      includeBonus: false,
      weights: DEFAULT_WEIGHTS,
      enabledMap: ALL_ENABLED,
      params: {
        tolerancePct: 2.5,
        convergenceWindowOverride: null,
        emaHalfLife: 10,
        markovBlend: 0.7,
      },
      filter: DEFAULT_COMBINATION_FILTER,
    });

    const round120Base = baseRes.details.find((d) => d.round === 120);
    const round120Ext = extRes.details.find((d) => d.round === 120);
    expect(round120Base).toBeDefined();
    expect(round120Ext).toEqual(round120Base);
  });

  it('produces uniform independent values from OS CSPRNG XOR NIST physical entropy', () => {
    const sampleNistHex =
      'a3f4b2c19d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a' +
      '1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c';

    const rng1 = createSecureHybridRng(sampleNistHex);
    const rng2 = createSecureHybridRng(sampleNistHex);
    const seq1: number[] = [];
    const seq2: number[] = [];

    for (let i = 0; i < 100; i += 1) {
      const v1 = rng1();
      const v2 = rng2();
      expect(v1).toBeGreaterThanOrEqual(0);
      expect(v1).toBeLessThan(1);
      expect(v2).toBeGreaterThanOrEqual(0);
      expect(v2).toBeLessThan(1);
      seq1.push(v1);
      seq2.push(v2);
    }

    // Even with the identical 60-second NIST pulse, XOR with OS CSPRNG must produce independent streams
    expect(seq1).not.toEqual(seq2);

    // Offline fallback (null NIST hex) must also produce valid [0, 1) values
    const localRng = createSecureHybridRng(null);
    for (let i = 0; i < 50; i += 1) {
      const v = localRng();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('generates valid unique 6-number tickets even when Group A and Group B share numbers', () => {
    const conv = analyzeConvergence(draws, false, 2.5);
    const overlappingInput: PersonalCondenserInput = {
      enabled: true,
      groupA: [3, 10, 17, 24, 31, 40],
      groupB: [3, 10, 15, 28, 36, 42], // 3 and 10 overlap with Group A
      excluded: [45],
      pickMinA: 1,
      pickMaxA: 2,
      pickMinB: 1,
      pickMaxB: 2,
      condensedLines: 3,
      hedgeLines: 2,
    };

    const evaluation = evaluateComposite(
      {
        allDraws: draws,
        filteredDraws: draws.slice(-52),
        includeBonus: false,
        convergence: conv,
        personalInput: overlappingInput,
        personalLuck: null,
        params: {
          tolerancePct: 2.5,
          convergenceWindowOverride: null,
          emaHalfLife: 10,
          markovBlend: 0.7,
        },
      },
      DEFAULT_WEIGHTS,
      ALL_ENABLED,
    );

    const tickets = generateTickets(evaluation, overlappingInput, DEFAULT_COMBINATION_FILTER, {
      samplingMode: 'weighted',
      seed: 98765,
      drawsForSynergy: draws,
      includeBonus: false,
    });

    expect(tickets).toHaveLength(5);
    for (const t of tickets) {
      expect(t.numbers).toHaveLength(6);
      expect(new Set(t.numbers).size).toBe(6);
      expect(t.numbers).toEqual([...t.numbers].sort((a, b) => a - b));
      expect(t.numbers.includes(45)).toBe(false);
    }
  });

  it('lays out purchase plan into 5,000-KRW slips with duplicate sets and auto games', () => {
    const conv = analyzeConvergence(draws, false, 2.5);
    const personalInput: PersonalCondenserInput = {
      enabled: true,
      groupA: [2, 9, 17, 24, 33, 41],
      groupB: [6, 15, 28, 39],
      excluded: [44, 45],
      pickMinA: 1,
      pickMaxA: 2,
      pickMinB: 1,
      pickMaxB: 2,
      condensedLines: 3,
      hedgeLines: 2,
    };

    const evaluation = evaluateComposite(
      {
        allDraws: draws,
        filteredDraws: draws.slice(-52),
        includeBonus: false,
        convergence: conv,
        personalInput,
        personalLuck: null,
        params: {
          tolerancePct: 2.5,
          convergenceWindowOverride: null,
          emaHalfLife: 10,
          markovBlend: 0.7,
        },
      },
      DEFAULT_WEIGHTS,
      ALL_ENABLED,
    );

    const tickets = generateTickets(evaluation, personalInput, DEFAULT_COMBINATION_FILTER, {
      samplingMode: 'top',
      drawsForSynergy: draws,
      includeBonus: false,
      purchasePlan: {
        slips: [
          { id: 'slip-1', rows: ['A', 'A', 'B', 'C', 'D'] },
          { id: 'slip-2', rows: ['A', 'A', 'B', 'C', 'D'] },
          { id: 'slip-3', rows: ['A', 'A', 'B', 'C', 'D'] },
        ],
      },
    });

    expect(tickets).toHaveLength(15);

    const slip1 = tickets.filter((t) => t.slipIndex === 1);
    const slip2 = tickets.filter((t) => t.slipIndex === 2);
    const slip3 = tickets.filter((t) => t.slipIndex === 3);
    expect(slip1).toHaveLength(5);
    expect(slip2).toHaveLength(5);
    expect(slip3).toHaveLength(5);

    // Rows 1 and 2 on each slip share groupKey 'A' and identical numbers
    expect(slip1[0].groupKey).toBe('A');
    expect(slip1[1].groupKey).toBe('A');
    expect(slip1[0].numbers).toEqual(slip1[1].numbers);
    expect(slip2[0].numbers).toEqual(slip2[1].numbers);
    expect(slip3[0].numbers).toEqual(slip3[1].numbers);

    // All 3 duplicate sets must be distinct combinations
    expect(slip1[0].numbers).not.toEqual(slip2[0].numbers);
    expect(slip2[0].numbers).not.toEqual(slip3[0].numbers);
    expect(slip1[0].numbers).not.toEqual(slip3[0].numbers);

    // Rows 3, 4, 5 on each slip are B, C, D single recommendations in descending score order
    expect(slip1[2].groupKey).toBe('B');
    expect(slip1[3].groupKey).toBe('C');
    expect(slip1[4].groupKey).toBe('D');
    expect(slip1[0].compositeScore).toBeGreaterThanOrEqual(slip1[2].compositeScore);
    expect(slip1[2].compositeScore).toBeGreaterThanOrEqual(slip1[3].compositeScore);
    expect(slip1[3].compositeScore).toBeGreaterThanOrEqual(slip1[4].compositeScore);
  });

  it('applies distinct per-slip strategy evaluations when provided', () => {
    const conv = analyzeConvergence(draws, false, 2.5);
    const ctx: PredictorContext = {
      allDraws: draws,
      filteredDraws: draws.slice(-52),
      includeBonus: false,
      convergence: conv,
      personalInput: EMPTY_PERSONAL,
      personalLuck: null,
      params: {
        tolerancePct: 2.5,
        convergenceWindowOverride: null,
        emaHalfLife: 10,
        markovBlend: 0.7,
      },
    };

    const evalConv = evaluateComposite(
      ctx,
      { meanReversion: 80, gapHazard: 20, emaMomentum: 0, markovSynergy: 0, hurstSpectral: 0, windowRule: 0, analogSegment: 0, separatedChain: 0, personalCondenser: 0 },
      ALL_ENABLED,
    );
    const evalHot = evaluateComposite(
      ctx,
      { meanReversion: 0, gapHazard: 0, emaMomentum: 80, markovSynergy: 20, hurstSpectral: 0, windowRule: 0, analogSegment: 0, separatedChain: 0, personalCondenser: 0 },
      ALL_ENABLED,
    );

    const tickets = generateTickets(evalConv, EMPTY_PERSONAL, DEFAULT_COMBINATION_FILTER, {
      samplingMode: 'top',
      drawsForSynergy: draws,
      includeBonus: false,
      purchasePlan: {
        slips: [
          { id: 'slip-1', rows: ['A', 'B', 'C', 'D', 'E'], presetId: 'convergence' },
          { id: 'slip-2', rows: ['A', 'B', 'C', 'D', 'E'], presetId: 'hot' },
        ],
      },
      slipEvaluations: [
        { evaluation: evalConv, strategyLabel: '평균 수렴 집중', usePersonalPicks: false },
        { evaluation: evalHot, strategyLabel: '핫·콜드 조화', usePersonalPicks: false },
      ],
    });

    expect(tickets).toHaveLength(10);
    const slip1 = tickets.filter((t) => t.slipIndex === 1);
    const slip2 = tickets.filter((t) => t.slipIndex === 2);
    expect(slip1.every((t) => t.strategyLabel === '평균 수렴 집중')).toBe(true);
    expect(slip2.every((t) => t.strategyLabel === '핫·콜드 조화')).toBe(true);
    expect(slip1[0].numbers).not.toEqual(slip2[0].numbers);
  });

  it('supports A*3 + B*2 and prioritizes more-copied groups with highest-scoring combinations', () => {
    const conv = analyzeConvergence(draws, false, 2.5);
    const evaluation = evaluateComposite(
      {
        allDraws: draws,
        filteredDraws: draws.slice(-52),
        includeBonus: false,
        convergence: conv,
        personalInput: EMPTY_PERSONAL,
        personalLuck: null,
        params: {
          tolerancePct: 2.5,
          convergenceWindowOverride: null,
          emaHalfLife: 10,
          markovBlend: 0.7,
        },
      },
      DEFAULT_WEIGHTS,
      ALL_ENABLED,
    );

    // Slip 1: A*3 + B*2, Slip 2: A*1 + B*3 (B copied more -> B gets higher priority than A)
    const plan = {
      slips: [
        { id: 's1', rows: ['A', 'A', 'A', 'B', 'B'] as ('A' | 'B')[] },
        { id: 's2', rows: ['A', 'B', 'B', 'B'] as ('A' | 'B')[] },
      ],
    };

    const run1 = generateTickets(evaluation, EMPTY_PERSONAL, DEFAULT_COMBINATION_FILTER, {
      purchasePlan: plan,
    });
    const run2 = generateTickets(evaluation, EMPTY_PERSONAL, DEFAULT_COMBINATION_FILTER, {
      purchasePlan: plan,
    });

    // Deterministic: repeated calls produce identical combinations
    expect(run1.map((t) => t.numbers)).toEqual(run2.map((t) => t.numbers));
    expect(run1).toHaveLength(9);

    const slip1 = run1.filter((t) => t.slipIndex === 1);
    const slip2 = run1.filter((t) => t.slipIndex === 2);

    // Slip 1: A*3 + B*2
    expect(slip1.map((t) => t.groupKey)).toEqual(['A', 'A', 'A', 'B', 'B']);
    expect(slip1[0].numbers).toEqual(slip1[1].numbers);
    expect(slip1[1].numbers).toEqual(slip1[2].numbers);
    expect(slip1[3].numbers).toEqual(slip1[4].numbers);
    expect(slip1[0].numbers).not.toEqual(slip1[3].numbers);
    expect(slip1[0].compositeScore).toBeGreaterThanOrEqual(slip1[3].compositeScore);

    // Slip 2: ['A', 'B', 'B', 'B'] -> B has 3 copies, A has 1, so B gets >= A score
    expect(slip2.map((t) => t.groupKey)).toEqual(['A', 'B', 'B', 'B']);
    expect(slip2[1].numbers).toEqual(slip2[2].numbers);
    expect(slip2[2].numbers).toEqual(slip2[3].numbers);
    expect(slip2[1].numbers).not.toEqual(slip2[0].numbers);
    expect(slip2[1].compositeScore).toBeGreaterThanOrEqual(slip2[0].compositeScore);

    // Unfiltered global top combination must equal topNumbers.slice(0, 6)
    const unfilteredTop = generateTickets(
      evaluation,
      EMPTY_PERSONAL,
      { ...DEFAULT_COMBINATION_FILTER, enabled: false },
      {
        purchasePlan: {
          slips: [{ id: 'top1', rows: ['A'] }],
        },
      },
    );
    expect(unfilteredTop[0].numbers).toEqual([...evaluation.topNumbers.slice(0, 6)].sort((a, b) => a - b));
  });

  it('scores numbers appearing across multiple pick1/pick2 games higher in personalCondenser', () => {
    const conv = analyzeConvergence(draws, false, 2.5);
    const multiGameInput = normalizePersonalInput({
      enabled: true,
      gamesA: [
        { id: 'a1', numbers: [5, 10, 15, 20, 25, 30], fillType: 'manual' },
        { id: 'a2', numbers: [5, 11, 16, 21, 26, 31], fillType: 'semi', autoNumbers: [26, 31] },
        { id: 'a3', numbers: [5, 12, 17, 22, 27, 32], fillType: 'auto', autoNumbers: [5, 12, 17, 22, 27, 32] },
      ],
      gamesB: [
        { id: 'b1', numbers: [3, 8, 19, 24, 35, 41], fillType: 'manual' },
        { id: 'b2', numbers: [3, 9, 18, 29, 36, 42], fillType: 'manual' },
      ],
      excluded: [44, 45],
    });

    expect(multiGameInput.groupA.includes(5)).toBe(true);
    expect(multiGameInput.groupB.includes(3)).toBe(true);

    const res = personalCondenserPredictor.evaluate({
      allDraws: draws,
      filteredDraws: draws.slice(-52),
      includeBonus: false,
      convergence: conv,
      personalInput: multiGameInput,
      personalLuck: null,
      params: {
        tolerancePct: 2.5,
        convergenceWindowOverride: null,
        emaHalfLife: 10,
        markovBlend: 0.7,
      },
    });

    // Number 5 appeared in all 3 games of Pick1 -> must score higher than single-appearance Pick1 numbers and unpicked numbers
    expect(res.scores[5]).toBeGreaterThan(res.scores[30]);
    expect(res.scores[5]).toBeGreaterThan(res.scores[1]);
    expect(res.reasons[5]).toContain('3/3게임 등장');
    // Excluded numbers must remain at floor score
    expect(res.scores[44]).toBeLessThan(res.scores[1]);
    expect(res.scores[45]).toBeLessThan(res.scores[1]);

    // Secure random helper returns valid unique sorted picks excluding excluded numbers
    const autoPicks = pickSecureRandomLottoNumbers(6, [44, 45]);
    expect(autoPicks).toHaveLength(6);
    expect(new Set(autoPicks).size).toBe(6);
    expect(autoPicks.includes(44)).toBe(false);
    expect(autoPicks.includes(45)).toBe(false);
  });

  it('canonicalizes slip rows and migrates legacy purchasePlan and personalInput safely', () => {
    expect(canonicalizeSlipRows(['A', 'C', 'C'])).toEqual(['A', 'B', 'B']);
    expect(canonicalizeSlipRows(['D', 'B', 'D', 'A'])).toEqual(['A', 'B', 'A', 'C']);
    expect(canonicalizeSlipRows([])).toEqual(['A']);

    const migrated = normalizePurchasePlan({
      totalBudget: 15000,
      sameGamesPerSet: 3,
      duplicateSetCount: 2,
      slipPresets: ['custom-1', 'custom-1', 'balanced'],
    });

    expect(migrated.slips).toHaveLength(3);
    expect(migrated.slips[0]).toMatchObject({ rows: ['A', 'A', 'A', 'B', 'C'], presetId: 'custom-1' });
    expect(migrated.slips[1]).toMatchObject({ rows: ['A', 'A', 'A', 'B', 'C'], presetId: 'custom-1' });
    expect(migrated.slips[2]).toMatchObject({ rows: ['A', 'B', 'C', 'D', 'E'], presetId: 'balanced' });

    // v3 slips with sameGamesPerSet/duplicateSetCount migrate cleanly
    const v3Migrated = normalizePurchasePlan({
      slips: [
        { id: 'v3-1', totalGames: 5, sameGamesPerSet: 2, duplicateSetCount: 2 },
        { id: 'v3-2', totalGames: 3, sameGamesPerSet: 1, duplicateSetCount: 0 },
      ],
    });
    expect(v3Migrated.slips[0].rows).toEqual(['A', 'A', 'B', 'B', 'C']);
    expect(v3Migrated.slips[1].rows).toEqual(['A', 'B', 'C']);

    const summary = summarizePurchasePlan(migrated);
    expect(summary).toEqual({
      slipCount: 3,
      totalGames: 15,
      totalBudget: 15000,
      totalSharedGames: 6,
      totalDistinctCombos: 11,
      totalSingleGames: 9,
    });

    const emptyFallback = normalizePurchasePlan({ slips: [] });
    expect(emptyFallback.slips).toHaveLength(1);
    expect(emptyFallback.slips[0].rows).toEqual(['A', 'A', 'B', 'C', 'D']);

    const migratedPersonal = normalizePersonalInput({
      groupA: [5, 24, 26, 37, 39, 45],
      groupB: [11, 13, 30, 33, 35, 44],
    });
    expect(migratedPersonal.gamesA).toHaveLength(1);
    expect(migratedPersonal.gamesA?.[0].numbers).toEqual([5, 24, 26, 37, 39, 45]);
    expect(migratedPersonal.gamesB).toHaveLength(1);
    expect(migratedPersonal.gamesB?.[0].numbers).toEqual([11, 13, 30, 33, 35, 44]);
  });

  it('groups saved tickets by slip with purchasePlan snapshot and legacy fallback', () => {
    const conv = analyzeConvergence(draws, false, 2.5);
    const ctx: PredictorContext = {
      allDraws: draws,
      filteredDraws: draws.slice(-52),
      includeBonus: false,
      convergence: conv,
      personalInput: EMPTY_PERSONAL,
      personalLuck: null,
      params: {
        tolerancePct: 2.5,
        convergenceWindowOverride: null,
        emaHalfLife: 10,
        markovBlend: 0.7,
      },
    };
    const evaluation = evaluateComposite(ctx, DEFAULT_WEIGHTS, ALL_ENABLED);

    const plan = {
      slips: [
        { id: 's1', rows: ['A', 'A', 'A', 'B', 'B'] as ('A' | 'B')[] },
        { id: 's2', rows: ['A', 'B'] as ('A' | 'B')[] },
      ],
    };

    const tickets = generateTickets(evaluation, EMPTY_PERSONAL, DEFAULT_COMBINATION_FILTER, {
      purchasePlan: plan,
    });

    const groupedWithPlan = groupTicketsBySlip(tickets, plan);
    expect(groupedWithPlan).toHaveLength(2);
    expect(groupedWithPlan[0]).toMatchObject({
      slipNo: 1,
      totalGames: 5,
      rows: ['A', 'A', 'A', 'B', 'B'],
      summaryText: 'A×3 · B×2',
    });
    expect(groupedWithPlan[0].tickets).toHaveLength(5);
    expect(groupedWithPlan[1]).toMatchObject({
      slipNo: 2,
      totalGames: 2,
      rows: ['A', 'B'],
      summaryText: 'A · B',
    });
    expect(groupedWithPlan[1].tickets).toHaveLength(2);

    // Legacy tickets without purchasePlan, groupKey, or slipIndex fall back to 5-per-slip grouping
    const legacyTickets = tickets.map(
      ({ slipIndex: _s, rowLetter: _r, groupKey: _g, ...rest }) => rest,
    );
    const groupedLegacy = groupTicketsBySlip(legacyTickets);
    expect(groupedLegacy).toHaveLength(2);
    expect(groupedLegacy[0]).toMatchObject({
      slipNo: 1,
      totalGames: 5,
      rows: ['A', 'A', 'A', 'B', 'B'],
    });
    expect(groupedLegacy[1]).toMatchObject({
      slipNo: 2,
      totalGames: 2,
      rows: ['A', 'B'],
    });
  });

  it('applies personal intuition quota only on slips whose strategy has personalCondenser ON > 0%', () => {
    const conv = analyzeConvergence(draws, false, 2.5);
    const personalInput: PersonalCondenserInput = {
      enabled: true,
      groupA: [2, 9, 17, 24, 33, 41],
      groupB: [6, 15, 28, 39],
      excluded: [44, 45],
      pickMinA: 1,
      pickMaxA: 2,
      pickMinB: 1,
      pickMaxB: 2,
      condensedLines: 3,
      hedgeLines: 2,
    };

    const ctx: PredictorContext = {
      allDraws: draws,
      filteredDraws: draws.slice(-52),
      includeBonus: false,
      convergence: conv,
      personalInput,
      personalLuck: null,
      params: {
        tolerancePct: 2.5,
        convergenceWindowOverride: null,
        emaHalfLife: 10,
        markovBlend: 0.7,
      },
    };

    const evalWithPersonal = evaluateComposite(ctx, DEFAULT_WEIGHTS, ALL_ENABLED);
    const evalNoPersonal = evaluateComposite(
      ctx,
      { ...DEFAULT_WEIGHTS, personalCondenser: 0 },
      { ...ALL_ENABLED, personalCondenser: false },
    );

    const tickets = generateTickets(evalWithPersonal, personalInput, DEFAULT_COMBINATION_FILTER, {
      purchasePlan: {
        slips: [
          { id: 's1', rows: ['A', 'A', 'B'] },
          { id: 's2', rows: ['A', 'A', 'B'] },
        ],
      },
      slipEvaluations: [
        { evaluation: evalWithPersonal, strategyLabel: '내 직감 포함', usePersonalPicks: true },
        { evaluation: evalNoPersonal, strategyLabel: '직감 OFF', usePersonalPicks: false },
      ],
    });

    const slip1 = tickets.filter((t) => t.slipIndex === 1);
    const slip2 = tickets.filter((t) => t.slipIndex === 2);

    // Slip 1 (usePersonalPicks: true): A, B satisfy pickMinA..pickMaxA & pickMinB..pickMaxB
    expect(slip1[0].mode).toBe('condensed');
    expect(slip1[1].mode).toBe('condensed');
    expect(slip1[0].numbers).toEqual(slip1[1].numbers);
    const hitsA = slip1[0].numbers.filter((n) => personalInput.groupA.includes(n)).length;
    const hitsB = slip1[0].numbers.filter((n) => personalInput.groupB.includes(n)).length;
    expect(hitsA).toBeGreaterThanOrEqual(1);
    expect(hitsA).toBeLessThanOrEqual(2);
    expect(hitsB).toBeGreaterThanOrEqual(1);
    expect(hitsB).toBeLessThanOrEqual(2);

    // Slip 2 (usePersonalPicks: false): A, B share identical numbers from pure statistics (sources all STAT)
    expect(slip2[0].mode).toBe('ensemble');
    expect(slip2[1].mode).toBe('ensemble');
    expect(slip2[0].numbers).toEqual(slip2[1].numbers);
    expect(Object.values(slip2[0].sources).every((s) => s === 'STAT')).toBe(true);
  });

  it('provides single-algorithm presets for every predictor and preserves slip custom strategy', () => {
    const singlePresets = PREDICTOR_PRESETS.filter((p) => p.category === 'single');
    expect(singlePresets).toHaveLength(PREDICTOR_LIST.length);

    for (const pred of PREDICTOR_LIST) {
      const match = singlePresets.find((p) => p.enabled[pred.id] && p.weights[pred.id] === 100);
      expect(match).toBeDefined();
      const enabledCount = Object.values(match!.enabled).filter(Boolean).length;
      expect(enabledCount).toBe(1);
    }

    const plan = normalizePurchasePlan({
      slips: [
        {
          id: 'slip-custom-1',
          rows: ['A', 'A', 'B'],
          presetId: 'slip-custom',
          customWeights: {
            meanReversion: 70,
            gapHazard: 30,
            emaMomentum: 0,
            markovSynergy: 0,
            hurstSpectral: 0,
            windowRule: 0,
            analogSegment: 0,
            separatedChain: 0,
            personalCondenser: 0,
          },
          customEnabled: {
            meanReversion: true,
            gapHazard: true,
            emaMomentum: false,
            markovSynergy: false,
            hurstSpectral: false,
            windowRule: false,
            analogSegment: false,
            separatedChain: false,
            personalCondenser: false,
          },
          customParams: {
            tolerancePct: 2.5,
            convergenceWindowOverride: 40,
            emaHalfLife: 12,
            markovBlend: 0.5,
          },
          customFilterConfig: {
            ...DEFAULT_COMBINATION_FILTER,
            minSum: 110,
            maxSum: 150,
            minAC: 8,
          },
        },
      ],
    });
    expect(plan.slips[0].presetId).toBe('slip-custom');
    expect(plan.slips[0].customWeights?.meanReversion).toBe(70);
    expect(plan.slips[0].customEnabled?.gapHazard).toBe(true);
    expect(plan.slips[0].customEnabled?.personalCondenser).toBe(false);
    expect(plan.slips[0].customParams?.convergenceWindowOverride).toBe(40);
    expect(plan.slips[0].customFilterConfig?.minSum).toBe(110);
    expect(plan.slips[0].customFilterConfig?.minAC).toBe(8);
  });

  it('applies per-slip customFilterConfig independently per slip in generateTickets', () => {
    const conv = analyzeConvergence(draws, false, 2.5);
    const evalA = evaluateComposite(
      {
        allDraws: draws,
        filteredDraws: draws,
        includeBonus: false,
        convergence: conv,
        personalInput: EMPTY_PERSONAL,
        personalLuck: null,
        params: {
          tolerancePct: 2.5,
          convergenceWindowOverride: null,
          emaHalfLife: 10,
          markovBlend: 0.5,
        },
      },
      DEFAULT_WEIGHTS,
      ALL_ENABLED,
    );

    const tightFilter = {
      ...DEFAULT_COMBINATION_FILTER,
      enabled: true,
      minSum: 120,
      maxSum: 140,
      minAC: 8,
    };

    const tickets = generateTickets(evalA, EMPTY_PERSONAL, DEFAULT_COMBINATION_FILTER, {
      drawsForSynergy: draws,
      purchasePlan: {
        slips: [
          { id: 'slip-1', rows: ['A', 'B'], presetId: 'current' },
          { id: 'slip-2', rows: ['A', 'B'], presetId: 'slip-custom' },
        ],
      },
      slipEvaluations: [
        { evaluation: evalA, strategyLabel: '기본', usePersonalPicks: false },
        {
          evaluation: evalA,
          strategyLabel: '커스텀',
          usePersonalPicks: false,
          filterConfig: tightFilter,
        },
      ],
    });

    const slip2 = tickets.filter((t) => t.slipIndex === 2);
    expect(slip2).toHaveLength(2);
    for (const t of slip2) {
      expect(t.sum).toBeGreaterThanOrEqual(120);
      expect(t.sum).toBeLessThanOrEqual(140);
      expect(t.ac).toBeGreaterThanOrEqual(8);
    }
  });

  it('auto-normalizes active weights even when their sum is below 100%', () => {
    const partialWeights: PredictorWeights = {
      meanReversion: 30,
      gapHazard: 45,
      emaMomentum: 40,
      markovSynergy: 35,
      hurstSpectral: 0,
      windowRule: 0,
      analogSegment: 0,
      separatedChain: 0,
      personalCondenser: 35,
    };
    const partialEnabled: PredictorEnabledMap = {
      meanReversion: false,
      gapHazard: false,
      emaMomentum: true,
      markovSynergy: true,
      hurstSpectral: false,
      windowRule: false,
      analogSegment: false,
      separatedChain: false,
      personalCondenser: false,
    };

    const ratios = computeStrategyRatios(partialWeights, partialEnabled);
    expect(ratios.rawSum).toBe(75);
    expect(ratios.activeItems).toHaveLength(2);
    expect(ratios.activeItems[0].id).toBe('emaMomentum');
    expect(ratios.activeItems[0].effectivePct).toBeCloseTo(53.3, 1);
    expect(ratios.activeItems[1].id).toBe('markovSynergy');
    expect(ratios.activeItems[1].effectivePct).toBeCloseTo(46.7, 1);

    // Composite scores for (40, 35) must match scaled (80, 70) identically
    const conv = analyzeConvergence(draws, false, 2.5);
    const ctx: PredictorContext = {
      allDraws: draws,
      filteredDraws: draws.slice(-52),
      includeBonus: false,
      convergence: conv,
      personalInput: EMPTY_PERSONAL,
      personalLuck: null,
      params: {
        tolerancePct: 2.5,
        convergenceWindowOverride: null,
        emaHalfLife: 10,
        markovBlend: 0.7,
      },
    };
    const evalRaw = evaluateComposite(ctx, partialWeights, partialEnabled);
    const evalScaled = evaluateComposite(
      ctx,
      { ...partialWeights, emaMomentum: 80, markovSynergy: 70 },
      partialEnabled,
    );
    expect(evalRaw.compositeScores).toEqual(evalScaled.compositeScores);
  });

  it('completes uniform/tied-score (personalCondenser-only) 100-round backtest rapidly without ANR', async () => {
    const personalOnly = PREDICTOR_PRESETS.find((p) => p.id === 'only-personalCondenser')!;
    const params = {
      tolerancePct: 2.5,
      convergenceWindowOverride: null,
      emaHalfLife: 10,
      markovBlend: 0.7,
    };

    const startMs = Date.now();
    const syncRes = runWalkForwardBacktest({
      allDraws: draws,
      testRoundCount: 100,
      gamesPerRound: 10,
      includeBonus: false,
      weights: personalOnly.weights,
      enabledMap: personalOnly.enabled,
      params,
      filter: DEFAULT_COMBINATION_FILTER,
    });
    const elapsedMs = Date.now() - startMs;

    expect(syncRes.testedRounds).toBe(100);
    expect(syncRes.totalGames).toBe(1000);
    expect(elapsedMs).toBeLessThan(1500);

    const progressUpdates: number[] = [];
    const asyncRes = await runWalkForwardBacktestAsync(
      {
        allDraws: draws,
        testRoundCount: 20,
        gamesPerRound: 5,
        includeBonus: false,
        weights: personalOnly.weights,
        enabledMap: personalOnly.enabled,
        params,
        filter: DEFAULT_COMBINATION_FILTER,
      },
      (done) => progressUpdates.push(done),
    );
    expect(asyncRes).not.toBeNull();
    expect(asyncRes!.testedRounds).toBe(20);
    expect(progressUpdates[progressUpdates.length - 1]).toBe(20);
  });

  it('tracks exact bestLineIndex matching bestMatches/bestRankLabel and applies Step 1 picks (no picks → personalCondenser left out)', () => {
    const personalOnly = PREDICTOR_PRESETS.find((p) => p.id === 'only-personalCondenser')!;
    const params = {
      tolerancePct: 2.5,
      convergenceWindowOverride: null,
      emaHalfLife: 10,
      markovBlend: 0.7,
    };

    const noMarkingRes = runWalkForwardBacktest({
      allDraws: draws.slice(0, 120),
      testRoundCount: 15,
      gamesPerRound: 5,
      includeBonus: false,
      weights: personalOnly.weights,
      enabledMap: personalOnly.enabled,
      params,
      filter: DEFAULT_COMBINATION_FILTER,
    });

    for (const detail of noMarkingRes.details) {
      const bestLine = detail.generatedLines[detail.bestLineIndex];
      expect(bestLine).toBeDefined();
      const actualSet = new Set(detail.actualNumbers);
      const actualHits = bestLine.filter((n) => actualSet.has(n)).length;
      expect(actualHits).toBe(detail.bestMatches);
      expect(detail.top15Numbers).toHaveLength(15);
      expect(detail.top15Numbers.filter((n) => actualSet.has(n)).length).toBe(detail.top15PoolHits);
    }

    const step1Personal: PersonalCondenserInput = {
      ...EMPTY_PERSONAL,
      enabled: true,
      groupA: [1, 7, 15, 22, 31, 42],
      gamesA: [
        {
          id: 'step1-g1',
          numbers: [1, 7, 15, 22, 31, 42],
          fillType: 'manual',
        },
      ],
    };

    const step1Res = runWalkForwardBacktest({
      allDraws: draws.slice(0, 120),
      testRoundCount: 15,
      gamesPerRound: 5,
      includeBonus: false,
      weights: personalOnly.weights,
      enabledMap: personalOnly.enabled,
      params,
      filter: DEFAULT_COMBINATION_FILTER,
      personalInput: step1Personal,
    });

    expect(step1Res.details.length).toBe(15);
    expect(step1Res.details).not.toEqual(noMarkingRes.details);
    for (const detail of step1Res.details) {
      const bestLine = detail.generatedLines[detail.bestLineIndex];
      expect(bestLine).toBeDefined();
      const actualSet = new Set(detail.actualNumbers);
      const actualHits = bestLine.filter((n) => actualSet.has(n)).length;
      expect(actualHits).toBe(detail.bestMatches);
    }
  });

  it('enforces per-slip fixedNumbers (always included) and excludedNumbers independently per slip', () => {
    const evalRes = evaluateComposite(
      {
        allDraws: draws,
        filteredDraws: draws.slice(-52),
        includeBonus: false,
        convergence: analyzeConvergence(draws, false, 2.5, null),
        personalInput: EMPTY_PERSONAL,
        personalLuck: null,
        params: {
          tolerancePct: 2.5,
          convergenceWindowOverride: null,
          emaHalfLife: 10,
          markovBlend: 0.7,
        },
      },
      DEFAULT_WEIGHTS,
      { ...ALL_ENABLED, personalCondenser: false },
    );

    const plan = normalizePurchasePlan({
      slips: [
        {
          id: 'slip-1',
          rows: ['A', 'B', 'C'],
          presetId: 'balanced',
          fixedNumbers: [7, 14, 21],
          excludedNumbers: [1, 2, 3, 4, 5],
        },
        {
          id: 'slip-2',
          rows: ['A', 'B'],
          presetId: 'balanced',
          fixedNumbers: [1, 45],
          excludedNumbers: [7, 14],
        },
      ],
    });

    const tickets = generateTickets(evalRes, EMPTY_PERSONAL, DEFAULT_COMBINATION_FILTER, {
      samplingMode: 'top',
      purchasePlan: plan,
      slipEvaluations: [
        { evaluation: evalRes, strategyLabel: '균형 추천', usePersonalPicks: false },
        { evaluation: evalRes, strategyLabel: '균형 추천', usePersonalPicks: false },
      ],
    });

    expect(tickets).toHaveLength(5);
    const slip1Tickets = tickets.filter((t) => t.slipIndex === 1);
    const slip2Tickets = tickets.filter((t) => t.slipIndex === 2);

    for (const t of slip1Tickets) {
      expect(t.numbers).toContain(7);
      expect(t.numbers).toContain(14);
      expect(t.numbers).toContain(21);
      expect(t.sources[7]).toBe('FIXED');
      expect([1, 2, 3, 4, 5].some((ex) => t.numbers.includes(ex))).toBe(false);
    }

    for (const t of slip2Tickets) {
      expect(t.numbers).toContain(1);
      expect(t.numbers).toContain(45);
      expect(t.sources[1]).toBe('FIXED');
      expect([7, 14].some((ex) => t.numbers.includes(ex))).toBe(false);
    }
  });

  it('controls cross-slip duplicate numbers via allowSameNumbersWithOtherSets (default false)', () => {
    const conv = analyzeConvergence(draws, false, 2.5);
    const evalRes = evaluateComposite(
      {
        allDraws: draws,
        filteredDraws: draws.slice(-52),
        includeBonus: false,
        convergence: conv,
        personalInput: EMPTY_PERSONAL,
        personalLuck: null,
        params: {
          tolerancePct: 2.5,
          convergenceWindowOverride: null,
          emaHalfLife: 10,
          markovBlend: 0.5,
        },
      },
      DEFAULT_WEIGHTS,
      ALL_ENABLED,
    );

    const plan = normalizePurchasePlan({
      slips: [
        { id: 'slip-1', rows: ['A', 'B'], presetId: 'balanced' },
        { id: 'slip-2', rows: ['A', 'B'], presetId: 'balanced' },
        { id: 'slip-3', rows: ['A', 'B'], presetId: 'balanced', allowSameNumbersWithOtherSets: true },
      ],
    });

    expect(plan.slips[0].allowSameNumbersWithOtherSets).toBe(false);
    expect(plan.slips[1].allowSameNumbersWithOtherSets).toBe(false);
    expect(plan.slips[2].allowSameNumbersWithOtherSets).toBe(true);

    const tickets = generateTickets(evalRes, EMPTY_PERSONAL, DEFAULT_COMBINATION_FILTER, {
      samplingMode: 'top',
      purchasePlan: plan,
    });

    const slip1Keys = tickets.filter((t) => t.slipIndex === 1).map((t) => t.numbers.join(','));
    const slip2Keys = tickets.filter((t) => t.slipIndex === 2).map((t) => t.numbers.join(','));
    const slip3Keys = tickets.filter((t) => t.slipIndex === 3).map((t) => t.numbers.join(','));

    // Slip 2 (default false) must have zero overlap with Slip 1
    expect(slip2Keys.some((k) => slip1Keys.includes(k))).toBe(false);
    // Slip 3 (allowSameNumbersWithOtherSets: true) independently picks the same top combos as Slip 1
    expect(slip3Keys).toEqual(slip1Keys);
  });

  it('supports 50 games per round in unapplied backtest mode', () => {
    const btResult = runWalkForwardBacktest({
      allDraws: draws,
      testRoundCount: 3,
      gamesPerRound: 50,
      includeBonus: false,
      weights: DEFAULT_WEIGHTS,
      enabledMap: ALL_ENABLED,
      params: {
        tolerancePct: 2.5,
        convergenceWindowOverride: null,
        emaHalfLife: 10,
        markovBlend: 0.5,
      },
      filter: DEFAULT_COMBINATION_FILTER,
    });

    expect(btResult.gamesPerRound).toBe(50);
    expect(btResult.testedRounds).toBe(3);
    expect(btResult.details[0].generatedLines).toHaveLength(50);
  });

  it('evaluates hurstSpectral cleanly with short-history fallback, bonus toggle, strict causality, and purchasePlan preservation', () => {
    const conv = analyzeConvergence(draws, false, 2.5);
    const baseParams = {
      tolerancePct: 2.5,
      convergenceWindowOverride: null,
      emaHalfLife: 10,
      markovBlend: 0.7,
    };

    // 1. Short history fallback (N < 8)
    const shortRes = hurstSpectralPredictor.evaluate({
      allDraws: draws.slice(0, 5),
      filteredDraws: draws.slice(0, 5),
      includeBonus: false,
      convergence: conv,
      personalInput: EMPTY_PERSONAL,
      personalLuck: null,
      params: baseParams,
    });
    for (let num = 1; num <= 45; num += 1) {
      expect(shortRes.scores[num]).toBe(50);
      expect(shortRes.reasons[num]).toContain('최소 8회차');
    }

    // 2. Full history evaluation with includeBonus false and true -> finite [0, 100] & deterministic
    for (const includeBonus of [false, true]) {
      const res1 = hurstSpectralPredictor.evaluate({
        allDraws: draws,
        filteredDraws: draws.slice(-52),
        includeBonus,
        convergence: conv,
        personalInput: EMPTY_PERSONAL,
        personalLuck: null,
        params: baseParams,
      });
      const res2 = hurstSpectralPredictor.evaluate({
        allDraws: [...draws].reverse(), // out-of-order input must sort identically
        filteredDraws: draws.slice(-52),
        includeBonus,
        convergence: conv,
        personalInput: EMPTY_PERSONAL,
        personalLuck: null,
        params: baseParams,
      });
      expect(res1.scores).toEqual(res2.scores);
      for (let num = 1; num <= 45; num += 1) {
        const s = res1.scores[num];
        expect(Number.isFinite(s)).toBe(true);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(100);
        expect(res1.reasons[num]).toContain('흐름추적(');
      }
    }

    // 3. Strict zero-future-leakage causality in walk-forward backtest
    const hurstOnly = PREDICTOR_PRESETS.find((p) => p.id === 'only-hurstSpectral')!;
    expect(hurstOnly).toBeDefined();

    const baseBt = runWalkForwardBacktest({
      allDraws: draws.slice(0, 140),
      testRoundCount: 8,
      gamesPerRound: 5,
      includeBonus: false,
      weights: hurstOnly.weights,
      enabledMap: hurstOnly.enabled,
      params: baseParams,
      filter: DEFAULT_COMBINATION_FILTER,
    });

    const mutatedFutureDraws = [
      ...draws.slice(0, 140),
      {
        round: 141,
        date: '2026-12-12',
        numbers: [1, 2, 3, 4, 5, 6],
        bonus: 7,
        firstPrizeAmount: 9999999999,
        firstPrizeWinners: 1,
      },
    ];
    const futureBt = runWalkForwardBacktest({
      allDraws: mutatedFutureDraws,
      testRoundCount: 9,
      gamesPerRound: 5,
      includeBonus: false,
      weights: hurstOnly.weights,
      enabledMap: hurstOnly.enabled,
      params: baseParams,
      filter: DEFAULT_COMBINATION_FILTER,
    });

    const r140Base = baseBt.details.find((d) => d.round === 140);
    const r140Future = futureBt.details.find((d) => d.round === 140);
    expect(r140Base).toBeDefined();
    expect(r140Future).toEqual(r140Base);

    // 4. normalizePurchasePlan preserves hurstSpectral inside slip-custom
    const plan = normalizePurchasePlan({
      slips: [
        {
          id: 'slip-hurst',
          rows: ['A', 'B', 'C'],
          presetId: 'slip-custom',
          customWeights: {
            meanReversion: 25,
            gapHazard: 0,
            emaMomentum: 0,
            markovSynergy: 0,
            hurstSpectral: 75,
            windowRule: 0,
            analogSegment: 0,
            separatedChain: 0,
            personalCondenser: 0,
          },
          customEnabled: {
            meanReversion: true,
            gapHazard: false,
            emaMomentum: false,
            markovSynergy: false,
            hurstSpectral: true,
            windowRule: false,
            analogSegment: false,
            separatedChain: false,
            personalCondenser: false,
          },
        },
      ],
    });
    expect(plan.slips[0].customWeights?.hurstSpectral).toBe(75);
    expect(plan.slips[0].customEnabled?.hurstSpectral).toBe(true);
  });
});
