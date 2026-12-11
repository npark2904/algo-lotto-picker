import {
  evaluateCompositeFromResults,
  getPresetDisplayLabel,
  isPresetDisabledWithoutPersonal,
  PREDICTOR_LIST,
  PREDICTOR_PRESETS,
  stripPersonalCondenser,
} from '../algorithms/registry';
import {
  selectSlipCombinations,
  spreadRequestKey,
  type PersonalQuota,
  type PlanSlipRequest,
} from '../algorithms/ticketGenerator';
import type {
  AlgorithmParams,
  BacktestResult,
  CombinationFilterConfig,
  CompositeEvaluation,
  CustomPreset,
  LottoDraw,
  ManualPickRecord,
  PeriodPreset,
  PersonalCondenserInput,
  PredictorEnabledMap,
  PredictorId,
  PredictorResult,
  PredictorWeights,
  PurchasePlan,
  SlipGroupKey,
} from '../types/lotto';
import { evaluateMatchRank } from '../utils/combinatorics';
import { getPersonalNumberFrequencies, normalizePersonalInput } from '../utils/personalInput';
import { getSlipGroupStats, normalizePurchasePlan } from '../utils/purchasePlan';
import {
  personalInputWithoutMarking,
  resolveRoundMarking,
  runWalkForwardBacktestAsync,
} from './backtest';
import { analyzeConvergence } from './convergence';
import { filterDrawsByPeriod } from './frequency';
import { analyzePersonalLuck } from './personalLuck';
import { PauseAwareEtaTracker } from '../utils/optimizerTiming';
import { SpreadRoundEvaluator, type RoundSlipChoice } from './planRoundEvaluator';

export type OptimizerPhase = 'benchmark' | 'precompute' | 'search' | 'validate';

export interface OptimizerProgress {
  phase: OptimizerPhase;
  percent: number;
  done: number;
  total: number;
  detail: string;
  elapsedMs?: number;
  estimatedRemainingMs?: number;
  evaluatedCount?: number;
}

export interface LottoCandidatePreset {
  id: string;
  label: string;
  weights: PredictorWeights;
  enabled: PredictorEnabledMap;
  isCustom: boolean;
}

export interface LottoRawMetrics {
  presetIdxs: number[];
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

export interface LottoScoredCandidate extends LottoRawMetrics {
  baseHits: number;
  tier: 1 | 2;
  score: number;
  avgMatches: number;
}

export interface LottoOptimizedComboResult {
  rank: number;
  presetIds: string[];
  presetLabels: string[];
  backtestResult: BacktestResult;
  baseHits: number;
  avgBaseHits: number;
  tier: 1 | 2;
  score: number;
  /** What the search itself measured for this combination (equals backtestResult when the engine paths agree). */
  searchMetrics?: LottoRawMetrics;
}

export interface LottoOptimizerOptions {
  allDraws: LottoDraw[];
  testRoundCount: number;
  includeBonus: boolean;
  periodPreset?: Exclude<PeriodPreset, 'custom'>;
  weights: PredictorWeights;
  enabledMap: PredictorEnabledMap;
  params: AlgorithmParams;
  filter: CombinationFilterConfig;
  personalInput?: PersonalCondenserInput;
  manualPickHistory?: ManualPickRecord[];
  purchasePlan: PurchasePlan;
  customPresets?: CustomPreset[];
  candidatePresetIds?: string[];
  excludePersonalPresetsIfEmpty?: boolean;
  maxDurationMs?: number;
  skipTimeGuard?: boolean;
}

export type LottoOptimizerOutput =
  | {
      status: 'completed';
      /** spread_local: spread arrangement, slip-by-slip improvement from the best single strategy. */
      mode: 'independent' | 'exhaustive' | 'beam_local' | 'spread_local';
      evaluatedCount: number;
      totalPermutations: number;
      avgBaseHits: number;
      elapsedMs: number;
      abortedEarly?: boolean;
      topResults: LottoOptimizedComboResult[];
    }
  | {
      status: 'timeout_predicted';
      estimatedSeconds: number;
      totalPermutations: number;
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

const EXHAUSTIVE_LIMIT = 500_000;
/** Spread: exhaustive search while Σ P^d (slip arrangements per round) stays within this. */
const SPREAD_EXHAUSTIVE_PUSH_LIMIT = 300;
/** Spread: passes of slip-by-slip improvement. */
const SPREAD_LOCAL_PASSES = 2;
const DEFAULT_LOCAL_REFINEMENT_CAP_MS = 45_000;
const YIELD_SLICE_MS = 10;

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, 0);
  });
}

async function maybeYield(lastYield: { t: number }): Promise<void> {
  const now = performance.now();
  if (now - lastYield.t >= YIELD_SLICE_MS) {
    await yieldToMain();
    lastYield.t = performance.now();
  }
}

export function buildLottoCandidatePresets(
  customPresets: CustomPreset[] = [],
  candidatePresetIds?: string[],
): LottoCandidatePreset[] {
  const all: LottoCandidatePreset[] = [
    ...PREDICTOR_PRESETS.map((p) => ({
      id: p.id,
      label: p.label,
      weights: p.weights,
      enabled: p.enabled,
      isCustom: false,
    })),
    ...customPresets.map((cp) => ({
      id: cp.id,
      label: cp.label,
      weights: cp.weights,
      enabled: cp.enabled,
      isCustom: true,
    })),
  ];
  if (!candidatePresetIds || candidatePresetIds.length === 0) {
    return all;
  }
  const allow = new Set(candidatePresetIds);
  const filtered = all.filter((p) => allow.has(p.id));
  return filtered.length > 0 ? filtered : all;
}

/**
 * 정렬: 당첨 회차 수(hitRounds) 내림차순이 먼저이고, 같으면 아래 2계층 기준을 따른다.
 * 2계층(Tier) 자격 게이트 목적 함수:
 * - 기본 체력(4등 + 5등)이 탐색 평균(avgBaseHits) 이상인 조합(Tier 1)을 미달 조합(Tier 2)보다 무조건 우선한다.
 * - 동일 Tier 내부에서는 1·2·3등 상위 보너스와 4·5등 안정성, 평균 일치 개수를 균형 있게 평가한다.
 */
