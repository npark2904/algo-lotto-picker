import { buildAdjacentDigitMatrix } from '../algorithms/markovSynergy';
import {
  evaluateCompositeFromResults,
  PREDICTOR_LIST,
} from '../algorithms/registry';
import {
  buildPositionalMasks,
  chooseGroupForTicket,
  generateSingleSixDigits,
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
    return { status: 'aborted' };
  }

  const totalTheoreticalCombos = countFivePctSimplexCombos(K);
  const mode: 'exhaustive' | 'zoom_grid' =
    totalTheoreticalCombos <= EXHAUSTIVE_LIMIT ? 'exhaustive' : 'zoom_grid';

  const virtualSlots: PurchaseSlotPlan[] = [
    {
      id: 'bt-slot-1',
      mode: opts.unitMode,
      count: Math.min(10, combosPerRound),
      presetId: 'current',
    },
    ...(combosPerRound > 10
      ? [
          {
            id: 'bt-slot-2',
            mode: opts.unitMode,
            count: combosPerRound - 10,
            presetId: 'current',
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

  const evaluateRatioVector = (vec: number[]): P720RatioRawMetrics => {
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
      const usedSuffix1Counts = new Int32Array(10);
      const usedSuffix2Keys = new Set<string>();
      let globalComboIdx = 0;

      for (let sIdx = 0; sIdx < virtualSlots.length; sIdx += 1) {
        const slot = virtualSlots[sIdx];
        for (let c = 0; c < slot.count; c += 1) {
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
            usedSuffix1Counts,
            usedSuffix2Keys,
            totalCombos: combosPerRound,
            samplingMode: 'top',
            rng: roundRng,
            comboOffset: globalComboIdx,
          });

          usedDigitKeys.add(digits.join(''));
          usedSuffix1Counts[digits[5]] += 1;
          usedSuffix2Keys.add(`${digits[4]}${digits[5]}`);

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

          globalComboIdx += 1;
        }
      }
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
    const tmpS1 = new Int32Array(10);
    const tmpS2 = new Set<string>();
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
        usedSuffix1Counts: tmpS1,
        usedSuffix2Keys: tmpS2,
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
      const { ranked: coarseRanked } = rankP720RatioCandidates(coarseMetrics);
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

  // Phase 4: Cross-validate Top candidates via actual runWalkForwardBacktest
  const { ranked: searchRanked, avgBaseHits } = rankP720RatioCandidates(collected);
  const validateLimit = abortedEarly ? 3 : 10;
  const topCandidates = searchRanked.slice(0, validateLimit);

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
      elapsedMs: eta.getElapsedMs(),
      estimatedRemainingMs: eta.estimatePhaseRemainingMs(i + 1, topCandidates.length, 1, 200),
      evaluatedCount,
    });
    await yieldToMain();
    eta.tick();
  }

  const { ranked: finalRanked } = rankP720RatioCandidates(
    validated.map((v) => ({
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
  );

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
  };
}
