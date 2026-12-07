import { buildAdjacentDigitMatrix } from '../algorithms/markovSynergy';
import {
  evaluateCompositeFromResults,
  getPresetDisplayLabel,
  isPresetDisabledWithoutPersonal,
  PREDICTOR_LIST,
  PREDICTOR_PRESETS,
  stripPersonalCondenser,
} from '../algorithms/registry';
import {
  buildPositionalMasks,
  chooseGroupForTicket,
  generateSingleSixDigits,
  getPureStatSlotScores,
} from '../algorithms/ticketGenerator';
import {
  DIGIT_POSITIONS,
  type CompositeEvaluation,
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
  type PurchasePlan,
  type PurchaseSlotPlan,
  type SixDigits,
  type SlotScores,
} from '../types/p720';
import { evaluateGeneratedTicket } from '../utils/pensionRules';
import {
  DEFAULT_PERSONAL_INPUT,
  getPersonalDigitFrequencies,
  normalizePersonalInput,
} from '../utils/personalInput';
import { normalizePurchasePlan } from '../utils/purchasePlan';
import {
  createRoundSyntheticPersonalInput,
  createSeededRand,
  runWalkForwardBacktestAsync,
} from './backtest';
import { analyzeConvergence } from './convergence';
import { filterDrawsByPeriod } from './frequency';
import { analyzePersonalLuck } from './personalLuck';
import { PauseAwareEtaTracker } from '../../utils/optimizerTiming';

export type OptimizerPhase = 'benchmark' | 'precompute' | 'search' | 'validate';

export interface P720OptimizerProgress {
  phase: OptimizerPhase;
  percent: number;
  done: number;
  total: number;
  detail: string;
  elapsedMs?: number;
  estimatedRemainingMs?: number;
  evaluatedCount?: number;
}

export interface P720CandidatePreset {
  id: string;
  label: string;
  weights: PredictorWeights;
  enabled: PredictorEnabledMap;
  isCustom: boolean;
}

