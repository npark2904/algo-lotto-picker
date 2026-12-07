import { describe, expect, it } from 'vitest';
import { evaluateComposite, PREDICTOR_LIST, PREDICTOR_PRESETS } from '../algorithms/registry';
import { generatePensionTickets } from '../algorithms/ticketGenerator';
import { runWalkForwardBacktest, runWalkForwardBacktestAsync } from '../analytics/backtest';
import { analyzeConvergence } from '../analytics/convergence';
import { computeAllSlotFrequencies } from '../analytics/frequency';
import { analyzePersonalLuck } from '../analytics/personalLuck';
import {
  DIGIT_POSITIONS,
  GROUP_NUMBERS,
  type PensionDraw,
  type PredictorContext,
  type PredictorEnabledMap,
  type PredictorWeights,
  type SixDigits,
} from '../types/p720';
import { DEFAULT_PENSION_FILTER, passesPensionFilter } from '../utils/pensionRules';
import { DEFAULT_PERSONAL_INPUT } from '../utils/personalInput';

function makeSyntheticPensionDraws(count = 200): PensionDraw[] {
  let seed = 72042;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const draws: PensionDraw[] = [];
  for (let i = 0; i < count; i += 1) {
    draws.push({
      round: i + 1,
      date: `2023-01-${String((i % 28) + 1).padStart(2, '0')}`,
      group: 1 + Math.floor(rand() * 5),
      digits: DIGIT_POSITIONS.map(() => Math.floor(rand() * 10)) as SixDigits,
      bonusDigits: DIGIT_POSITIONS.map(() => Math.floor(rand() * 10)) as SixDigits,
    });
  }
  return draws;
}

const DEFAULT_WEIGHTS: PredictorWeights = {
  meanReversion: 35,
  gapHazard: 25,
  emaMomentum: 15,
  markovSynergy: 15,
  metaAdaptive: 0,
  personalCondenser: 10,
};

const ALL_ENABLED: PredictorEnabledMap = {
  meanReversion: true,
  gapHazard: true,
  emaMomentum: true,
  markovSynergy: true,
  metaAdaptive: false,
  personalCondenser: true,
};

