import {
  evaluateCompositeFromResults,
  PREDICTOR_LIST,
} from '../algorithms/registry';
import {
  findTopCombinationsDeterministic,
  PlanArranger,
  spreadRequestKey,
  type PersonalQuota,
  type PlanSlipRequest,
} from '../algorithms/ticketGenerator';
import type {
  AlgorithmParams,
  BacktestResult,
  CombinationFilterConfig,
  LottoDraw,
  ManualPickRecord,
  PeriodPreset,
  PersonalCondenserInput,
  PredictorEnabledMap,
  PredictorId,
  PredictorResult,
  PredictorWeights,
  PurchasePlan,
} from '../types/lotto';
import { evaluateMatchRank } from '../utils/combinatorics';
import { getPersonalNumberFrequencies, normalizePersonalInput } from '../utils/personalInput';
import { runWalkForwardBacktestAsync } from './backtest';
import { analyzeConvergence } from './convergence';
import { filterDrawsByPeriod } from './frequency';
import { analyzePersonalLuck } from './personalLuck';
import { PauseAwareEtaTracker } from '../utils/optimizerTiming';
import { getSlipGroupStats, normalizePurchasePlan, resetSlipStrategies } from '../utils/purchasePlan';
import {
  addTally,
  emptyTally,
  SpreadRoundEvaluator,
  tallyPicks,
  type RoundSlipChoice,
  type RoundTally,
} from './planRoundEvaluator';

export type RatioOptimizerPhase = 'benchmark' | 'precompute' | 'search' | 'validate';

export interface RatioOptimizerProgress {
  phase: RatioOptimizerPhase;
  percent: number;
  done: number;
  total: number;
  detail: string;
  elapsedMs?: number;
  estimatedRemainingMs?: number;
  evaluatedCount?: number;
}

export interface LottoRatioRawMetrics {
  vec: number[];
  /** Rounds in which at least one game won 5th prize or better (the first sort key; missing = 0). */
  hitRounds?: number;
  rank1: number;
  rank2: number;
  rank3: number;
  rank4: number;
  rank5: number;
  miss: number;
  totalMatches: number;
  totalGames: number;
}

export interface LottoRatioScoredCandidate extends LottoRatioRawMetrics {
  baseHits: number;
  tier: 1 | 2;
  score: number;
  avgMatches: number;
  tenPctCount: number;
  sumSquares: number;
}

export interface LottoOptimizedRatioResult {
  rank: number;
  weights: PredictorWeights;
  enabledMap: PredictorEnabledMap;
  summaryParts: { id: PredictorId; label: string; weight: number }[];
  backtestResult: BacktestResult;
  baseHits: number;
  avgBaseHits: number;
  tier: 1 | 2;
  score: number;
  /** What the search itself measured for this ratio (equals backtestResult when the engine paths agree). */
  searchMetrics?: LottoRatioRawMetrics;
}

export interface LottoRatioOptimizerOptions {
  allDraws: LottoDraw[];
  testRoundCount: number;
  gamesPerRound: number;
  includeBonus: boolean;
  periodPreset?: Exclude<PeriodPreset, 'custom'>;
  params: AlgorithmParams;
  filter: CombinationFilterConfig;
  personalInput?: PersonalCondenserInput;
  manualPickHistory?: ManualPickRecord[];
  selectedPredictorIds: PredictorId[];
  /**
   * Lotto: search with this plan's structure (slips, groups, fixed/excluded numbers, arrangement)
   * instead of `gamesPerRound`, assuming every slip uses the candidate ratio (slip strategies,
   * parameters and filters are reset to the current strategy). Missing → `gamesPerRound` (legacy).
   */
  purchasePlan?: PurchasePlan;
  maxDurationMs?: number;
  skipTimeGuard?: boolean;
  /**
   * Phase 7 G7 (lotto screen): candidates within `simplicityBandWidth` hit rounds of the leader
   * are ordered by fewer active algorithms first, for the top-10 re-check and the final results.
   * Off: the ranking of `rankLottoRatioCandidates` only (previous behaviour).
   */
  preferSimpleRatios?: boolean;
}

/** One selected algorithm at 100%: its training-range result (Phase 7 G7 baseline). */
export interface LottoRatioSingleBaseline {
  id: PredictorId;
  label: string;
  weights: PredictorWeights;
  enabledMap: PredictorEnabledMap;
  hitRounds: number;
  testedRounds: number;
}

export type LottoRatioOptimizerOutput =
  | {
      status: 'completed';
      mode: 'exhaustive' | 'zoom_grid';
      evaluatedCount: number;
      totalTheoreticalCombos: number;
      personalLockedOff: boolean;
      avgBaseHits: number;
      elapsedMs: number;
      abortedEarly?: boolean;
      topResults: LottoOptimizedRatioResult[];
      /** Each selected algorithm at 100% on the training range (missing ones were not evaluated). */
      singleBaselines?: LottoRatioSingleBaseline[];
    }
  | {
      status: 'timeout_predicted';
      estimatedSeconds: number;
      totalTheoreticalCombos: number;
      message: string;
    }
  | {
      status: 'aborted';
    };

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

const EXHAUSTIVE_LIMIT = 20_000;
/** Never mutated (the arrangement code only reads takenKeys). */
const NO_TAKEN_KEYS = new Set<string>();
const YIELD_SLICE_MS = 10;

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, 0);
  });
}

