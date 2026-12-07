import { evaluateComposite, PREDICTOR_PRESETS } from '../algorithms/registry';
import {
  generatePensionTickets,
  type SlotEvaluationInput,
} from '../algorithms/ticketGenerator';
import {
  DIGIT_POSITIONS,
  type CompositeEvaluation,
  type CustomPreset,
  type ManualPensionPickRecord,
  type PensionAlgorithmParams,
  type PensionBacktestResult,
  type PensionBacktestRoundDetail,
  type PensionDraw,
  type PensionFilterConfig,
  type PensionPersonalInput,
  type PeriodPreset,
  type PredictorEnabledMap,
  type PredictorWeights,
  type PurchasePlan,
  type PurchaseSlotPlan,
  type SixDigits,
} from '../types/p720';
import { evaluateGeneratedTicket } from '../utils/pensionRules';
import { DEFAULT_PERSONAL_INPUT, normalizePersonalInput } from '../utils/personalInput';
import { normalizePurchasePlan } from '../utils/purchasePlan';
import { analyzeConvergence } from './convergence';
import { filterDrawsByPeriod } from './frequency';
import { analyzePersonalLuck } from './personalLuck';

export interface PensionBacktestOptions {
  allDraws: PensionDraw[];
  testRoundCount: number;
  combosPerRound: number;
  unitMode?: 'allGroupsSet' | 'singleTicket';
  includeBonus: boolean;
  periodPreset?: Exclude<PeriodPreset, 'custom'>;
  weights: PredictorWeights;
  enabledMap: PredictorEnabledMap;
  params: PensionAlgorithmParams;
  filter: PensionFilterConfig;
  personalInput?: PensionPersonalInput;
  manualPickHistory?: ManualPensionPickRecord[];
  purchasePlan?: PurchasePlan;
  customPresets?: CustomPreset[];
}

function buildBacktestPlan(
  combosPerRound: number,
  unitMode: 'allGroupsSet' | 'singleTicket' = 'allGroupsSet',
): PurchasePlan {
  const count = Math.max(1, Math.min(20, Math.floor(combosPerRound)));
  return {
    slots: [
      {
        id: 'bt-slot-1',
        mode: unitMode,
        count: Math.min(10, count),
        presetId: 'current',
      },
      ...(count > 10
        ? [
            {
              id: 'bt-slot-2',
              mode: unitMode,
              count: count - 10,
              presetId: 'current',
            } as PurchaseSlotPlan,
          ]
        : []),
    ],
  };
}

