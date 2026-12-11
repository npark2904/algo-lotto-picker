import { describe, expect, it } from 'vitest';
import { createSeededRng } from '../algorithms/spreadArrangement';
import { generateTickets } from '../algorithms/ticketGenerator';
import { PREDICTOR_PRESETS } from '../algorithms/registry';
import { AUTO_ARRANGEMENT_TOLERANCE, findAutoArrangement } from '../analytics/autoArrangement';
import {
  pickAutoSetupCandidate,
  runAutoSetup,
  type AutoSetupCandidate,
} from '../analytics/autoSetup';
import { runWalkForwardBacktest } from '../analytics/backtest';
import type {
  ArrangementConfig,
  BacktestResult,
  CompositeEvaluation,
  LottoDraw,
  PersonalCondenserInput,
  PurchasePlan,
  SlipGroupKey,
  SlipPlan,
} from '../types/lotto';
import { DEFAULT_COMBINATION_FILTER } from '../utils/combinatorics';
import { DEFAULT_PARAMS } from '../utils/defaults';
import { recommendedPoolSize, resetSlipStrategies } from '../utils/purchasePlan';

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
const KEYS: SlipGroupKey[] = ['A', 'B', 'C', 'D', 'E'];

function randomEvaluation(seed: number): CompositeEvaluation {
  const rng = createSeededRng(seed);
  const compositeScores: Record<number, number> = {};
  for (let n = 1; n <= 45; n += 1) compositeScores[n] = 5 + rng() * 93;
  const topNumbers = Array.from({ length: 45 }, (_, i) => i + 1).sort(
    (a, b) => compositeScores[b] - compositeScores[a],
  );
  return { compositeScores, breakdown: {}, results: {} as CompositeEvaluation['results'], topNumbers };
}

function makePlan(games: number): PurchasePlan {
  const slips: SlipPlan[] = [];
  let rem = games;
  while (rem > 0) {
    const c = Math.min(5, rem);
    slips.push({ id: `s${slips.length + 1}`, rows: KEYS.slice(0, c), presetId: 'current' });
    rem -= c;
  }
  return { slips };
}

const buildFor = (games: number, seed: number) => (arrangement: ArrangementConfig) =>
  generateTickets(randomEvaluation(seed), EMPTY_PERSONAL, DEFAULT_COMBINATION_FILTER, {
    samplingMode: 'top',
    purchasePlan: { ...makePlan(games), arrangement },
    arrangementSeed: seed,
  }).map((t) => t.numbers);

describe('findAutoArrangement (Phase 7 G5: within 0.5%p of the best)', () => {
  it('picks the smallest pool within the tolerance and returns the whole table', () => {
    const res = findAutoArrangement({ buildTickets: buildFor(20, 4) });
    expect(res.table.map((t) => t.poolSize)).toEqual([15, 18, 21, 24, 28, 32, 36, 40, 45]);
    expect(res.maxHitProb).toBe(Math.max(...res.table.map((t) => t.hitProb)));
    const ok = res.table.filter((t) => t.hitProb >= res.maxHitProb - AUTO_ARRANGEMENT_TOLERANCE - 1e-12);
    expect(res.poolSize).toBe(ok[0].poolSize);
    const chosen = res.table.find((t) => t.poolSize === res.poolSize)!;
    expect(res.maxHitProb - chosen.hitProb).toBeLessThanOrEqual(AUTO_ARRANGEMENT_TOLERANCE + 1e-12);
    // a wider tolerance never picks a larger pool
    const loose = findAutoArrangement({ buildTickets: buildFor(20, 4), tolerance: 0.05 });
    expect(loose.poolSize).toBeLessThanOrEqual(res.poolSize);
  });

  it('agrees with recommendedPoolSize where the table is far from a boundary', () => {
    for (const seed of [1, 2, 3]) {
      // 2 games: every pool gives the same probability → the smallest
      expect(findAutoArrangement({ buildTickets: buildFor(2, seed) }).poolSize).toBe(recommendedPoolSize(2));
      // 30 games: only the whole set is within 0.5%p (40 numbers are about 1.8%p lower)
      expect(findAutoArrangement({ buildTickets: buildFor(30, seed) }).poolSize).toBe(recommendedPoolSize(30));
    }
    expect(recommendedPoolSize(2)).toBe(15);
    expect(recommendedPoolSize(30)).toBe(45);
  });
});