export function countFivePctSimplexCombos(k: number): number {
  if (k <= 1) return 1;
  // C(20 + k - 1, k - 1)
  const n = 20 + k - 1;
  const r = Math.min(k - 1, 20);
  let res = 1;
  for (let i = 1; i <= r; i += 1) {
    res = Math.round((res * (n - r + i)) / i);
  }
  return res;
}

export function generateFivePctVectors(k: number): number[][] {
  if (k <= 0) return [];
  if (k === 1) return [[100]];
  const out: number[][] = [];
  const cur = new Array<number>(k).fill(0);
  const dfs = (idx: number, remUnits: number) => {
    if (idx === k - 1) {
      cur[idx] = remUnits * 5;
      out.push([...cur]);
      return;
    }
    for (let u = 0; u <= remUnits; u += 1) {
      cur[idx] = u * 5;
      dfs(idx + 1, remUnits - u);
    }
  };
  dfs(0, 20);
  return out;
}

export function generateCoarseTenPctVectors(k: number, maxActive = 4): number[][] {
  if (k <= 0) return [];
  if (k === 1) return [[100]];
  const out: number[][] = [];
  const cur = new Array<number>(k).fill(0);
  const dfs = (idx: number, remUnits: number, activeCnt: number) => {
    if (idx === k - 1) {
      if (remUnits > 0 && activeCnt + 1 > maxActive) return;
      cur[idx] = remUnits * 10;
      out.push([...cur]);
      return;
    }
    // 0%
    cur[idx] = 0;
    dfs(idx + 1, remUnits, activeCnt);
    // >0%
    if (activeCnt < maxActive) {
      for (let u = 1; u <= remUnits; u += 1) {
        cur[idx] = u * 10;
        dfs(idx + 1, remUnits - u, activeCnt + 1);
      }
    }
  };
  dfs(0, 10, 0);
  return out;
}

export function generateZoomFivePctNeighbors(center: number[], l1Radius = 20): number[][] {
  const k = center.length;
  const out: number[][] = [];
  const cur = new Array<number>(k).fill(0);
  const maxStepUnits = Math.floor(l1Radius / 5);

  const dfs = (idx: number, remUnits: number, usedL1Units: number) => {
    if (idx === k - 1) {
      const val = remUnits * 5;
      const diffUnits = Math.abs(val - center[idx]) / 5;
      if (usedL1Units + diffUnits <= maxStepUnits) {
        cur[idx] = val;
        out.push([...cur]);
      }
      return;
    }
    const cUnits = Math.round(center[idx] / 5);
    const minU = Math.max(0, cUnits - maxStepUnits);
    const maxU = Math.min(remUnits, cUnits + maxStepUnits);
    for (let u = minU; u <= maxU; u += 1) {
      const diffU = Math.abs(u - cUnits);
      if (usedL1Units + diffU > maxStepUnits) continue;
      cur[idx] = u * 5;
      dfs(idx + 1, remUnits - u, usedL1Units + diffU);
    }
  };
  dfs(0, 20, 0);
  return out;
}

function l1Distance(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) {
    s += Math.abs(a[i] - b[i]);
  }
  return s;
}

/**
 * 정렬: 당첨 회차 수(hitRounds) 내림차순이 먼저이고, 같으면 아래 기준을 따른다.
 * 2계층(Tier) 자격 게이트 + 평탄 구간 동점 타이브레이커:
 * - 기본 체력(4등 + 5등)이 탐색 평균(avgBaseHits) 이상인 비율 조합(Tier 1)을 우선한다.
 * - 동일 점수(평탄 구간)일 때는 10% 배수가 많고 극단적 쏠림이 적은(분산이 고른) 비율을 우선한다.
 */
export function rankLottoRatioCandidates(
  candidates: LottoRatioRawMetrics[],
  explicitAvgBaseHits?: number,
): { ranked: LottoRatioScoredCandidate[]; avgBaseHits: number } {
  if (candidates.length === 0) {
    return { ranked: [], avgBaseHits: 0 };
  }
  const avgBaseHits =
    explicitAvgBaseHits !== undefined
      ? explicitAvgBaseHits
      : candidates.reduce((acc, c) => acc + c.rank4 + c.rank5, 0) / candidates.length;

  const hasTier1 = candidates.some((c) => c.rank4 + c.rank5 >= avgBaseHits);

  const scored: LottoRatioScoredCandidate[] = candidates.map((c) => {
    const baseHits = c.rank4 + c.rank5;
    const avgMatches = c.totalGames > 0 ? c.totalMatches / c.totalGames : 0;
    const tier: 1 | 2 = !hasTier1 || baseHits >= avgBaseHits ? 1 : 2;
    const score =
      c.rank1 * 120 +
      c.rank2 * 60 +
      c.rank3 * 25 +
      c.rank4 * 6 +
      c.rank5 * 1.5 +
      avgMatches * 10;
    let tenPctCount = 0;
    let sumSquares = 0;
    for (const w of c.vec) {
      if (w % 10 === 0) tenPctCount += 1;
      sumSquares += w * w;
    }
    return {
      ...c,
      baseHits,
      tier,
      score,
      avgMatches,
      tenPctCount,
      sumSquares,
    };
  });

  scored.sort((a, b) => {
    const hitDiff = (b.hitRounds ?? 0) - (a.hitRounds ?? 0);
    if (hitDiff !== 0) return hitDiff;
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (Math.abs(b.score - a.score) > 1e-9) return b.score - a.score;
    if (b.baseHits !== a.baseHits) return b.baseHits - a.baseHits;
    if (b.tenPctCount !== a.tenPctCount) return b.tenPctCount - a.tenPctCount;
    return a.sumSquares - b.sumSquares;
  });

  return { ranked: scored, avgBaseHits };
}

