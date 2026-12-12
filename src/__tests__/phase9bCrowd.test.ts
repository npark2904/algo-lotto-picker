import { describe, expect, it } from 'vitest';
import {
  createSeededRng,
  createSpreadState,
  spreadArrangeGames,
} from '../algorithms/spreadArrangement';
import { spreadRequestKey, type SlipComboRequest } from '../algorithms/ticketGenerator';
import {
  averageCrowdMultiplier,
  CROWD_SCORE_MEAN,
  CROWD_SCORE_SD,
  crowdMultiplier,
  crowdScore,
  crowdScoreSorted,
  crowdZ,
} from '../analytics/crowdScore';
import { estimateRoundHitProbability } from '../analytics/roundHitProbability';
import type { PurchasePlan } from '../types/lotto';
import { DEFAULT_COMBINATION_FILTER } from '../utils/combinatorics';
import { normalizePurchasePlan, recommendedPoolSize, withAutoPoolSize } from '../utils/purchasePlan';

function randomCombo(rng: () => number): number[] {
  const pool = Array.from({ length: 45 }, (_, k) => k + 1);
  for (let j = 44; j > 38; j -= 1) {
    const k = Math.floor(rng() * (j + 1));
    [pool[j], pool[k]] = [pool[k], pool[j]];
  }
  return pool.slice(39).sort((a, b) => a - b);
}

function build(count: number, poolSize: number, seed: number, crowdAvoid?: 0 | 1 | 2): number[][] {
  const pool = Array.from({ length: poolSize }, (_, i) => i + 1);
  return spreadArrangeGames({
    count,
    pool,
    filter: DEFAULT_COMBINATION_FILTER,
    state: createSpreadState(),
    rng: createSeededRng(seed),
    crowdAvoid,
  });
}

function coveredTriples(games: number[][]): number {
  const set = new Set<string>();
  for (const g of games) {
    for (let a = 0; a < 6; a += 1)
      for (let b = a + 1; b < 6; b += 1) for (let c = b + 1; c < 6; c += 1) set.add(`${g[a]},${g[b]},${g[c]}`);
  }
  return set.size;
}

describe('Phase 9B crowd score', () => {
  it('has the documented mean and spread over random combinations', () => {
    const rng = createSeededRng(99);
    const n = 40000;
    let sum = 0;
    let sum2 = 0;
    let mult = 0;
    for (let i = 0; i < n; i += 1) {
      const c = randomCombo(rng);
      const s = crowdScoreSorted(c);
      sum += s;
      sum2 += s * s;
      mult += crowdMultiplier(c);
    }
    const mean = sum / n;
    const sd = Math.sqrt(sum2 / n - mean * mean);
    expect(Math.abs(mean - CROWD_SCORE_MEAN)).toBeLessThan(0.002);
    expect(Math.abs(sd / CROWD_SCORE_SD - 1)).toBeLessThan(0.06);
    expect(Math.abs(mult / n - 1)).toBeLessThan(0.01);
  });

  it('does not depend on the order of the numbers and stays within [-1, 1] for the tie-break value', () => {
    const rng = createSeededRng(5);
    for (let i = 0; i < 200; i += 1) {
      const c = randomCombo(rng);
      expect(crowdScore([...c].reverse())).toBeCloseTo(crowdScoreSorted(c), 12);
      const z = crowdZ(c);
      expect(z).toBeGreaterThanOrEqual(-1);
      expect(z).toBeLessThanOrEqual(1);
    }
    expect(averageCrowdMultiplier([])).toBe(1);
  });
});