export function createSeededRand(seedInit: number): () => number {
  let s = seedInit >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createRoundSyntheticPersonalInput(
  round: number,
  base: PensionPersonalInput,
): PensionPersonalInput {
  const rand = createSeededRand(Math.imul(round, 2654435761) ^ 0x9e3779b9);
  const group = 1 + Math.floor(rand() * 5);
  const digits = DIGIT_POSITIONS.map(() => Math.floor(rand() * 10)) as SixDigits;
  return {
    ...base,
    enabled: true,
    gamesA: [
      {
        id: `bt-synth-${round}`,
        group,
        digits,
        fillType: 'auto',
      },
    ],
    gamesB: [],
  };
}

function resolveSlotStrategy(
  slot: PurchaseSlotPlan,
  opts: PensionBacktestOptions,
): {
  label: string;
  weights: PredictorWeights;
  enabled: PredictorEnabledMap;
  params: PensionAlgorithmParams;
  filterConfig: PensionFilterConfig;
} {
  const customPresets = opts.customPresets ?? [];
  const slotParams = slot.customParams ?? opts.params;
  const slotFilter = slot.customFilterConfig ?? opts.filter;

  if (slot.presetId === 'slot-custom' && slot.customWeights && slot.customEnabled) {
    return {
      label: '커스텀 전략',
      weights: slot.customWeights,
      enabled: slot.customEnabled,
      params: slotParams,
      filterConfig: slotFilter,
    };
  }

  const pid = slot.presetId || 'current';
  if (pid !== 'current') {
    const found =
      PREDICTOR_PRESETS.find((p) => p.id === pid) || customPresets.find((cp) => cp.id === pid);
    if (found) {
      return {
        label: found.label,
        weights: found.weights,
        enabled: found.enabled,
        params: slotParams,
        filterConfig: slotFilter,
      };
    }
  }

  return {
    label: '백테스트',
    weights: opts.weights,
    enabled: opts.enabledMap,
    params: slotParams,
    filterConfig: slotFilter,
  };
}

interface BacktestAccum {
  totalCost: number;
  totalPrize: number;
  totalCombos: number;
  rank7Hits: number;
  rank6Hits: number;
  totalTop3PosHits: number;
  posTop3Hits: [number, number, number, number, number, number];
  rankCounts: {
    rank1: number;
    rank2: number;
    rank3: number;
    rank4: number;
    rank5: number;
    rank6: number;
    rank7: number;
    bonus: number;
    miss: number;
  };
  details: PensionBacktestRoundDetail[];
}

function initBacktestContext(opts: PensionBacktestOptions) {
  const sorted = [...opts.allDraws].sort((a, b) => a.round - b.round);
  const minHistory = Math.min(80, Math.max(30, Math.floor(sorted.length * 0.25)));
  const maxTestable = Math.max(0, sorted.length - minHistory);
  const testedRounds = Math.min(opts.testRoundCount, maxTestable);
  const btPlan = opts.purchasePlan
    ? normalizePurchasePlan(opts.purchasePlan)
    : buildBacktestPlan(opts.combosPerRound, opts.unitMode ?? 'allGroupsSet');

  const combosPerRound = btPlan.slots.reduce((a, s) => a + s.count, 0);
  const ticketsPerRound = btPlan.slots.reduce(
    (a, s) => a + s.count * (s.mode === 'allGroupsSet' ? 5 : 1),
    0,
  );

  const state: BacktestAccum = {
    totalCost: 0,
    totalPrize: 0,
    totalCombos: 0,
    rank7Hits: 0,
    rank6Hits: 0,
    totalTop3PosHits: 0,
    posTop3Hits: [0, 0, 0, 0, 0, 0],
    rankCounts: {
      rank1: 0,
      rank2: 0,
      rank3: 0,
      rank4: 0,
      rank5: 0,
      rank6: 0,
      rank7: 0,
      bonus: 0,
      miss: 0,
    },
    details: [],
  };

  return {
    sorted,
    testedRounds,
    startIdx: sorted.length - testedRounds,
    btPlan,
    combosPerRound,
    ticketsPerRound,
    state,
  };
}

function stepBacktestRound(
  sorted: PensionDraw[],
  idx: number,
  opts: PensionBacktestOptions,
  btPlan: PurchasePlan,
  state: BacktestAccum,
) {
  const target = sorted[idx];
  const history = sorted.slice(0, idx); // Strictly causal
  const filteredHistory = filterDrawsByPeriod(history, {
    preset: opts.periodPreset ?? '1y',
  });

  const slotConfigs = btPlan.slots.map((s) => resolveSlotStrategy(s, opts));
  const anyPersonal = slotConfigs.some(
    (cfg) => Boolean(cfg.enabled.personalCondenser && (cfg.weights.personalCondenser ?? 0) > 0),
  );

  const normPersonal = normalizePersonalInput(opts.personalInput ?? DEFAULT_PERSONAL_INPUT);
  const hasUserPicks = normPersonal.gamesA.length > 0 || normPersonal.gamesB.length > 0;
  const roundPersonal = anyPersonal
    ? hasUserPicks
      ? { ...normPersonal, enabled: true }
      : createRoundSyntheticPersonalInput(target.round, normPersonal)
    : { ...DEFAULT_PERSONAL_INPUT, enabled: false };

  const pastManualPicks = anyPersonal
    ? (opts.manualPickHistory ?? []).filter((rec) => rec.targetRound < target.round)
    : [];
  const roundPersonalLuck =
    pastManualPicks.length > 0 ? analyzePersonalLuck(pastManualPicks, history) : null;

  const convCache = new Map<string, ReturnType<typeof analyzeConvergence>>();
  const evalCache = new Map<string, CompositeEvaluation>();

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

  const slotEvaluations: SlotEvaluationInput[] = slotConfigs.map((cfg) => {
    const usePersonal = Boolean(
      cfg.enabled.personalCondenser && (cfg.weights.personalCondenser ?? 0) > 0,
    );
    const needsConv = Boolean(
      (cfg.enabled.meanReversion && (cfg.weights.meanReversion ?? 0) > 0) || usePersonal,
    );
    const evalKey = JSON.stringify({ w: cfg.weights, e: cfg.enabled, p: cfg.params });
    let evaluation = evalCache.get(evalKey);
    if (!evaluation) {
      const conv = getConv(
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
          personalInput: usePersonal ? roundPersonal : { ...DEFAULT_PERSONAL_INPUT, enabled: false },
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
      weights: cfg.weights,
      enabledMap: cfg.enabled,
    };
  });

  const baseEval = slotEvaluations[0].evaluation;
  const roundRng = createSeededRand(Math.imul(target.round, 1103515245) ^ 0x517cc1b7);
  const tickets = generatePensionTickets(baseEval, roundPersonal, opts.filter, {
    samplingMode: 'top',
    rng: roundRng,
    drawsForSynergy: history,
    includeBonus: opts.includeBonus,
    purchasePlan: btPlan,
    slotEvaluations,
    personalLuck: anyPersonal ? roundPersonalLuck : null,
  });

  let top3Hits = 0;
  for (const pos of DIGIT_POSITIONS) {
    const top3 = baseEval.topDigitsByPos[pos].slice(0, 3);
    if (top3.includes(target.digits[pos])) {
      top3Hits += 1;
      state.posTop3Hits[pos] += 1;
    }
  }
  state.totalTop3PosHits += top3Hits;

  let roundCost = 0;
  let roundPrize = 0;
  let bestSuffixLen = 0;
  let bestRankPriority = 99;
  let bestRankLabel = '낙첨';

  const detailTickets: PensionBacktestRoundDetail['generatedTickets'] = [];

  for (const t of tickets) {
    const ev = evaluateGeneratedTicket(t, target);
    roundCost += ev.totalCost;
    roundPrize += ev.totalPrize;
    state.totalCombos += 1;

    if (ev.suffixMatchLen >= 1) state.rank7Hits += 1;
    if (ev.suffixMatchLen >= 2) state.rank6Hits += 1;
    if (ev.suffixMatchLen > bestSuffixLen) bestSuffixLen = ev.suffixMatchLen;

    state.rankCounts.rank1 += ev.rankCounts[1];
    state.rankCounts.rank2 += ev.rankCounts[2];
    state.rankCounts.rank3 += ev.rankCounts[3];
    state.rankCounts.rank4 += ev.rankCounts[4];
    state.rankCounts.rank5 += ev.rankCounts[5];
    state.rankCounts.rank6 += ev.rankCounts[6];
    state.rankCounts.rank7 += ev.rankCounts[7];
    state.rankCounts.bonus += ev.rankCounts.bonus;

    const totalSheets = t.groups.length;
    const wonSheets =
      ev.rankCounts[1] +
      ev.rankCounts[2] +
      ev.rankCounts[3] +
      ev.rankCounts[4] +
      ev.rankCounts[5] +
      ev.rankCounts[6] +
      ev.rankCounts[7];
    state.rankCounts.miss += Math.max(0, totalSheets - wonSheets);

    const priority = ev.bestMainRank > 0 ? ev.bestMainRank : ev.hasBonus ? 2.5 : 99;
    if (priority < bestRankPriority) {
      bestRankPriority = priority;
      bestRankLabel = ev.bestLabel;
    }

    detailTickets.push({
      mode: t.mode,
      group: t.group,
      digits: t.digits,
      maskedPositions: t.maskedPositions,
      rankLabel: ev.bestLabel,
      prize: ev.totalPrize,
    });
  }

  state.totalCost += roundCost;
  state.totalPrize += roundPrize;

  state.details.push({
    round: target.round,
    date: target.date,
    actualGroup: target.group,
    actualDigits: target.digits,
    actualBonusDigits: target.bonusDigits,
    bestRankLabel,
    bestSuffixLen,
    roundCost,
    roundPrize,
    top3PosHits: top3Hits,
    generatedTickets: detailTickets,
  });
}

function finalizeBacktestResult(
  testedRounds: number,
  ticketsPerRound: number,
  combosPerRound: number,
  state: BacktestAccum,
): PensionBacktestResult {
  if (testedRounds === 0 || state.totalCombos === 0) {
    return {
      testedRounds: 0,
      ticketsPerRound,
      combosPerRound,
      totalCost: 0,
      totalPrize: 0,
      roiPct: 0,
      rank7HitRatePct: 0,
      rank7LiftPct: 0,
      rank6HitRatePct: 0,
      rank6LiftPct: 0,
      avgTop3PosHits: 0,
      posTop3Rates: [0, 0, 0, 0, 0, 0],
      rankCounts: state.rankCounts,
      details: [],
    };
  }

  const roiPct = state.totalCost > 0 ? (state.totalPrize / state.totalCost) * 100 : 0;
  const rank7HitRatePct = (state.rank7Hits / state.totalCombos) * 100;
  const rank6HitRatePct = (state.rank6Hits / state.totalCombos) * 100;
  const rank7LiftPct = ((rank7HitRatePct - 10) / 10) * 100;
  const rank6LiftPct = ((rank6HitRatePct - 1) / 1) * 100;
  const posTop3Rates = DIGIT_POSITIONS.map((p) =>
    Number(((state.posTop3Hits[p] / testedRounds) * 100).toFixed(1)),
  ) as [number, number, number, number, number, number];

  return {
    testedRounds,
    ticketsPerRound,
    combosPerRound,
    totalCost: state.totalCost,
    totalPrize: state.totalPrize,
    roiPct: Number(roiPct.toFixed(1)),
    rank7HitRatePct: Number(rank7HitRatePct.toFixed(2)),
    rank7LiftPct: Number(rank7LiftPct.toFixed(1)),
    rank6HitRatePct: Number(rank6HitRatePct.toFixed(2)),
    rank6LiftPct: Number(rank6LiftPct.toFixed(1)),
    avgTop3PosHits: Number((state.totalTop3PosHits / testedRounds).toFixed(2)),
    posTop3Rates,
    rankCounts: state.rankCounts,
    details: [...state.details].reverse(),
  };
}

export function runWalkForwardBacktest(opts: PensionBacktestOptions): PensionBacktestResult {
  const { sorted, testedRounds, startIdx, btPlan, ticketsPerRound, combosPerRound, state } =
    initBacktestContext(opts);
  for (let idx = startIdx; idx < sorted.length; idx += 1) {
    stepBacktestRound(sorted, idx, opts, btPlan, state);
  }
  return finalizeBacktestResult(testedRounds, ticketsPerRound, combosPerRound, state);
}

export async function runWalkForwardBacktestAsync(
  opts: PensionBacktestOptions,
  onProgress?: (done: number, total: number) => void,
  shouldCancel?: () => boolean,
): Promise<PensionBacktestResult | null> {
  const { sorted, testedRounds, startIdx, btPlan, ticketsPerRound, combosPerRound, state } =
    initBacktestContext(opts);
  if (testedRounds === 0) {
    onProgress?.(0, 0);
    return finalizeBacktestResult(0, ticketsPerRound, combosPerRound, state);
  }

  const CHUNK_SIZE = 6;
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
    : finalizeBacktestResult(testedRounds, ticketsPerRound, combosPerRound, state);
}