/**
 * Hit-round margin within which a simpler ratio is preferred: half a binomial standard deviation
 * of the leader's hit rounds, at least 1 (Phase 7 G7). 50 rounds: p≈0.55 → 2, p≈0.2 → 1.
 */
export function simplicityBandWidth(testedRounds: number, leaderHitRounds: number): number {
  if (testedRounds <= 0) return 1;
  const p = Math.min(1, Math.max(0, leaderHitRounds / testedRounds));
  return Math.max(1, Math.round(0.5 * Math.sqrt(testedRounds * p * (1 - p))));
}

/**
 * Reorders a ranked list (Phase 7 G7): candidates whose hit rounds are within
 * `simplicityBandWidth` of the leader come first, fewer active algorithms first, then more hit
 * rounds, then their previous order. The rest keep their order behind them.
 */
export function applySimplicityBand<T extends { vec: number[]; hitRounds?: number }>(
  ranked: T[],
  testedRounds: number,
): T[] {
  if (ranked.length === 0) return ranked;
  const leader = Math.max(...ranked.map((c) => c.hitRounds ?? 0));
  const d = simplicityBandWidth(testedRounds, leader);
  const activeOf = (c: T) => c.vec.filter((w) => w > 0).length;
  const indexed = ranked.map((c, i) => ({ c, i }));
  const band = indexed.filter(({ c }) => (c.hitRounds ?? 0) >= leader - d);
  const rest = indexed.filter(({ c }) => (c.hitRounds ?? 0) < leader - d);
  band.sort(
    (a, b) =>
      activeOf(a.c) - activeOf(b.c) || (b.c.hitRounds ?? 0) - (a.c.hitRounds ?? 0) || a.i - b.i,
  );
  return [...band, ...rest].map(({ c }) => c);
}

function buildWeightsAndEnabled(
  activeIds: PredictorId[],
  vec: number[],
): { weights: PredictorWeights; enabledMap: PredictorEnabledMap } {
  const weights = {} as PredictorWeights;
  const enabledMap = {} as PredictorEnabledMap;
  for (const pred of PREDICTOR_LIST) {
    weights[pred.id] = 0;
    enabledMap[pred.id] = false;
  }
  activeIds.forEach((id, idx) => {
    const w = vec[idx] ?? 0;
    weights[id] = w;
    enabledMap[id] = w > 0;
  });
  return { weights, enabledMap };
}

interface PrecomputedLottoRatioRound {
  target: LottoDraw;
  effectivePool: number[];
  personalQuota: PersonalQuota | null;
  rawScoresByPred: Float64Array[]; // [predIdx][1..45]
  predResults: Partial<Record<PredictorId, PredictorResult>>;
  /** Plan with spread arrangement only. */
  spreadEvaluator?: SpreadRoundEvaluator;
}

interface RatioPlanSlip {
  count: number;
  groupCounts: number[];
  fixed: number[];
  allowSame: boolean;
  poolIdx: number;
}

