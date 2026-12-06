import { evaluateComposite } from '../algorithms/registry';
import { generateTickets } from '../algorithms/ticketGenerator';
import type {
  AlgorithmParams,
  BacktestResult,
  BacktestRoundDetail,
  CombinationFilterConfig,
  LottoDraw,
  PersonalCondenserInput,
  PredictorEnabledMap,
  PredictorWeights,
  PurchasePlan,
  SlipGroupKey,
} from '../types/lotto';
import { evaluateMatchRank } from '../utils/combinatorics';
import { getPersonalNumberFrequencies, normalizePersonalInput } from '../utils/personalInput';
import { analyzeConvergence } from './convergence';

const GROUP_ROW_KEYS: readonly SlipGroupKey[] = ['A', 'B', 'C', 'D', 'E'] as const;

function buildBacktestPlan(gamesPerRound: number): PurchasePlan {
  const remainingTarget = Math.max(1, Math.min(25, Math.floor(gamesPerRound)));
  const slips = [];
  let rem = remainingTarget;
  let idx = 1;
  while (rem > 0) {
    const count = Math.min(5, rem);
    slips.push({
      id: `bt-slip-${idx++}`,
      rows: GROUP_ROW_KEYS.slice(0, count),
      presetId: 'current',
    });
    rem -= count;
  }
  return { slips };
}

export interface BacktestOptions {
  allDraws: LottoDraw[];
  testRoundCount: number;
  gamesPerRound: number;
  includeBonus: boolean;
  weights: PredictorWeights;
  enabledMap: PredictorEnabledMap;
  params: AlgorithmParams;
  filter: CombinationFilterConfig;
  personalInput?: PersonalCondenserInput;
}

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

