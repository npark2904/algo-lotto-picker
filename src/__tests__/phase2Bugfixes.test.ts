import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { gapHazardPredictor } from '../algorithms/gapHazard';
import { hurstSpectralPredictor } from '../algorithms/hurstSpectral';
import { describePeriodUsage, resolveLearningDraws } from '../algorithms/learningWindow';
import { markovSynergyPredictor } from '../algorithms/markovSynergy';
import { meanReversionPredictor } from '../algorithms/meanReversion';
import { PREDICTOR_LIST, PREDICTOR_PRESETS, stripPersonalCondenser } from '../algorithms/registry';
import { emaMomentumPredictor } from '../algorithms/emaMomentum';
import { resolveRoundMarking, runWalkForwardBacktest } from '../analytics/backtest';
import { analyzeConvergence } from '../analytics/convergence';
import { filterDrawsByPeriod } from '../analytics/frequency';
import type {
  LottoDraw,
  PersonalCondenserInput,
  PredictorContext,
} from '../types/lotto';
import { DEFAULT_COMBINATION_FILTER } from '../utils/combinatorics';
import { DEFAULT_PARAMS } from '../utils/defaults';
import { createSlipPlan } from '../utils/purchasePlan';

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

const payload = JSON.parse(
  fs.readFileSync(new URL('../../data/lotto_draws.json', import.meta.url), 'utf8'),
) as { draws: LottoDraw[] };
const realDraws = [...payload.draws].sort((a, b) => a.round - b.round).slice(-400);

function ctxFor(preset: '3m' | '1y' | '3y' | 'all'): PredictorContext {
  return {
    allDraws: realDraws,
    filteredDraws: filterDrawsByPeriod(realDraws, { preset }),
    includeBonus: false,
    convergence: analyzeConvergence(realDraws, false, DEFAULT_PARAMS.tolerancePct, null),
    personalInput: EMPTY_PERSONAL,
    personalLuck: null,
    params: DEFAULT_PARAMS,
  };
}

describe('B1 reference period reaches window algorithms', () => {
  it('resolveLearningDraws returns the last max(period, minRounds) draws', () => {
    const ctx3m = ctxFor('3m');
    expect(resolveLearningDraws(ctx3m, 13)).toHaveLength(13);
    expect(resolveLearningDraws(ctx3m, 156)).toHaveLength(156);
    expect(resolveLearningDraws(ctxFor('all'), 156)).toHaveLength(400);
    const tail = resolveLearningDraws(ctx3m, 156);
    expect(tail[tail.length - 1].round).toBe(realDraws[realDraws.length - 1].round);
    expect(resolveLearningDraws({ ...ctx3m, filteredDraws: [] }, 156)).toHaveLength(400);
  });

  it('3m vs all changes gapHazard and markovSynergy but not meanReversion or hurstSpectral', () => {
    const a = ctxFor('3m');
    const b = ctxFor('all');
    expect(gapHazardPredictor.evaluate(a).scores).not.toEqual(gapHazardPredictor.evaluate(b).scores);
    expect(markovSynergyPredictor.evaluate(a).scores).not.toEqual(markovSynergyPredictor.evaluate(b).scores);
    expect(emaMomentumPredictor.evaluate(a).scores).not.toEqual(emaMomentumPredictor.evaluate(b).scores);
    expect(meanReversionPredictor.evaluate(a).scores).toEqual(meanReversionPredictor.evaluate(b).scores);
    expect(hurstSpectralPredictor.evaluate(a).scores).toEqual(hurstSpectralPredictor.evaluate(b).scores);
  });

  it('periods shorter than the 156-round minimum share the same window', () => {
    expect(gapHazardPredictor.evaluate(ctxFor('3m')).scores).toEqual(
      gapHazardPredictor.evaluate(ctxFor('1y')).scores,
    );
    expect(markovSynergyPredictor.evaluate(ctxFor('1y')).scores).toEqual(
      markovSynergyPredictor.evaluate(ctxFor('3y')).scores,
    );
  });

  it('gapHazard keeps the current gap from the full history', () => {
    const res = gapHazardPredictor.evaluate(ctxFor('3m'));
    // a number absent for more than 156 rounds would show its full gap, not one capped by the window
    for (let n = 1; n <= 45; n += 1) {
      expect(res.reasons[n]).toMatch(/현재 \d+회/);
    }
  });

  it('every algorithm declares its period usage and gets a badge label', () => {
    const labels = Object.fromEntries(PREDICTOR_LIST.map((p) => [p.id, describePeriodUsage(p.periodUsage)]));
    expect(labels).toEqual({
      meanReversion: '전체 이력 사용',
      gapHazard: '참고 기간 적용(최소 156회)',
      emaMomentum: '참고 기간 적용',
      markovSynergy: '참고 기간 적용(최소 156회)',
      hurstSpectral: '전체 이력 사용',
      windowRule: '참고 기간 적용(최소 26회)',
      analogSegment: '참고 기간 적용',
      separatedChain: '참고 기간 적용(최소 30회)',
      personalCondenser: '전체 이력 사용',
    });
  });
});