export async function optimizeLottoRatiosAsync(
  opts: LottoRatioOptimizerOptions,
  onProgress?: (p: RatioOptimizerProgress) => void,
  shouldAbort?: () => boolean,
): Promise<LottoRatioOptimizerOutput> {
  const eta = new PauseAwareEtaTracker();
  const explicitMaxDurationMs =
    opts.maxDurationMs !== undefined && Number.isFinite(opts.maxDurationMs)
      ? opts.maxDurationMs
      : undefined;

  const sorted = [...opts.allDraws].sort((a, b) => a.round - b.round);
  const minHistory = Math.min(60, Math.max(20, Math.floor(sorted.length * 0.25)));
  const maxTestable = Math.max(0, sorted.length - minHistory);
  const testedRounds = Math.min(opts.testRoundCount, maxTestable);
  const startIdx = sorted.length - testedRounds;

  const normalizedPersonal = normalizePersonalInput(opts.personalInput);
  const { uniqueA, uniqueB } = getPersonalNumberFrequencies(normalizedPersonal);
  const cleanA = uniqueA;
  const setA = new Set(cleanA);
  const cleanB = uniqueB.filter((n) => !setA.has(n));
  const setB = new Set(cleanB);
  const hasStep1Picks = cleanA.length > 0 || cleanB.length > 0;

  // 1단계 마킹이 비어 있으면 personalCondenser는 0%(OFF) 강제 고정
  const selectedSet = new Set(opts.selectedPredictorIds);
  let activeIds: PredictorId[] = PREDICTOR_LIST.map((p) => p.id).filter(
    (id) => selectedSet.has(id) && (id !== 'personalCondenser' || hasStep1Picks),
  );
  let personalLockedOff = false;
  if (!hasStep1Picks && selectedSet.has('personalCondenser')) {
    personalLockedOff = true;
  }
  if (activeIds.length === 0) {
    activeIds = PREDICTOR_LIST.map((p) => p.id).filter((id) => id !== 'personalCondenser');
  }

  const K = activeIds.length;
  const personalIdx = activeIds.indexOf('personalCondenser');
  // Plan mode: the plan's structure with every slip on the candidate ratio (as applying it does)
  const plan = opts.purchasePlan ? resetSlipStrategies(normalizePurchasePlan(opts.purchasePlan)) : null;
  const planArrangement = plan?.arrangement;
  const planIsSpread = planArrangement?.mode === 'spread';
  const planPools: number[][] = [];
  const planSlips: RatioPlanSlip[] = [];
  if (plan) {
    const poolIdxByKey = new Map<string, number>();
    for (const slip of plan.slips) {
      const fixed = (slip.fixedNumbers ?? []).filter((n) => n >= 1 && n <= 45).slice(0, 6);
      const fixedSet = new Set(fixed);
      const excludedSet = new Set(
        [...normalizedPersonal.excluded, ...(slip.excludedNumbers ?? [])].filter((n) => !fixedSet.has(n)),
      );
      const basePool = Array.from({ length: 45 }, (_, i) => i + 1).filter((n) => !excludedSet.has(n));
      const pool = basePool.length >= 6 ? basePool : Array.from({ length: 45 }, (_, i) => i + 1);
      const key = pool.join(',');
      let poolIdx = poolIdxByKey.get(key);
      if (poolIdx === undefined) {
        poolIdx = planPools.length;
        poolIdxByKey.set(key, poolIdx);
        planPools.push(pool);
      }
      const groupCounts = [...getSlipGroupStats(slip.rows)]
        .sort((a, b) => b.count - a.count || a.firstIdx - b.firstIdx)
        .map((g) => g.count);
      planSlips.push({
        count: groupCounts.length,
        groupCounts,
        fixed,
        allowSame: Boolean(slip.allowSameNumbersWithOtherSets),
        poolIdx,
      });
    }
  }
  const gamesPerRound = plan
    ? plan.slips.reduce((acc, slip) => acc + slip.rows.length, 0)
    : Math.max(1, Math.min(50, Math.floor(opts.gamesPerRound)));
  const totalGames = testedRounds * gamesPerRound;

  if (testedRounds <= 0 || K <= 0) {
    return { status: 'aborted' };
  }

  const totalTheoreticalCombos = countFivePctSimplexCombos(K);
  const mode: 'exhaustive' | 'zoom_grid' =
    totalTheoreticalCombos <= EXHAUSTIVE_LIMIT ? 'exhaustive' : 'zoom_grid';

  const precomputedRounds = new Array<PrecomputedLottoRatioRound>(testedRounds);
  const baseExcludedSet = new Set(normalizedPersonal.excluded);
  const basePool = Array.from({ length: 45 }, (_, i) => i + 1).filter(
    (n) => !baseExcludedSet.has(n),
  );
  const effectivePool =
    basePool.length >= 6 ? basePool : Array.from({ length: 45 }, (_, i) => i + 1);

  let roundQuota: PersonalQuota | null = null;
  if (hasStep1Picks) {
    const minA = cleanA.length > 0 ? Math.min(normalizedPersonal.pickMinA, cleanA.length) : 0;
    const maxA = cleanA.length > 0 ? Math.min(normalizedPersonal.pickMaxA, cleanA.length) : 0;
    const rawMinB = cleanB.length > 0 ? Math.min(normalizedPersonal.pickMinB, cleanB.length) : 0;
    const minB = Math.min(rawMinB, Math.max(0, 6 - minA));
    const maxB =
      cleanB.length > 0 ? Math.max(minB, Math.min(normalizedPersonal.pickMaxB, cleanB.length)) : 0;
    roundQuota = { setA, setB, minA, maxA: Math.max(minA, maxA), minB, maxB };
  }

  const precomputeRound = (rIdx: number) => {
    const absIdx = startIdx + rIdx;
    const target = sorted[absIdx];
    const history = sorted.slice(0, absIdx);
    const filteredHistory = filterDrawsByPeriod(history, {
      preset: opts.periodPreset ?? '1y',
    });

    const roundPersonal: PersonalCondenserInput = hasStep1Picks
      ? { ...normalizedPersonal, enabled: true }
      : EMPTY_PERSONAL;
    const pastManualPicks = hasStep1Picks
      ? (opts.manualPickHistory ?? []).filter((rec) => rec.targetRound < target.round)
      : [];
    const roundPersonalLuck =
      pastManualPicks.length > 0 ? analyzePersonalLuck(pastManualPicks, history) : null;

    const needsConv = activeIds.includes('meanReversion') || activeIds.includes('personalCondenser');
    const conv = needsConv
      ? analyzeConvergence(
          history,
          opts.includeBonus,
          opts.params.tolerancePct,
          opts.params.convergenceWindowOverride,
        )
      : analyzeConvergence([], opts.includeBonus, opts.params.tolerancePct, null);

    const ctx = {
      allDraws: history,
      filteredDraws: filteredHistory,
      includeBonus: opts.includeBonus,
      convergence: conv,
      personalInput: roundPersonal,
      personalLuck: roundPersonalLuck,
      params: opts.params,
    };

    const rawScoresByPred: Float64Array[] = new Array(K);
    const predResults: Partial<Record<PredictorId, PredictorResult>> = {};
    for (let i = 0; i < K; i += 1) {
      const id = activeIds[i];
      const pred = PREDICTOR_LIST.find((p) => p.id === id)!;
      const res = pred.evaluate(ctx);
      predResults[id] = res;
      const arr = new Float64Array(46);
      for (let num = 1; num <= 45; num += 1) {
        arr[num] = res.scores[num] ?? 50;
      }
      rawScoresByPred[i] = arr;
    }

    precomputedRounds[rIdx] = {
      target,
      effectivePool,
      personalQuota: roundQuota,
      rawScoresByPred,
      predResults,
      ...(planIsSpread
        ? {
            spreadEvaluator: new SpreadRoundEvaluator(
              planArrangement,
              target,
              planSlips.map((m) => m.groupCounts),
              planSlips.map((m) => m.allowSame),
            ),
          }
        : {}),
    };
  };

  const sortByScores = (pool: number[], scores: Record<number, number>) =>
    [...pool].sort((a, b) => {
      const diff = scores[b] - scores[a];
      return Math.abs(diff) > 1e-9 ? diff : a - b;
    });

  /** One round of the plan, arranged exactly as generateTickets does it. */
  const evaluatePlanRound = (
    pr: PrecomputedLottoRatioRound,
    scores: Record<number, number>,
    quota: PersonalQuota | null,
  ): RoundTally => {
    const sortedPools = planPools.map((pool) => sortByScores(pool, scores));
    const requestOf = (m: RatioPlanSlip): PlanSlipRequest => ({
      count: m.count,
      sortedPool: sortedPools[m.poolIdx],
      scores,
      filter: opts.filter,
      personalQuota: quota,
      fixedNumbers: m.fixed,
      allowSameWithOthers: m.allowSame,
    });
    if (pr.spreadEvaluator) {
      // slips with the same pool and fixed numbers share the key (the rest of the request is common)
      const keyMemo = new Map<string, string>();
      const choices: RoundSlipChoice[] = planSlips.map((m) => {
        const req = requestOf(m);
        const memoKey = `${m.poolIdx}|${m.fixed.join('.')}`;
        let key = keyMemo.get(memoKey);
        if (key === undefined) {
          key = spreadRequestKey({ ...req, takenKeys: NO_TAKEN_KEYS, arrangement: planArrangement }) ?? '';
          keyMemo.set(memoKey, key);
        }
        return { key, build: () => req };
      });
      return pr.spreadEvaluator.evaluate(choices);
    }
    const arranger = new PlanArranger(planArrangement, pr.target.round);
    const tally = emptyTally();
    for (const m of planSlips) {
      addTally(tally, tallyPicks(arranger.push(requestOf(m)), m.groupCounts, pr.target));
    }
    return tally;
  };

  const evaluateRatioVector = (vec: number[]): LottoRatioRawMetrics => {
    let rank1 = 0;
    let rank2 = 0;
    let rank3 = 0;
    let rank4 = 0;
    let rank5 = 0;
    let miss = 0;
    let totalMatches = 0;
    let hitRounds = 0;
    const usePersonal = personalIdx >= 0 && vec[personalIdx] > 0;

    for (let rIdx = 0; rIdx < testedRounds; rIdx += 1) {
      const pr = precomputedRounds[rIdx];
      const compositeScores: Record<number, number> = {};
      for (let num = 1; num <= 45; num += 1) {
        let weightedSum = 0;
        for (let i = 0; i < K; i += 1) {
          const w = vec[i];
          if (w > 0) weightedSum += pr.rawScoresByPred[i][num] * w;
        }
        compositeScores[num] = Number((weightedSum / 100).toFixed(6));
      }

      if (plan) {
        const t = evaluatePlanRound(pr, compositeScores, usePersonal ? pr.personalQuota : null);
        rank1 += t.rank1;
        rank2 += t.rank2;
        rank3 += t.rank3;
        rank4 += t.rank4;
        rank5 += t.rank5;
        miss += t.miss;
        totalMatches += t.totalMatches;
        if (t.won) hitRounds += 1;
        continue;
      }
      const winsBefore = rank1 + rank2 + rank3 + rank4 + rank5;

      const sortedPool = [...pr.effectivePool].sort((a, b) => {
        const diff = compositeScores[b] - compositeScores[a];
        return Math.abs(diff) > 1e-9 ? diff : a - b;
      });

      const combos = findTopCombinationsDeterministic(
        gamesPerRound,
        sortedPool,
        compositeScores,
        opts.filter,
        new Set<string>(),
        usePersonal ? pr.personalQuota : null,
        [],
      );

      for (let c = 0; c < combos.length; c += 1) {
        const res = evaluateMatchRank(combos[c].numbers, pr.target.numbers, pr.target.bonus);
        totalMatches += res.matchCount;
        if (res.rank === 1) rank1 += 1;
        else if (res.rank === 2) rank2 += 1;
        else if (res.rank === 3) rank3 += 1;
        else if (res.rank === 4) rank4 += 1;
        else if (res.rank === 5) rank5 += 1;
        else miss += 1;
      }
      // If fewer combos found than gamesPerRound (extreme constraints), pad with last combo like ticketGenerator
      if (combos.length > 0 && combos.length < gamesPerRound) {
        const lastRes = evaluateMatchRank(
          combos[combos.length - 1].numbers,
          pr.target.numbers,
          pr.target.bonus,
        );
        const rem = gamesPerRound - combos.length;
        totalMatches += lastRes.matchCount * rem;
        if (lastRes.rank === 1) rank1 += rem;
        else if (lastRes.rank === 2) rank2 += rem;
        else if (lastRes.rank === 3) rank3 += rem;
        else if (lastRes.rank === 4) rank4 += rem;
        else if (lastRes.rank === 5) rank5 += rem;
        else miss += rem;
      }
      if (rank1 + rank2 + rank3 + rank4 + rank5 > winsBefore) hitRounds += 1;
    }

    return {
      vec,
      hitRounds,
      rank1,
      rank2,
      rank3,
      rank4,
      rank5,
      miss,
      totalMatches,
      totalGames,
    };
  };

  // Phase 1: Micro-benchmark only when an explicit maxDurationMs limit is enforced
  eta.startPhase();
  if (explicitMaxDurationMs !== undefined && !opts.skipTimeGuard) {
    onProgress?.({
      phase: 'benchmark',
      percent: 2,
      done: 0,
      total: 1,
      detail: '기기 연산 속도 측정 중...',
      elapsedMs: eta.getElapsedMs(),
    });
    const benchT0 = performance.now();
    precomputeRound(0);
    const benchPreMs = Math.max(0.5, performance.now() - benchT0);

    const sampleVec = new Array<number>(K).fill(0);
    sampleVec[0] = 100;
    const simT0 = performance.now();
    const pr0 = precomputedRounds[0];
    const tmpScores: Record<number, number> = {};
    for (let num = 1; num <= 45; num += 1) tmpScores[num] = pr0.rawScoresByPred[0][num];
    const tmpSorted = [...pr0.effectivePool].sort((a, b) => tmpScores[b] - tmpScores[a]);
    for (let s = 0; s < 3; s += 1) {
      if (plan) {
        // a different single predictor each time, so the spread cache cannot answer
        const benchScores: Record<number, number> = {};
        for (let num = 1; num <= 45; num += 1) benchScores[num] = pr0.rawScoresByPred[s % K][num];
        evaluatePlanRound(pr0, benchScores, null);
      } else {
        findTopCombinationsDeterministic(gamesPerRound, tmpSorted, tmpScores, opts.filter, new Set(), null, []);
      }
    }
    const benchEvalOneRoundMs = Math.max(0.02, (performance.now() - simT0) / 3);
    const plannedEvals =
      mode === 'exhaustive' ? totalTheoreticalCombos : Math.min(8000, generateCoarseTenPctVectors(K, 4).length + 4000);
    const estPreMs = benchPreMs * testedRounds;
    const estSearchMs = plannedEvals * benchEvalOneRoundMs * testedRounds;
    const estValidateMs = 10 * (benchPreMs * 0.5 + benchEvalOneRoundMs * testedRounds);
    const estimatedTotalMs = estPreMs + estSearchMs + estValidateMs;

    if (estimatedTotalMs > explicitMaxDurationMs) {
      const estimatedSeconds = Math.ceil(estimatedTotalMs / 1000);
      return {
        status: 'timeout_predicted',
        estimatedSeconds,
        totalTheoreticalCombos,
        message: plan
          ? `현재 설정 기준 예상 소요 시간이 약 ${estimatedSeconds}초(1분 초과)입니다. 검증 회차 또는 포함할 알고리즘 수를 줄여주세요.`
          : `현재 설정 기준 예상 소요 시간이 약 ${estimatedSeconds}초(1분 초과)입니다. 검증 회차, 회차당 게임 수, 또는 포함할 알고리즘 수를 줄여주세요.`,
      };
    }
  } else {
    precomputeRound(0);
  }

  const lastYield = { t: performance.now() };
  // Phase 2: Precompute remaining rounds
  eta.startPhase();
  onProgress?.({
    phase: 'precompute',
    percent: 5,
    done: 1,
    total: testedRounds,
    detail: `알고리즘 원시 점수 사전 캐싱 중 (1/${testedRounds}회차)`,
    elapsedMs: eta.getElapsedMs(),
  });
  for (let rIdx = 1; rIdx < testedRounds; rIdx += 1) {
    if (shouldAbort?.()) return { status: 'aborted' };
    precomputeRound(rIdx);
    eta.tick();
    if (performance.now() - lastYield.t >= YIELD_SLICE_MS || rIdx === testedRounds - 1) {
      const pct = 5 + Math.round(((rIdx + 1) / testedRounds) * 20);
      onProgress?.({
        phase: 'precompute',
        percent: pct,
        done: rIdx + 1,
        total: testedRounds,
        detail: `알고리즘 원시 점수 사전 캐싱 중 (${rIdx + 1}/${testedRounds}회차)`,
        elapsedMs: eta.getElapsedMs(),
        estimatedRemainingMs: eta.estimatePhaseRemainingMs(rIdx, testedRounds - 1, 2, 250),
      });
      await yieldToMain();
      eta.tick();
      lastYield.t = performance.now();
    }
  }

  // Phase 3: Search
  const collected: LottoRatioRawMetrics[] = [];
  let evaluatedCount = 0;
  let abortedEarly = false;

  if (mode === 'exhaustive') {
    const vectors = generateFivePctVectors(K);
    const total = vectors.length;
    eta.startPhase();
    for (let i = 0; i < total; i += 1) {
      if (shouldAbort?.()) {
        abortedEarly = true;
        break;
      }
      collected.push(evaluateRatioVector(vectors[i]));
      evaluatedCount += 1;
      eta.tick();
      if (performance.now() - lastYield.t >= YIELD_SLICE_MS || i === total - 1) {
        const pct = 25 + Math.round(((i + 1) / total) * 65);
        onProgress?.({
          phase: 'search',
          percent: pct,
          done: i + 1,
          total,
          detail: `5% 단위 전체 비율 완전 탐색 중 (${(i + 1).toLocaleString()}/${total.toLocaleString()})`,
          elapsedMs: eta.getElapsedMs(),
          estimatedRemainingMs: eta.estimatePhaseRemainingMs(i + 1, total, 5, 350),
          evaluatedCount,
        });
        await yieldToMain();
        eta.tick();
        lastYield.t = performance.now();
      }
    }
  } else {
    // Mode B: 10% coarse grid (max 4 active) -> L1-separated regime peaks -> 5% sub-grid zoom-in
    const coarseVecs = generateCoarseTenPctVectors(K, 4);
    const coarseMetrics: LottoRatioRawMetrics[] = [];
    eta.startPhase();
    for (let i = 0; i < coarseVecs.length; i += 1) {
      if (shouldAbort?.()) {
        abortedEarly = true;
        break;
      }
      const m = evaluateRatioVector(coarseVecs[i]);
      coarseMetrics.push(m);
      collected.push(m);
      evaluatedCount += 1;
      eta.tick();
      if (performance.now() - lastYield.t >= YIELD_SLICE_MS || i === coarseVecs.length - 1) {
        const pct = 25 + Math.round(((i + 1) / coarseVecs.length) * 30);
        onProgress?.({
          phase: 'search',
          percent: pct,
          done: i + 1,
          total: coarseVecs.length,
          detail: `1차 전역 격자(10% 단위) 스캔 중 (${(i + 1).toLocaleString()}/${coarseVecs.length.toLocaleString()})`,
          elapsedMs: eta.getElapsedMs(),
          estimatedRemainingMs: eta.estimatePhaseRemainingMs(i + 1, coarseVecs.length, 5, 350),
          evaluatedCount,
        });
        await yieldToMain();
        eta.tick();
        lastYield.t = performance.now();
      }
    }

    if (!abortedEarly) {
      const { ranked: coarseRanked } = rankLottoRatioCandidates(coarseMetrics);
      const peaks: number[][] = [];
      const pickSeparatedPeaks = (pool: LottoRatioScoredCandidate[], cap: number) => {
        for (const cand of pool) {
          if (peaks.length >= cap) break;
          if (peaks.every((p) => l1Distance(p, cand.vec) >= 20)) {
            peaks.push(cand.vec);
          }
        }
      };

      if (personalIdx >= 0) {
        const purePool = coarseRanked.filter((c) => c.vec[personalIdx] === 0);
        const personalPool = coarseRanked.filter((c) => c.vec[personalIdx] > 0);
        pickSeparatedPeaks(purePool, 7);
        pickSeparatedPeaks(personalPool, 14);
      } else {
        pickSeparatedPeaks(coarseRanked, 14);
      }

      const seenVecs = new Set<string>(coarseVecs.map((v) => v.join(',')));
      const zoomQueue: number[][] = [];
      for (const peak of peaks) {
        const neighbors = generateZoomFivePctNeighbors(peak, 20);
        for (const nb of neighbors) {
          const key = nb.join(',');
          if (!seenVecs.has(key)) {
            seenVecs.add(key);
            zoomQueue.push(nb);
          }
        }
      }

      eta.startPhase();
      for (let i = 0; i < zoomQueue.length; i += 1) {
        if (shouldAbort?.()) {
          abortedEarly = true;
          break;
        }
        collected.push(evaluateRatioVector(zoomQueue[i]));
        evaluatedCount += 1;
        eta.tick();
        if (performance.now() - lastYield.t >= YIELD_SLICE_MS || i === zoomQueue.length - 1) {
          const pct = 55 + Math.round(((i + 1) / Math.max(1, zoomQueue.length)) * 35);
          onProgress?.({
            phase: 'search',
            percent: pct,
            done: i + 1,
            total: zoomQueue.length,
            detail: `2차 5% 정밀 격자 줌인 탐색 중 (${(i + 1).toLocaleString()}/${zoomQueue.length.toLocaleString()})`,
            elapsedMs: eta.getElapsedMs(),
            estimatedRemainingMs: eta.estimatePhaseRemainingMs(i + 1, zoomQueue.length, 5, 350),
            evaluatedCount,
          });
          await yieldToMain();
          eta.tick();
          lastYield.t = performance.now();
        }
      }
    }
  }

  if (collected.length === 0) {
    return { status: 'aborted' };
  }

  // Phase 4: Cross-validate Top candidates using actual runWalkForwardBacktest (0% error)
  const { ranked: searchRankedRaw, avgBaseHits } = rankLottoRatioCandidates(collected);
  const searchRanked = opts.preferSimpleRatios
    ? applySimplicityBand(searchRankedRaw, testedRounds)
    : searchRankedRaw;
  const validateLimit = abortedEarly ? 3 : 10;
  const topCandidates = searchRanked.slice(0, validateLimit);

  // single-algorithm baselines from the evaluated vectors (each 100% vector is in both grids)
  const labelOf = new Map(PREDICTOR_LIST.map((p) => [p.id, p.shortName]));
  const singleBaselines: LottoRatioSingleBaseline[] = [];
  activeIds.forEach((id, idx) => {
    const found = collected.find((c) => c.vec[idx] === 100);
    if (!found) return;
    const { weights, enabledMap } = buildWeightsAndEnabled(activeIds, found.vec);
    singleBaselines.push({
      id,
      label: labelOf.get(id) ?? id,
      weights,
      enabledMap,
      hitRounds: found.hitRounds ?? 0,
      testedRounds,
    });
  });

  const validated: {
    weights: PredictorWeights;
    enabledMap: PredictorEnabledMap;
    vec: number[];
    btResult: BacktestResult;
    searchMetrics: LottoRatioRawMetrics;
  }[] = [];

  eta.startPhase();
  if (abortedEarly) {
    onProgress?.({
      phase: 'validate',
      percent: 90,
      done: 0,
      total: topCandidates.length,
      detail: `중단 요청됨 · 지금까지 탐색한 상위 ${topCandidates.length}개 교차 검증 중...`,
      elapsedMs: eta.getElapsedMs(),
      evaluatedCount,
    });
  }

  for (let i = 0; i < topCandidates.length; i += 1) {
    if (!abortedEarly && shouldAbort?.()) {
      abortedEarly = true;
      if (validated.length > 0) break;
    }
    const cand = topCandidates[i];
    const { weights, enabledMap } = buildWeightsAndEnabled(activeIds, cand.vec);

    // Ensure evaluation equality check uses real runWalkForwardBacktest
    const btResult = await runWalkForwardBacktestAsync(
      {
        allDraws: opts.allDraws,
        testRoundCount: opts.testRoundCount,
        gamesPerRound,
        includeBonus: opts.includeBonus,
        periodPreset: opts.periodPreset,
        weights,
        enabledMap,
        params: opts.params,
        filter: opts.filter,
        personalInput: opts.personalInput,
        manualPickHistory: opts.manualPickHistory,
        customPresets: [],
        ...(plan ? { purchasePlan: plan } : {}),
      },
      undefined,
      abortedEarly ? undefined : shouldAbort,
    );
    if (!btResult) {
      if (validated.length > 0) {
        abortedEarly = true;
        break;
      }
      return { status: 'aborted' };
    }

    const { baseHits: _b, tier: _t, score: _s, avgMatches: _a, tenPctCount: _c, sumSquares: _q, ...searchMetrics } = cand;
    validated.push({ weights, enabledMap, vec: cand.vec, btResult, searchMetrics });
    eta.tick();

    onProgress?.({
      phase: 'validate',
      percent: 90 + Math.round(((i + 1) / topCandidates.length) * 10),
      done: i + 1,
      total: topCandidates.length,
      detail: abortedEarly
        ? `중단 후 현재까지 상위 결과 검증 중 (${i + 1}/${topCandidates.length})`
        : `실제 백테스트 엔진 교차 검증 중 (${i + 1}/${topCandidates.length})`,
      elapsedMs: eta.getElapsedMs(),
      estimatedRemainingMs: eta.estimatePhaseRemainingMs(i + 1, topCandidates.length, 1, 200),
      evaluatedCount,
    });
    await yieldToMain();
    eta.tick();
  }

  // Keep evaluateCompositeFromResults imported/verified if needed; silence unused if unused
  void evaluateCompositeFromResults;

  const { ranked: finalRankedRaw } = rankLottoRatioCandidates(
    validated.map((v) => ({
      vec: v.vec,
      hitRounds: v.btResult.hitRounds,
      rank1: v.btResult.rankCounts.rank1,
      rank2: v.btResult.rankCounts.rank2,
      rank3: v.btResult.rankCounts.rank3,
      rank4: v.btResult.rankCounts.rank4,
      rank5: v.btResult.rankCounts.rank5,
      miss: v.btResult.rankCounts.miss,
      totalMatches: v.btResult.avgMatchesPerGame * v.btResult.totalGames,
      totalGames: v.btResult.totalGames,
    })),
    avgBaseHits,
  );
  const finalRanked = opts.preferSimpleRatios
    ? applySimplicityBand(finalRankedRaw, testedRounds)
    : finalRankedRaw;

  const labelById = new Map(PREDICTOR_LIST.map((p) => [p.id, p.shortName]));
  const topResults: LottoOptimizedRatioResult[] = finalRanked.slice(0, 3).map((item, idx) => {
    const matched = validated.find((v) => v.vec.join(',') === item.vec.join(',')) ?? validated[0];
    const summaryParts = activeIds
      .map((id, aIdx) => ({
        id,
        label: labelById.get(id) ?? id,
        weight: item.vec[aIdx] ?? 0,
      }))
      .filter((s) => s.weight > 0)
      .sort((a, b) => b.weight - a.weight);

    return {
      rank: idx + 1,
      weights: matched.weights,
      enabledMap: matched.enabledMap,
      summaryParts,
      backtestResult: matched.btResult,
      baseHits: item.baseHits,
      avgBaseHits,
      tier: item.tier,
      score: item.score,
      searchMetrics: matched.searchMetrics,
    };
  });

  return {
    status: 'completed',
    mode,
    evaluatedCount,
    totalTheoreticalCombos,
    personalLockedOff,
    avgBaseHits,
    elapsedMs: eta.getElapsedMs(),
    ...(abortedEarly ? { abortedEarly: true } : {}),
    topResults,
    singleBaselines,
  };
}
