import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { analogSegmentPredictor } from '../algorithms/analogSegment';
import {
  completeEnabledMap,
  completePredictorWeights,
  evaluateComposite,
  PREDICTOR_LIST,
  PREDICTOR_PRESETS,
} from '../algorithms/registry';
import { windowRulePredictor } from '../algorithms/windowRule';
import {
  adaptiveWeightsFromMetrics,
  balancedFallback,
  computeAdaptiveWeights,
  roundToSteps,
} from '../analytics/adaptiveWeights';
import {
  computeAlgorithmScoreboard,
  getRoundAlgorithmMetrics,
  gradeScores,
  randomTop15Band,
  SCOREBOARD_PREDICTOR_IDS,
} from '../analytics/algorithmScoreboard';
import { runWalkForwardBacktest } from '../analytics/backtest';
import { analyzeConvergence } from '../analytics/convergence';
import { filterDrawsByPeriod } from '../analytics/frequency';
import type {
  LottoDraw,
  LottoPredictor,
  PeriodPreset,
  PersonalCondenserInput,
  PredictorContext,
  PredictorId,
} from '../types/lotto';
import { DEFAULT_COMBINATION_FILTER } from '../utils/combinatorics';
import { DEFAULT_PARAMS } from '../utils/defaults';
import { normalizePurchasePlan } from '../utils/purchasePlan';
import { computeStrategyRatios } from '../utils/strategyRatio';

const payload = JSON.parse(
  fs.readFileSync(new URL('../../data/lotto_draws.json', import.meta.url), 'utf8'),
) as { draws: LottoDraw[] };
const allReal = [...payload.draws].sort((a, b) => a.round - b.round);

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

function ctxFor(draws: LottoDraw[], preset: Exclude<PeriodPreset, 'custom'> = '1y'): PredictorContext {
  return {
    allDraws: draws,
    filteredDraws: filterDrawsByPeriod(draws, { preset }),
    includeBonus: false,
    convergence: analyzeConvergence(draws, false, 2.5, null),
    personalInput: EMPTY_PERSONAL,
    personalLuck: null,
    params: DEFAULT_PARAMS,
  };
}

