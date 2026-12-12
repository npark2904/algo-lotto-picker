import { buildAdjacentDigitMatrix } from '../algorithms/markovSynergy';
import {
  evaluateCompositeFromResults,
  PREDICTOR_LIST,
} from '../algorithms/registry';
import {
  buildPositionalMasks,
  chooseGroupForTicket,
  comboGenerationOrder,
  generateSingleSixDigits,
  personalPoolSize,
  SuffixUsage,
  getPureStatSlotScores,
} from '../algorithms/ticketGenerator';
import {
  DIGIT_POSITIONS,
  type CustomPreset,
  type DigitPos,
  type GeneratedPensionTicket,
  type ManualPensionPickRecord,
  type PensionAlgorithmParams,
  type PensionBacktestResult,
  type PensionDraw,
  type PensionFilterConfig,
  type PensionPersonalInput,
  type PeriodPreset,
  type PredictorEnabledMap,
  type PredictorId,
  type PredictorResult,
  type PredictorWeights,
  type PurchaseSlotPlan,
  type SixDigits,
} from '../types/p720';
import { evaluateGeneratedTicket } from '../utils/pensionRules';
import {
  DEFAULT_PERSONAL_INPUT,
  getPersonalDigitFrequencies,
  normalizePersonalInput,
} from '../utils/personalInput';
import { createSeededRand, runWalkForwardBacktestAsync } from './backtest';
import { analyzeConvergence } from './convergence';
import { filterDrawsByPeriod } from './frequency';
import { analyzePersonalLuck } from './personalLuck';
import {
  countFivePctSimplexCombos,
  generateCoarseTenPctVectors,
  generateFivePctVectors,
  generateZoomFivePctNeighbors,
} from '../../analytics/ratioOptimizer';
import { PauseAwareEtaTracker } from '../../utils/optimizerTiming';

export type RatioOptimizerPhase = 'benchmark' | 'precompute' | 'search' | 'validate';

export interface P720RatioOptimizerProgress {
  phase: RatioOptimizerPhase;
  percent: number;
  done: number;
  total: number;
  detail: string;
  elapsedMs?: number;
  estimatedRemainingMs?: number;
  evaluatedCount?: number;
}

export interface P720RatioRawMetrics {
  vec: number[];
  rank1: number;
  rank2: number;
  rank3: number;
  rank4: number;
  rank5: number;
  rank6: number;
  rank7: number;
  bonus: number;
  totalCost: number;
  totalPrize: number;
  /** Rounds in which at least one ticket matched the last 2 digits or more (Phase 9 I3). */
  hitRounds?: number;
  /** Σ p_t(1 − p_t) over the rounds, p_t = distinct last-2-digit pairs / 100 (null model). */
  sumPq?: number;
}

export interface P720RatioScoredCandidate extends P720RatioRawMetrics {
  baseHits: number;
  roiPct: number;
  tier: 1 | 2;
  score: number;
  tenPctCount: number;
  sumSquares: number;
}

export interface P720OptimizedRatioResult {
  rank: number;
  weights: PredictorWeights;
  enabledMap: PredictorEnabledMap;
  summaryParts: { id: PredictorId; label: string; weight: number }[];
  backtestResult: PensionBacktestResult;
  baseHits: number;
  avgBaseHits: number;
  tier: 1 | 2;
  score: number;
  /** Rounds with a last-2-digit match or better, in the training range. */
  hitRounds?: number;
}

/** One algorithm used alone (100%), measured on the same training range. */
export interface P720RatioSingleBaseline {
  id: PredictorId;
  label: string;
  weights: PredictorWeights;
  enabledMap: PredictorEnabledMap;
  hitRounds: number;
  testedRounds: number;
}

export interface P720RatioOptimizerOptions {
  allDraws: PensionDraw[];
  testRoundCount: number;
  combosPerRound: number;
  unitMode: 'allGroupsSet' | 'singleTicket';
  includeBonus: boolean;
  periodPreset?: Exclude<PeriodPreset, 'custom'>;
  params: PensionAlgorithmParams;
  filter: PensionFilterConfig;
  personalInput?: PensionPersonalInput;
  manualPickHistory?: ManualPensionPickRecord[];
  selectedPredictorIds: PredictorId[];
  customPresets?: CustomPreset[];
  maxDurationMs?: number;
  skipTimeGuard?: boolean;
  /**
   * Phase 9 I3: rank by rounds with a last-2-digit match or better, and prefer simpler ratios
   * among candidates within `simplicityBandWidth` of the leader.
   */
  preferSimpleRatios?: boolean;
  /** Test hook: receives the raw metrics of every evaluated ratio vector. */
  collectEvaluated?: P720RatioRawMetrics[];
}