export function rankLottoOptimizerCandidates(
  candidates: LottoRawMetrics[],
  explicitAvgBaseHits?: number,
): { ranked: LottoScoredCandidate[]; avgBaseHits: number } {
  if (candidates.length === 0) {
    return { ranked: [], avgBaseHits: 0 };
  }
  const avgBaseHits =
    explicitAvgBaseHits !== undefined
      ? explicitAvgBaseHits
      : candidates.reduce((acc, c) => acc + c.rank4 + c.rank5, 0) / candidates.length;

  const hasTier1 = candidates.some((c) => c.rank4 + c.rank5 >= avgBaseHits);

  const scored: LottoScoredCandidate[] = candidates.map((c) => {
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
    return {
      ...c,
      baseHits,
      tier,
      score,
      avgMatches,
    };
  });

  scored.sort((a, b) => {
    const hitDiff = (b.hitRounds ?? 0) - (a.hitRounds ?? 0);
    if (hitDiff !== 0) return hitDiff;
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (Math.abs(b.score - a.score) > 1e-9) return b.score - a.score;
    return b.baseHits - a.baseHits;
  });

  return { ranked: scored, avgBaseHits };
}

interface SlipMeta {
  slipIndex: number;
  profileIdx: number;
  allowSameWithOthers: boolean;
  groupCounts: number[];
  totalGroups: number;
  totalGames: number;
}

interface ProfilePrecomputeEntry {
  comboIds: Int32Array;
  ranks: Uint8Array;
  matches: Uint8Array;
}

interface SpreadPrecomputeEntry {
  key: string;
  req: Omit<PlanSlipRequest, 'allowSameWithOthers'>;
}

/** Never mutated (selectSlipCombinations only reads takenKeys). */
const NO_TAKEN_KEYS = new Set<string>();

