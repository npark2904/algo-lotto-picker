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
