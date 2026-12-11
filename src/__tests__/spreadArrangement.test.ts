import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PREDICTOR_PRESETS } from '../algorithms/registry';
import { createSeededRng } from '../algorithms/spreadArrangement';
import { generateTickets, selectSlipCombinations } from '../algorithms/ticketGenerator';
import { runWalkForwardBacktest } from '../analytics/backtest';
import {
  estimateRoundHitProbability,
  poissonBinomialPercentile,
  SINGLE_GAME_WIN_PROB,
} from '../analytics/roundHitProbability';
import type {
  AlgorithmParams,
  ArrangementConfig,
  CompositeEvaluation,
  GeneratedTicket,
  LottoDraw,
  PersonalCondenserInput,
  PurchasePlan,
  SlipGroupKey,
  SlipPlan,
} from '../types/lotto';
import { DEFAULT_COMBINATION_FILTER, passesCombinationFilter } from '../utils/combinatorics';
import {
  countDistinctGames,
  ensureArrangement,
  normalizePurchasePlan,
  recommendedPoolSize,
} from '../utils/purchasePlan';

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

const PARAMS: AlgorithmParams = {
  tolerancePct: 2.5,
  convergenceWindowOverride: null,
  emaHalfLife: 10,
  markovBlend: 0.7,
};

const KEYS: SlipGroupKey[] = ['A', 'B', 'C', 'D', 'E'];

function randomEvaluation(seed: number): CompositeEvaluation {
  const rng = createSeededRng(seed);
  const compositeScores: Record<number, number> = {};
  for (let n = 1; n <= 45; n += 1) compositeScores[n] = 5 + rng() * 93;
  const topNumbers = Array.from({ length: 45 }, (_, i) => i + 1).sort(
    (a, b) => compositeScores[b] - compositeScores[a],
  );
  return {
    compositeScores,
    breakdown: {},
    results: {} as CompositeEvaluation['results'],
    topNumbers,
  };
}

/** Plan with `games` distinct games: slips of up to 5 different group letters. */
function makePlan(
  games: number,
  arrangement?: ArrangementConfig,
  slipOverrides: Partial<SlipPlan> = {},
): PurchasePlan {
  const slips: SlipPlan[] = [];
  let rem = games;
  while (rem > 0) {
    const c = Math.min(5, rem);
    slips.push({ id: `s${slips.length + 1}`, rows: KEYS.slice(0, c), presetId: 'current', ...slipOverrides });
    rem -= c;
  }
  return arrangement ? { slips, arrangement } : { slips };
}

function distinctGames(tickets: GeneratedTicket[]): number[][] {
  const map = new Map<string, number[]>();
  for (const t of tickets) map.set(t.numbers.join(','), t.numbers);
  return Array.from(map.values());
}

function usedNumbers(games: number[][]): number {
  return new Set(games.flat()).size;
}

function build(seed: number, games: number, arrangement?: ArrangementConfig, arrangementSeed = 0) {
  return generateTickets(randomEvaluation(seed), EMPTY_PERSONAL, DEFAULT_COMBINATION_FILTER, {
    samplingMode: 'top',
    purchasePlan: makePlan(games, arrangement),
    arrangementSeed,
  });
}

/** Mean round-hit probability over several random score vectors. */
function meanHitProb(games: number, arrangement?: ArrangementConfig, reps = 4) {
  let sum = 0;
  const all: number[][][] = [];
  for (let r = 0; r < reps; r += 1) {
    const tickets = build(1000 + r, games, arrangement, r);
    const dg = distinctGames(tickets);
    all.push(dg);
    sum += estimateRoundHitProbability(dg, 20000, 77 + r);
  }
  return { prob: sum / reps, sets: all };
}

const spread = (poolSize: number): ArrangementConfig => ({ mode: 'spread', poolSize });

