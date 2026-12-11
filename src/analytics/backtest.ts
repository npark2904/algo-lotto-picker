import { balancedFallback, computeAdaptiveWeights } from './adaptiveWeights';
import {
  evaluateComposite,
  PREDICTOR_PRESETS,
  stripPersonalCondenser,
} from '../algorithms/registry';
import { generateTickets, type SlipEvaluationInput } from '../algorithms/ticketGenerator';
import type {
  AlgorithmParams,
  BacktestResult,
  BacktestRoundDetail,
  CombinationFilterConfig,
  CompositeEvaluation,
  CustomPreset,
  LottoDraw,
  ManualPickRecord,
  PeriodPreset,
  PersonalCondenserInput,
  PredictorEnabledMap,
  PredictorWeights,
  PurchasePlan,
  SlipGroupKey,
  SlipPlan,
} from '../types/lotto';
import { evaluateMatchRank } from '../utils/combinatorics';
import { getPersonalNumberFrequencies, normalizePersonalInput } from '../utils/personalInput';
import { getSlipGroupStats, normalizePurchasePlan } from '../utils/purchasePlan';
import { analyzeConvergence } from './convergence';
import { filterDrawsByPeriod } from './frequency';
import { analyzePersonalLuck } from './personalLuck';
import {
  estimateRoundHitProbability,
  poissonBinomialPercentile,
  SINGLE_GAME_WIN_PROB,
} from './roundHitProbability';

const GROUP_ROW_KEYS: readonly SlipGroupKey[] = ['A', 'B', 'C', 'D', 'E'] as const;