export interface P720RawMetrics {
  presetIdxs: number[];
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

export interface P720ScoredCandidate extends P720RawMetrics {
  baseHits: number;
  roiPct: number;
  tier: 1 | 2;
  score: number;
}

export interface P720OptimizedComboResult {
  rank: number;
  presetIds: string[];
  presetLabels: string[];
  backtestResult: PensionBacktestResult;
  baseHits: number;
  avgBaseHits: number;
  tier: 1 | 2;
  score: number;
}

export interface P720OptimizerOptions {
  allDraws: PensionDraw[];
  testRoundCount: number;
  includeBonus: boolean;
  periodPreset?: Exclude<PeriodPreset, 'custom'>;
  weights: PredictorWeights;
  enabledMap: PredictorEnabledMap;
  params: PensionAlgorithmParams;
  filter: PensionFilterConfig;
  personalInput?: PensionPersonalInput;
  manualPickHistory?: ManualPensionPickRecord[];
  purchasePlan: PurchasePlan;
  customPresets?: CustomPreset[];
  candidatePresetIds?: string[];
  excludePersonalPresetsIfEmpty?: boolean;
  maxDurationMs?: number;
  skipTimeGuard?: boolean;
}

export type P720OptimizerOutput =
  | {
      status: 'completed';
      mode: 'independent' | 'exhaustive' | 'beam_local';
      evaluatedCount: number;
      totalPermutations: number;
      avgBaseHits: number;
      elapsedMs: number;
      abortedEarly?: boolean;
      topResults: P720OptimizedComboResult[];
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

const EXHAUSTIVE_LIMIT = 25_000;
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

export function buildP720CandidatePresets(
  customPresets: CustomPreset[] = [],
  candidatePresetIds?: string[],
): P720CandidatePreset[] {
  const all: P720CandidatePreset[] = [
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
 * 연금복권 2계층(Tier) 자격 게이트 목적 함수:
 * - 기본 체력(5등 + 6등 + 7등 + 보너스)이 탐색 평균(avgBaseHits) 이상인 조합(Tier 1)을 우선한다.
 * - 동일 Tier 내부에서는 1~4등 상위 보너스 + 5~7등/보너스 안정성 + 수익률(ROI)을 결합한다.
 */
export function rankP720OptimizerCandidates(
  candidates: P720RawMetrics[],
  explicitAvgBaseHits?: number,
): { ranked: P720ScoredCandidate[]; avgBaseHits: number } {
  if (candidates.length === 0) {
    return { ranked: [], avgBaseHits: 0 };
  }
  const avgBaseHits =
    explicitAvgBaseHits !== undefined
      ? explicitAvgBaseHits
      : candidates.reduce(
          (acc, c) => acc + c.rank5 + c.rank6 + c.rank7 + c.bonus,
          0,
        ) / candidates.length;

  const hasTier1 = candidates.some(
    (c) => c.rank5 + c.rank6 + c.rank7 + c.bonus >= avgBaseHits,
  );

  const scored: P720ScoredCandidate[] = candidates.map((c) => {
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
    return {
      ...c,
      baseHits,
      roiPct,
      tier,
      score,
    };
  });

  scored.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (Math.abs(b.score - a.score) > 1e-9) return b.score - a.score;
    return b.baseHits - a.baseHits;
  });

  return { ranked: scored, avgBaseHits };
}

interface PrecomputedPresetRound {
  evaluation: CompositeEvaluation;
  pureStatScores: SlotScores;
  usePersonal: boolean;
}

interface PrecomputedRound {
  target: PensionDraw;
  roundPersonal: PensionPersonalInput;
  freq: ReturnType<typeof getPersonalDigitFrequencies>;
  adjacentMatrix: Float64Array[][] | null;
  globalMasks: DigitPos[][];
  presetData: Map<string, PrecomputedPresetRound>;
}

export async function optimizeP720StrategiesAsync(
  opts: P720OptimizerOptions,
  onProgress?: (p: P720OptimizerProgress) => void,
  shouldAbort?: () => boolean,
): Promise<P720OptimizerOutput> {
  const eta = new PauseAwareEtaTracker();
  const lastYield = { t: performance.now() };
  const explicitMaxDurationMs =
    opts.maxDurationMs !== undefined && Number.isFinite(opts.maxDurationMs)
      ? opts.maxDurationMs
      : undefined;
  const normPersonal = normalizePersonalInput(opts.personalInput ?? DEFAULT_PERSONAL_INPUT);
  const hasUserPicks = normPersonal.gamesA.length > 0 || normPersonal.gamesB.length > 0;
  let presets = buildP720CandidatePresets(opts.customPresets, opts.candidatePresetIds);
  if (opts.excludePersonalPresetsIfEmpty && !hasUserPicks) {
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
  const normPlan = normalizePurchasePlan(opts.purchasePlan);
  const slots = normPlan.slots;
  const S = slots.length;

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
  const totalCombos = slots.reduce((acc, s) => acc + s.count, 0);

  const slotConstraints = slots.map((slot) => {
    const slotParams = slot.customParams ?? opts.params;
    const slotFilter = slot.customFilterConfig ?? opts.filter;
    const fixedDigits: (number | null)[] = Array.from(
      { length: 6 },
      (_, p) => slot.fixedDigits?.[p] ?? null,
    );
    const mergedExcludedByPos = DIGIT_POSITIONS.map((pos) =>
      Array.from(
        new Set([
          ...(normPersonal.excludedByPos[pos] ?? []),
          ...(slot.excludedByPos?.[pos] ?? []),
        ]),
      ),
    );
    const mergedExcludedGroups = Array.from(
      new Set([...normPersonal.excludedGroups, ...(slot.excludedGroups ?? [])]),
    );
    return {
      slot,
      params: slotParams,
      filter: slotFilter,
      fixedDigits,
      mergedExcludedByPos,
      mergedExcludedGroups,
      paramsKey: JSON.stringify(slotParams),
    };
  });

  const allAllowDup = slots.every((s) => Boolean(s.allowSameNumbersWithOtherSets));
  const totalPermutations = Math.pow(P, S);
  const mode: 'independent' | 'exhaustive' | 'beam_local' = allAllowDup
    ? 'independent'
    : totalPermutations <= EXHAUSTIVE_LIMIT
      ? 'exhaustive'
      : 'beam_local';

  const precomputedRounds = new Array<PrecomputedRound>(testedRounds);

  const precomputeRound = (rIdx: number) => {
    const absIdx = startIdx + rIdx;
    const target = sorted[absIdx];
    const history = sorted.slice(0, absIdx);
    const filteredHistory = filterDrawsByPeriod(history, {
      preset: opts.periodPreset ?? '1y',
    });

    const roundPersonal = anyPresetUsesPersonal
      ? hasUserPicks
        ? { ...normPersonal, enabled: true }
        : createRoundSyntheticPersonalInput(target.round, normPersonal)
      : { ...DEFAULT_PERSONAL_INPUT, enabled: false };

    const pastManualPicks = anyPresetUsesPersonal
      ? (opts.manualPickHistory ?? []).filter((rec) => rec.targetRound < target.round)
      : [];
    const roundPersonalLuck =
      pastManualPicks.length > 0 ? analyzePersonalLuck(pastManualPicks, history) : null;

    const freq = getPersonalDigitFrequencies(roundPersonal);
    const adjacentMatrix =
      history.length > 0 ? buildAdjacentDigitMatrix(history, opts.includeBonus) : null;

    const roundRng = createSeededRand(Math.imul(target.round, 1103515245) ^ 0x517cc1b7);
    const globalMasks = buildPositionalMasks(
      totalCombos,
      roundPersonal.keepMinDigits,
      roundPersonal.keepMaxDigits,
      roundPersonal.maskBias,
      roundPersonalLuck,
      roundRng,
    );

    const convCache = new Map<string, ReturnType<typeof analyzeConvergence>>();
    const predCache = new Map<string, PredictorResult>();
    const presetData = new Map<string, PrecomputedPresetRound>();

    const getConv = (tol: number, winOverride: number | null | undefined, needed: boolean) => {
      if (!needed) return analyzeConvergence([], opts.includeBonus, tol, null);
      const key = `${tol}:${winOverride ?? 'auto'}`;
      let c = convCache.get(key);
      if (!c) {
        c = analyzeConvergence(history, opts.includeBonus, tol, winOverride);
        convCache.set(key, c);
      }
      return c;
    };

    const uniqueParamsList = new Map<string, PensionAlgorithmParams>();
    for (const sc of slotConstraints) {
      uniqueParamsList.set(sc.paramsKey, sc.params);
    }

    for (const [paramsKey, slotParams] of uniqueParamsList.entries()) {
      for (let pIdx = 0; pIdx < P; pIdx += 1) {
        const preset = presets[pIdx];
        const usePersonal = Boolean(
          preset.enabled.personalCondenser && (preset.weights.personalCondenser ?? 0) > 0,
        );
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
              slotParams.tolerancePct,
              slotParams.convergenceWindowOverride,
              needsConv,
            );
            predRes = predictor.evaluate({
              allDraws: history,
              filteredDraws: filteredHistory,
              includeBonus: opts.includeBonus,
              convergence: conv,
              personalInput: usePersonal ? roundPersonal : { ...DEFAULT_PERSONAL_INPUT, enabled: false },
              personalLuck: usePersonal ? roundPersonalLuck : null,
              params: slotParams,
            });
            predCache.set(pKey, predRes);
          }
          results[predictor.id] = predRes;
        }
        const evaluation = evaluateCompositeFromResults(results, preset.weights, preset.enabled);
        const pureStatScores = getPureStatSlotScores(evaluation, preset.weights, preset.enabled);
        presetData.set(`${pIdx}:${paramsKey}`, { evaluation, pureStatScores, usePersonal });
      }
    }

    precomputedRounds[rIdx] = {
      target,
      roundPersonal,
      freq,
      adjacentMatrix,
      globalMasks,
      presetData,
    };
  };