export async function optimizeLottoStrategiesAsync(
  opts: LottoOptimizerOptions,
  onProgress?: (p: OptimizerProgress) => void,
  shouldAbort?: () => boolean,
): Promise<LottoOptimizerOutput> {
  const eta = new PauseAwareEtaTracker();
  const lastYield = { t: performance.now() };
  const explicitMaxDurationMs =
    opts.maxDurationMs !== undefined && Number.isFinite(opts.maxDurationMs)
      ? opts.maxDurationMs
      : undefined;
  const normalizedPersonal = normalizePersonalInput(opts.personalInput);
  const { uniqueA, uniqueB } = getPersonalNumberFrequencies(normalizedPersonal);
  const setA = new Set(uniqueA);
  const cleanB = uniqueB.filter((n) => !setA.has(n));
  const hasStep1Picks = uniqueA.length > 0 || cleanB.length > 0;
  let presets = buildLottoCandidatePresets(opts.customPresets, opts.candidatePresetIds);
  if (opts.excludePersonalPresetsIfEmpty && !hasStep1Picks) {
    const filtered = presets
      .filter((p) => !isPresetDisabledWithoutPersonal(p.id, p.weights, p.enabled, false))
      .map((p) => {
        if (p.id === 'balanced') {
          const cleaned = stripPersonalCondenser(p.weights, p.enabled);
          return {
            ...p,
            label: getPresetDisplayLabel(p.id, p.label, false),
            weights: cleaned.weights,
            enabled: cleaned.enabledMap,
          };
        }
        return p;
      });
    if (filtered.length > 0) presets = filtered;
  }
  const P = presets.length;
  const normalizedPlan = normalizePurchasePlan(opts.purchasePlan);
  const slips = normalizedPlan.slips;
  const S = slips.length;

  const sorted = [...opts.allDraws].sort((a, b) => a.round - b.round);
  const minHistory = Math.min(60, Math.max(20, Math.floor(sorted.length * 0.25)));
  const maxTestable = Math.max(0, sorted.length - minHistory);
  const testedRounds = Math.min(opts.testRoundCount, maxTestable);
  const startIdx = sorted.length - testedRounds;

  if (testedRounds <= 0 || S <= 0 || P <= 0) {
    return { status: 'aborted' };
  }

  const anyPresetUsesPersonal = presets.some(
    (p) => Boolean(p.enabled.personalCondenser && (p.weights.personalCondenser ?? 0) > 0),
  );
  const presetsWithoutPersonal = presets.map((p) => {
    const cleaned = stripPersonalCondenser(p.weights, p.enabled);
    return { ...p, weights: cleaned.weights, enabled: cleaned.enabledMap };
  });

  // Deduplicate slip constraint profiles
  const profileKeyToIdx = new Map<string, number>();
  const profiles: {
    rows: SlipGroupKey[];
    groupCounts: number[];
    fixed: number[];
    excluded: number[];
    params: AlgorithmParams;
    filter: CombinationFilterConfig;
  }[] = [];

  const slipMetas: SlipMeta[] = slips.map((slip, sIdx) => {
    const fixed = (slip.fixedNumbers ?? []).filter((n) => n >= 1 && n <= 45).slice(0, 6);
    const excluded = [...(slip.excludedNumbers ?? [])].sort((a, b) => a - b);
    const slipParams = slip.customParams ?? opts.params;
    const slipFilter = slip.customFilterConfig ?? opts.filter;
    const groupStats = getSlipGroupStats(slip.rows);
    const priorityGroups = [...groupStats].sort(
      (a, b) => b.count - a.count || a.firstIdx - b.firstIdx,
    );
    const groupCounts = priorityGroups.map((g) => g.count);
    const key = JSON.stringify({
      g: groupCounts.length,
      f: fixed,
      e: excluded,
      p: slipParams,
      fl: slipFilter,
    });
    let profileIdx = profileKeyToIdx.get(key);
    if (profileIdx === undefined) {
      profileIdx = profiles.length;
      profileKeyToIdx.set(key, profileIdx);
      profiles.push({
        rows: slip.rows,
        groupCounts,
        fixed,
        excluded,
        params: slipParams,
        filter: slipFilter,
      });
    }
    return {
      slipIndex: sIdx,
      profileIdx,
      allowSameWithOthers: Boolean(slip.allowSameNumbersWithOtherSets),
      groupCounts,
      totalGroups: groupCounts.length,
      totalGames: slip.rows.length,
    };
  });

  const totalDistinctGroupsAllSlips = slipMetas.reduce((acc, m) => acc + m.totalGroups, 0);
  const topKPerEntry = Math.min(80, Math.max(5, totalDistinctGroupsAllSlips + 5));
  const totalGamesPerRound = slipMetas.reduce((acc, m) => acc + m.totalGames, 0);
  const totalGamesAllRounds = totalGamesPerRound * testedRounds;

  const allAllowDup = slipMetas.every((m) => m.allowSameWithOthers);
  const totalPermutations = Math.pow(P, S);
  const arrangement = normalizedPlan.arrangement;
  const isSpread = arrangement?.mode === 'spread';
  // spread: every evaluated plan is arranged again from the first changed slip, so the exhaustive
  // search is affordable only while its tree of slip arrangements stays small
  let spreadExhaustivePushes = 0;
  for (let d = 1, pw = 1; d <= S && spreadExhaustivePushes <= SPREAD_EXHAUSTIVE_PUSH_LIMIT; d += 1) {
    pw *= P;
    spreadExhaustivePushes += pw;
  }
  const mode: 'independent' | 'exhaustive' | 'beam_local' | 'spread_local' = allAllowDup
    ? 'independent'
    : isSpread
      ? spreadExhaustivePushes <= SPREAD_EXHAUSTIVE_PUSH_LIMIT
        ? 'exhaustive'
        : 'spread_local'
      : totalPermutations <= EXHAUSTIVE_LIMIT
        ? 'exhaustive'
        : 'beam_local';
  const spreadLocalPushes = P * S + SPREAD_LOCAL_PASSES * (P - 1) * ((S * (S + 1)) / 2);

  // Combo ID registry
  const comboStrToId = new Map<string, number>();
  let nextComboId = 1;
  const getComboId = (nums: number[]): number => {
    const key = nums.join(',');
    let id = comboStrToId.get(key);
    if (id === undefined) {
      id = nextComboId++;
      comboStrToId.set(key, id);
    }
    return id;
  };

  // Precompute table: table[rIdx][profileIdx][presetIdx]
  const table: ProfilePrecomputeEntry[][][] = Array.from({ length: testedRounds }, () =>
    Array.from({ length: profiles.length }, () => new Array<ProfilePrecomputeEntry>(P)),
  );
  // Spread arrangement: a slip's games depend on the slips before it (shared coverage state),
  // so the slip requests are kept and plans are arranged per round (SpreadRoundEvaluator).
  const spreadTable: SpreadPrecomputeEntry[][][] = isSpread
    ? Array.from({ length: testedRounds }, () =>
        Array.from({ length: profiles.length }, () => new Array<SpreadPrecomputeEntry>(P)),
      )
    : [];
  const spreadEvaluators: SpreadRoundEvaluator[] = [];

  const precomputeRound = (rIdx: number) => {
    const absIdx = startIdx + rIdx;
    const target = sorted[absIdx];
    const history = sorted.slice(0, absIdx);
    const filteredHistory = filterDrawsByPeriod(history, {
      preset: opts.periodPreset ?? '1y',
    });

    // same rule as runWalkForwardBacktest: without a marking for the round, personalCondenser is left out
    const roundMarking = anyPresetUsesPersonal
      ? resolveRoundMarking(normalizedPersonal)
      : null;
    // Step 1 excluded numbers always apply (live generation and the backtest do the same)
    const roundPersonal = roundMarking ?? personalInputWithoutMarking(normalizedPersonal);

    const pastManualPicks = anyPresetUsesPersonal
      ? (opts.manualPickHistory ?? []).filter((rec) => rec.targetRound < target.round)
      : [];
    const roundPersonalLuck =
      pastManualPicks.length > 0 ? analyzePersonalLuck(pastManualPicks, history) : null;

    const { uniqueA: rA, uniqueB: rB } = getPersonalNumberFrequencies(roundPersonal);
    const rSetA = new Set(rA);
    const rCleanB = rB.filter((n) => !rSetA.has(n));
    const rSetB = new Set(rCleanB);
    const roundHasPersonal = rA.length > 0 || rCleanB.length > 0;
    const baseExcludedSet = new Set(roundPersonal.excluded);

    const convCache = new Map<string, ReturnType<typeof analyzeConvergence>>();
    const predCache = new Map<string, PredictorResult>();
    const evalCache = new Map<string, CompositeEvaluation>();

    const getConv = (tol: number, winOverride: number | null | undefined, needed: boolean) => {
      if (!needed) return analyzeConvergence([], opts.includeBonus, tol, null);
      const cKey = `${tol}:${winOverride ?? 'auto'}`;
      let c = convCache.get(cKey);
      if (!c) {
        c = analyzeConvergence(history, opts.includeBonus, tol, winOverride);
        convCache.set(cKey, c);
      }
      return c;
    };

    for (let profIdx = 0; profIdx < profiles.length; profIdx += 1) {
      const prof = profiles[profIdx];
      const slipFixedSet = new Set(prof.fixed);
      const slipExcludedSet = new Set(
        [...baseExcludedSet, ...prof.excluded].filter((n) => !slipFixedSet.has(n)),
      );
      const basePool = Array.from({ length: 45 }, (_, i) => i + 1).filter(
        (n) => !slipExcludedSet.has(n),
      );
      const effectivePool =
        basePool.length >= 6 ? basePool : Array.from({ length: 45 }, (_, i) => i + 1);
      const paramsKey = JSON.stringify(prof.params);

      for (let pIdx = 0; pIdx < P; pIdx += 1) {
        const preset = roundHasPersonal ? presets[pIdx] : presetsWithoutPersonal[pIdx];
        const usePersonal = Boolean(
          roundHasPersonal &&
            preset.enabled.personalCondenser &&
            (preset.weights.personalCondenser ?? 0) > 0,
        );
        const evalKey = `${pIdx}:${paramsKey}:${usePersonal ? 'p1' : 'p0'}`;
        let evaluation = evalCache.get(evalKey);
        if (!evaluation) {
          const results: Partial<Record<PredictorId, PredictorResult>> = {};
          for (const predictor of PREDICTOR_LIST) {
            const isActive = Boolean(
              preset.enabled[predictor.id] && (preset.weights[predictor.id] ?? 0) > 0,
            );
            if (!isActive) continue;
            const pKey = `${predictor.id}:${paramsKey}:${
              predictor.id === 'personalCondenser' ? (usePersonal ? 'p1' : 'p0') : 'stat'
            }`;
            let predRes = predCache.get(pKey);
            if (!predRes) {
              const needsConv =
                predictor.id === 'meanReversion' || predictor.id === 'personalCondenser';
              const conv = getConv(
                prof.params.tolerancePct,
                prof.params.convergenceWindowOverride,
                needsConv,
              );
              predRes = predictor.evaluate({
                allDraws: history,
                filteredDraws: filteredHistory,
                includeBonus: opts.includeBonus,
                convergence: conv,
                personalInput: usePersonal ? roundPersonal : EMPTY_PERSONAL,
                personalLuck: usePersonal ? roundPersonalLuck : null,
                params: prof.params,
              });
              predCache.set(pKey, predRes);
            }
            results[predictor.id] = predRes;
          }
          evaluation = evaluateCompositeFromResults(results, preset.weights, preset.enabled);
          evalCache.set(evalKey, evaluation);
        }

        const scores = evaluation.compositeScores;
        const sortedPool = [...effectivePool].sort((a, b) => {
          const diff = (scores[b] ?? 50) - (scores[a] ?? 50);
          return Math.abs(diff) > 1e-9 ? diff : a - b;
        });

        let quota: PersonalQuota | null = null;
        if (usePersonal) {
          const minA = rA.length > 0 ? Math.min(roundPersonal.pickMinA, rA.length) : 0;
          const maxA = rA.length > 0 ? Math.min(roundPersonal.pickMaxA, rA.length) : 0;
          const rawMinB = rCleanB.length > 0 ? Math.min(roundPersonal.pickMinB, rCleanB.length) : 0;
          const minB = Math.min(rawMinB, Math.max(0, 6 - minA));
          const maxB =
            rCleanB.length > 0
              ? Math.max(minB, Math.min(roundPersonal.pickMaxB, rCleanB.length))
              : 0;
          quota = {
            setA: rSetA,
            setB: rSetB,
            minA,
            maxA: Math.max(minA, maxA),
            minB,
            maxB,
          };
        }

        if (isSpread) {
          const req: Omit<PlanSlipRequest, 'allowSameWithOthers'> = {
            count: prof.groupCounts.length,
            sortedPool,
            scores,
            filter: prof.filter,
            personalQuota: quota,
            fixedNumbers: prof.fixed,
          };
          spreadTable[rIdx][profIdx][pIdx] = {
            key: spreadRequestKey({ ...req, takenKeys: NO_TAKEN_KEYS, arrangement }) ?? '',
            req,
          };
          continue;
        }

        const topCombos = selectSlipCombinations({
          count: topKPerEntry,
          sortedPool,
          scores,
          filter: prof.filter,
          takenKeys: NO_TAKEN_KEYS,
          personalQuota: quota,
          fixedNumbers: prof.fixed,
        });

        const len = topCombos.length;
        const comboIds = new Int32Array(len);
        const ranks = new Uint8Array(len);
        const matches = new Uint8Array(len);
        for (let k = 0; k < len; k += 1) {
          const item = topCombos[k];
          comboIds[k] = getComboId(item.numbers);
          const mr = evaluateMatchRank(item.numbers, target.numbers, target.bonus);
          ranks[k] = mr.rank ?? 0;
          matches[k] = mr.matchCount;
        }
        table[rIdx][profIdx][pIdx] = { comboIds, ranks, matches };
      }
    }
    if (isSpread) {
      spreadEvaluators[rIdx] = new SpreadRoundEvaluator(
        arrangement,
        target,
        slipMetas.map((m) => m.groupCounts),
        slipMetas.map((m) => m.allowSameWithOthers),
      );
    }
  };

  const spreadChoices = (rIdx: number, presetIdxs: number[], limitSlips: number): RoundSlipChoice[] => {
    const choices: RoundSlipChoice[] = new Array(limitSlips);
    for (let s = 0; s < limitSlips; s += 1) {
      const meta = slipMetas[s];
      const entry = spreadTable[rIdx][meta.profileIdx][presetIdxs[s]];
      choices[s] = {
        key: entry.key,
        build: () => ({ ...entry.req, allowSameWithOthers: meta.allowSameWithOthers }),
      };
    }
    return choices;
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

    const estPrecomputeMs = benchPreMs * testedRounds;
    let estSearchMs: number;
    if (isSpread) {
      // one full plan arrangement of round 0, then the planned number of slip arrangements
      const t0 = performance.now();
      spreadEvaluators[0].evaluate(spreadChoices(0, new Array<number>(S).fill(0), S));
      const perSlipMs = Math.max(0.05, (performance.now() - t0) / S);
      const pushesPerRound =
        mode === 'independent' ? S * P : mode === 'exhaustive' ? spreadExhaustivePushes : spreadLocalPushes;
      estSearchMs = pushesPerRound * perSlipMs * testedRounds;
    } else {
      const plannedEvals =
        mode === 'independent' ? S * P : mode === 'exhaustive' ? totalPermutations : 60_000;
      const estPerEvalMs = Math.max(0.002, 0.0008 * S * testedRounds);
      estSearchMs = plannedEvals * estPerEvalMs;
    }
    const estValidateMs = Math.min(10, totalPermutations) * benchPreMs * 0.4;
    const estimatedTotalMs = estPrecomputeMs + estSearchMs + estValidateMs;

    if (estimatedTotalMs > explicitMaxDurationMs) {
      const estimatedSeconds = Math.ceil(estimatedTotalMs / 1000);
      return {
        status: 'timeout_predicted',
        estimatedSeconds,
        totalPermutations: Number.isFinite(totalPermutations) ? totalPermutations : Number.MAX_SAFE_INTEGER,
        message: `현재 설정 기준 예상 소요 시간이 약 ${estimatedSeconds}초(1분 초과)입니다. 검증 회차, 용지 수, 또는 탐색에 포함할 프리셋 수를 줄여주세요.`,
      };
    }
  } else {
    precomputeRound(0);
  }

  // Phase 2: Precompute remaining rounds
  eta.startPhase();
  onProgress?.({
    phase: 'precompute',
    percent: 5,
    done: 1,
    total: testedRounds,
    detail: `회차별 전략 후보 사전 계산 중 (1/${testedRounds}회차)`,
    elapsedMs: eta.getElapsedMs(),
  });
  for (let rIdx = 1; rIdx < testedRounds; rIdx += 1) {
    if (shouldAbort?.()) return { status: 'aborted' };
    precomputeRound(rIdx);
    eta.tick();
    const pct = 5 + Math.round(((rIdx + 1) / testedRounds) * 35);
    onProgress?.({
      phase: 'precompute',
      percent: pct,
      done: rIdx + 1,
      total: testedRounds,
      detail: `회차별 전략 후보 사전 계산 중 (${rIdx + 1}/${testedRounds}회차)`,
      elapsedMs: eta.getElapsedMs(),
      estimatedRemainingMs: eta.estimatePhaseRemainingMs(rIdx, testedRounds - 1, 2, 250),
    });
    await maybeYield(lastYield);
    eta.tick();
  }

  // Stamp array for O(1) duplicate avoidance
  let usedStamp = new Uint32Array(nextComboId + 16);
  let stampCounter = 1;

  /** Spread arrangement: arranges the plan per round exactly as generateTickets does. */
  const evaluateSpread = (presetIdxs: number[], limitSlips = S, onlySlip?: number): LottoRawMetrics => {
    const m: LottoRawMetrics = {
      presetIdxs: onlySlip === undefined ? [...presetIdxs] : [presetIdxs[onlySlip]],
      hitRounds: 0,
      rank1: 0,
      rank2: 0,
      rank3: 0,
      rank4: 0,
      rank5: 0,
      miss: 0,
      totalMatches: 0,
      totalGames: 0,
    };
    let gamesPerRound = 0;
    if (onlySlip !== undefined) gamesPerRound = slipMetas[onlySlip].totalGames;
    else for (let s = 0; s < limitSlips; s += 1) gamesPerRound += slipMetas[s].totalGames;
    for (let rIdx = 0; rIdx < testedRounds; rIdx += 1) {
      const t = spreadEvaluators[rIdx].evaluate(
        spreadChoices(rIdx, presetIdxs, onlySlip === undefined ? limitSlips : onlySlip + 1),
        onlySlip === undefined ? limitSlips : onlySlip + 1,
        onlySlip,
      );
      m.rank1 += t.rank1;
      m.rank2 += t.rank2;
      m.rank3 += t.rank3;
      m.rank4 += t.rank4;
      m.rank5 += t.rank5;
      m.miss += t.miss;
      m.totalMatches += t.totalMatches;
      if (t.won) m.hitRounds! += 1;
    }
    m.totalGames = gamesPerRound * testedRounds;
    return m;
  };

  const evaluatePermutation = (presetIdxs: number[], limitSlips = S): LottoRawMetrics => {
    if (isSpread) return evaluateSpread(presetIdxs, limitSlips);
    let rank1 = 0;
    let rank2 = 0;
    let rank3 = 0;
    let rank4 = 0;
    let rank5 = 0;
    let miss = 0;
    let totalMatches = 0;
    let partialGames = 0;
    let hitRounds = 0;

    for (let rIdx = 0; rIdx < testedRounds; rIdx += 1) {
      const winsBefore = rank1 + rank2 + rank3 + rank4 + rank5;
      stampCounter += 1;
      if (stampCounter >= 0xfffffffe) {
        usedStamp.fill(0);
        stampCounter = 1;
      }
      const roundTable = table[rIdx];

      for (let s = 0; s < limitSlips; s += 1) {
        const meta = slipMetas[s];
        const entry = roundTable[meta.profileIdx][presetIdxs[s]];
        const cIds = entry.comboIds;
        const cLen = cIds.length;
        const allowDup = meta.allowSameWithOthers;
        const gCounts = meta.groupCounts;
        const gLen = gCounts.length;
        partialGames += meta.totalGames;

        let cursor = 0;
        for (let g = 0; g < gLen; g += 1) {
          const mult = gCounts[g];
          let pickedIdx = -1;
          if (allowDup) {
            pickedIdx = cursor < cLen ? cursor : cLen - 1;
            cursor += 1;
          } else {
            while (cursor < cLen) {
              const cid = cIds[cursor];
              if (usedStamp[cid] !== stampCounter) {
                pickedIdx = cursor;
                cursor += 1;
                break;
              }
              cursor += 1;
            }
            if (pickedIdx === -1 && cLen > 0) {
              pickedIdx = cLen - 1;
            }
          }
          if (pickedIdx >= 0) {
            const cid = cIds[pickedIdx];
            usedStamp[cid] = stampCounter;
            const rk = entry.ranks[pickedIdx];
            const mc = entry.matches[pickedIdx];
            totalMatches += mc * mult;
            if (rk === 1) rank1 += mult;
            else if (rk === 2) rank2 += mult;
            else if (rk === 3) rank3 += mult;
            else if (rk === 4) rank4 += mult;
            else if (rk === 5) rank5 += mult;
            else miss += mult;
          }
        }
      }
      if (rank1 + rank2 + rank3 + rank4 + rank5 > winsBefore) hitRounds += 1;
    }

    return {
      presetIdxs: [...presetIdxs],
      hitRounds,
      rank1,
      rank2,
      rank3,
      rank4,
      rank5,
      miss,
      totalMatches,
      totalGames: limitSlips === S ? totalGamesAllRounds : partialGames,
    };
  };

  // Phase 3: Search
  const collected: LottoRawMetrics[] = [];
  let evaluatedCount = 0;
  let abortedEarly = false;

  if (mode === 'independent') {
    eta.startPhase();
    const bestPerSlip: number[] = [];
    for (let s = 0; s < S; s += 1) {
      if (shouldAbort?.()) {
        abortedEarly = true;
        break;
      }
      const singleSlipCands: LottoRawMetrics[] = [];
      for (let p = 0; p < P; p += 1) {
        if (shouldAbort?.()) {
          abortedEarly = true;
          break;
        }
        const arr = new Array<number>(S).fill(0);
        arr[s] = p;
        if (isSpread) {
          singleSlipCands.push(evaluateSpread(arr, S, s));
          evaluatedCount += 1;
          eta.tick();
          await maybeYield(lastYield);
          continue;
        }
        // Evaluate only slip s independently
        let hitRounds = 0;
        let rank1 = 0;
        let rank2 = 0;
        let rank3 = 0;
        let rank4 = 0;
        let rank5 = 0;
        let miss = 0;
        let totalMatches = 0;
        const meta = slipMetas[s];
        for (let rIdx = 0; rIdx < testedRounds; rIdx += 1) {
          const entry = table[rIdx][meta.profileIdx][p];
          const winsBefore = rank1 + rank2 + rank3 + rank4 + rank5;
          for (let g = 0; g < meta.groupCounts.length && g < entry.comboIds.length; g += 1) {
            const mult = meta.groupCounts[g];
            const rk = entry.ranks[g];
            totalMatches += entry.matches[g] * mult;
            if (rk === 1) rank1 += mult;
            else if (rk === 2) rank2 += mult;
            else if (rk === 3) rank3 += mult;
            else if (rk === 4) rank4 += mult;
            else if (rk === 5) rank5 += mult;
            else miss += mult;
          }
          if (rank1 + rank2 + rank3 + rank4 + rank5 > winsBefore) hitRounds += 1;
        }
        singleSlipCands.push({
          presetIdxs: [p],
          hitRounds,
          rank1,
          rank2,
          rank3,
          rank4,
          rank5,
          miss,
          totalMatches,
          totalGames: meta.totalGames * testedRounds,
        });
        evaluatedCount += 1;
        eta.tick();
      }
      if (singleSlipCands.length > 0) {
        const { ranked } = rankLottoOptimizerCandidates(singleSlipCands);
        bestPerSlip.push(ranked[0]?.presetIdxs[0] ?? 0);
      } else {
        bestPerSlip.push(0);
      }
      onProgress?.({
        phase: 'search',
        percent: 40 + Math.round(((s + 1) / S) * 50),
        done: s + 1,
        total: S,
        detail: `용지별 독립 최적 전략 탐색 중 (${s + 1}/${S}번 용지)`,
        elapsedMs: eta.getElapsedMs(),
        estimatedRemainingMs: eta.estimatePhaseRemainingMs(s + 1, S, 1, 250),
        evaluatedCount,
      });
      if (abortedEarly) break;
    }
    while (bestPerSlip.length < S) bestPerSlip.push(0);
    collected.push(evaluatePermutation(bestPerSlip));
  } else if (mode === 'spread_local') {
    // Spread arrangement: every slip on the best single strategy first, then one slip at a time
    // (front to back, so only the changed slip and the ones after it are arranged again).
    const seen = new Map<string, LottoRawMetrics>();
    const evaluateOnce = (idxs: number[]) => {
      const key = idxs.join(',');
      if (seen.has(key)) return;
      seen.set(key, evaluatePermutation(idxs));
      evaluatedCount += 1;
      eta.tick();
    };
    const totalSteps = P + SPREAD_LOCAL_PASSES * S;
    let step = 0;
    const reportStep = (detail: string) => {
      step += 1;
      onProgress?.({
        phase: 'search',
        percent: 40 + Math.round((Math.min(step, totalSteps) / totalSteps) * 50),
        done: Math.min(step, totalSteps),
        total: totalSteps,
        detail,
        elapsedMs: eta.getElapsedMs(),
        estimatedRemainingMs: eta.estimatePhaseRemainingMs(step, totalSteps, 1, 250),
        evaluatedCount,
      });
    };
    eta.startPhase();

    for (let p = 0; p < P; p += 1) {
      if (shouldAbort?.()) {
        abortedEarly = true;
        break;
      }
      evaluateOnce(new Array<number>(S).fill(p));
      reportStep(`모든 용지 같은 전략으로 비교 중 (${p + 1}/${P})`);
      await maybeYield(lastYield);
    }

    const localBudgetMs =
      explicitMaxDurationMs !== undefined
        ? Math.max(2000, explicitMaxDurationMs - eta.getElapsedMs() - 4000)
        : DEFAULT_LOCAL_REFINEMENT_CAP_MS;
    const localStart = performance.now();
    let cur =
      seen.size > 0
        ? [...rankLottoOptimizerCandidates(Array.from(seen.values())).ranked[0].presetIdxs]
        : new Array<number>(S).fill(0);
    let outOfBudget = false;
    for (let pass = 0; pass < SPREAD_LOCAL_PASSES && !abortedEarly && !outOfBudget; pass += 1) {
      let changed = false;
      for (let s = 0; s < S && !abortedEarly && !outOfBudget; s += 1) {
        for (let p = 0; p < P; p += 1) {
          if (shouldAbort?.()) {
            abortedEarly = true;
            break;
          }
          if (performance.now() - localStart > localBudgetMs) {
            outOfBudget = true;
            break;
          }
          if (p === cur[s]) continue;
          const cand = [...cur];
          cand[s] = p;
          evaluateOnce(cand);
          await maybeYield(lastYield);
        }
        const best = rankLottoOptimizerCandidates(Array.from(seen.values())).ranked[0];
        if (best && best.presetIdxs.join(',') !== cur.join(',')) {
          cur = [...best.presetIdxs];
          changed = true;
        }
        reportStep(`분산 배치 기준 용지별 전략 개선 중 (${pass + 1}회차 · ${s + 1}/${S}번 용지)`);
      }
      if (!changed) break;
    }
    collected.push(...seen.values());
  } else if (mode === 'exhaustive') {
    const cur = new Array<number>(S).fill(0);
    const total = Math.round(totalPermutations);
    eta.startPhase();

    // Iterative odometer over P^S permutations
    let done = false;
    while (!done) {
      if (shouldAbort?.()) {
        abortedEarly = true;
        break;
      }
      collected.push(evaluatePermutation(cur));
      evaluatedCount += 1;
      eta.tick();

      if (performance.now() - lastYield.t >= YIELD_SLICE_MS || evaluatedCount === total) {
        const pct = 40 + Math.round((evaluatedCount / total) * 50);
        onProgress?.({
          phase: 'search',
          percent: pct,
          done: evaluatedCount,
          total,
          detail: `전체 조합 완전 탐색 중 (${evaluatedCount.toLocaleString()}/${total.toLocaleString()})`,
          elapsedMs: eta.getElapsedMs(),
          estimatedRemainingMs: eta.estimatePhaseRemainingMs(evaluatedCount, total, 5, 350),
          evaluatedCount,
        });
        await yieldToMain();
        eta.tick();
        lastYield.t = performance.now();
      }

      let pos = S - 1;
      while (pos >= 0) {
        cur[pos] += 1;
        if (cur[pos] < P) break;
        cur[pos] = 0;
        pos -= 1;
      }
      if (pos < 0) done = true;
    }
  } else {
    // Large-scale: Pareto + Preset Quota Beam Search + Multi-start Pair 2-opt & Swap
    const BEAM_WIDTH = 600;
    let beam: { idxs: number[]; metrics: LottoRawMetrics }[] = [];
    eta.startPhase();

    for (let p = 0; p < P; p += 1) {
      if (shouldAbort?.()) {
        abortedEarly = true;
        break;
      }
      const prefix = [p];
      beam.push({ idxs: prefix, metrics: evaluatePermutation(prefix, 1) });
      evaluatedCount += 1;
      eta.tick();
    }

    const bestSinglePreset =
      beam.length > 0
        ? (rankLottoOptimizerCandidates(beam.map((b) => b.metrics)).ranked[0]?.presetIdxs[0] ?? 0)
        : 0;

    for (let s = 1; s < S && !abortedEarly; s += 1) {
      const expanded: { idxs: number[]; metrics: LottoRawMetrics }[] = [];
      for (let b = 0; b < beam.length; b += 1) {
        const baseIdxs = beam[b].idxs;
        for (let p = 0; p < P; p += 1) {
          if (shouldAbort?.()) {
            abortedEarly = true;
            break;
          }
          const nextIdxs = [...baseIdxs, p];
          expanded.push({ idxs: nextIdxs, metrics: evaluatePermutation(nextIdxs, s + 1) });
          evaluatedCount += 1;
          eta.tick();
          await maybeYield(lastYield);
        }
        if (abortedEarly) break;
      }
      if (expanded.length === 0) break;

      const { ranked } = rankLottoOptimizerCandidates(expanded.map((e) => e.metrics));
      const nextBeamMap = new Map<string, { idxs: number[]; metrics: LottoRawMetrics }>();

      // 1) Top balanced (Tier 1 priority)
      const mainCap = Math.floor(BEAM_WIDTH * 0.55);
      for (let i = 0; i < ranked.length && nextBeamMap.size < mainCap; i += 1) {
        const m = ranked[i];
        nextBeamMap.set(m.presetIdxs.join(','), { idxs: m.presetIdxs, metrics: m });
      }

      // 2) Pareto upside (1-3 rank heavy) & baseHits heavy
      const byUpside = [...expanded].sort(
        (a, b) =>
          b.metrics.rank1 * 120 +
          b.metrics.rank2 * 60 +
          b.metrics.rank3 * 25 -
          (a.metrics.rank1 * 120 + a.metrics.rank2 * 60 + a.metrics.rank3 * 25),
      );
      const upsideCap = Math.floor(BEAM_WIDTH * 0.72);
      for (let i = 0; i < byUpside.length && nextBeamMap.size < upsideCap; i += 1) {
        nextBeamMap.set(byUpside[i].idxs.join(','), byUpside[i]);
      }

      const byBase = [...expanded].sort(
        (a, b) => b.metrics.rank4 + b.metrics.rank5 - (a.metrics.rank4 + a.metrics.rank5),
      );
      const baseCap = Math.floor(BEAM_WIDTH * 0.85);
      for (let i = 0; i < byBase.length && nextBeamMap.size < baseCap; i += 1) {
        nextBeamMap.set(byBase[i].idxs.join(','), byBase[i]);
      }

      // 3) Preset survival quota: ensure each preset has survivors
      const minPerPreset = Math.max(2, Math.floor((BEAM_WIDTH * 0.15) / P));
      for (let p = 0; p < P && nextBeamMap.size < BEAM_WIDTH; p += 1) {
        let added = 0;
        for (let i = 0; i < ranked.length && added < minPerPreset; i += 1) {
          const m = ranked[i];
          if (m.presetIdxs[s] === p) {
            const key = m.presetIdxs.join(',');
            if (!nextBeamMap.has(key)) {
              nextBeamMap.set(key, { idxs: m.presetIdxs, metrics: m });
              added += 1;
            }
          }
        }
      }

      beam = Array.from(nextBeamMap.values());
      eta.tick();
      const pct = 40 + Math.round(((s + 1) / S) * 32);
      onProgress?.({
        phase: 'search',
        percent: pct,
        done: s + 1,
        total: S,
        detail: `파레토·쿼터 빔 서치 진행 중 (${s + 1}/${S}번 용지)`,
        elapsedMs: eta.getElapsedMs(),
        estimatedRemainingMs: eta.estimatePhaseRemainingMs(s, Math.max(1, S - 1), 1, 250),
        evaluatedCount,
      });
      await yieldToMain();
      eta.tick();
    }

    const seenFull = new Map<string, LottoRawMetrics>();
    for (const item of beam) {
      if (item.idxs.length === S) {
        seenFull.set(item.idxs.join(','), item.metrics);
      } else if (abortedEarly) {
        const padded = [...item.idxs];
        while (padded.length < S) padded.push(bestSinglePreset);
        const key = padded.join(',');
        if (!seenFull.has(key) && seenFull.size < 10) {
          seenFull.set(key, evaluatePermutation(padded));
          evaluatedCount += 1;
        }
      }
    }

    if (!abortedEarly) {
      // Multi-start Pair 2-opt & Swap local refinement
      const { ranked: initialRanked } = rankLottoOptimizerCandidates(Array.from(seenFull.values()));
      const seeds: number[][] = initialRanked.slice(0, 6).map((r) => [...r.presetIdxs]);
      for (let rSeed = 0; rSeed < 4; rSeed += 1) {
        seeds.push(
          Array.from({ length: S }, (_, idx) => (rSeed * 7 + idx * 3) % P),
        );
      }

      const localBudgetMs =
        explicitMaxDurationMs !== undefined
          ? Math.max(2000, explicitMaxDurationMs - eta.getElapsedMs() - 4000)
          : DEFAULT_LOCAL_REFINEMENT_CAP_MS;
      const localStart = performance.now();
      eta.startPhase();

      for (let sIdx = 0; sIdx < seeds.length; sIdx += 1) {
        if (shouldAbort?.()) {
          abortedEarly = true;
          break;
        }
        if (performance.now() - localStart > localBudgetMs) break;

        let curIdxs = [...seeds[sIdx]];
        let curMetrics = seenFull.get(curIdxs.join(',')) ?? evaluatePermutation(curIdxs);
        seenFull.set(curIdxs.join(','), curMetrics);

        let improved = true;
        let rounds = 0;
        while (improved && rounds < 2) {
          improved = false;
          rounds += 1;

          // Swap two slips' strategies
          for (let i = 0; i < S; i += 1) {
            for (let j = i + 1; j < S; j += 1) {
              if (shouldAbort?.()) {
                abortedEarly = true;
                break;
              }
              if (curIdxs[i] === curIdxs[j]) continue;
              if (performance.now() - localStart > localBudgetMs) break;
              const cand = [...curIdxs];
              [cand[i], cand[j]] = [cand[j], cand[i]];
              const key = cand.join(',');
              if (!seenFull.has(key)) {
                const m = evaluatePermutation(cand);
                seenFull.set(key, m);
                evaluatedCount += 1;
                eta.tick();
              }
              await maybeYield(lastYield);
            }
            if (abortedEarly) break;
          }
          if (abortedEarly) break;

          // Pair 2-opt on adjacent / sampled pairs
          for (let i = 0; i < S; i += 1) {
            const j = (i + 1) % S;
            if (i === j) continue;
            const stepP = Math.max(1, Math.floor(P / 6));
            for (let pi = 0; pi < P; pi += stepP) {
              for (let pj = 0; pj < P; pj += stepP) {
                if (shouldAbort?.()) {
                  abortedEarly = true;
                  break;
                }
                if (performance.now() - localStart > localBudgetMs) break;
                const cand = [...curIdxs];
                cand[i] = pi;
                cand[j] = pj;
                const key = cand.join(',');
                if (!seenFull.has(key)) {
                  const m = evaluatePermutation(cand);
                  seenFull.set(key, m);
                  evaluatedCount += 1;
                  eta.tick();
                }
                await maybeYield(lastYield);
              }
              if (abortedEarly) break;
            }
            if (abortedEarly) break;
          }
          if (abortedEarly) break;

          const { ranked: localRanked } = rankLottoOptimizerCandidates(Array.from(seenFull.values()));
          const bestCand = localRanked[0];
          if (bestCand && bestCand.presetIdxs.join(',') !== curIdxs.join(',')) {
            curIdxs = [...bestCand.presetIdxs];
            curMetrics = bestCand;
            improved = true;
          }
        }
        if (abortedEarly) break;

        eta.tick();
        onProgress?.({
          phase: 'search',
          percent: 72 + Math.round(((sIdx + 1) / seeds.length) * 18),
          done: sIdx + 1,
          total: seeds.length,
          detail: `다중 시작점 짝 교체 및 순서 최적화 중 (${sIdx + 1}/${seeds.length})`,
          elapsedMs: eta.getElapsedMs(),
          estimatedRemainingMs: eta.estimatePhaseRemainingMs(sIdx + 1, seeds.length, 1, 250),
          evaluatedCount,
        });
        await yieldToMain();
        eta.tick();
      }
    }

    collected.push(...seenFull.values());
  }

  if (collected.length === 0) {
    return { status: 'aborted' };
  }

  // Phase 4: Cross-validate Top candidates with actual runWalkForwardBacktest (0% error)
  const { ranked: searchRanked, avgBaseHits } = rankLottoOptimizerCandidates(collected);
  const validateLimit = abortedEarly ? 3 : 10;
  const uniqueTop: LottoScoredCandidate[] = [];
  const seenKeys = new Set<string>();
  for (const item of searchRanked) {
    const key = item.presetIdxs.join(',');
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      uniqueTop.push(item);
      if (uniqueTop.length >= validateLimit) break;
    }
  }

  const validatedRaw: {
    cand: LottoScoredCandidate;
    btResult: BacktestResult;
    presetIds: string[];
    presetLabels: string[];
  }[] = [];

  eta.startPhase();
  if (abortedEarly) {
    onProgress?.({
      phase: 'validate',
      percent: 90,
      done: 0,
      total: uniqueTop.length,
      detail: `중단 요청됨 · 지금까지 탐색한 상위 ${uniqueTop.length}개 교차 검증 중...`,
      elapsedMs: eta.getElapsedMs(),
      evaluatedCount,
    });
  }

  for (let i = 0; i < uniqueTop.length; i += 1) {
    if (!abortedEarly && shouldAbort?.()) {
      abortedEarly = true;
      if (validatedRaw.length > 0) break;
    }
    const cand = uniqueTop[i];
    const presetIds = cand.presetIdxs.map((idx) => presets[idx].id);
    const presetLabels = cand.presetIdxs.map((idx) => presets[idx].label);
    const candPlan: PurchasePlan = {
      ...(arrangement ? { arrangement } : {}),
      slips: slips.map((slip, sIdx) => ({
        ...slip,
        presetId: presetIds[sIdx],
        customWeights: undefined,
        customEnabled: undefined,
      })),
    };

    const btResult = await runWalkForwardBacktestAsync(
      {
        allDraws: opts.allDraws,
        testRoundCount: opts.testRoundCount,
        gamesPerRound: totalGamesPerRound,
        includeBonus: opts.includeBonus,
        periodPreset: opts.periodPreset,
        weights: opts.weights,
        enabledMap: opts.enabledMap,
        params: opts.params,
        filter: opts.filter,
        personalInput: opts.personalInput,
        manualPickHistory: opts.manualPickHistory,
        purchasePlan: candPlan,
        customPresets: opts.customPresets,
      },
      undefined,
      abortedEarly ? undefined : shouldAbort,
    );
    if (!btResult) {
      if (validatedRaw.length > 0) {
        abortedEarly = true;
        break;
      }
      return { status: 'aborted' };
    }

    validatedRaw.push({ cand, btResult, presetIds, presetLabels });
    eta.tick();

    onProgress?.({
      phase: 'validate',
      percent: 90 + Math.round(((i + 1) / uniqueTop.length) * 10),
      done: i + 1,
      total: uniqueTop.length,
      detail: abortedEarly
        ? `중단 후 현재까지 상위 결과 검증 중 (${i + 1}/${uniqueTop.length})`
        : `실제 백테스트 엔진 교차 검증 중 (${i + 1}/${uniqueTop.length})`,
      elapsedMs: eta.getElapsedMs(),
      estimatedRemainingMs: eta.estimatePhaseRemainingMs(i + 1, uniqueTop.length, 1, 200),
      evaluatedCount,
    });
    await yieldToMain();
    eta.tick();
  }

  const { ranked: finalRanked } = rankLottoOptimizerCandidates(
    validatedRaw.map((v, idx) => ({
      presetIdxs: [idx],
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

  const topResults: LottoOptimizedComboResult[] = finalRanked.slice(0, 3).map((item, idx) => {
    const ref = validatedRaw[item.presetIdxs[0]];
    return {
      rank: idx + 1,
      presetIds: ref.presetIds,
      presetLabels: ref.presetLabels,
      backtestResult: ref.btResult,
      baseHits: item.baseHits,
      avgBaseHits,
      tier: item.tier,
      score: item.score,
      searchMetrics: {
        presetIdxs: ref.cand.presetIdxs,
        hitRounds: ref.cand.hitRounds,
        rank1: ref.cand.rank1,
        rank2: ref.cand.rank2,
        rank3: ref.cand.rank3,
        rank4: ref.cand.rank4,
        rank5: ref.cand.rank5,
        miss: ref.cand.miss,
        totalMatches: ref.cand.totalMatches,
        totalGames: ref.cand.totalGames,
      },
    };
  });

  return {
    status: 'completed',
    mode,
    evaluatedCount,
    totalPermutations,
    avgBaseHits,
    elapsedMs: eta.getElapsedMs(),
    ...(abortedEarly ? { abortedEarly: true } : {}),
    topResults,
  };
}