describe('runAutoSetup', () => {
  const draws: LottoDraw[] = (() => {
    const out: LottoDraw[] = [];
    let s = 99173;
    const rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    for (let i = 1; i <= 140; i += 1) {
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
  })();
  const candidates: AutoSetupCandidate[] = ['convergence', 'hotCold', 'balanced'].map((id) => {
    const p = PREDICTOR_PRESETS.find((x) => x.id === id)!;
    return { id: p.id, label: p.label, weights: p.weights, enabled: p.enabled };
  });
  const plan: PurchasePlan = {
    arrangement: { mode: 'spread', poolSize: 24 },
    slips: [
      { id: 'a', rows: ['A', 'B', 'C'], presetId: 'hotCold' },
      { id: 'b', rows: ['A', 'B'], presetId: 'current', fixedNumbers: [9] },
    ],
  };
  const input = {
    allDraws: draws,
    includeBonus: false,
    params: DEFAULT_PARAMS,
    filter: DEFAULT_COMBINATION_FILTER,
    purchasePlan: plan,
    candidates,
    trainRounds: 12,
    validationRounds: 8,
  };

  it('trains every candidate before the validation range, validates only the best', async () => {
    const res = await runAutoSetup(input);
    expect(res).not.toBeNull();
    if (!res) return;
    expect(res.train).toHaveLength(3);
    expect(res.validationRange).toEqual({ start: 133, end: 140 });
    expect(res.trainRange).toEqual({ start: 121, end: 132 });
    // each training result is the plain backtest of that candidate (all slips on it) up to round 132
    for (const entry of res.train) {
      const direct = runWalkForwardBacktest({
        allDraws: draws.filter((d) => d.round <= 132),
        testRoundCount: 12,
        gamesPerRound: 5,
        includeBonus: false,
        weights: entry.candidate.weights,
        enabledMap: entry.candidate.enabled,
        params: DEFAULT_PARAMS,
        filter: DEFAULT_COMBINATION_FILTER,
        purchasePlan: resetSlipStrategies(plan),
      });
      expect(entry.result.rankCounts).toEqual(direct.rankCounts);
      expect(entry.result.hitRounds).toBe(direct.hitRounds);
      expect(Math.max(...entry.result.details.map((d) => d.round))).toBe(132);
      expect(Math.min(...entry.result.details.map((d) => d.round))).toBe(121);
    }
    expect(res.chosenIndex).toBe(pickAutoSetupCandidate(res.train.map((t) => t.result)));
    expect(res.validation.nullStats).toBeDefined();
    expect(Math.min(...res.validation.details.map((d) => d.round))).toBe(133);
    expect(Math.max(...res.validation.details.map((d) => d.round))).toBe(140);
  });

  it('picks by hit rounds, then wins, then candidate order', () => {
    const fake = (hitRounds: number, rank5: number) =>
      ({ hitRounds, rankCounts: { rank1: 0, rank2: 0, rank3: 0, rank4: 0, rank5, miss: 0 } }) as BacktestResult;
    expect(pickAutoSetupCandidate([fake(3, 5), fake(4, 1), fake(4, 1)])).toBe(1);
    expect(pickAutoSetupCandidate([fake(4, 1), fake(4, 2), fake(2, 9)])).toBe(1);
    expect(pickAutoSetupCandidate([fake(4, 2), fake(4, 2)])).toBe(0);
  });

  it('returns null when cancelled', async () => {
    let calls = 0;
    const res = await runAutoSetup(input, undefined, () => {
      calls += 1;
      return calls > 3;
    });
    expect(res).toBeNull();
  });
});