describe('spread arrangement engine', () => {
  it('30 distinct games, pool 45: round-hit probability >= 55%, all 45 numbers used, no duplicates', () => {
    const { prob, sets } = meanHitProb(30, spread(45));
    expect(prob).toBeGreaterThanOrEqual(0.55);
    for (const dg of sets) {
      expect(dg).toHaveLength(30);
      expect(usedNumbers(dg)).toBe(45);
    }
  });

  it('10 distinct games, pool 45: >= 21.5%', () => {
    const { prob, sets } = meanHitProb(10, spread(45));
    expect(prob).toBeGreaterThanOrEqual(0.215);
    sets.forEach((dg) => expect(dg).toHaveLength(10));
  });

  it('5 distinct games, pool 18: >= 10% and uses at most 18 numbers', () => {
    const { prob, sets } = meanHitProb(5, spread(18));
    expect(prob).toBeGreaterThanOrEqual(0.1);
    for (const dg of sets) {
      expect(dg).toHaveLength(5);
      expect(usedNumbers(dg)).toBeLessThanOrEqual(18);
    }
  });

  it('pool keeps to the top-V scored numbers', () => {
    const ev = randomEvaluation(5);
    const top24 = new Set(ev.topNumbers.slice(0, 24));
    const tickets = generateTickets(ev, EMPTY_PERSONAL, DEFAULT_COMBINATION_FILTER, {
      purchasePlan: makePlan(20, spread(24)),
    });
    for (const t of tickets) t.numbers.forEach((n) => expect(top24.has(n)).toBe(true));
    expect(tickets[0].summary.startsWith('분산 배치 · 상위 24개')).toBe(true);
  });

  it('concentrated 30 games stays <= 20% and spread is at least twice as high', () => {
    const conc = meanHitProb(30, undefined);
    const spr = meanHitProb(30, spread(45));
    expect(conc.prob).toBeLessThanOrEqual(0.2);
    expect(spr.prob).toBeGreaterThanOrEqual(conc.prob * 2);
  });

  it('default filter: no violations for pool >= 18 and up to 50 distinct games', () => {
    let violations = 0;
    let checked = 0;
    for (const V of [18, 24, 32, 45]) {
      for (const N of [5, 10, 25, 50]) {
        for (let r = 0; r < 2; r += 1) {
          const tickets = build(300 + r * 7 + V, N, spread(V), r);
          const dg = distinctGames(tickets);
          expect(dg).toHaveLength(N);
          for (const g of dg) {
            checked += 1;
            if (!passesCombinationFilter(g, DEFAULT_COMBINATION_FILTER)) violations += 1;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
    expect(violations).toBe(0);
  });

  it('fixed numbers appear in every game of their slip and excluded numbers never appear', () => {
    const plan: PurchasePlan = {
      slips: [
        { id: 's1', rows: ['A', 'B', 'C', 'D', 'E'], fixedNumbers: [7, 33], excludedNumbers: [1, 2, 3, 40, 41] },
        { id: 's2', rows: ['A', 'B', 'C', 'D', 'E'], excludedNumbers: [10, 11, 12] },
      ],
      arrangement: spread(28),
    };
    const ev = randomEvaluation(11);
    const tickets = generateTickets(ev, { ...EMPTY_PERSONAL, excluded: [44] }, DEFAULT_COMBINATION_FILTER, {
      purchasePlan: plan,
      arrangementSeed: 3,
    });
    const s1 = tickets.filter((t) => t.slipIndex === 1);
    const s2 = tickets.filter((t) => t.slipIndex === 2);
    expect(s1).toHaveLength(5);
    expect(s2).toHaveLength(5);
    for (const t of s1) {
      expect(t.numbers).toContain(7);
      expect(t.numbers).toContain(33);
      [1, 2, 3, 40, 41, 44].forEach((n) => expect(t.numbers).not.toContain(n));
      expect(t.sources[7]).toBe('FIXED');
    }
    for (const t of s2) [10, 11, 12, 44].forEach((n) => expect(t.numbers).not.toContain(n));
    expect(new Set(tickets.map((t) => t.numbers.join(','))).size).toBe(10);
  });

  it('keeps group letters: rows sharing a letter get the same combination', () => {
    const plan: PurchasePlan = {
      slips: [{ id: 's1', rows: ['A', 'A', 'B', 'C', 'D'] }],
      arrangement: spread(18),
    };
    const tickets = generateTickets(randomEvaluation(2), EMPTY_PERSONAL, DEFAULT_COMBINATION_FILTER, {
      purchasePlan: plan,
    });
    expect(tickets).toHaveLength(5);
    expect(tickets[0].numbers).toEqual(tickets[1].numbers);
    expect(distinctGames(tickets)).toHaveLength(4);
  });

  it('is deterministic for the same seed and differs for another seed', () => {
    const a = build(21, 15, spread(32), 1100).map((t) => t.numbers.join(','));
    const b = build(21, 15, spread(32), 1100).map((t) => t.numbers.join(','));
    const c = build(21, 15, spread(32), 1101).map((t) => t.numbers.join(','));
    expect(a).toEqual(b);
    expect(c).not.toEqual(a);
  });

  it('plans without arrangement keep the concentrated (legacy) combinations', () => {
    const ev = randomEvaluation(8);
    const legacy = generateTickets(ev, EMPTY_PERSONAL, DEFAULT_COMBINATION_FILTER, {
      samplingMode: 'top',
      purchasePlan: makePlan(12),
    });
    const conc = generateTickets(ev, EMPTY_PERSONAL, DEFAULT_COMBINATION_FILTER, {
      samplingMode: 'top',
      purchasePlan: makePlan(12, { mode: 'concentrated', poolSize: 20 }),
      arrangementSeed: 99,
    });
    expect(conc.map((t) => t.numbers)).toEqual(legacy.map((t) => t.numbers));
    expect(legacy[0].summary).not.toContain('분산 배치');
  });

  it('selectSlipCombinations in spread mode respects personal quota and taken keys', () => {
    const ev = randomEvaluation(13);
    const sortedPool = [...ev.topNumbers];
    const quota = {
      setA: new Set([45, 44]),
      setB: new Set<number>(),
      minA: 1,
      maxA: 2,
      minB: 0,
      maxB: 0,
    };
    const taken = new Set<string>();
    const res = selectSlipCombinations({
      count: 5,
      sortedPool,
      scores: ev.compositeScores,
      filter: DEFAULT_COMBINATION_FILTER,
      takenKeys: taken,
      personalQuota: quota,
      fixedNumbers: [],
      arrangement: spread(15),
      seed: 4,
    });
    expect(res).toHaveLength(5);
    expect(taken.size).toBe(0); // not mutated
    for (const r of res) {
      const a = r.numbers.filter((n) => quota.setA.has(n)).length;
      expect(a).toBeGreaterThanOrEqual(1);
      expect(a).toBeLessThanOrEqual(2);
      expect(r.scoreSum).toBeCloseTo(r.numbers.reduce((s, n) => s + ev.compositeScores[n], 0), 6);
    }
  });
});

describe('round-hit probability', () => {
  it('matches the analytic single-game probability', () => {
    const p = estimateRoundHitProbability([[1, 2, 3, 4, 5, 6]], 40000, 9);
    expect(Math.abs(p - SINGLE_GAME_WIN_PROB)).toBeLessThan(0.004);
    expect(estimateRoundHitProbability([], 100, 1)).toBe(0);
  });

  it('computes Poisson-binomial expectation and mid-percentile', () => {
    const { expected, percentile } = poissonBinomialPercentile([0.5, 0.5], 1);
    expect(expected).toBeCloseTo(1, 10);
    expect(percentile).toBeCloseTo(0.25 + 0.5 * 0.5, 10);
    expect(poissonBinomialPercentile([0.2, 0.3, 0.1], 0).percentile).toBeCloseTo(0.5 * 0.8 * 0.7 * 0.9, 10);
    expect(poissonBinomialPercentile([0.2, 0.3], 5).percentile).toBe(1);
  });
});

describe('backtest with arrangement (real data)', () => {
  const payload = JSON.parse(
    fs.readFileSync(new URL('../../data/lotto_draws.json', import.meta.url), 'utf8'),
  ) as { draws: LottoDraw[] };
  const draws = [...payload.draws].sort((a, b) => a.round - b.round);
  const balanced = PREDICTOR_PRESETS.find((p) => p.id === 'balanced')!;
  // personalCondenser off: no markings in this test (same rule Phase 2 B6 adopts) and the research run excluded it
  const enabledMap = { ...balanced.enabled, personalCondenser: false };
  const sixSlipsOfFive = (arrangement?: ArrangementConfig): PurchasePlan => makePlan(30, arrangement);

  const run = (rounds: number, arrangement?: ArrangementConfig, computeNullStats = false) =>
    runWalkForwardBacktest({
      allDraws: draws,
      testRoundCount: rounds,
      gamesPerRound: 30,
      includeBonus: false,
      periodPreset: '1y',
      weights: balanced.weights,
      enabledMap,
      params: PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
      purchasePlan: sixSlipsOfFive(arrangement),
      computeNullStats,
    });

  it('last 200 rounds, 30 distinct games: spread pool 45 hits >= 45% of rounds, concentrated <= 25%', () => {
    const spr = run(200, spread(45));
    const conc = run(200);
    expect(spr.testedRounds).toBe(200);
    expect(spr.hitRounds / spr.testedRounds).toBeGreaterThanOrEqual(0.45);
    expect(conc.hitRounds / conc.testedRounds).toBeLessThanOrEqual(0.25);

    // per-round winCount and totals are consistent
    const wins = spr.rankCounts.rank1 + spr.rankCounts.rank2 + spr.rankCounts.rank3 + spr.rankCounts.rank4 + spr.rankCounts.rank5;
    expect(spr.details.reduce((a, d) => a + d.winCount, 0)).toBe(wins);
    expect(spr.details.filter((d) => d.winCount > 0)).toHaveLength(spr.hitRounds);
    expect(spr.expectedWinsRandom).toBeCloseTo(spr.totalGames * SINGLE_GAME_WIN_PROB, 10);
    expect(spr.nullStats).toBeUndefined();
  }, 120000);

  it('100 rounds x 30 games spread backtest finishes within 5 seconds', () => {
    const t0 = performance.now();
    const res = run(100, spread(36));
    const ms = performance.now() - t0;
    expect(res.testedRounds).toBe(100);
    expect(ms).toBeLessThan(5000);
  }, 30000);

  it('fills nullHitProb and nullStats when computeNullStats is on', () => {
    const res = run(10, spread(45), true);
    expect(res.details.every((d) => typeof d.nullHitProb === 'number')).toBe(true);
    expect(res.nullStats).toBeDefined();
    const expected = res.details.reduce((a, d) => a + (d.nullHitProb ?? 0), 0);
    expect(res.nullStats!.expectedHitRounds).toBeCloseTo(expected, 10);
    expect(res.nullStats!.percentile).toBeGreaterThanOrEqual(0);
    expect(res.nullStats!.percentile).toBeLessThanOrEqual(1);
    // same seed (target round) → same estimate
    const again = run(10, spread(45), true);
    expect(again.details.map((d) => d.nullHitProb)).toEqual(res.details.map((d) => d.nullHitProb));
  }, 60000);
});

describe('purchase plan arrangement normalization', () => {
  it('normalizePurchasePlan keeps and clamps a valid arrangement and never adds one', () => {
    const base = { slips: [{ id: 's1', rows: ['A', 'B', 'C'] }] };
    expect(normalizePurchasePlan(base).arrangement).toBeUndefined();
    expect(normalizePurchasePlan({ ...base, arrangement: { mode: 'spread', poolSize: 99, auto: true } }).arrangement).toEqual({
      mode: 'spread',
      poolSize: 45,
      auto: true,
    });
    expect(normalizePurchasePlan({ ...base, arrangement: { mode: 'spread', poolSize: 3.7 } }).arrangement).toEqual({
      mode: 'spread',
      poolSize: 15,
    });
    expect(normalizePurchasePlan({ ...base, arrangement: { mode: 'concentrated', poolSize: 22.9 } }).arrangement).toEqual({
      mode: 'concentrated',
      poolSize: 22,
    });
    // invalid pool size falls back to the recommended size for the plan
    expect(normalizePurchasePlan({ ...base, arrangement: { mode: 'spread', poolSize: 'x' } }).arrangement?.poolSize).toBe(18);
    expect(normalizePurchasePlan({ ...base, arrangement: { mode: 'other', poolSize: 20 } }).arrangement).toBeUndefined();
  });

  it('ensureArrangement fills spread with the recommended pool only when missing', () => {
    const plan = normalizePurchasePlan({ slips: [{ id: 's1', rows: ['A', 'A', 'B', 'C', 'D'] }] });
    expect(countDistinctGames(plan)).toBe(4);
    expect(ensureArrangement(plan).arrangement).toEqual({ mode: 'spread', poolSize: 18, auto: false });
    const existing = { ...plan, arrangement: { mode: 'concentrated' as const, poolSize: 30 } };
    expect(ensureArrangement(existing)).toBe(existing);
    expect(ensureArrangement(makePlan(30)).arrangement?.poolSize).toBe(36);
  });

  it('recommendedPoolSize follows the table', () => {
    expect([1, 5, 6, 15, 16, 25, 26, 40, 41, 100].map(recommendedPoolSize)).toEqual([
      18, 18, 28, 28, 32, 32, 36, 36, 40, 40,
    ]);
  });

  it('server (Node) normalizer keeps slip fixed/excluded/allowSame and arrangement', async () => {
    const modPath = '../../server/lottoService.mjs';
    const mod = (await import(/* @vite-ignore */ modPath)) as {
      normalizePurchasePlan: (raw: unknown) => PurchasePlan;
    };
    const raw = {
      slips: [
        {
          id: 's1',
          rows: ['A', 'B'],
          fixedNumbers: [9, 3, 3, 50, 7, 8, 1, 2],
          excludedNumbers: [3, 40, 41],
          allowSameNumbersWithOtherSets: true,
        },
        { id: 's2', rows: ['A'] },
      ],
      arrangement: { mode: 'spread', poolSize: 10, auto: true },
    };
    const server = mod.normalizePurchasePlan(raw);
    const client = normalizePurchasePlan(raw);
    expect(server.slips[0].fixedNumbers).toEqual([1, 3, 7, 8, 9]);
    expect(server.slips[0].excludedNumbers).toEqual([40, 41]);
    expect(server.slips[0].allowSameNumbersWithOtherSets).toBe(true);
    expect(server.slips[1].allowSameNumbersWithOtherSets).toBe(false);
    expect(server.arrangement).toEqual({ mode: 'spread', poolSize: 15, auto: true });
    expect(server.slips[0].fixedNumbers).toEqual(client.slips[0].fixedNumbers);
    expect(server.slips[0].excludedNumbers).toEqual(client.slips[0].excludedNumbers);
    expect(server.arrangement).toEqual(client.arrangement);
    expect(mod.normalizePurchasePlan({ slips: [{ id: 's1', rows: ['A'] }] }).arrangement).toBeUndefined();
  });
});