function buildBacktestPlan(gamesPerRound: number): PurchasePlan {
  const remainingTarget = Math.max(1, Math.min(100, Math.floor(gamesPerRound)));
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
  periodPreset?: Exclude<PeriodPreset, 'custom'>;
  weights: PredictorWeights;
  enabledMap: PredictorEnabledMap;
  params: AlgorithmParams;
  filter: CombinationFilterConfig;
  personalInput?: PersonalCondenserInput;
  manualPickHistory?: ManualPickRecord[];
  purchasePlan?: PurchasePlan;
  customPresets?: CustomPreset[];
  /**
   * When on, estimates each round's hit probability under random draws (2,000 samples) and fills
   * `nullHitProb` / `nullStats`. Off by default; keep it off inside optimizer loops.
   */
  computeNullStats?: boolean;
  /**
   * "매주 자동 적응": slips that follow the root strategy use weights recomputed every round from
   * that round's history (computeAdaptiveWeights), instead of `weights` / `enabledMap`.
   */
  adaptive?: boolean;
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

/**
 * Marking used for the personalCondenser in a backtest round. Same rule as live generation
 * (App: stripPersonalCondenser when there is no Step 1 marking): the current marking, or null when
 * there is none, in which case the algorithm is left out. Manual pick history only feeds the luck
 * statistics (records strictly before the round); a record for the tested round itself is never used,
 * because it may have been entered after that draw.
 */
export function resolveRoundMarking(
  normalizedPersonal: PersonalCondenserInput,
): PersonalCondenserInput | null {
  const { uniqueA, uniqueB } = getPersonalNumberFrequencies(normalizedPersonal);
  return uniqueA.length > 0 || uniqueB.length > 0 ? { ...normalizedPersonal, enabled: true } : null;
}

/** Personal input when the personalCondenser is left out: no marking, but keep Step 1 excluded numbers. */
export function personalInputWithoutMarking(
  normalizedPersonal: PersonalCondenserInput,
): PersonalCondenserInput {
  return { ...EMPTY_PERSONAL, excluded: [...normalizedPersonal.excluded] };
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
  totalCost: number;
  totalPrize: number;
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
  hitRounds: number;
  nullHitProbs: number[];
}

function initBacktestContext(opts: BacktestOptions) {
  const sorted = [...opts.allDraws].sort((a, b) => a.round - b.round);
  const minHistory = Math.min(60, Math.max(20, Math.floor(sorted.length * 0.25)));
  const maxTestable = Math.max(0, sorted.length - minHistory);
  const testedRounds = Math.min(opts.testRoundCount, maxTestable);
  const btPlan = opts.purchasePlan
    ? normalizePurchasePlan(opts.purchasePlan)
    : buildBacktestPlan(opts.gamesPerRound);
  const effectiveGamesPerRound = btPlan.slips.reduce((acc, s) => acc + s.rows.length, 0);
  const state: BacktestAccumState = {
    totalCost: 0,
    totalPrize: 0,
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
    hitRounds: 0,
    nullHitProbs: [],
  };
  return {
    sorted,
    testedRounds,
    startIdx: sorted.length - testedRounds,
    btPlan,
    effectiveGamesPerRound,
    state,
  };
}

function resolveSlipStrategyForBacktest(
  slip: SlipPlan,
  opts: BacktestOptions,
): {
  label: string;
  weights: PredictorWeights;
  enabled: PredictorEnabledMap;
  params: AlgorithmParams;
  filterConfig: CombinationFilterConfig;
  /** True when the slip follows the root strategy ('current' or an unknown preset id). */
  usesRoot: boolean;
} {
  const customPresets = opts.customPresets ?? [];
  const slipParams = slip.customParams ?? opts.params;
  const slipFilter = slip.customFilterConfig ?? opts.filter;

  if (slip.presetId === 'slip-custom' && slip.customWeights && slip.customEnabled) {
    return {
      label: '커스텀 전략',
      weights: slip.customWeights,
      enabled: slip.customEnabled,
      params: slipParams,
      filterConfig: slipFilter,
      usesRoot: false,
    };
  }

  const pid = slip.presetId || 'current';
  if (pid !== 'current') {
    const found =
      PREDICTOR_PRESETS.find((p) => p.id === pid) || customPresets.find((p) => p.id === pid);
    if (found) {
      return {
        label: found.label,
        weights: found.weights,
        enabled: found.enabled,
        params: slipParams,
        filterConfig: slipFilter,
        usesRoot: false,
      };
    }
  }

  return {
    label: '백테스트',
    weights: opts.weights,
    enabled: opts.enabledMap,
    params: slipParams,
    filterConfig: slipFilter,
    usesRoot: true,
  };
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
  const filteredHistory = filterDrawsByPeriod(history, {
    preset: opts.periodPreset ?? '1y',
  });

  let slipConfigs = btPlan.slips.map((slip) => resolveSlipStrategyForBacktest(slip, opts));
  if (opts.adaptive && slipConfigs.some((cfg) => cfg.usesRoot)) {
    // recomputed from this round's history only (draws before the target)
    const adaptive = computeAdaptiveWeights({
      allDraws: history,
      periodPreset: opts.periodPreset ?? '1y',
      params: opts.params,
      includeBonus: opts.includeBonus,
      fallback: balancedFallback(),
    });
    slipConfigs = slipConfigs.map((cfg) =>
      cfg.usesRoot ? { ...cfg, weights: adaptive.weights, enabled: adaptive.enabled } : cfg,
    );
  }
  let anyPersonalUsed = slipConfigs.some(
    (cfg) => Boolean(cfg.enabled.personalCondenser && (cfg.weights.personalCondenser ?? 0) > 0),
  );

  const normalizedPersonal = normalizePersonalInput(opts.personalInput);
  const roundMarking = anyPersonalUsed
    ? resolveRoundMarking(normalizedPersonal)
    : null;
  // Step 1 excluded numbers always apply, as in live generation
  let roundPersonalInput: PersonalCondenserInput = personalInputWithoutMarking(normalizedPersonal);
  if (anyPersonalUsed && roundMarking) {
    roundPersonalInput = roundMarking;
  } else if (anyPersonalUsed) {
    // same rule as live generation: without a marking the personalCondenser is left out
    slipConfigs = slipConfigs.map((cfg) => {
      const cleaned = stripPersonalCondenser(cfg.weights, cfg.enabled);
      return { ...cfg, weights: cleaned.weights, enabled: cleaned.enabledMap };
    });
    anyPersonalUsed = false;
  }

  const pastManualPicks = anyPersonalUsed
    ? (opts.manualPickHistory ?? []).filter((rec) => rec.targetRound < target.round)
    : [];
  const roundPersonalLuck =
    pastManualPicks.length > 0 ? analyzePersonalLuck(pastManualPicks, history) : null;

  const convergenceCache = new Map<string, ReturnType<typeof analyzeConvergence>>();
  const evalCache = new Map<string, CompositeEvaluation>();

  const getConvergence = (tol: number, winOverride: number | null | undefined, needed: boolean) => {
    if (!needed) {
      return analyzeConvergence([], opts.includeBonus, tol, null);
    }
    const cKey = `${tol}:${winOverride ?? 'auto'}`;
    let cached = convergenceCache.get(cKey);
    if (!cached) {
      cached = analyzeConvergence(history, opts.includeBonus, tol, winOverride);
      convergenceCache.set(cKey, cached);
    }
    return cached;
  };

  const slipEvaluations: SlipEvaluationInput[] = slipConfigs.map((cfg) => {
    const usePersonal = Boolean(
      cfg.enabled.personalCondenser && (cfg.weights.personalCondenser ?? 0) > 0,
    );
    const needsConv = Boolean(
      (cfg.enabled.meanReversion && (cfg.weights.meanReversion ?? 0) > 0) || usePersonal,
    );
    const evalKey = JSON.stringify({
      w: cfg.weights,
      e: cfg.enabled,
      p: cfg.params,
    });
    let evaluation = evalCache.get(evalKey);
    if (!evaluation) {
      const conv = getConvergence(
        cfg.params.tolerancePct,
        cfg.params.convergenceWindowOverride,
        needsConv,
      );
      evaluation = evaluateComposite(
        {
          allDraws: history,
          filteredDraws: filteredHistory,
          includeBonus: opts.includeBonus,
          convergence: conv,
          personalInput: usePersonal ? roundPersonalInput : EMPTY_PERSONAL,
          personalLuck: usePersonal ? roundPersonalLuck : null,
          params: cfg.params,
        },
        cfg.weights,
        cfg.enabled,
        { skipDisabled: true },
      );
      evalCache.set(evalKey, evaluation);
    }
    return {
      evaluation,
      strategyLabel: cfg.label,
      usePersonalPicks: usePersonal,
      filterConfig: cfg.filterConfig,
    };
  });

  const baseEval = slipEvaluations[0].evaluation;
  const tickets = generateTickets(baseEval, roundPersonalInput, opts.filter, {
    samplingMode: 'top',
    drawsForSynergy: history,
    includeBonus: opts.includeBonus,
    purchasePlan: btPlan,
    slipEvaluations,
    arrangementSeed: target.round,
  });

  // first slip's top 15 is shown; the hit count is each slip's own top 15, weighted by its distinct games
  const top15Numbers = baseEval.topNumbers.slice(0, 15).sort((a, b) => a - b);
  let weightedHits = 0;
  let weightSum = 0;
  btPlan.slips.forEach((slip, sIdx) => {
    const ev = slipEvaluations[sIdx]?.evaluation ?? baseEval;
    const slipTop = new Set(ev.topNumbers.slice(0, 15));
    const hits = target.numbers.filter((n) => slipTop.has(n)).length;
    const w = getSlipGroupStats(slip.rows).length;
    weightedHits += hits * w;
    weightSum += w;
  });
  const top15Hits =
    weightSum > 0 ? Number((weightedHits / weightSum).toFixed(4)) : 0;
  const top15MultiStrategy = new Set(slipEvaluations.map((e) => e.evaluation)).size > 1;
  state.totalTop15Hits += top15Hits;

  let bestMatches = 0;
  let bestRankLabel = '0개 일치';
  let bestQuality = -1;
  let bestLineIndex = 0;
  const roundCost = tickets.length * 1000;
  let roundPrize = 0;
  let winCount = 0;

  tickets.forEach((t, lineIdx) => {
    const res = evaluateMatchRank(t.numbers, target.numbers, target.bonus);
    state.totalMatches += res.matchCount;
    if (res.rank !== 0) winCount += 1;
    if (res.rank === 1) {
      state.rankCounts.rank1 += 1;
      roundPrize += target.firstPrizeAmount || 0;
    } else if (res.rank === 2) {
      state.rankCounts.rank2 += 1;
      roundPrize += target.secondPrizeAmount ?? 0;
    } else if (res.rank === 3) {
      state.rankCounts.rank3 += 1;
      roundPrize += target.thirdPrizeAmount ?? 0;
    } else if (res.rank === 4) {
      state.rankCounts.rank4 += 1;
      roundPrize += target.fourthPrizeAmount ?? 50000;
    } else if (res.rank === 5) {
      state.rankCounts.rank5 += 1;
      roundPrize += target.fifthPrizeAmount ?? 5000;
    } else {
      state.rankCounts.miss += 1;
    }

    const quality = rankQuality(res);
    if (quality > bestQuality) {
      bestQuality = quality;
      bestMatches = res.matchCount;
      bestRankLabel = res.label;
      bestLineIndex = lineIdx;
    }
  });

  state.totalCost += roundCost;
  state.totalPrize += roundPrize;
  if (winCount > 0) state.hitRounds += 1;

  let nullHitProb: number | undefined;
  if (opts.computeNullStats) {
    const distinct = new Map<string, number[]>();
    for (const t of tickets) distinct.set(t.numbers.join(','), t.numbers);
    nullHitProb = estimateRoundHitProbability(Array.from(distinct.values()), 2000, target.round);
    state.nullHitProbs.push(nullHitProb);
  }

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
    ...(top15MultiStrategy ? { top15FirstSlipOnly: true } : {}),
    generatedLines: tickets.map((t) => t.numbers),
    roundCost,
    roundPrize,
    winCount,
    ...(nullHitProb !== undefined ? { nullHitProb } : {}),
  });
}