  // Dynamic simulation of a slot sequence (matches generatePensionTickets without generateBackupCandidates)
  const evaluateSlotSequence = (presetIdxs: number[], limitSlots = S): P720RawMetrics => {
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
      const roundRng = createSeededRand(Math.imul(pr.target.round, 1103515245) ^ 0x517cc1b7);
      // Advance roundRng by same number of calls as buildPositionalMasks did when creating globalMasks
      // Note: buildPositionalMasks consumes rng before slot loop in generatePensionTickets, which we already did;
      // in generatePensionTickets, roundRng is passed to generatePensionTickets which uses it for masks AND digits.
      // So we re-create the exact mask RNG sequence or use a fresh mask call? Wait:
      // In backtest.ts, roundRng is passed directly to generatePensionTickets -> buildPositionalMasks(rng) then generateSingleSixDigits(rng).
      // To keep RNG 100% aligned with backtest.ts, we consume masks from roundRng here? Wait: masks are already precomputed,
      // and in samplingMode='top', pickDigitAtPos and chooseGroupForTicket are deterministic except fallback!
      // Still, advancing or passing roundRng keeps fallback identical.
      const usedDigitKeys = new Set<string>();
      const usedSuffix1Counts = new Int32Array(10);
      const usedSuffix2Keys = new Set<string>();
      let globalComboIdx = 0;

      for (let sIdx = 0; sIdx < limitSlots; sIdx += 1) {
        const sc = slotConstraints[sIdx];
        const pIdx = presetIdxs[sIdx];
        const pInfo = pr.presetData.get(`${pIdx}:${sc.paramsKey}`)!;
        const allowDupWithOthers = Boolean(sc.slot.allowSameNumbersWithOtherSets);
        const slotUsedDigitKeys = new Set<string>();
        const slotUsedSuffix1Counts = new Int32Array(10);
        const slotUsedSuffix2Keys = new Set<string>();

        for (let c = 0; c < sc.slot.count; c += 1) {
          const rawMask = pr.globalMasks[globalComboIdx] ?? [];
          const effectiveMask = rawMask.filter((p) => sc.fixedDigits[p] === null);

          const { digits, sources, score } = generateSingleSixDigits({
            mask: effectiveMask,
            fixedDigits: sc.fixedDigits,
            excludedByPos: sc.mergedExcludedByPos,
            evaluation: pInfo.evaluation,
            pureStatScores: pInfo.pureStatScores,
            personalInput: pr.roundPersonal,
            freq: pr.freq,
            usePersonal: pInfo.usePersonal,
            adjacentMatrix: pr.adjacentMatrix,
            filter: sc.filter,
            usedDigitKeys: allowDupWithOthers ? slotUsedDigitKeys : usedDigitKeys,
            usedSuffix1Counts: allowDupWithOthers ? slotUsedSuffix1Counts : usedSuffix1Counts,
            usedSuffix2Keys: allowDupWithOthers ? slotUsedSuffix2Keys : usedSuffix2Keys,
            totalCombos: allowDupWithOthers ? sc.slot.count : totalCombos,
            samplingMode: 'top',
            rng: roundRng,
            comboOffset: globalComboIdx,
          });

          const key = digits.join('');
          usedDigitKeys.add(key);
          usedSuffix1Counts[digits[5]] += 1;
          usedSuffix2Keys.add(`${digits[4]}${digits[5]}`);
          slotUsedDigitKeys.add(key);
          slotUsedSuffix1Counts[digits[5]] += 1;
          slotUsedSuffix2Keys.add(`${digits[4]}${digits[5]}`);

          const { group, groups, groupSource } = chooseGroupForTicket(
            sc.slot,
            pInfo.evaluation,
            pInfo.pureStatScores,
            pr.roundPersonal,
            pr.freq,
            pInfo.usePersonal,
            'top',
            roundRng,
          );

          const dummyTicket: GeneratedPensionTicket = {
            index: globalComboIdx + 1,
            slotIndex: sIdx + 1,
            mode: sc.slot.mode,
            group,
            groups,
            digits: digits as SixDigits,
            digitSources: sources,
            groupSource,
            maskedPositions: effectiveMask,
            sum: 0,
            oddCount: 0,
            highCount: 0,
            maxRepeatDigit: 0,
            maxConsecutiveSame: 0,
            maxConsecutiveRun: 0,
            compositeScore: score,
            strategyLabel: presets[pIdx].label,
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
      presetIdxs: [...presetIdxs],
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
    const tmpRng = createSeededRand(12345);
    const tmpUsed = new Set<string>();
    const tmpS1 = new Int32Array(10);
    const tmpS2 = new Set<string>();
    for (let sIdx = 0; sIdx < S; sIdx += 1) {
      const sc = slotConstraints[sIdx];
      const pInfo = pr0.presetData.get(`0:${sc.paramsKey}`)!;
      for (let c = 0; c < sc.slot.count; c += 1) {
        generateSingleSixDigits({
          mask: [],
          fixedDigits: sc.fixedDigits,
          excludedByPos: sc.mergedExcludedByPos,
          evaluation: pInfo.evaluation,
          pureStatScores: pInfo.pureStatScores,
          personalInput: pr0.roundPersonal,
          freq: pr0.freq,
          usePersonal: pInfo.usePersonal,
          adjacentMatrix: pr0.adjacentMatrix,
          filter: sc.filter,
          usedDigitKeys: tmpUsed,
          usedSuffix1Counts: tmpS1,
          usedSuffix2Keys: tmpS2,
          totalCombos,
          samplingMode: 'top',
          rng: tmpRng,
          comboOffset: c,
        });
      }
    }
    const benchSimOneRoundMs = Math.max(0.05, performance.now() - simT0);
    const estPrecomputeMs = benchPreMs * testedRounds;
    const plannedEvals =
      mode === 'independent' ? S * P : mode === 'exhaustive' ? totalPermutations : 20_000;
    const estSearchMs = plannedEvals * benchSimOneRoundMs * testedRounds;
    const estValidateMs = Math.min(10, totalPermutations) * (benchPreMs + benchSimOneRoundMs * testedRounds);
    const estimatedTotalMs = estPrecomputeMs + estSearchMs + estValidateMs;

    if (estimatedTotalMs > explicitMaxDurationMs) {
      const estimatedSeconds = Math.ceil(estimatedTotalMs / 1000);
      return {
        status: 'timeout_predicted',
        estimatedSeconds,
        totalPermutations: Number.isFinite(totalPermutations) ? totalPermutations : Number.MAX_SAFE_INTEGER,
        message: `현재 설정 기준 예상 소요 시간이 약 ${estimatedSeconds}초(1분 초과)입니다. 검증 회차, 구매 묶음 수, 또는 탐색에 포함할 프리셋 수를 줄여주세요.`,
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
    detail: `회차별 알고리즘 점수 사전 계산 중 (1/${testedRounds}회차)`,
    elapsedMs: eta.getElapsedMs(),
  });
  for (let rIdx = 1; rIdx < testedRounds; rIdx += 1) {
    if (shouldAbort?.()) return { status: 'aborted' };
    precomputeRound(rIdx);
    eta.tick();
    const pct = 5 + Math.round(((rIdx + 1) / testedRounds) * 30);
    onProgress?.({
      phase: 'precompute',
      percent: pct,
      done: rIdx + 1,
      total: testedRounds,
      detail: `회차별 알고리즘 점수 사전 계산 중 (${rIdx + 1}/${testedRounds}회차)`,
      elapsedMs: eta.getElapsedMs(),
      estimatedRemainingMs: eta.estimatePhaseRemainingMs(rIdx, testedRounds - 1, 2, 250),
    });
    await maybeYield(lastYield);
    eta.tick();
  }

  // Phase 3: Search
  const collected: P720RawMetrics[] = [];
  let evaluatedCount = 0;
  let abortedEarly = false;

  if (mode === 'independent') {
    eta.startPhase();
    const bestPerSlot: number[] = [];
    for (let sIdx = 0; sIdx < S; sIdx += 1) {
      if (shouldAbort?.()) {
        abortedEarly = true;
        break;
      }
      const sc = slotConstraints[sIdx];
      const slotCands: P720RawMetrics[] = [];
      for (let pIdx = 0; pIdx < P; pIdx += 1) {
        if (shouldAbort?.()) {
          abortedEarly = true;
          break;
        }
        // Evaluate slot sIdx independently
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
          const roundRng = createSeededRand(Math.imul(pr.target.round, 1103515245) ^ 0x517cc1b7);
          const pInfo = pr.presetData.get(`${pIdx}:${sc.paramsKey}`)!;
          const slotUsed = new Set<string>();
          const slotS1 = new Int32Array(10);
          const slotS2 = new Set<string>();

          for (let c = 0; c < sc.slot.count; c += 1) {
            const { digits, sources, score } = generateSingleSixDigits({
              mask: [],
              fixedDigits: sc.fixedDigits,
              excludedByPos: sc.mergedExcludedByPos,
              evaluation: pInfo.evaluation,
              pureStatScores: pInfo.pureStatScores,
              personalInput: pr.roundPersonal,
              freq: pr.freq,
              usePersonal: pInfo.usePersonal,
              adjacentMatrix: pr.adjacentMatrix,
              filter: sc.filter,
              usedDigitKeys: slotUsed,
              usedSuffix1Counts: slotS1,
              usedSuffix2Keys: slotS2,
              totalCombos: sc.slot.count,
              samplingMode: 'top',
              rng: roundRng,
              comboOffset: c,
            });
            slotUsed.add(digits.join(''));
            slotS1[digits[5]] += 1;
            slotS2.add(`${digits[4]}${digits[5]}`);

            const { group, groups, groupSource } = chooseGroupForTicket(
              sc.slot,
              pInfo.evaluation,
              pInfo.pureStatScores,
              pr.roundPersonal,
              pr.freq,
              pInfo.usePersonal,
              'top',
              roundRng,
            );

            const dummyTicket: GeneratedPensionTicket = {
              index: c + 1,
              slotIndex: sIdx + 1,
              mode: sc.slot.mode,
              group,
              groups,
              digits: digits as SixDigits,
              digitSources: sources,
              groupSource,
              maskedPositions: [],
              sum: 0,
              oddCount: 0,
              highCount: 0,
              maxRepeatDigit: 0,
              maxConsecutiveSame: 0,
              maxConsecutiveRun: 0,
              compositeScore: score,
              strategyLabel: presets[pIdx].label,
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
          }
        }
        slotCands.push({
          presetIdxs: [pIdx],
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
        });
        evaluatedCount += 1;
        eta.tick();
      }
      if (slotCands.length > 0) {
        const { ranked } = rankP720OptimizerCandidates(slotCands);
        bestPerSlot.push(ranked[0]?.presetIdxs[0] ?? 0);
      } else {
        bestPerSlot.push(0);
      }
      onProgress?.({
        phase: 'search',
        percent: 35 + Math.round(((sIdx + 1) / S) * 53),
        done: sIdx + 1,
        total: S,
        detail: `묶음별 독립 최적 전략 탐색 중 (${sIdx + 1}/${S}번 묶음)`,
        elapsedMs: eta.getElapsedMs(),
        estimatedRemainingMs: eta.estimatePhaseRemainingMs(sIdx + 1, S, 1, 250),
        evaluatedCount,
      });
      if (abortedEarly) break;
    }
    while (bestPerSlot.length < S) bestPerSlot.push(0);
    collected.push(evaluateSlotSequence(bestPerSlot));
  } else if (mode === 'exhaustive') {
    const cur = new Array<number>(S).fill(0);
    const total = Math.round(totalPermutations);
    let done = false;
    eta.startPhase();

    while (!done) {
      if (shouldAbort?.()) {
        abortedEarly = true;
        break;
      }
      collected.push(evaluateSlotSequence(cur));
      evaluatedCount += 1;
      eta.tick();

      if (performance.now() - lastYield.t >= YIELD_SLICE_MS || evaluatedCount === total) {
        const pct = 35 + Math.round((evaluatedCount / total) * 52);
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
    const BEAM_WIDTH = 180;
    let beam: { idxs: number[]; metrics: P720RawMetrics }[] = [];
    eta.startPhase();

    for (let p = 0; p < P; p += 1) {
      if (shouldAbort?.()) {
        abortedEarly = true;
        break;
      }
      const prefix = [p];
      beam.push({ idxs: prefix, metrics: evaluateSlotSequence(prefix, 1) });
      evaluatedCount += 1;
      eta.tick();
    }

    const bestSinglePreset =
      beam.length > 0
        ? (rankP720OptimizerCandidates(beam.map((b) => b.metrics)).ranked[0]?.presetIdxs[0] ?? 0)
        : 0;

    for (let s = 1; s < S && !abortedEarly; s += 1) {
      const expanded: { idxs: number[]; metrics: P720RawMetrics }[] = [];
      for (let b = 0; b < beam.length; b += 1) {
        const baseIdxs = beam[b].idxs;
        for (let p = 0; p < P; p += 1) {
          if (shouldAbort?.()) {
            abortedEarly = true;
            break;
          }
          const nextIdxs = [...baseIdxs, p];
          expanded.push({ idxs: nextIdxs, metrics: evaluateSlotSequence(nextIdxs, s + 1) });
          evaluatedCount += 1;
          eta.tick();
          await maybeYield(lastYield);
        }
        if (abortedEarly) break;
      }
      if (expanded.length === 0) break;

      const { ranked } = rankP720OptimizerCandidates(expanded.map((e) => e.metrics));
      const nextBeamMap = new Map<string, { idxs: number[]; metrics: P720RawMetrics }>();

      const mainCap = Math.floor(BEAM_WIDTH * 0.55);
      for (let i = 0; i < ranked.length && nextBeamMap.size < mainCap; i += 1) {
        const m = ranked[i];
        nextBeamMap.set(m.presetIdxs.join(','), { idxs: m.presetIdxs, metrics: m });
      }

      const byUpside = [...expanded].sort(
        (a, b) =>
          b.metrics.rank1 * 150 +
          b.metrics.rank2 * 90 +
          b.metrics.rank3 * 45 +
          b.metrics.rank4 * 20 -
          (a.metrics.rank1 * 150 +
            a.metrics.rank2 * 90 +
            a.metrics.rank3 * 45 +
            a.metrics.rank4 * 20),
      );
      const upsideCap = Math.floor(BEAM_WIDTH * 0.72);
      for (let i = 0; i < byUpside.length && nextBeamMap.size < upsideCap; i += 1) {
        nextBeamMap.set(byUpside[i].idxs.join(','), byUpside[i]);
      }

      const byBase = [...expanded].sort(
        (a, b) =>
          b.metrics.rank5 +
          b.metrics.rank6 +
          b.metrics.rank7 +
          b.metrics.bonus -
          (a.metrics.rank5 + a.metrics.rank6 + a.metrics.rank7 + a.metrics.bonus),
      );
      const baseCap = Math.floor(BEAM_WIDTH * 0.85);
      for (let i = 0; i < byBase.length && nextBeamMap.size < baseCap; i += 1) {
        nextBeamMap.set(byBase[i].idxs.join(','), byBase[i]);
      }

      const minPerPreset = Math.max(1, Math.floor((BEAM_WIDTH * 0.15) / P));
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
      const pct = 35 + Math.round(((s + 1) / S) * 35);
      onProgress?.({
        phase: 'search',
        percent: pct,
        done: s + 1,
        total: S,
        detail: `파레토·쿼터 빔 서치 진행 중 (${s + 1}/${S}번 묶음)`,
        elapsedMs: eta.getElapsedMs(),
        estimatedRemainingMs: eta.estimatePhaseRemainingMs(s, Math.max(1, S - 1), 1, 250),
        evaluatedCount,
      });
      await yieldToMain();
      eta.tick();
    }

    const seenFull = new Map<string, P720RawMetrics>();
    for (const item of beam) {
      if (item.idxs.length === S) {
        seenFull.set(item.idxs.join(','), item.metrics);
      } else if (abortedEarly) {
        const padded = [...item.idxs];
        while (padded.length < S) padded.push(bestSinglePreset);
        const key = padded.join(',');
        if (!seenFull.has(key) && seenFull.size < 10) {
          seenFull.set(key, evaluateSlotSequence(padded));
          evaluatedCount += 1;
        }
      }
    }

    if (!abortedEarly) {
      const { ranked: initialRanked } = rankP720OptimizerCandidates(Array.from(seenFull.values()));
      const seeds: number[][] = initialRanked.slice(0, 4).map((r) => [...r.presetIdxs]);
      for (let rSeed = 0; rSeed < 3; rSeed += 1) {
        seeds.push(Array.from({ length: S }, (_, idx) => (rSeed * 5 + idx * 3) % P));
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
        if (!seenFull.has(curIdxs.join(','))) {
          seenFull.set(curIdxs.join(','), evaluateSlotSequence(curIdxs));
          evaluatedCount += 1;
          eta.tick();
        }

        // Swap two slots' strategies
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
              seenFull.set(key, evaluateSlotSequence(cand));
              evaluatedCount += 1;
              eta.tick();
            }
            await maybeYield(lastYield);
          }
          if (abortedEarly) break;
        }
        if (abortedEarly) break;

        // Sampled Pair 2-opt
        for (let i = 0; i < S; i += 1) {
          const j = (i + 1) % S;
          if (i === j) continue;
          const stepP = Math.max(1, Math.floor(P / 4));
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
                seenFull.set(key, evaluateSlotSequence(cand));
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

        eta.tick();
        onProgress?.({
          phase: 'search',
          percent: 70 + Math.round(((sIdx + 1) / seeds.length) * 18),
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
  const { ranked: searchRanked, avgBaseHits } = rankP720OptimizerCandidates(collected);
  const validateLimit = abortedEarly ? 3 : 10;
  const uniqueTop: P720ScoredCandidate[] = [];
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
    cand: P720ScoredCandidate;
    btResult: PensionBacktestResult;
    presetIds: string[];
    presetLabels: string[];
  }[] = [];

  eta.startPhase();
  if (abortedEarly) {
    onProgress?.({
      phase: 'validate',
      percent: 88,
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
      slots: slots.map((slot: PurchaseSlotPlan, sIdx) => ({
        ...slot,
        presetId: presetIds[sIdx],
        customWeights: undefined,
        customEnabled: undefined,
      })),
    };

    const btResult = await runWalkForwardBacktestAsync(
      {
        allDraws: opts.allDraws,
        testRoundCount: opts.testRoundCount,
        combosPerRound: totalCombos,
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
      percent: 88 + Math.round(((i + 1) / uniqueTop.length) * 12),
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

  const { ranked: finalRanked } = rankP720OptimizerCandidates(
    validatedRaw.map((v, idx) => ({
      presetIdxs: [idx],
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

  const topResults: P720OptimizedComboResult[] = finalRanked.slice(0, 3).map((item, idx) => {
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
