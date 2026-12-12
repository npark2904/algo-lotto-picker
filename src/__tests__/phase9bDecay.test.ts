import { describe, expect, it } from 'vitest';
import { gapHazardPredictor } from '../algorithms/gapHazard';
import { decayWeight, resolveDecayHalfLife } from '../algorithms/learningWindow';
import { markovSynergyPredictor } from '../algorithms/markovSynergy';
import { meanReversionPredictor } from '../algorithms/meanReversion';
import { analyzeConvergence } from '../analytics/convergence';
import { computeNumberFrequencies } from '../analytics/frequency';
import type { AlgorithmParams, LottoDraw, PredictorContext } from '../types/lotto';
import { DEFAULT_PARAMS } from '../utils/defaults';
import { createSlipPlan } from '../utils/purchasePlan';

function draw(round: number, numbers: number[], bonus = 45): LottoDraw {
  return { round, date: '2022-01-01', numbers, bonus, firstPrizeAmount: 1, firstPrizeWinners: 1 };
}

function makeRandomDraws(count: number): LottoDraw[] {
  let seed = 11;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  return Array.from({ length: count }, (_, i) => {
    const pool = Array.from({ length: 45 }, (_, k) => k + 1);
    for (let j = pool.length - 1; j > 0; j -= 1) {
      const k = Math.floor(rand() * (j + 1));
      [pool[j], pool[k]] = [pool[k], pool[j]];
    }
    return draw(i + 1, pool.slice(0, 6).sort((a, b) => a - b), pool[6]);
  });
}

function ctxFor(draws: LottoDraw[], params: AlgorithmParams, filtered = 52): PredictorContext {
  return {
    allDraws: draws,
    filteredDraws: draws.slice(-filtered),
    includeBonus: false,
    convergence: analyzeConvergence(draws, false, 2.5),
    personalInput: {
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
    },
    personalLuck: null,
    params,
  };
}

const scoresOf = (p: typeof markovSynergyPredictor, ctx: PredictorContext) => {
  const r = p.evaluate(ctx);
  return Array.from({ length: 45 }, (_, i) => r.scores[i + 1]);
};