function syntheticDraws(count: number, seed: number): LottoDraw[] {
  let s = seed >>> 0;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const out: LottoDraw[] = [];
  for (let i = 1; i <= count; i += 1) {
    const picked = new Set<number>();
    while (picked.size < 7) picked.add(1 + Math.floor(rand() * 45));
    const arr = Array.from(picked);
    out.push({
      round: i,
      date: '2025-01-01',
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
  return out;
}

const NEW_ALGOS: LottoPredictor[] = [windowRulePredictor, analogSegmentPredictor];

describe('new algorithms (windowRule, analogSegment)', () => {
  for (const algo of NEW_ALGOS) {
    it(`${algo.id}: scores 5..98 for every number, deterministic`, () => {
      const ctx = ctxFor(allReal);
      const a = algo.evaluate(ctx);
      const b = algo.evaluate(ctx);
      for (let n = 1; n <= 45; n += 1) {
        expect(a.scores[n]).toBeGreaterThanOrEqual(5);
        expect(a.scores[n]).toBeLessThanOrEqual(98);
        expect(typeof a.reasons[n]).toBe('string');
      }
      expect(b.scores).toEqual(a.scores);
      expect(b.reasons).toEqual(a.reasons);
    });

    it(`${algo.id}: short history gives neutral scores without errors`, () => {
      for (const len of [0, 1, 5, 29]) {
        const res = algo.evaluate(ctxFor(allReal.slice(0, len)));
        for (let n = 1; n <= 45; n += 1) expect(res.scores[n]).toBe(50);
      }
    });

    it(`${algo.id}: one evaluate on the full history (${allReal.length} rounds) takes under 50ms`, () => {
      const ctx = ctxFor(allReal, 'all');
      algo.evaluate(ctx); // warm-up
      const times: number[] = [];
      for (let k = 0; k < 5; k += 1) {
        const t0 = performance.now();
        algo.evaluate(ctx);
        times.push(performance.now() - t0);
      }
      times.sort((x, y) => x - y);
      expect(times[2]).toBeLessThan(50);
    });

    it(`${algo.id}: changing the reference period changes the scores`, () => {
      const short = algo.evaluate(ctxFor(allReal, '3m')).scores;
      const long = algo.evaluate(ctxFor(allReal, '3y')).scores;
      expect(short).not.toEqual(long);
    });
  }

  it('the reasons are plain sentences in the documented shape', () => {
    const wr = windowRulePredictor.evaluate(ctxFor(allReal));
    expect(Object.values(wr.reasons).some((r) => r.startsWith('이번 구간에서는 '))).toBe(true);
    const an = analogSegmentPredictor.evaluate(ctxFor(allReal));
    expect(Object.values(an.reasons).some((r) => /닮은 과거 구간 25곳\(예: \d+회 직전\) 뒤에 \d+번 나왔습니다/.test(r))).toBe(true);
  });

  it('analogSegment ignores look-alike states inside the current window', () => {
    // future-proof check: the example rounds must lie before the current window of W rounds
    const ctx = ctxFor(allReal, '1y');
    const W = Math.max(13, Math.min(52, ctx.filteredDraws.length));
    const lastAllowed = allReal[allReal.length - W - 1].round;
    for (const r of Object.values(analogSegmentPredictor.evaluate(ctx).reasons)) {
      const m = /예: (\d+)회 직전/.exec(r);
      if (m) expect(Number(m[1])).toBeLessThanOrEqual(lastAllowed);
    }
  });
});

describe('registration and saved-state compatibility (8.1)', () => {
  it('both are registered with weight 0 / off in every built-in combo preset, and have a single preset', () => {
    const ids = PREDICTOR_LIST.map((p) => p.id);
    expect(ids).toContain('windowRule');
    expect(ids).toContain('analogSegment');
    for (const preset of PREDICTOR_PRESETS) {
      for (const id of ['windowRule', 'analogSegment'] as PredictorId[]) {
        expect(preset.weights[id]).toBeTypeOf('number');
        expect(preset.enabled[id]).toBeTypeOf('boolean');
        if (preset.id !== `only-${id}`) {
          expect(preset.weights[id]).toBe(0);
          expect(preset.enabled[id]).toBe(false);
        }
      }
    }
    const single = PREDICTOR_PRESETS.filter((p) => p.category === 'single').map((p) => p.id);
    expect(single).toContain('only-windowRule');
    expect(single).toContain('only-analogSegment');
  });

  const OLD_WEIGHTS = {
    meanReversion: 35,
    gapHazard: 25,
    emaMomentum: 15,
    markovSynergy: 15,
    hurstSpectral: 0,
    personalCondenser: 10,
  };
  const OLD_ENABLED = {
    meanReversion: true,
    gapHazard: true,
    emaMomentum: true,
    markovSynergy: true,
    hurstSpectral: false,
    personalCondenser: true,
  };

  it('old saved weights / enabled maps get 0 / off for the new keys', () => {
    const w = completePredictorWeights(OLD_WEIGHTS);
    const e = completeEnabledMap(OLD_ENABLED);
    expect(w.windowRule).toBe(0);
    expect(w.analogSegment).toBe(0);
    expect(e.windowRule).toBe(false);
    expect(e.analogSegment).toBe(false);
    expect(w.meanReversion).toBe(35);
    expect(e.meanReversion).toBe(true);
    expect(completePredictorWeights(null).windowRule).toBe(0);
  });

  it('engine paths read old maps (missing keys) the same as explicit zeros', () => {
    const ctx = ctxFor(allReal.slice(-300));
    const oldW = OLD_WEIGHTS as unknown as Parameters<typeof evaluateComposite>[1];
    const oldE = OLD_ENABLED as unknown as Parameters<typeof evaluateComposite>[2];
    const a = evaluateComposite(ctx, oldW, oldE, { skipDisabled: true });
    const b = evaluateComposite(
      ctx,
      completePredictorWeights(OLD_WEIGHTS),
      completeEnabledMap(OLD_ENABLED),
      { skipDisabled: true },
    );
    expect(a.compositeScores).toEqual(b.compositeScores);
    const ra = computeStrategyRatios(oldW, oldE);
    const rb = computeStrategyRatios(completePredictorWeights(OLD_WEIGHTS), completeEnabledMap(OLD_ENABLED));
    expect(ra.items.map((i) => i.effectivePct)).toEqual(rb.items.map((i) => i.effectivePct));
    expect(ra.items.find((i) => i.id === 'windowRule')?.effectivePct).toBe(0);
  });

  it('a saved slip with old custom weights normalizes with the new keys at 0', () => {
    const plan = normalizePurchasePlan({
      slips: [
        {
          id: 's1',
          rows: ['A', 'B'],
          presetId: 'slip-custom',
          customWeights: OLD_WEIGHTS,
          customEnabled: OLD_ENABLED,
        },
      ],
    } as never);
    expect(plan.slips[0].customWeights?.windowRule).toBe(0);
    expect(plan.slips[0].customEnabled?.analogSegment).toBe(false);
  });

  it('server and PHP default weights list both new keys', () => {
    const mjs = fs.readFileSync(new URL('../../server/lottoService.mjs', import.meta.url), 'utf8');
    const php = fs.readFileSync(new URL('../../php/lotto/api/lib/LottoService.php', import.meta.url), 'utf8');
    expect(mjs).toMatch(/windowRule: 0,\s*analogSegment: 0,/);
    expect(php).toMatch(/'windowRule' => 0,\s*'analogSegment' => 0,/);
  });
});

describe('algorithm scoreboard', () => {
  it('grades a perfect ranking as AUC 1 with all 6 in the top 15, a tie as 0.5', () => {
    const winners = [3, 9, 15, 22, 30, 41];
    const perfect: Record<number, number> = {};
    for (let n = 1; n <= 45; n += 1) perfect[n] = winners.includes(n) ? 90 : 10;
    expect(gradeScores(perfect, winners)).toEqual({ top15: 6, auc: 1 });
    const flat: Record<number, number> = {};
    for (let n = 1; n <= 45; n += 1) flat[n] = 50;
    expect(gradeScores(flat, winners).auc).toBe(0.5);
  });

  it('random band for 30 rounds is 1.61 ~ 2.39', () => {
    const [lo, hi] = randomTop15Band(30);
    expect(lo).toBeCloseTo(1.61, 2);
    expect(hi).toBeCloseTo(2.39, 2);
  });

  it('rows cover every algorithm except 불운 역전, over the asked number of rounds', () => {
    const board = computeAlgorithmScoreboard({
      allDraws: allReal.slice(-260),
      rounds: 10,
      periodPreset: '1y',
      params: DEFAULT_PARAMS,
      includeBonus: false,
    });
    expect(board.rounds).toBe(10);
    expect(board.rows.map((r) => r.id).sort()).toEqual([...SCOREBOARD_PREDICTOR_IDS].sort());
    expect(board.rows.some((r) => r.id === 'personalCondenser')).toBe(false);
    for (const r of board.rows) {
      expect(r.avgTop15Hits).toBeGreaterThanOrEqual(0);
      expect(r.avgTop15Hits).toBeLessThanOrEqual(6);
      expect(['above', 'within', 'below']).toContain(r.band);
    }
  });

  it('round t is graded with draws before t only (later draws do not matter)', () => {
    const base = syntheticDraws(120, 4242);
    const altered = base.map((d) =>
      d.round > 100 ? { ...d, numbers: [1, 2, 3, 4, 5, 6], bonus: 7 } : d,
    );
    const ctx = { periodPreset: '1y' as const, params: DEFAULT_PARAMS, includeBonus: false };
    const idx = 90; // target round 91
    const a = getRoundAlgorithmMetrics(base.slice(0, idx), base[idx], ctx);
    const b = getRoundAlgorithmMetrics(altered.slice(0, idx), altered[idx], ctx);
    expect(b).toEqual(a);
  });
});

describe('adaptive weights', () => {
  const fallback = balancedFallback();
  const metric = (auc: Partial<Record<PredictorId, number>>) => {
    const m: Partial<Record<PredictorId, { auc: number }>> = {};
    for (const id of SCOREBOARD_PREDICTOR_IDS) m[id] = { auc: auc[id] ?? 0.5 };
    return m;
  };

  it('the algorithm that did best over the last 30 rounds gets the largest weight', () => {
    const rounds = Array.from({ length: 30 }, () =>
      metric({ gapHazard: 0.62, emaMomentum: 0.54, windowRule: 0.45 }),
    );
    const res = adaptiveWeightsFromMetrics(rounds, fallback);
    expect(res.usedFallback).toBe(false);
    const top = (Object.entries(res.weights) as [PredictorId, number][]).sort((a, b) => b[1] - a[1])[0];
    expect(top[0]).toBe('gapHazard');
    expect(res.weights.emaMomentum).toBeGreaterThan(0);
    expect(res.weights.windowRule).toBe(0);
    expect(res.enabled.windowRule).toBe(false);
    expect(res.weights.personalCondenser).toBe(0);
  });

  it('every algorithm at or below 0.5 → the fallback', () => {
    const rounds = Array.from({ length: 30 }, () => metric({ gapHazard: 0.5, emaMomentum: 0.41 }));
    const res = adaptiveWeightsFromMetrics(rounds, fallback);
    expect(res.usedFallback).toBe(true);
    expect(res.weights).toEqual(fallback.weights);
    expect(res.enabled).toEqual(fallback.enabled);
  });

  it('weights always sum to 100 in steps of 5', () => {
    let s = 7;
    const rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    for (let trial = 0; trial < 200; trial += 1) {
      const rounds = Array.from({ length: 30 }, () => {
        const auc: Partial<Record<PredictorId, number>> = {};
        for (const id of SCOREBOARD_PREDICTOR_IDS) auc[id] = 0.35 + rand() * 0.35;
        return metric(auc);
      });
      const res = adaptiveWeightsFromMetrics(rounds, fallback);
      if (res.usedFallback) continue;
      const vals = Object.values(res.weights);
      expect(vals.reduce((a, b) => a + b, 0)).toBe(100);
      for (const v of vals) expect(v % 5).toBe(0);
      for (const p of PREDICTOR_LIST) expect(res.enabled[p.id]).toBe(res.weights[p.id] > 0);
    }
    const tiny = roundToSteps({ meanReversion: 1e-9, gapHazard: 3e-9 });
    expect(Object.values(tiny).reduce((a, b) => a + b, 0)).toBe(100);
  });

  it('on real draws the result is a valid ratio (or the fallback)', () => {
    const res = computeAdaptiveWeights({
      allDraws: allReal.slice(-200),
      periodPreset: '1y',
      params: DEFAULT_PARAMS,
      includeBonus: false,
      fallback,
    });
    const sum = Object.values(res.weights).reduce((a, b) => a + b, 0);
    expect(res.usedFallback ? true : sum === 100).toBe(true);
  });

  it('in a backtest, round t uses weights from draws before t only', () => {
    const base = syntheticDraws(110, 2024);
    const altered = base.map((d) =>
      d.round > 104 ? { ...d, numbers: [7, 8, 9, 10, 11, 12], bonus: 13 } : d,
    );
    const run = (draws: LottoDraw[]) =>
      runWalkForwardBacktest({
        allDraws: draws,
        testRoundCount: 8,
        gamesPerRound: 5,
        includeBonus: false,
        periodPreset: '1y',
        weights: fallback.weights,
        enabledMap: fallback.enabled,
        params: DEFAULT_PARAMS,
        filter: DEFAULT_COMBINATION_FILTER,
        purchasePlan: {
          arrangement: { mode: 'spread', poolSize: 21 },
          slips: [{ id: 's', rows: ['A', 'B', 'C', 'D', 'E'], presetId: 'current' }],
        },
        adaptive: true,
      });
    const a = run(base);
    const b = run(altered);
    const upTo = (r: ReturnType<typeof run>) =>
      r.details
        .filter((d) => d.round <= 104)
        .map((d) => ({ round: d.round, lines: d.generatedLines }))
        .sort((x, y) => x.round - y.round);
    expect(upTo(a).length).toBe(2);
    expect(upTo(b)).toEqual(upTo(a));
    // and the weights the backtest used equal a direct computation on the history before the round
    const direct = computeAdaptiveWeights({
      allDraws: base.slice(0, 102),
      periodPreset: '1y',
      params: DEFAULT_PARAMS,
      includeBonus: false,
      fallback,
    });
    expect(direct.usedFallback).toBe(false); // the data must exercise real adaptive weights
    const viaPreset = runWalkForwardBacktest({
      allDraws: base.slice(0, 103),
      testRoundCount: 1,
      gamesPerRound: 5,
      includeBonus: false,
      periodPreset: '1y',
      weights: direct.weights,
      enabledMap: direct.enabled,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
      purchasePlan: {
        arrangement: { mode: 'spread', poolSize: 21 },
        slips: [{ id: 's', rows: ['A', 'B', 'C', 'D', 'E'], presetId: 'current' }],
      },
    });
    const adaptiveRound103 = a.details.find((d) => d.round === 103);
    expect(adaptiveRound103?.generatedLines).toEqual(viaPreset.details[0].generatedLines);
  });
});
