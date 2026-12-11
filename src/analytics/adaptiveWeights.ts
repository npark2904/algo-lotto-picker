import { PREDICTOR_LIST, PREDICTOR_PRESETS } from '../algorithms/registry';
import type {
  LottoDraw,
  PredictorEnabledMap,
  PredictorId,
  PredictorWeights,
} from '../types/lotto';
import {
  getRoundAlgorithmMetrics,
  SCOREBOARD_PREDICTOR_IDS,
  type RoundAlgorithmMetrics,
  type ScoreboardContext,
} from './algorithmScoreboard';

/**
 * Virtual preset id saved in `activePreset` while "매주 자동 적응" is on. Like 'current' and
 * 'slip-custom' it is not in PREDICTOR_PRESETS and is never a search candidate.
 */
export const ADAPTIVE_PRESET_ID = 'adaptive';

export const ADAPTIVE_LOOKBACK = 30;
const DECAY = 0.97;
/** sd of a single round's AUC under random scores (6 winners vs 39). */
const AUC_SD = 0.128;
const SQUASH = 0.15;
const STEP = 5;

export interface AdaptiveStrategy {
  weights: PredictorWeights;
  enabled: PredictorEnabledMap;
  /** True when every algorithm did no better than random and the fallback was returned. */
  usedFallback: boolean;
  /** Decayed, standardized AUC sum per algorithm (the "누적" score before squashing). */
  evidence: Partial<Record<PredictorId, number>>;
}

/** The 균형 복합 preset, used when no algorithm has been doing better than random. */
export function balancedFallback(): { weights: PredictorWeights; enabled: PredictorEnabledMap } {
  const b = PREDICTOR_PRESETS.find((p) => p.id === 'balanced')!;
  return { weights: { ...b.weights }, enabled: { ...b.enabled } };
}

/**
 * Splits 100 into steps of 5 in proportion to `raw` (largest remainder; ties go to the earlier
 * algorithm in PREDICTOR_LIST).
 */
export function roundToSteps(raw: Partial<Record<PredictorId, number>>): PredictorWeights {
  const units = 100 / STEP;
  const ids = PREDICTOR_LIST.map((p) => p.id);
  const sum = ids.reduce((acc, id) => acc + Math.max(0, raw[id] ?? 0), 0);
  const out = {} as PredictorWeights;
  for (const id of ids) out[id] = 0;
  if (sum <= 0) return out;
  const quotas = ids.map((id, order) => {
    const q = (Math.max(0, raw[id] ?? 0) / sum) * units;
    return { id, order, base: Math.floor(q), frac: q - Math.floor(q) };
  });
  let left = units - quotas.reduce((acc, q) => acc + q.base, 0);
  const byFrac = [...quotas].sort((a, b) => b.frac - a.frac || a.order - b.order);
  for (const q of byFrac) {
    if (left <= 0) break;
    if (q.frac <= 0) continue;
    q.base += 1;
    left -= 1;
  }
  for (const q of quotas) out[q.id] = q.base * STEP;
  return out;
}

/**
 * The weighting rule on already-graded rounds. `newestFirst[0]` is the last draw (j = 1):
 *   evidence_k = Σ_j 0.97^(j-1) × (AUC_{t-j,k} − 0.5) / 0.128
 *   raw_k = max(0, tanh(0.15 × evidence_k)), 불운 역전 = 0
 * All zero → `fallback`; otherwise raw is scaled to 100 in steps of 5 and anything above 0 is on.
 */
export function adaptiveWeightsFromMetrics(
  newestFirst: Partial<Record<PredictorId, { auc: number }>>[],
  fallback: { weights: PredictorWeights; enabled: PredictorEnabledMap },
): AdaptiveStrategy {
  const evidence: Partial<Record<PredictorId, number>> = {};
  for (const id of SCOREBOARD_PREDICTOR_IDS) evidence[id] = 0;
  newestFirst.forEach((metrics, j) => {
    const decay = Math.pow(DECAY, j);
    for (const id of SCOREBOARD_PREDICTOR_IDS) {
      const auc = metrics[id]?.auc ?? 0.5;
      evidence[id]! += (decay * (auc - 0.5)) / AUC_SD;
    }
  });

  const raw: Partial<Record<PredictorId, number>> = {};
  let any = false;
  for (const id of SCOREBOARD_PREDICTOR_IDS) {
    raw[id] = Math.max(0, Math.tanh(SQUASH * (evidence[id] ?? 0)));
    if (raw[id]! > 0) any = true;
  }
  if (!any) {
    return {
      weights: { ...fallback.weights },
      enabled: { ...fallback.enabled },
      usedFallback: true,
      evidence,
    };
  }
  const weights = roundToSteps(raw);
  const enabled = {} as PredictorEnabledMap;
  for (const p of PREDICTOR_LIST) enabled[p.id] = weights[p.id] > 0;
  return { weights, enabled, usedFallback: false, evidence };
}

/**
 * Weights for the round right after `allDraws`, from each algorithm's record on its last
 * `lookback` draws (graded with getRoundAlgorithmMetrics, cached). Only `allDraws` is read, so the
 * result for round t never depends on draws after t-1.
 */
export function computeAdaptiveWeights(
  opts: {
    allDraws: LottoDraw[];
    lookback?: number;
    fallback: { weights: PredictorWeights; enabled: PredictorEnabledMap };
  } & ScoreboardContext,
): AdaptiveStrategy {
  const sorted = [...opts.allDraws].sort((a, b) => a.round - b.round);
  const lookback = Math.max(1, Math.floor(opts.lookback ?? ADAPTIVE_LOOKBACK));
  const newestFirst: RoundAlgorithmMetrics[] = [];
  for (let j = 1; j <= lookback; j += 1) {
    const idx = sorted.length - j;
    if (idx < 1) break;
    newestFirst.push(getRoundAlgorithmMetrics(sorted.slice(0, idx), sorted[idx], opts));
  }
  return adaptiveWeightsFromMetrics(newestFirst, opts.fallback);
}