function finalizeBacktestResult(
  testedRounds: number,
  effectiveGamesPerRound: number,
  state: BacktestAccumState,
): BacktestResult {
  if (testedRounds === 0) {
    return {
      testedRounds: 0,
      gamesPerRound: effectiveGamesPerRound,
      totalGames: 0,
      totalCost: 0,
      totalPrize: 0,
      roiPct: 0,
      avgMatchesPerGame: 0,
      randomExpectedPerGame: 0.8,
      liftPct: 0,
      avgTop15PoolHits: 0,
      hitRounds: 0,
      expectedWinsRandom: 0,
      rankCounts: state.rankCounts,
      details: [],
    };
  }

  const totalGames = testedRounds * effectiveGamesPerRound;
  const avgMatchesPerGame = totalGames > 0 ? state.totalMatches / totalGames : 0;
  const randomExpectedPerGame = 6 * (6 / 45); // 0.80
  const liftPct = ((avgMatchesPerGame - randomExpectedPerGame) / randomExpectedPerGame) * 100;
  const roiPct = state.totalCost > 0 ? Number(((state.totalPrize / state.totalCost) * 100).toFixed(1)) : 0;
  const nullStats =
    state.nullHitProbs.length > 0
      ? (() => {
          const { expected, percentile } = poissonBinomialPercentile(
            state.nullHitProbs,
            state.hitRounds,
          );
          return { expectedHitRounds: expected, percentile };
        })()
      : undefined;

  return {
    testedRounds,
    gamesPerRound: effectiveGamesPerRound,
    totalGames,
    totalCost: state.totalCost,
    totalPrize: state.totalPrize,
    roiPct,
    avgMatchesPerGame: Number(avgMatchesPerGame.toFixed(3)),
    randomExpectedPerGame: Number(randomExpectedPerGame.toFixed(2)),
    liftPct: Number(liftPct.toFixed(1)),
    avgTop15PoolHits: Number((state.totalTop15Hits / testedRounds).toFixed(2)),
    hitRounds: state.hitRounds,
    expectedWinsRandom: totalGames * SINGLE_GAME_WIN_PROB,
    ...(nullStats ? { nullStats } : {}),
    rankCounts: state.rankCounts,
    details: [...state.details].reverse(), // most recent first
  };
}