describe('Phase 9B crowd avoidance in the spread arrangement', () => {
  it('off (undefined or 0) gives the same games as before', () => {
    for (const [count, pool] of [[5, 24], [10, 36], [30, 45]] as const) {
      const a = build(count, pool, 7);
      expect(build(count, pool, 7, 0)).toEqual(a);
    }
  });

  it('keeps the coverage and the round-hit probability, and lowers the estimated crowd share', () => {
    const scenarios = [[5, 24], [10, 36], [30, 45]] as const;
    const mean = (xs: number[]) => xs.reduce((p, q) => p + q, 0) / xs.length;
    for (const [count, pool] of scenarios) {
      const off: number[] = [];
      const lv1: number[] = [];
      const lv2: number[] = [];
      for (let seed = 1; seed <= 6; seed += 1) {
        const g0 = build(count, pool, seed, 0);
        const g1 = build(count, pool, seed, 1);
        const g2 = build(count, pool, seed, 2);
        // same coverage as the plain arrangement
        expect(coveredTriples(g1)).toBe(coveredTriples(g0));
        expect(coveredTriples(g2)).toBe(coveredTriples(g0));
        expect(new Set(g1.map((g) => g.join(','))).size).toBe(count);
        expect(new Set(g2.map((g) => g.join(','))).size).toBe(count);
        off.push(averageCrowdMultiplier(g0));
        lv1.push(averageCrowdMultiplier(g1));
        lv2.push(averageCrowdMultiplier(g2));
        if (seed <= 2) {
          const p0 = estimateRoundHitProbability(g0, 20000, 1);
          expect(Math.abs(estimateRoundHitProbability(g1, 20000, 1) - p0)).toBeLessThan(0.005);
          expect(Math.abs(estimateRoundHitProbability(g2, 20000, 1) - p0)).toBeLessThan(0.005);
        }
      }
      // "normal" only breaks ties after the strategy tie-break, "strong" decides every coverage tie
      expect(mean(lv1)).toBeLessThanOrEqual(mean(off) + 1e-9);
      expect(mean(lv2)).toBeLessThan(mean(off));
    }
  });
});

describe('Phase 9B crowdAvoid is stored and kept', () => {
  const slips = [{ id: 's1', rows: ['A', 'B', 'C'] }];

  it('client normalizer keeps 1 and 2 and drops everything else', () => {
    const keep = (v: unknown) =>
      normalizePurchasePlan({ slips, arrangement: { mode: 'spread', poolSize: 20, crowdAvoid: v } }).arrangement;
    expect(keep(1)?.crowdAvoid).toBe(1);
    expect(keep(2)?.crowdAvoid).toBe(2);
    expect(keep('2')?.crowdAvoid).toBe(2);
    for (const bad of [0, 3, -1, NaN, 'x', null, undefined, true]) {
      expect(keep(bad) && 'crowdAvoid' in (keep(bad) as object)).toBeFalsy();
    }
  });

  it('survives the pool size sync that rebuilds the arrangement', () => {
    const plan = normalizePurchasePlan({
      slips: [{ id: 's1', rows: ['A', 'B', 'C', 'D', 'E', 'A', 'B', 'C'] }],
      arrangement: { mode: 'spread', poolSize: 15, crowdAvoid: 2 },
    }) as PurchasePlan;
    const synced = withAutoPoolSize(plan);
    expect(synced.arrangement?.crowdAvoid).toBe(2);
    expect(synced.arrangement?.poolSize).toBe(recommendedPoolSize(5));
  });

  it('server (Node) normalizer keeps crowdAvoid the same way', async () => {
    const modPath = '../../server/lottoService.mjs';
    const mod = (await import(/* @vite-ignore */ modPath)) as {
      normalizePurchasePlan: (raw: unknown) => PurchasePlan;
    };
    const keep = (v: unknown) =>
      mod.normalizePurchasePlan({ slips, arrangement: { mode: 'spread', poolSize: 20, crowdAvoid: v } }).arrangement;
    expect(keep(1)?.crowdAvoid).toBe(1);
    expect(keep(2)?.crowdAvoid).toBe(2);
    expect(keep('1')?.crowdAvoid).toBe(1);
    for (const bad of [0, 3, NaN, 'x', null, undefined]) {
      expect(keep(bad) && 'crowdAvoid' in (keep(bad) as object)).toBeFalsy();
    }
  });

  it('the request key separates crowd levels', () => {
    const base = {
      count: 3,
      sortedPool: Array.from({ length: 45 }, (_, i) => i + 1),
      scores: {} as Record<number, number>,
      filter: DEFAULT_COMBINATION_FILTER,
      takenKeys: new Set<string>(),
      personalQuota: null,
      fixedNumbers: [],
    };
    const key = (crowd?: 1 | 2) =>
      spreadRequestKey({
        ...base,
        arrangement: { mode: 'spread', poolSize: 24, ...(crowd ? { crowdAvoid: crowd } : {}) },
      } as SlipComboRequest);
    expect(new Set([key(), key(1), key(2)]).size).toBe(3);
  });
});