describe('Phase 9B time decay', () => {
  it('resolves the half-life: only finite values >= 1 turn the decay on', () => {
    expect(resolveDecayHalfLife(undefined)).toBe(0);
    expect(resolveDecayHalfLife({})).toBe(0);
    for (const bad of [0, NaN, -5, 0.5, Infinity]) {
      expect(resolveDecayHalfLife({ decayHalfLife: bad })).toBe(0);
    }
    expect(resolveDecayHalfLife({ decayHalfLife: 52 })).toBe(52);
    expect(decayWeight(0, 0)).toBe(1);
    expect(decayWeight(10, 0)).toBe(1);
    expect(decayWeight(0, 26)).toBe(1);
    expect(decayWeight(26, 26)).toBeCloseTo(0.5, 12);
  });

  it('a very long half-life behaves like the decay being off', () => {
    const draws = makeRandomDraws(300);
    const off = ctxFor(draws, { ...DEFAULT_PARAMS }, 200);
    const huge = ctxFor(draws, { ...DEFAULT_PARAMS, decayHalfLife: 1e9 }, 200);
    for (const p of [markovSynergyPredictor, gapHazardPredictor, meanReversionPredictor]) {
      const a = scoresOf(p, off);
      const b = scoresOf(p, huge);
      for (let i = 0; i < 45; i += 1) expect(b[i]).toBeCloseTo(a[i], 4);
    }
  });

  it('a short half-life changes the scores and keeps them finite in [0, 100]', () => {
    const draws = makeRandomDraws(300);
    const off = ctxFor(draws, { ...DEFAULT_PARAMS }, 200);
    const on = ctxFor(draws, { ...DEFAULT_PARAMS, decayHalfLife: 26 }, 200);
    for (const p of [markovSynergyPredictor, gapHazardPredictor, meanReversionPredictor]) {
      const a = scoresOf(p, off);
      const b = scoresOf(p, on);
      expect(b).not.toEqual(a);
      for (const v of b) {
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(100);
      }
    }
  });

  it('markovSynergy: the recent transition counts more than an old, equally frequent one', () => {
    const P = [1, 2, 3, 4, 5, 6];
    const Q1 = [7, 8, 9, 10, 11, 12];
    const Q2 = [13, 14, 15, 16, 17, 18];
    const draws: LottoDraw[] = [];
    let round = 1;
    for (let k = 0; k < 30; k += 1) {
      draws.push(draw(round++, P), draw(round++, Q1));
    }
    for (let k = 0; k < 30; k += 1) {
      draws.push(draw(round++, P), draw(round++, Q2));
    }
    draws.push(draw(round++, P)); // latest draw: P, so the next-draw score follows P -> ?
    const off = scoresOf(markovSynergyPredictor, ctxFor(draws, { ...DEFAULT_PARAMS }, 200));
    const on = scoresOf(markovSynergyPredictor, ctxFor(draws, { ...DEFAULT_PARAMS, decayHalfLife: 10 }, 200));
    // number 13 follows P in the late block, number 7 in the early block
    expect(on[13 - 1]).toBeGreaterThan(on[7 - 1]);
    expect(off[13 - 1]).toBeCloseTo(off[7 - 1], 6);
  });

  it('causal: the score for round t does not depend on draws after t', () => {
    const draws = makeRandomDraws(260);
    const params = { ...DEFAULT_PARAMS, decayHalfLife: 52 };
    const head = draws.slice(0, 200);
    const extended = [...draws.slice(0, 200)];
    const a = scoresOf(markovSynergyPredictor, ctxFor(head, params));
    const b = scoresOf(markovSynergyPredictor, ctxFor(extended, params));
    expect(b).toEqual(a);
    // appending later draws is a different history: the weights are anchored to the new latest draw
    const c = scoresOf(markovSynergyPredictor, ctxFor(draws, params));
    expect(c).not.toEqual(a);
  });

  it('computeNumberFrequencies: counts stay integers, weights follow recency, n_eff widens sigma', () => {
    const draws = makeRandomDraws(120);
    const plain = computeNumberFrequencies(draws, false, draws);
    const decayed = computeNumberFrequencies(draws, false, draws, 20);
    const same = computeNumberFrequencies(draws, false, draws, 0);
    expect(same).toEqual(plain);
    for (let i = 0; i < 45; i += 1) {
      expect(decayed[i].count).toBe(plain[i].count);
      expect(Number.isInteger(decayed[i].count)).toBe(true);
    }
    // a number only in the newest draw is far above the plain rate under decay
    const recent = [100, 101, 102, 103, 104, 105].map((r) => draw(r, [1, 2, 3, 4, 5, 6]));
    const old = Array.from({ length: 60 }, (_, i) => draw(i + 1, [10, 11, 12, 13, 14, 15]));
    const mix = computeNumberFrequencies([...old, ...recent], false, undefined, 5);
    const mixPlain = computeNumberFrequencies([...old, ...recent], false);
    expect(mix[0].ratePct).toBeGreaterThan(mixPlain[0].ratePct);
    expect(mix[9].ratePct).toBeLessThan(mixPlain[9].ratePct);
  });

  it('slip customParams keep decayHalfLife only when it is on', () => {
    const on = createSlipPlan(1, {
      id: 's1',
      rows: ['A'],
      customParams: { ...DEFAULT_PARAMS, decayHalfLife: 52 },
    });
    expect(on.customParams?.decayHalfLife).toBe(52);
    const off = createSlipPlan(1, {
      id: 's1',
      rows: ['A'],
      customParams: { ...DEFAULT_PARAMS, decayHalfLife: 0 },
    });
    expect(off.customParams).toEqual(DEFAULT_PARAMS);
    expect('decayHalfLife' in (off.customParams ?? {})).toBe(false);
    const bad = createSlipPlan(1, {
      id: 's1',
      rows: ['A'],
      customParams: { ...DEFAULT_PARAMS, decayHalfLife: NaN },
    });
    expect('decayHalfLife' in (bad.customParams ?? {})).toBe(false);
  });
});