/**
 * Strictly causal walk-forward backtest:
 * When predicting round R_t, only draws strictly prior to R_t (allDraws[0..t-1]) are visible.
 */
export function runWalkForwardBacktest(opts: BacktestOptions): BacktestResult {
  const { sorted, testedRounds, startIdx, btPlan, effectiveGamesPerRound, state } =
    initBacktestContext(opts);
  for (let idx = startIdx; idx < sorted.length; idx += 1) {
    stepBacktestRound(sorted, idx, opts, btPlan, state);
  }
  return finalizeBacktestResult(testedRounds, effectiveGamesPerRound, state);
}

/**
 * Non-blocking chunked walk-forward backtest for UI responsiveness (prevents browser ANR).
 */
export async function runWalkForwardBacktestAsync(
  opts: BacktestOptions,
  onProgress?: (done: number, total: number) => void,
  shouldCancel?: () => boolean,
): Promise<BacktestResult | null> {
  const { sorted, testedRounds, startIdx, btPlan, effectiveGamesPerRound, state } =
    initBacktestContext(opts);
  if (testedRounds === 0) {
    onProgress?.(0, 0);
    return finalizeBacktestResult(0, effectiveGamesPerRound, state);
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

  return shouldCancel?.()
    ? null
    : finalizeBacktestResult(testedRounds, effectiveGamesPerRound, state);
}