const baseOpts = {
  allDraws: realDraws,
  testRoundCount: 8,
  gamesPerRound: 5,
  includeBonus: false,
  periodPreset: '1y' as const,
  params: DEFAULT_PARAMS,
  filter: DEFAULT_COMBINATION_FILTER,
};

describe('B5 top-15 hits follow each slip strategy', () => {
  it('single strategy: equals the hits of that strategy top 15', () => {
    const balanced = PREDICTOR_PRESETS.find((p) => p.id === 'balanced')!;
    const res = runWalkForwardBacktest({
      ...baseOpts,
      weights: balanced.weights,
      enabledMap: { ...balanced.enabled, personalCondenser: false },
      purchasePlan: {
        slips: [
          { id: 's1', rows: ['A', 'B', 'C'] },
          { id: 's2', rows: ['A', 'B'] },
        ],
      },
    });
    for (const d of res.details) {
      const set = new Set(d.top15Numbers);
      expect(d.top15PoolHits).toBe(d.actualNumbers.filter((n) => set.has(n)).length);
      expect(d.top15FirstSlipOnly).toBeUndefined();
    }
  });

  it('two strategies: distinct-game weighted average of each slip own top 15', () => {
    const plan = {
      slips: [
        { id: 's1', rows: ['A', 'B', 'C'] as ('A' | 'B' | 'C')[], presetId: 'only-meanReversion' },
        { id: 's2', rows: ['A', 'A'] as 'A'[], presetId: 'only-emaMomentum' },
      ],
    };
    const mixed = runWalkForwardBacktest({
      ...baseOpts,
      weights: PREDICTOR_PRESETS[0].weights,
      enabledMap: PREDICTOR_PRESETS[0].enabled,
      purchasePlan: plan,
    });
    const only = (presetId: string) =>
      runWalkForwardBacktest({
        ...baseOpts,
        weights: PREDICTOR_PRESETS[0].weights,
        enabledMap: PREDICTOR_PRESETS[0].enabled,
        purchasePlan: { slips: [{ id: 's', rows: ['A'], presetId }] },
      });
    const mr = only('only-meanReversion');
    const ema = only('only-emaMomentum');
    mixed.details.forEach((d, i) => {
      // slip 1 has 3 distinct games, slip 2 has 1 (A×2)
      const expected = (mr.details[i].top15PoolHits * 3 + ema.details[i].top15PoolHits * 1) / 4;
      expect(d.top15PoolHits).toBeCloseTo(expected, 4);
      expect(d.top15FirstSlipOnly).toBe(true);
      expect(d.top15Numbers).toEqual(mr.details[i].top15Numbers);
    });
  });
});

describe('B6 no marking → personalCondenser left out (same as live generation)', () => {
  it('balanced without marking equals balanced with personalCondenser stripped', () => {
    const balanced = PREDICTOR_PRESETS.find((p) => p.id === 'balanced')!;
    const stripped = stripPersonalCondenser(balanced.weights, balanced.enabled);
    const withPersonal = runWalkForwardBacktest({
      ...baseOpts,
      weights: balanced.weights,
      enabledMap: balanced.enabled,
      personalInput: { ...EMPTY_PERSONAL, excluded: [3, 9] },
      manualPickHistory: [
        { id: 'm', createdAt: '2020-01-01', targetRound: 1, groupA: [1, 2, 3, 4, 5, 6], groupB: [] },
      ],
    });
    const explicit = runWalkForwardBacktest({
      ...baseOpts,
      weights: stripped.weights,
      enabledMap: stripped.enabledMap,
      personalInput: { ...EMPTY_PERSONAL, excluded: [3, 9] },
    });
    expect(withPersonal.details.map((d) => d.generatedLines)).toEqual(
      explicit.details.map((d) => d.generatedLines),
    );
  });

  it('resolveRoundMarking returns the current marking or null', () => {
    expect(resolveRoundMarking(EMPTY_PERSONAL)).toBeNull();
    const marked = resolveRoundMarking({ ...EMPTY_PERSONAL, groupA: [1, 2, 3] });
    expect(marked?.enabled).toBe(true);
    expect(marked?.groupA).toEqual([1, 2, 3]);
  });
});

describe('B7 single default params', () => {
  it('markovBlend default is 0.7 for app state and slip custom params', () => {
    expect(DEFAULT_PARAMS.markovBlend).toBe(0.7);
    const slip = createSlipPlan(1, { id: 's1', rows: ['A'], customParams: {} });
    expect(slip.customParams).toEqual(DEFAULT_PARAMS);
  });
});