function createSeededRand(seedInit: number): () => number {
  let s = seedInit >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createRoundRandomPersonalInput(
  round: number,
  excluded: number[],
): PersonalCondenserInput {
  const excludedSet = new Set(excluded);
  const pool: number[] = [];
  for (let n = 1; n <= 45; n += 1) {
    if (!excludedSet.has(n)) pool.push(n);
  }
  const rand = createSeededRand(Math.imul(round, 2654435761) ^ 0x9e3779b9);
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const picked = pool.slice(0, Math.min(6, pool.length)).sort((a, b) => a - b);
  return {
    ...EMPTY_PERSONAL,
    enabled: true,
    groupA: picked,
    gamesA: [
      {
        id: `bt-rand-${round}`,
        numbers: picked,
        fillType: 'auto',
        autoNumbers: picked,
      },
    ],
    excluded: [...excluded],
  };
}

function rankQuality(res: ReturnType<typeof evaluateMatchRank>): number {
  if (res.rank === 1) return 100;
  if (res.rank === 2) return 90;
  if (res.rank === 3) return 80;
  if (res.rank === 4) return 70;
  if (res.rank === 5) return 60;
  return res.matchCount * 10 + (res.bonusMatch ? 1 : 0);
}

interface BacktestAccumState {
  rankCounts: {
    rank1: number;
    rank2: number;
    rank3: number;
    rank4: number;
    rank5: number;
    miss: number;
  };
  details: BacktestRoundDetail[];
  totalMatches: number;
  totalTop15Hits: number;
}

function initBacktestContext(opts: BacktestOptions) {
  const sorted = [...opts.allDraws].sort((a, b) => a.round - b.round);
  const minHistory = Math.min(60, Math.max(20, Math.floor(sorted.length * 0.25)));
  const maxTestable = Math.max(0, sorted.length - minHistory);
  const testedRounds = Math.min(opts.testRoundCount, maxTestable);
  const btPlan = buildBacktestPlan(opts.gamesPerRound);
  const state: BacktestAccumState = {
    rankCounts: {
      rank1: 0,
      rank2: 0,
      rank3: 0,
      rank4: 0,
      rank5: 0,
      miss: 0,
    },
    details: [],
    totalMatches: 0,
    totalTop15Hits: 0,
  };
  return { sorted, testedRounds, startIdx: sorted.length - testedRounds, btPlan, state };
}

function stepBacktestRound(
  sorted: LottoDraw[],
  idx: number,
  opts: BacktestOptions,
  btPlan: PurchasePlan,
  state: BacktestAccumState,
) {
  const target = sorted[idx];
  const history = sorted.slice(0, idx); // Strictly causal: zero future leakage
  const filteredHistory = history.slice(-52);

  const usePersonal = Boolean(
    opts.enabledMap.personalCondenser && (opts.weights.personalCondenser ?? 0) > 0,
  );
  const normalizedPersonal = normalizePersonalInput(opts.personalInput);
  const { uniqueA, uniqueB } = getPersonalNumberFrequencies(normalizedPersonal);
  const hasStep1Picks = uniqueA.length > 0 || uniqueB.length > 0;
  const roundPersonalInput = usePersonal
    ? hasStep1Picks
      ? { ...normalizedPersonal, enabled: true }
      : createRoundRandomPersonalInput(target.round, normalizedPersonal.excluded)
    : EMPTY_PERSONAL;

  const needsConvergence = Boolean(
    (opts.enabledMap.meanReversion && (opts.weights.meanReversion ?? 0) > 0) || usePersonal,
  );
  const convergence = needsConvergence
    ? analyzeConvergence(
        history,
        opts.includeBonus,
        opts.params.tolerancePct,
        opts.params.convergenceWindowOverride,
      )
    : analyzeConvergence([], opts.includeBonus, opts.params.tolerancePct, null);

  const evaluation = evaluateComposite(
    {
      allDraws: history,
      filteredDraws: filteredHistory,
      includeBonus: opts.includeBonus,
      convergence,
      personalInput: roundPersonalInput,
      personalLuck: null,
      params: opts.params,
    },
    opts.weights,
    opts.enabledMap,
    { skipDisabled: true },
  );

  const tickets = generateTickets(evaluation, roundPersonalInput, opts.filter, {
    samplingMode: 'top',
    drawsForSynergy: history,
    includeBonus: opts.includeBonus,
    purchasePlan: btPlan,
    slipEvaluations: btPlan.slips.map(() => ({
      evaluation,
      strategyLabel: '백테스트',
      usePersonalPicks: usePersonal,
    })),
  });

  const top15Numbers = evaluation.topNumbers.slice(0, 15).sort((a, b) => a - b);
  const top15Set = new Set(top15Numbers);
  const top15Hits = target.numbers.filter((n) => top15Set.has(n)).length;
  state.totalTop15Hits += top15Hits;

  let bestMatches = 0;
  let bestRankLabel = '0개 일치';
  let bestQuality = -1;
  let bestLineIndex = 0;

  tickets.forEach((t, lineIdx) => {
    const res = evaluateMatchRank(t.numbers, target.numbers, target.bonus);
    state.totalMatches += res.matchCount;
    if (res.rank === 1) state.rankCounts.rank1 += 1;
    else if (res.rank === 2) state.rankCounts.rank2 += 1;
    else if (res.rank === 3) state.rankCounts.rank3 += 1;
    else if (res.rank === 4) state.rankCounts.rank4 += 1;
    else if (res.rank === 5) state.rankCounts.rank5 += 1;
    else state.rankCounts.miss += 1;

    const quality = rankQuality(res);
    if (quality > bestQuality) {
      bestQuality = quality;
      bestMatches = res.matchCount;
      bestRankLabel = res.label;
      bestLineIndex = lineIdx;
    }
  });

  state.details.push({
    round: target.round,
    date: target.date,
    actualNumbers: target.numbers,
    actualBonus: target.bonus,
    bestMatches,
    bestRankLabel,
    bestLineIndex,
    top15PoolHits: top15Hits,
    top15Numbers,
    generatedLines: tickets.map((t) => t.numbers),
  });
}

function finalizeBacktestResult(
  opts: BacktestOptions,
  testedRounds: number,
  state: BacktestAccumState,
): BacktestResult {
  if (testedRounds === 0) {
    return {
      testedRounds: 0,
      gamesPerRound: opts.gamesPerRound,
      totalGames: 0,
      avgMatchesPerGame: 0,
      randomExpectedPerGame: 0.8,
      liftPct: 0,
      avgTop15PoolHits: 0,
      rankCounts: state.rankCounts,
      details: [],
    };
  }

  const totalGames = testedRounds * opts.gamesPerRound;
  const avgMatchesPerGame = totalGames > 0 ? state.totalMatches / totalGames : 0;
  const randomExpectedPerGame = 6 * (6 / 45); // 0.80
  const liftPct = ((avgMatchesPerGame - randomExpectedPerGame) / randomExpectedPerGame) * 100;

  return {
    testedRounds,
    gamesPerRound: opts.gamesPerRound,
    totalGames,
    avgMatchesPerGame: Number(avgMatchesPerGame.toFixed(3)),
    randomExpectedPerGame: Number(randomExpectedPerGame.toFixed(2)),
    liftPct: Number(liftPct.toFixed(1)),
    avgTop15PoolHits: Number((state.totalTop15Hits / testedRounds).toFixed(2)),
    rankCounts: state.rankCounts,
    details: [...state.details].reverse(), // most recent first
  };
}

/**
 * Strictly causal walk-forward backtest:
 * When predicting round R_t, only draws strictly prior to R_t (allDraws[0..t-1]) are visible.
 */
export function runWalkForwardBacktest(opts: BacktestOptions): BacktestResult {
  const { sorted, testedRounds, startIdx, btPlan, state } = initBacktestContext(opts);
  for (let idx = startIdx; idx < sorted.length; idx += 1) {
    stepBacktestRound(sorted, idx, opts, btPlan, state);
  }
  return finalizeBacktestResult(opts, testedRounds, state);
}

/**
 * Non-blocking chunked walk-forward backtest for UI responsiveness (prevents browser ANR).
 */
export async function runWalkForwardBacktestAsync(
  opts: BacktestOptions,
  onProgress?: (done: number, total: number) => void,
  shouldCancel?: () => boolean,
): Promise<BacktestResult | null> {
  const { sorted, testedRounds, startIdx, btPlan, state } = initBacktestContext(opts);
  if (testedRounds === 0) {
    onProgress?.(0, 0);
    return finalizeBacktestResult(opts, 0, state);
  }

  const CHUNK_SIZE = 4;
  for (let idx = startIdx; idx < sorted.length; idx += 1) {
    if (shouldCancel?.()) return null;
    stepBacktestRound(sorted, idx, opts, btPlan, state);
    const done = idx - startIdx + 1;
    if (done % CHUNK_SIZE === 0 || done === testedRounds) {
      onProgress?.(done, testedRounds);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  return shouldCancel?.() ? null : finalizeBacktestResult(opts, testedRounds, state);
}
