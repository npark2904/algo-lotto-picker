import { describe, expect, it } from 'vitest';
import { PREDICTOR_PRESETS } from '../algorithms/registry';
import { runWalkForwardBacktest } from '../analytics/backtest';
import { optimizeLottoRatiosAsync } from '../analytics/ratioOptimizer';
import { optimizeLottoStrategiesAsync } from '../analytics/strategyOptimizer';
import type {
  ArrangementConfig,
  BacktestResult,
  LottoDraw,
  PersonalCondenserInput,
  PurchasePlan,
  SlipPlan,
} from '../types/lotto';
import { DEFAULT_COMBINATION_FILTER } from '../utils/combinatorics';
import { DEFAULT_PARAMS } from '../utils/defaults';
import { resetSlipStrategies } from '../utils/purchasePlan';

function makeSyntheticDraws(count: number): LottoDraw[] {
  const draws: LottoDraw[] = [];
  let s = 20261211;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 1; i <= count; i += 1) {
    const picked = new Set<number>();
    while (picked.size < 7) picked.add(1 + Math.floor(rand() * 45));
    const arr = Array.from(picked);
    draws.push({
      round: i,
      date: `2025-01-${String((i % 28) + 1).padStart(2, '0')}`,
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
  return draws;
}

const draws = makeSyntheticDraws(90);
const ROUNDS = 6;
const balanced = PREDICTOR_PRESETS.find((p) => p.id === 'balanced')!;
const weights = balanced.weights;
const enabledMap = { ...balanced.enabled, personalCondenser: false };

const SPREAD: ArrangementConfig = { mode: 'spread', poolSize: 20 };
const CONCENTRATED: ArrangementConfig = { mode: 'concentrated', poolSize: 28 };

const slip = (id: string, rows: SlipPlan['rows'], extra: Partial<SlipPlan> = {}): SlipPlan => ({
  id,
  rows,
  presetId: 'current',
  ...extra,
});

const PLANS: Record<string, SlipPlan[]> = {
  plain: [slip('a', ['A', 'B', 'C']), slip('b', ['A', 'B']), slip('c', ['A', 'A', 'B'])],
  fixedExcluded: [
    slip('a', ['A', 'B', 'C'], { fixedNumbers: [7, 19], excludedNumbers: [1, 2, 3, 4] }),
    slip('b', ['A', 'B'], { excludedNumbers: [40, 41, 42, 43, 44, 45] }),
    slip('c', ['A', 'A', 'B'], { fixedNumbers: [33] }),
  ],
  mixedAllowSame: [
    slip('a', ['A', 'B', 'C']),
    slip('b', ['A', 'B'], { allowSameNumbersWithOtherSets: true }),
    slip('c', ['A', 'B', 'C'], { allowSameNumbersWithOtherSets: false }),
    slip('d', ['A', 'B'], { allowSameNumbersWithOtherSets: true, fixedNumbers: [12] }),
  ],
};

function expectSameAsBacktest(
  search: {
    hitRounds?: number;
    rank1: number;
    rank2: number;
    rank3: number;
    rank4: number;
    rank5: number;
    miss: number;
    totalMatches: number;
    totalGames: number;
  },
  bt: BacktestResult,
) {
  expect(search.hitRounds).toBe(bt.hitRounds);
  expect({
    rank1: search.rank1,
    rank2: search.rank2,
    rank3: search.rank3,
    rank4: search.rank4,
    rank5: search.rank5,
    miss: search.miss,
  }).toEqual(bt.rankCounts);
  expect(search.totalGames).toBe(bt.totalGames);
  // the backtest reports the average rounded to 3 decimals
  expect(Number((search.totalMatches / search.totalGames).toFixed(3))).toBe(bt.avgMatchesPerGame);
}

describe('strategy optimizer search metrics = runWalkForwardBacktest (purchase plan)', () => {
  for (const [arrName, arrangement] of [
    ['spread', SPREAD],
    ['concentrated', CONCENTRATED],
  ] as const) {
    for (const planName of Object.keys(PLANS)) {
      it(`${planName} · ${arrName}`, async () => {
        const plan: PurchasePlan = { slips: PLANS[planName], arrangement };
        const out = await optimizeLottoStrategiesAsync({
          allDraws: draws,
          testRoundCount: ROUNDS,
          includeBonus: false,
          weights,
          enabledMap,
          params: DEFAULT_PARAMS,
          filter: DEFAULT_COMBINATION_FILTER,
          purchasePlan: plan,
          candidatePresetIds: ['balanced', 'convergence', 'hotCold'],
          skipTimeGuard: true,
        });
        expect(out.status).toBe('completed');
        if (out.status !== 'completed') return;
        expect(out.topResults.length).toBeGreaterThan(0);
        for (const r of out.topResults) {
          const verified = runWalkForwardBacktest({
            allDraws: draws,
            testRoundCount: ROUNDS,
            gamesPerRound: 1,
            includeBonus: false,
            weights,
            enabledMap,
            params: DEFAULT_PARAMS,
            filter: DEFAULT_COMBINATION_FILTER,
            purchasePlan: {
              arrangement,
              slips: plan.slips.map((s, idx) => ({ ...s, presetId: r.presetIds[idx] })),
            },
          });
          expect(r.searchMetrics).toBeDefined();
          expectSameAsBacktest(r.searchMetrics!, verified);
          expectSameAsBacktest(r.searchMetrics!, r.backtestResult);
        }
      });
    }
  }

  it('spread with many slips uses slip-by-slip improvement and still matches', async () => {
    const plan: PurchasePlan = {
      arrangement: SPREAD,
      slips: Array.from({ length: 5 }, (_, i) => slip(`s${i}`, ['A', 'B'])),
    };
    const out = await optimizeLottoStrategiesAsync({
      allDraws: draws,
      testRoundCount: ROUNDS,
      includeBonus: false,
      weights,
      enabledMap,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
      purchasePlan: plan,
      candidatePresetIds: ['balanced', 'convergence', 'hotCold'],
      skipTimeGuard: true,
    });
    expect(out.status).toBe('completed');
    if (out.status !== 'completed') return;
    expect(out.mode).toBe('spread_local');
    for (const r of out.topResults) expectSameAsBacktest(r.searchMetrics!, r.backtestResult);
  });

  it('ranks by hit rounds first', async () => {
    const plan: PurchasePlan = { slips: PLANS.plain, arrangement: SPREAD };
    const out = await optimizeLottoStrategiesAsync({
      allDraws: draws,
      testRoundCount: ROUNDS,
      includeBonus: false,
      weights,
      enabledMap,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
      purchasePlan: plan,
      candidatePresetIds: ['balanced', 'convergence', 'hotCold'],
      skipTimeGuard: true,
    });
    if (out.status !== 'completed') throw new Error(out.status);
    const hits = out.topResults.map((r) => r.backtestResult.hitRounds);
    expect([...hits].sort((a, b) => b - a)).toEqual(hits);
  });
});

describe('ratio optimizer with a purchase plan: search metrics = runWalkForwardBacktest', () => {
  const marking: PersonalCondenserInput = {
    enabled: true,
    groupA: [3, 11, 18, 25, 34, 42],
    groupB: [5, 14, 27],
    excluded: [],
    pickMinA: 1,
    pickMaxA: 2,
    pickMinB: 0,
    pickMaxB: 1,
    condensedLines: 0,
    hedgeLines: 5,
  };
  const cases: { name: string; plan: string; arrangement: ArrangementConfig; personal?: boolean }[] = [
    { name: 'plain · spread', plan: 'plain', arrangement: SPREAD },
    { name: 'plain · concentrated', plan: 'plain', arrangement: CONCENTRATED },
    { name: 'fixedExcluded · spread', plan: 'fixedExcluded', arrangement: SPREAD },
    { name: 'fixedExcluded · concentrated', plan: 'fixedExcluded', arrangement: CONCENTRATED },
    { name: 'mixedAllowSame · spread', plan: 'mixedAllowSame', arrangement: SPREAD },
    { name: 'mixedAllowSame · concentrated', plan: 'mixedAllowSame', arrangement: CONCENTRATED },
    { name: 'Step 1 marking · spread', plan: 'plain', arrangement: SPREAD, personal: true },
  ];
  for (const c of cases) {
    it(c.name, async () => {
      // slip strategies are reset by the optimizer: give one slip a different preset to check that
      const slips = PLANS[c.plan].map((s, idx) => (idx === 0 ? { ...s, presetId: 'hotCold' } : s));
      const plan: PurchasePlan = { slips, arrangement: c.arrangement };
      const selected = c.personal
        ? (['meanReversion', 'gapHazard', 'personalCondenser'] as const)
        : (['meanReversion', 'gapHazard', 'emaMomentum'] as const);
      const out = await optimizeLottoRatiosAsync({
        allDraws: draws,
        testRoundCount: ROUNDS,
        gamesPerRound: 5,
        includeBonus: false,
        params: DEFAULT_PARAMS,
        filter: DEFAULT_COMBINATION_FILTER,
        ...(c.personal ? { personalInput: marking } : {}),
        selectedPredictorIds: [...selected],
        purchasePlan: plan,
        skipTimeGuard: true,
      });
      expect(out.status).toBe('completed');
      if (out.status !== 'completed') return;
      expect(out.topResults.length).toBeGreaterThan(0);
      for (const r of out.topResults) {
        const verified = runWalkForwardBacktest({
          allDraws: draws,
          testRoundCount: ROUNDS,
          gamesPerRound: 1,
          includeBonus: false,
          weights: r.weights,
          enabledMap: r.enabledMap,
          params: DEFAULT_PARAMS,
          filter: DEFAULT_COMBINATION_FILTER,
          ...(c.personal ? { personalInput: marking } : {}),
          purchasePlan: resetSlipStrategies(plan),
          customPresets: [],
        });
        expectSameAsBacktest(r.searchMetrics!, verified);
        expect(r.backtestResult.totalGames).toBe(
          ROUNDS * plan.slips.reduce((acc, s) => acc + s.rows.length, 0),
        );
      }
    });
  }

  it('without a plan keeps the games-per-round behaviour', async () => {
    const out = await optimizeLottoRatiosAsync({
      allDraws: draws,
      testRoundCount: ROUNDS,
      gamesPerRound: 5,
      includeBonus: false,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
      selectedPredictorIds: ['meanReversion', 'gapHazard', 'emaMomentum'],
      skipTimeGuard: true,
    });
    if (out.status !== 'completed') throw new Error(out.status);
    for (const r of out.topResults) {
      expect(r.backtestResult.totalGames).toBe(ROUNDS * 5);
      expectSameAsBacktest(r.searchMetrics!, r.backtestResult);
    }
  });
});