export type P720RatioOptimizerOutput =
  | {
      status: 'completed';
      mode: 'exhaustive' | 'zoom_grid';
      evaluatedCount: number;
      totalTheoreticalCombos: number;
      personalLockedOff: boolean;
      avgBaseHits: number;
      elapsedMs: number;
      abortedEarly?: boolean;
      topResults: P720OptimizedRatioResult[];
      singleBaselines?: P720RatioSingleBaseline[];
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

const EXHAUSTIVE_LIMIT = 12_000;
const YIELD_SLICE_MS = 10;

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, 0);
  });
}

/**
 * Hit-round margin within which a simpler ratio is preferred (Phase 9 I3): the standard
 * deviation of the difference of two candidates' hit rounds, sqrt(2·Σp_t(1−p_t)), at least 1.
 */
export function p720SimplicityBandWidth(sumPq: number): number {
  if (!(sumPq > 0)) return 1;
  return Math.max(1, Math.round(Math.sqrt(2 * sumPq)));
}

/**
 * Reorders a ranked list: candidates within the band of the leader's hit rounds come first,
 * fewer active algorithms first, then more hit rounds, then their previous order.
 */
export function applyP720SimplicityBand<T extends { vec: number[]; hitRounds?: number; sumPq?: number }>(
  ranked: T[],
): T[] {
  if (ranked.length === 0) return ranked;
  const leader = ranked.reduce((a, c) => ((c.hitRounds ?? 0) > (a.hitRounds ?? 0) ? c : a), ranked[0]);
  const leaderHits = leader.hitRounds ?? 0;
  const d = p720SimplicityBandWidth(leader.sumPq ?? 0);
  const activeOf = (c: T) => c.vec.filter((w) => w > 0).length;
  const indexed = ranked.map((c, i) => ({ c, i }));
  const band = indexed.filter(({ c }) => (c.hitRounds ?? 0) >= leaderHits - d);
  const rest = indexed.filter(({ c }) => (c.hitRounds ?? 0) < leaderHits - d);
  band.sort(
    (a, b) =>
      activeOf(a.c) - activeOf(b.c) || (b.c.hitRounds ?? 0) - (a.c.hitRounds ?? 0) || a.i - b.i,
  );
  return [...band, ...rest].map(({ c }) => c);
}

/** Hit rounds (last 2 digits or better) and Σp_t(1−p_t) of a finished backtest. */
export function summarizeEnd2Hits(details: PensionBacktestResult['details']): {
  hitRounds: number;
  sumPq: number;
} {
  let hitRounds = 0;
  let sumPq = 0;
  for (const d of details) {
    if (d.bestSuffixLen >= 2) hitRounds += 1;
    const pairs = new Set(d.generatedTickets.map((t) => t.digits[4] * 10 + t.digits[5]));
    const p = pairs.size / 100;
    sumPq += p * (1 - p);
  }
  return { hitRounds, sumPq };
}

function l1Distance(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) {
    s += Math.abs(a[i] - b[i]);
  }
  return s;
}