describe('720PGC analytics, algorithms, and backtest', () => {
  const draws = makeSyntheticPensionDraws(200);

  it('computes accurate 7-slot frequencies with and without bonus', () => {
    const recent52 = draws.slice(-52);
    const noBonus = computeAllSlotFrequencies(recent52, false, draws);
    expect(noBonus.group).toHaveLength(5);
    expect(noBonus.group.reduce((a, s) => a + s.count, 0)).toBe(52);
    expect(noBonus.group[0].expectedRatePct).toBeCloseTo(20, 5);

    for (const pos of DIGIT_POSITIONS) {
      expect(noBonus.digits[pos]).toHaveLength(10);
      expect(noBonus.digits[pos].reduce((a, s) => a + s.count, 0)).toBe(52);
      expect(noBonus.digits[pos][0].expectedRatePct).toBeCloseTo(10, 5);
    }

    const withBonus = computeAllSlotFrequencies(recent52, true, draws);
    expect(withBonus.group.reduce((a, s) => a + s.count, 0)).toBe(52);
    for (const pos of DIGIT_POSITIONS) {
      expect(withBonus.digits[pos].reduce((a, s) => a + s.count, 0)).toBe(104);
      expect(withBonus.digits[pos][0].expectedRatePct).toBeCloseTo(10, 5);
    }
  });

  it('shows decreasing MAD with larger windows and derives finite W*', () => {
    const conv = analyzeConvergence(draws, false, 2.5);
    expect(conv.points.length).toBeGreaterThan(5);
    expect(conv.points[0].empiricalMAD).toBeGreaterThan(
      conv.points[conv.points.length - 1].empiricalMAD,
    );
    expect(conv.convergedWindow).toBeGreaterThan(0);
    expect(conv.groupConvergedWindow).toBeGreaterThan(0);
    expect(Number.isFinite(conv.avgOverallReturnDraws)).toBe(true);
  });

  it('evaluates all 5 predictors cleanly with [0, 100] finite scores across 7 slots', () => {
    const conv = analyzeConvergence(draws, false, 2.5);
    const ctx: PredictorContext = {
      allDraws: draws,
      filteredDraws: draws.slice(-52),
      includeBonus: false,
      convergence: conv,
      personalInput: {
        ...DEFAULT_PERSONAL_INPUT,
        gamesA: [{ id: 'a1', group: 2, digits: [1, 3, 5, 7, 9, 0], fillType: 'manual' }],
      },
      personalLuck: null,
      params: {
        tolerancePct: 2.5,
        convergenceWindowOverride: null,
        emaHalfLife: 12,
        markovBlend: 0.7,
      },
    };

    for (const pred of PREDICTOR_LIST) {
      const res = pred.evaluate(ctx);
      for (const g of GROUP_NUMBERS) {
        expect(Number.isFinite(res.scores.group[g])).toBe(true);
        expect(res.scores.group[g]).toBeGreaterThanOrEqual(0);
        expect(res.scores.group[g]).toBeLessThanOrEqual(100);
      }
      for (const pos of DIGIT_POSITIONS) {
        for (let d = 0; d <= 9; d += 1) {
          const s = res.scores.digits[pos][d];
          expect(Number.isFinite(s)).toBe(true);
          expect(s).toBeGreaterThanOrEqual(0);
          expect(s).toBeLessThanOrEqual(100);
        }
      }
    }
  });

  it('prevents future data leakage in strictly causal walk-forward backtest', async () => {
    const baseOpts = {
      allDraws: draws.slice(0, 130),
      testRoundCount: 12,
      combosPerRound: 2,
      includeBonus: false,
      weights: DEFAULT_WEIGHTS,
      enabledMap: ALL_ENABLED,
      params: {
        tolerancePct: 2.5,
        convergenceWindowOverride: null,
        emaHalfLife: 12,
        markovBlend: 0.7,
      },
      filter: DEFAULT_PENSION_FILTER,
    };

    const baseRes = runWalkForwardBacktest(baseOpts);
    const extendedDraws: PensionDraw[] = [
      ...draws.slice(0, 130),
      {
        round: 131,
        date: '2026-12-03',
        group: 5,
        digits: [9, 9, 9, 9, 9, 9],
        bonusDigits: [0, 0, 0, 0, 0, 0],
      },
    ];

    const extRes = runWalkForwardBacktest({
      ...baseOpts,
      allDraws: extendedDraws,
      testRoundCount: 13,
    });

    const r130Base = baseRes.details.find((d) => d.round === 130);
    const r130Ext = extRes.details.find((d) => d.round === 130);
    expect(r130Base).toBeDefined();
    expect(r130Ext).toEqual(r130Base);

    const asyncRes = await runWalkForwardBacktestAsync(baseOpts);
    expect(asyncRes).toEqual(baseRes);
  });

  it('analyzes personal luck per position and generates valid backup candidates', () => {
    const history = [
      {
        id: 'rec-1',
        createdAt: '2026-11-01T00:00:00Z',
        targetRound: draws[100].round,
        gamesA: [
          {
            id: 'g1',
            group: draws[100].group,
            digits: [...draws[100].digits] as SixDigits,
            fillType: 'manual' as const,
          },
        ],
        gamesB: [],
      },
    ];

    const luck = analyzePersonalLuck(history, draws);
    expect(luck).not.toBeNull();
    expect(luck?.avgPosHitsA).toBe(6);
    expect(luck?.groupHitRatePct).toBe(100);

    const conv = analyzeConvergence(draws, false, 2.5);
    const evaluation = evaluateComposite(
      {
        allDraws: draws,
        filteredDraws: draws.slice(-52),
        includeBonus: false,
        convergence: conv,
        personalInput: DEFAULT_PERSONAL_INPUT,
        personalLuck: luck,
        params: {
          tolerancePct: 2.5,
          convergenceWindowOverride: null,
          emaHalfLife: 12,
          markovBlend: 0.7,
        },
      },
      DEFAULT_WEIGHTS,
      ALL_ENABLED,
    );

    const tickets = generatePensionTickets(evaluation, DEFAULT_PERSONAL_INPUT, DEFAULT_PENSION_FILTER, {
      seed: 101,
      drawsForSynergy: draws,
    });
    expect(tickets).toHaveLength(1);
    expect(tickets[0].backups).toHaveLength(3);
    expect(passesPensionFilter(tickets[0].digits, DEFAULT_PENSION_FILTER)).toBe(true);
    expect(PREDICTOR_PRESETS.filter((p) => p.category === 'single')).toHaveLength(
      PREDICTOR_LIST.length,
    );
  });

  it('evaluates metaAdaptive predictor and covers orthogonal suffix digits across multi-combos', () => {
    const conv = analyzeConvergence(draws, false, 2.5);
    const aiPreset = PREDICTOR_PRESETS.find((p) => p.id === 'aiHybrid');
    expect(aiPreset).toBeDefined();

    const evaluation = evaluateComposite(
      {
        allDraws: draws,
        filteredDraws: draws.slice(-52),
        includeBonus: false,
        convergence: conv,
        personalInput: DEFAULT_PERSONAL_INPUT,
        personalLuck: null,
        params: {
          tolerancePct: 2.5,
          convergenceWindowOverride: null,
          emaHalfLife: 16,
          markovBlend: 0.7,
        },
      },
      aiPreset!.weights,
      aiPreset!.enabled,
    );

    const metaRes = evaluation.results.metaAdaptive;
    expect(metaRes).toBeDefined();
    for (const pos of DIGIT_POSITIONS) {
      const vals = Object.values(metaRes.scores.digits[pos]);
      expect(vals).toHaveLength(10);
      expect(vals.every((v) => Number.isFinite(v) && v >= 0 && v <= 100)).toBe(true);
    }

    const multiTickets = generatePensionTickets(
      evaluation,
      DEFAULT_PERSONAL_INPUT,
      DEFAULT_PENSION_FILTER,
      {
        samplingMode: 'top',
        drawsForSynergy: draws,
        purchasePlan: {
          slots: [{ id: 's1', mode: 'allGroupsSet', count: 5 }],
        },
      },
    );
    expect(multiTickets).toHaveLength(5);
    const suffix1Set = new Set(multiTickets.map((t) => t.digits[5]));
    expect(suffix1Set.size).toBe(5);
  });

  it('controls cross-slot duplicate digits via allowSameNumbersWithOtherSets (default false)', () => {
    const conv = analyzeConvergence(draws, false, 2.5);
    const evaluation = evaluateComposite(
      {
        allDraws: draws,
        filteredDraws: draws.slice(-60),
        includeBonus: false,
        convergence: conv,
        personalInput: DEFAULT_PERSONAL_INPUT,
        personalLuck: null,
        params: {
          tolerancePct: 2.5,
          convergenceWindowOverride: null,
          emaHalfLife: 12,
          markovBlend: 0.7,
        },
      },
      DEFAULT_WEIGHTS,
      ALL_ENABLED,
    );

    const tickets = generatePensionTickets(
      evaluation,
      DEFAULT_PERSONAL_INPUT,
      DEFAULT_PENSION_FILTER,
      {
        samplingMode: 'top',
        seed: 42,
        drawsForSynergy: draws,
        purchasePlan: {
          slots: [
            { id: 's1', mode: 'allGroupsSet', count: 3, allowSameNumbersWithOtherSets: false },
            { id: 's2', mode: 'allGroupsSet', count: 3, allowSameNumbersWithOtherSets: false },
            { id: 's3', mode: 'allGroupsSet', count: 3, allowSameNumbersWithOtherSets: true },
          ],
        },
      },
    );

    const s1Keys = tickets.filter((t) => t.slotIndex === 1).map((t) => t.digits.join(''));
    const s2Keys = tickets.filter((t) => t.slotIndex === 2).map((t) => t.digits.join(''));
    const s3Keys = tickets.filter((t) => t.slotIndex === 3).map((t) => t.digits.join(''));

    // Slot 2 (default false) must have zero duplicate 6-digit numbers with Slot 1
    expect(s2Keys.some((k) => s1Keys.includes(k))).toBe(false);
    // Slot 3 (allowSameNumbersWithOtherSets: true) can reuse the top numbers from Slot 1
    expect(s3Keys[0]).toBe(s1Keys[0]);
  });
});