export function rankP720RatioCandidates(
  candidates: P720RatioRawMetrics[],
  explicitAvgBaseHits?: number,
  byHitRounds = false,
): { ranked: P720RatioScoredCandidate[]; avgBaseHits: number } {
  if (candidates.length === 0) {
    return { ranked: [], avgBaseHits: 0 };
  }
  const avgBaseHits =
    explicitAvgBaseHits !== undefined
      ? explicitAvgBaseHits
      : candidates.reduce((acc, c) => acc + c.rank5 + c.rank6 + c.rank7 + c.bonus, 0) /
        candidates.length;

  const hasTier1 = candidates.some(
    (c) => c.rank5 + c.rank6 + c.rank7 + c.bonus >= avgBaseHits,
  );

  const scored: P720RatioScoredCandidate[] = candidates.map((c) => {
    const baseHits = c.rank5 + c.rank6 + c.rank7 + c.bonus;
    const roiPct = c.totalCost > 0 ? (c.totalPrize / c.totalCost) * 100 : 0;
    const tier: 1 | 2 = !hasTier1 || baseHits >= avgBaseHits ? 1 : 2;
    const score =
      c.rank1 * 150 +
      c.rank2 * 90 +
      c.rank3 * 45 +
      c.rank4 * 20 +
      c.rank5 * 8 +
      c.rank6 * 2.5 +
      c.rank7 * 1 +
      c.bonus * 3 +
      roiPct * 0.05;
    let tenPctCount = 0;
    let sumSquares = 0;
    for (const w of c.vec) {
      if (w % 10 === 0) tenPctCount += 1;
      sumSquares += w * w;
    }
    return {
      ...c,
      baseHits,
      roiPct,
      tier,
      score,
      tenPctCount,
      sumSquares,
    };
  });

  scored.sort((a, b) => {
    if (byHitRounds) {
      const hitDiff = (b.hitRounds ?? 0) - (a.hitRounds ?? 0);
      if (hitDiff !== 0) return hitDiff;
    }
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (Math.abs(b.score - a.score) > 1e-9) return b.score - a.score;
    if (b.baseHits !== a.baseHits) return b.baseHits - a.baseHits;
    if (b.tenPctCount !== a.tenPctCount) return b.tenPctCount - a.tenPctCount;
    return a.sumSquares - b.sumSquares;
  });

  return { ranked: scored, avgBaseHits };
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

interface PrecomputedP720RatioRound {
  target: PensionDraw;
  roundPersonal: PensionPersonalInput;
  freq: ReturnType<typeof getPersonalDigitFrequencies>;
  adjacentMatrix: Float64Array[][] | null;
  globalMasks: DigitPos[][];
  predResults: Partial<Record<PredictorId, PredictorResult>>;
}

/** The 5% neighbours of the best separated 10%-grid peaks (second stage of the zoom search). */
export function buildP720ZoomQueue(
  opts: Pick<P720RatioOptimizerOptions, 'preferSimpleRatios'>,
  personalIdx: number,
  coarseVecs: number[][],
  coarseMetrics: P720RatioRawMetrics[],
): number[][] {
  const { ranked: coarseRankedRaw } = rankP720RatioCandidates(
    coarseMetrics,
    undefined,
    Boolean(opts.preferSimpleRatios),
  );
  const coarseRanked = opts.preferSimpleRatios
    ? applyP720SimplicityBand(coarseRankedRaw)
    : coarseRankedRaw;
  const peaks: number[][] = [];
  const pickSeparatedPeaks = (pool: P720RatioScoredCandidate[], cap: number) => {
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
    pickSeparatedPeaks(purePool, 6);
    pickSeparatedPeaks(personalPool, 12);
  } else {
    pickSeparatedPeaks(coarseRanked, 12);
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
  return zoomQueue;
}

/** Everything the search phases share: the precomputed rounds and the vector evaluator. */
export interface P720RatioEngine {
  testedRounds: number;
  activeIds: PredictorId[];
  K: number;
  personalIdx: number;
  personalLockedOff: boolean;
  combosPerRound: number;
  totalTheoreticalCombos: number;
  mode: 'exhaustive' | 'zoom_grid';
  virtualSlots: PurchaseSlotPlan[];
  precomputedRounds: PrecomputedP720RatioRound[];
  fixedDigits: (number | null)[];
  excludedByPos: number[][];
  precomputeRound: (rIdx: number) => void;
  evaluateRatioVector: (vec: number[]) => P720RatioRawMetrics;
}

export function createP720RatioEngine(opts: P720RatioOptimizerOptions): P720RatioEngine | null {
  const sorted = [...opts.allDraws].sort((a, b) => a.round - b.round);
  const minHistory = Math.min(80, Math.max(30, Math.floor(sorted.length * 0.25)));
  const maxTestable = Math.max(0, sorted.length - minHistory);
  const testedRounds = Math.min(opts.testRoundCount, maxTestable);
  const startIdx = sorted.length - testedRounds;

  const normPersonal = normalizePersonalInput(opts.personalInput ?? DEFAULT_PERSONAL_INPUT);
  const hasUserPicks = normPersonal.gamesA.length > 0 || normPersonal.gamesB.length > 0;

  const selectedSet = new Set(opts.selectedPredictorIds);
  let activeIds: PredictorId[] = PREDICTOR_LIST.map((p) => p.id).filter(
    (id) => selectedSet.has(id) && (id !== 'personalCondenser' || hasUserPicks),
  );
  const personalLockedOff = !hasUserPicks && selectedSet.has('personalCondenser');
  if (activeIds.length === 0) {
    activeIds = PREDICTOR_LIST.map((p) => p.id).filter((id) => id !== 'personalCondenser');
  }

  const K = activeIds.length;
  const personalIdx = activeIds.indexOf('personalCondenser');
  const combosPerRound = Math.max(1, Math.min(15, Math.floor(opts.combosPerRound)));

  if (testedRounds <= 0 || K <= 0) {
    return null;
  }

  const totalTheoreticalCombos = countFivePctSimplexCombos(K);
  const mode: 'exhaustive' | 'zoom_grid' =
    totalTheoreticalCombos <= EXHAUSTIVE_LIMIT ? 'exhaustive' : 'zoom_grid';

  const virtualSlots: PurchaseSlotPlan[] = [
    {
      id: 'bt-slot-1',
      mode: opts.unitMode,
      count: Math.min(10, combosPerRound),
    },
    ...(combosPerRound > 10
      ? [
          {
            id: 'bt-slot-2',
            mode: opts.unitMode,
            count: combosPerRound - 10,
          } as PurchaseSlotPlan,
        ]
      : []),
  ];

  const precomputedRounds = new Array<PrecomputedP720RatioRound>(testedRounds);
  const emptyPersonal: PensionPersonalInput = { ...DEFAULT_PERSONAL_INPUT, enabled: false };
  const fixedDigits: (number | null)[] = [null, null, null, null, null, null];
  const excludedByPos = DIGIT_POSITIONS.map((pos) => normPersonal.excludedByPos[pos] ?? []);

  const precomputeRound = (rIdx: number) => {
    const absIdx = startIdx + rIdx;
    const target = sorted[absIdx];
    const history = sorted.slice(0, absIdx);
    const filteredHistory = filterDrawsByPeriod(history, {
      preset: opts.periodPreset ?? '1y',
    });

    const roundPersonal: PensionPersonalInput = hasUserPicks
      ? { ...normPersonal, enabled: true }
      : emptyPersonal;
    const pastManualPicks = hasUserPicks
      ? (opts.manualPickHistory ?? []).filter((rec) => rec.targetRound < target.round)
      : [];
    const roundPersonalLuck =
      pastManualPicks.length > 0 ? analyzePersonalLuck(pastManualPicks, history) : null;

    const freq = getPersonalDigitFrequencies(roundPersonal);
    const adjacentMatrix =
      history.length > 0 ? buildAdjacentDigitMatrix(history, opts.includeBonus) : null;
    const roundRng = createSeededRand(Math.imul(target.round, 1103515245) ^ 0x517cc1b7);
    const globalMasks = buildPositionalMasks(
      combosPerRound,
      roundPersonal.keepMinDigits,
      roundPersonal.keepMaxDigits,
      roundPersonal.maskBias,
      roundPersonalLuck,
      roundRng,
    );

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

    const predResults: Partial<Record<PredictorId, PredictorResult>> = {};
    for (const id of activeIds) {
      const pred = PREDICTOR_LIST.find((p) => p.id === id)!;
      predResults[id] = pred.evaluate(ctx);
    }

    precomputedRounds[rIdx] = {
      target,
      roundPersonal,
      freq,
      adjacentMatrix,
      globalMasks,
      predResults,
    };
  };

  const comboList: { sIdx: number; idx: number }[] = [];
  for (let sIdx = 0, idx = 0; sIdx < virtualSlots.length; sIdx += 1) {
    for (let c = 0; c < virtualSlots[sIdx].count; c += 1) {
      comboList.push({ sIdx, idx });
      idx += 1;
    }
  }
  const allowedAtPos = (pos: number): number => {
    const left = 10 - (excludedByPos[pos]?.length ?? 0);
    return left > 0 ? left : 10;
  };
  const allowedEnd = allowedAtPos(5);
  const allowedEnd4 = allowedAtPos(4);

  const evaluateRatioVectorRaw = (vec: number[]): P720RatioRawMetrics => {
    const { weights, enabledMap } = buildWeightsAndEnabled(activeIds, vec);
    const usePersonal = personalIdx >= 0 && vec[personalIdx] > 0;
    let rank1 = 0;
    let rank2 = 0;
    let rank3 = 0;
    let rank4 = 0;
    let rank5 = 0;
    let rank6 = 0;
    let rank7 = 0;
    let bonus = 0;
    let totalCost = 0;
    let totalPrize = 0;
    let hitRounds = 0;
    let sumPq = 0;

    for (let rIdx = 0; rIdx < testedRounds; rIdx += 1) {
      const pr = precomputedRounds[rIdx];
      const activeResults: Partial<Record<PredictorId, PredictorResult>> = {};
      for (let i = 0; i < K; i += 1) {
        if (vec[i] > 0) {
          const id = activeIds[i];
          activeResults[id] = pr.predResults[id];
        }
      }
      const evaluation = evaluateCompositeFromResults(activeResults, weights, enabledMap);
      const pureStatScores = getPureStatSlotScores(evaluation, weights, enabledMap);
      const roundRng = createSeededRand(Math.imul(pr.target.round, 1103515245) ^ 0x517cc1b7);

      const usedDigitKeys = new Set<string>();
      const suffixUsage = new SuffixUsage();
      const end2Pairs = new Set<number>();
      let bestSuffix = 0;

      // same generation order as generatePensionTickets: tightest tickets first
      const masksActive = Boolean(usePersonal && pr.roundPersonal.enabled && pr.freq.hasAnyPicks);
      const orderItems = comboList.map(({ idx }) => ({
        a5: allowedEnd,
        a4: allowedEnd4,
        mask: masksActive ? (pr.globalMasks[idx] ?? []) : [],
      }));
      const order = comboGenerationOrder(orderItems, (pos) =>
        personalPoolSize(pr.freq, pr.roundPersonal, pos),
      );

      for (const ci of order) {
        const { sIdx, idx: globalComboIdx } = comboList[ci];
        const slot = virtualSlots[sIdx];
        {
          const rawMask = pr.globalMasks[globalComboIdx] ?? [];
          const { digits, sources, score } = generateSingleSixDigits({
            mask: rawMask,
            fixedDigits,
            excludedByPos,
            evaluation,
            pureStatScores,
            personalInput: pr.roundPersonal,
            freq: pr.freq,
            usePersonal,
            adjacentMatrix: pr.adjacentMatrix,
            filter: opts.filter,
            usedDigitKeys,
            suffixUsage,
            totalCombos: combosPerRound,
            samplingMode: 'top',
            rng: roundRng,
            comboOffset: globalComboIdx,
          });

          usedDigitKeys.add(digits.join(''));
          suffixUsage.record(digits);

          const { group, groups, groupSource } = chooseGroupForTicket(
            slot,
            evaluation,
            pureStatScores,
            pr.roundPersonal,
            pr.freq,
            usePersonal,
            'top',
            roundRng,
          );

          const dummyTicket: GeneratedPensionTicket = {
            index: globalComboIdx + 1,
            slotIndex: sIdx + 1,
            mode: slot.mode,
            group,
            groups,
            digits: digits as SixDigits,
            digitSources: sources,
            groupSource,
            maskedPositions: rawMask,
            sum: 0,
            oddCount: 0,
            highCount: 0,
            maxRepeatDigit: 0,
            maxConsecutiveSame: 0,
            maxConsecutiveRun: 0,
            compositeScore: score,
            strategyLabel: '튜닝',
            summary: '',
            backups: [],
          };
          const ev = evaluateGeneratedTicket(dummyTicket, pr.target);
          end2Pairs.add(digits[4] * 10 + digits[5]);
          if (ev.suffixMatchLen > bestSuffix) bestSuffix = ev.suffixMatchLen;
          totalCost += ev.totalCost;
          totalPrize += ev.totalPrize;
          rank1 += ev.rankCounts[1];
          rank2 += ev.rankCounts[2];
          rank3 += ev.rankCounts[3];
          rank4 += ev.rankCounts[4];
          rank5 += ev.rankCounts[5];
          rank6 += ev.rankCounts[6];
          rank7 += ev.rankCounts[7];
          bonus += ev.rankCounts.bonus;

        }
      }
      if (bestSuffix >= 2) hitRounds += 1;
      const pRound = end2Pairs.size / 100;
      sumPq += pRound * (1 - pRound);
    }

    return {
      vec,
      rank1,
      rank2,
      rank3,
      rank4,
      rank5,
      rank6,
      rank7,
      bonus,
      totalCost,
      totalPrize,
      hitRounds,
      sumPq,
    };
  };

  const evaluateRatioVector = (vec: number[]): P720RatioRawMetrics => {
    const m = evaluateRatioVectorRaw(vec);
    opts.collectEvaluated?.push(m);
    return m;
  };

  return {
    testedRounds,
    activeIds,
    K,
    personalIdx,
    personalLockedOff,
    combosPerRound,
    totalTheoreticalCombos,
    mode,
    virtualSlots,
    precomputedRounds,
    fixedDigits,
    excludedByPos,
    precomputeRound,
    evaluateRatioVector,
  };
}

export async function optimizeP720RatiosAsync(
  opts: P720RatioOptimizerOptions,
  onProgress?: (p: P720RatioOptimizerProgress) => void,
  shouldAbort?: () => boolean,
): Promise<P720RatioOptimizerOutput> {
  const eta = new PauseAwareEtaTracker();
  const explicitMaxDurationMs =
    opts.maxDurationMs !== undefined && Number.isFinite(opts.maxDurationMs)
      ? opts.maxDurationMs
      : undefined;

  const engine = createP720RatioEngine(opts);
  if (!engine) return { status: 'aborted' };
  const {
    testedRounds,
    activeIds,
    K,
    personalIdx,
    combosPerRound,
    totalTheoreticalCombos,
    mode,
    precomputedRounds,
    fixedDigits,
    excludedByPos,
    precomputeRound,
    evaluateRatioVector,
  } = engine;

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

    const simT0 = performance.now();
    const pr0 = precomputedRounds[0];
    const { weights: w0, enabledMap: e0 } = buildWeightsAndEnabled(
      activeIds,
      activeIds.map((_, idx) => (idx === 0 ? 100 : 0)),
    );
    const eval0 = evaluateCompositeFromResults(
      { [activeIds[0]]: pr0.predResults[activeIds[0]] },
      w0,
      e0,
    );
    const pss0 = getPureStatSlotScores(eval0, w0, e0);
    const tmpRng = createSeededRand(12345);
    const tmpUsed = new Set<string>();
    const tmpUsage = new SuffixUsage();
    for (let c = 0; c < combosPerRound; c += 1) {
      generateSingleSixDigits({
        mask: [],
        fixedDigits,
        excludedByPos,
        evaluation: eval0,
        pureStatScores: pss0,
        personalInput: pr0.roundPersonal,
        freq: pr0.freq,
        usePersonal: false,
        adjacentMatrix: pr0.adjacentMatrix,
        filter: opts.filter,
        usedDigitKeys: tmpUsed,
        suffixUsage: tmpUsage,
        totalCombos: combosPerRound,
        samplingMode: 'top',
        rng: tmpRng,
        comboOffset: c,
      });
    }
    const benchSimOneRoundMs = Math.max(0.05, performance.now() - simT0);
    const plannedEvals =
      mode === 'exhaustive'
        ? totalTheoreticalCombos
        : Math.min(8000, generateCoarseTenPctVectors(K, 4).length + 3500);
    const estPreMs = benchPreMs * testedRounds;
    const estSearchMs = plannedEvals * benchSimOneRoundMs * testedRounds;
    const estValidateMs = 10 * (benchPreMs * 0.5 + benchSimOneRoundMs * testedRounds);
    const estimatedTotalMs = estPreMs + estSearchMs + estValidateMs;

    if (estimatedTotalMs > explicitMaxDurationMs) {
      const estimatedSeconds = Math.ceil(estimatedTotalMs / 1000);
      return {
        status: 'timeout_predicted',
        estimatedSeconds,
        totalTheoreticalCombos,
        message: `현재 설정 기준 예상 소요 시간이 약 ${estimatedSeconds}초(1분 초과)입니다. 검증 회차, 회차당 조합 수, 또는 포함할 알고리즘 수를 줄여주세요.`,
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
  const collected: P720RatioRawMetrics[] = [];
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
    const coarseVecs = generateCoarseTenPctVectors(K, 4);
    const coarseMetrics: P720RatioRawMetrics[] = [];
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
      const zoomQueue = buildP720ZoomQueue(opts, personalIdx, coarseVecs, coarseMetrics);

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

  return finishP720RatioSearch(opts, engine, collected, { evaluatedCount, abortedEarly }, onProgress, shouldAbort, 0, eta);
}

/** Phase 4: re-checks the best candidates with the real backtest and builds the output. */
export async function finishP720RatioSearch(
  opts: P720RatioOptimizerOptions,
  engine: P720RatioEngine,
  collected: P720RatioRawMetrics[],
  info: { evaluatedCount: number; abortedEarly: boolean },
  onProgress?: (p: P720RatioOptimizerProgress) => void,
  shouldAbort?: () => boolean,
  elapsedOffsetMs = 0,
  etaTracker?: PauseAwareEtaTracker,
): Promise<P720RatioOptimizerOutput> {
  const eta = etaTracker ?? new PauseAwareEtaTracker();
  const { testedRounds, activeIds, combosPerRound, totalTheoreticalCombos, personalLockedOff, mode } = engine;
  const evaluatedCount = info.evaluatedCount;
  let abortedEarly = info.abortedEarly;
  if (collected.length === 0) {
    return { status: 'aborted' };
  }

  // Phase 4: Cross-validate Top candidates via actual runWalkForwardBacktest
  const { ranked: searchRankedRaw, avgBaseHits } = rankP720RatioCandidates(
    collected,
    undefined,
    Boolean(opts.preferSimpleRatios),
  );
  const searchRanked = opts.preferSimpleRatios
    ? applyP720SimplicityBand(searchRankedRaw)
    : searchRankedRaw;
  const validateLimit = abortedEarly ? 3 : 10;
  const topCandidates = searchRanked.slice(0, validateLimit);

  // single-algorithm baselines from the evaluated vectors (each 100% vector is in both grids)
  const labelOf = new Map(PREDICTOR_LIST.map((p) => [p.id, p.shortName]));
  const singleBaselines: P720RatioSingleBaseline[] = [];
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
    btResult: PensionBacktestResult;
  }[] = [];

  eta.startPhase();
  if (abortedEarly) {
    onProgress?.({
      phase: 'validate',
      percent: 90,
      done: 0,
      total: topCandidates.length,
      detail: `중단 요청됨 · 지금까지 탐색한 상위 ${topCandidates.length}개 교차 검증 중...`,
      elapsedMs: (eta.getElapsedMs() + elapsedOffsetMs),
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

    const btResult = await runWalkForwardBacktestAsync(
      {
        allDraws: opts.allDraws,
        testRoundCount: opts.testRoundCount,
        combosPerRound,
        unitMode: opts.unitMode,
        includeBonus: opts.includeBonus,
        periodPreset: opts.periodPreset,
        weights,
        enabledMap,
        params: opts.params,
        filter: opts.filter,
        personalInput: opts.personalInput,
        manualPickHistory: opts.manualPickHistory,
        customPresets: opts.customPresets,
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

    validated.push({ weights, enabledMap, vec: cand.vec, btResult });
    eta.tick();

    onProgress?.({
      phase: 'validate',
      percent: 90 + Math.round(((i + 1) / topCandidates.length) * 10),
      done: i + 1,
      total: topCandidates.length,
      detail: abortedEarly
        ? `중단 후 현재까지 상위 결과 검증 중 (${i + 1}/${topCandidates.length})`
        : `실제 백테스트 엔진 교차 검증 중 (${i + 1}/${topCandidates.length})`,
      elapsedMs: (eta.getElapsedMs() + elapsedOffsetMs),
      estimatedRemainingMs: eta.estimatePhaseRemainingMs(i + 1, topCandidates.length, 1, 200),
      evaluatedCount,
    });
    await yieldToMain();
    eta.tick();
  }

  const { ranked: finalRankedRaw } = rankP720RatioCandidates(
    validated.map((v) => ({
      ...summarizeEnd2Hits(v.btResult.details),
      vec: v.vec,
      rank1: v.btResult.rankCounts.rank1,
      rank2: v.btResult.rankCounts.rank2,
      rank3: v.btResult.rankCounts.rank3,
      rank4: v.btResult.rankCounts.rank4,
      rank5: v.btResult.rankCounts.rank5,
      rank6: v.btResult.rankCounts.rank6,
      rank7: v.btResult.rankCounts.rank7,
      bonus: v.btResult.rankCounts.bonus,
      totalCost: v.btResult.totalCost,
      totalPrize: v.btResult.totalPrize,
    })),
    avgBaseHits,
    Boolean(opts.preferSimpleRatios),
  );
  const finalRanked = opts.preferSimpleRatios
    ? applyP720SimplicityBand(finalRankedRaw)
    : finalRankedRaw;

  const labelById = new Map(PREDICTOR_LIST.map((p) => [p.id, p.shortName]));
  const topResults: P720OptimizedRatioResult[] = finalRanked.slice(0, 3).map((item, idx) => {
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
      hitRounds: item.hitRounds,
    };
  });

  return {
    status: 'completed',
    mode,
    evaluatedCount,
    totalTheoreticalCombos,
    personalLockedOff,
    avgBaseHits,
    elapsedMs: (eta.getElapsedMs() + elapsedOffsetMs),
    ...(abortedEarly ? { abortedEarly: true } : {}),
    topResults,
    singleBaselines,
  };
}

// ───────────────────────── parallel search (Phase 9 I4) ─────────────────────────

/**
 * One worker's share of the parallel search. Every slice precomputes all training rounds (that
 * is cheap) and then evaluates its own contiguous part of the candidate list, so the result is
 * the same as the single-thread search.
 */
export class P720RatioSlice {
  readonly engine: P720RatioEngine;

  constructor(private readonly opts: P720RatioOptimizerOptions) {
    const engine = createP720RatioEngine(opts);
    if (!engine) throw new Error('nothing to search');
    this.engine = engine;
  }

  async precompute(onRound: (done: number) => void, shouldAbort?: () => boolean): Promise<boolean> {
    const lastYield = { t: performance.now() };
    for (let rIdx = 0; rIdx < this.engine.testedRounds; rIdx += 1) {
      if (shouldAbort?.()) return false;
      this.engine.precomputeRound(rIdx);
      if (performance.now() - lastYield.t >= YIELD_SLICE_MS || rIdx === this.engine.testedRounds - 1) {
        onRound(rIdx + 1);
        await yieldToMain();
        lastYield.t = performance.now();
      }
    }
    return true;
  }

  /** Evaluates the vectors in order; stops early (returning what is done) when asked to abort. */
  async evaluate(
    vecs: number[][],
    onCount: (done: number) => void,
    shouldAbort?: () => boolean,
  ): Promise<P720RatioRawMetrics[]> {
    const out: P720RatioRawMetrics[] = [];
    const lastYield = { t: performance.now() };
    for (let i = 0; i < vecs.length; i += 1) {
      if (shouldAbort?.()) break;
      out.push(this.engine.evaluateRatioVector(vecs[i]));
      if (performance.now() - lastYield.t >= YIELD_SLICE_MS || i === vecs.length - 1) {
        onCount(out.length);
        await yieldToMain();
        lastYield.t = performance.now();
      }
    }
    return out;
  }

  finish(
    collected: P720RatioRawMetrics[],
    info: { evaluatedCount: number; abortedEarly: boolean },
    onProgress?: (p: P720RatioOptimizerProgress) => void,
    shouldAbort?: () => boolean,
    elapsedOffsetMs = 0,
  ): Promise<P720RatioOptimizerOutput> {
    return finishP720RatioSearch(this.opts, this.engine, collected, info, onProgress, shouldAbort, elapsedOffsetMs);
  }
}

/** Where the parallel search runs its slices: Web Workers in the app, in-process slices in tests. */
export interface P720RatioSliceRunner {
  sliceCount: number;
  init: (slice: number, onRound: (done: number) => void) => Promise<boolean>;
  evaluate: (
    slice: number,
    vecs: number[][],
    onCount: (done: number) => void,
  ) => Promise<P720RatioRawMetrics[]>;
  finish: (
    collected: P720RatioRawMetrics[],
    info: { evaluatedCount: number; abortedEarly: boolean },
    onProgress: (p: P720RatioOptimizerProgress) => void,
    elapsedOffsetMs: number,
  ) => Promise<P720RatioOptimizerOutput>;
}

/** What the parallel path needs to know before it starts: the tested rounds and whether a time limit applies. */
export function outlineP720RatioSearch(
  opts: P720RatioOptimizerOptions,
): { testedRounds: number; usesTimeGuard: boolean } {
  const engine = createP720RatioEngine(opts);
  return {
    testedRounds: engine?.testedRounds ?? 0,
    usesTimeGuard:
      opts.maxDurationMs !== undefined && Number.isFinite(opts.maxDurationMs) && !opts.skipTimeGuard,
  };
}

function splitContiguous<T>(items: T[], parts: number): T[][] {
  const out: T[][] = [];
  const base = Math.floor(items.length / parts);
  const extra = items.length % parts;
  let start = 0;
  for (let i = 0; i < parts; i += 1) {
    const len = base + (i < extra ? 1 : 0);
    out.push(items.slice(start, start + len));
    start += len;
  }
  return out;
}

/** The same search as `optimizeP720RatiosAsync`, with the candidate list split over the runner's slices. */
export async function optimizeP720RatiosSliced(
  opts: P720RatioOptimizerOptions,
  runner: P720RatioSliceRunner,
  onProgress?: (p: P720RatioOptimizerProgress) => void,
  shouldAbort?: () => boolean,
  suffix = '',
): Promise<P720RatioOptimizerOutput> {
  const eta = new PauseAwareEtaTracker();
  const engine = createP720RatioEngine(opts);
  if (!engine) return { status: 'aborted' };
  const { testedRounds, K, mode, personalIdx } = engine;
  const n = runner.sliceCount;

  // 1) every slice precomputes all rounds
  eta.startPhase();
  const roundsDone = new Array<number>(n).fill(0);
  const ready = await Promise.all(
    roundsDone.map((_, i) =>
      runner.init(i, (done) => {
        roundsDone[i] = done;
        const slowest = Math.min(...roundsDone);
        onProgress?.({
          phase: 'precompute',
          percent: 5 + Math.round((slowest / testedRounds) * 20),
          done: slowest,
          total: testedRounds,
          detail: `알고리즘 원시 점수 사전 캐싱 중 (${slowest}/${testedRounds}회차)${suffix}`,
          elapsedMs: eta.getElapsedMs(),
        });
      }),
    ),
  );
  if (ready.some((ok) => !ok) || shouldAbort?.()) return { status: 'aborted' };

  // 2) search: one batch (exhaustive) or two (coarse grid, then zoom)
  const collected: P720RatioRawMetrics[] = [];
  let abortedEarly = false;
  const runBatch = async (
    vecs: number[][],
    basePct: number,
    spanPct: number,
    label: string,
  ): Promise<P720RatioRawMetrics[]> => {
    eta.startPhase();
    const parts = splitContiguous(vecs, n);
    const doneBy = new Array<number>(n).fill(0);
    const evaluatedBefore = collected.length;
    const results = await Promise.all(
      parts.map((part, i) =>
        part.length === 0
          ? Promise.resolve([] as P720RatioRawMetrics[])
          : runner.evaluate(i, part, (count) => {
              doneBy[i] = count;
              const done = doneBy.reduce((a, b) => a + b, 0);
              eta.tick();
              onProgress?.({
                phase: 'search',
                percent: basePct + Math.round((done / Math.max(1, vecs.length)) * spanPct),
                done,
                total: vecs.length,
                detail: `${label} (${done.toLocaleString()}/${vecs.length.toLocaleString()})${suffix}`,
                elapsedMs: eta.getElapsedMs(),
                estimatedRemainingMs: eta.estimatePhaseRemainingMs(done, vecs.length, 5, 350),
                evaluatedCount: evaluatedBefore + done,
              });
            }),
      ),
    );
    if (shouldAbort?.()) abortedEarly = true;
    return results.flat();
  };

  if (mode === 'exhaustive') {
    collected.push(
      ...(await runBatch(generateFivePctVectors(K), 25, 65, '5% 단위 전체 비율 완전 탐색 중')),
    );
  } else {
    const coarseVecs = generateCoarseTenPctVectors(K, 4);
    const coarseMetrics = await runBatch(coarseVecs, 25, 30, '1차 전역 격자(10% 단위) 스캔 중');
    collected.push(...coarseMetrics);
    if (!abortedEarly) {
      const zoomQueue = buildP720ZoomQueue(opts, personalIdx, coarseVecs, coarseMetrics);
      collected.push(...(await runBatch(zoomQueue, 55, 35, '2차 5% 정밀 격자 줌인 탐색 중')));
    }
  }

  if (collected.length === 0) return { status: 'aborted' };
  return runner.finish(
    collected,
    { evaluatedCount: collected.length, abortedEarly },
    (p) => onProgress?.({ ...p, detail: `${p.detail}${suffix}` }),
    eta.getElapsedMs(),
  );
}
