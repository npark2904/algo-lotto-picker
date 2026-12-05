import { PREDICTOR_LIST } from '../algorithms/registry';
import type {
  PredictorEnabledMap,
  PredictorId,
  PredictorWeights,
} from '../types/lotto';

export interface EffectiveAlgorithmRatio {
  id: PredictorId;
  shortName: string;
  isOn: boolean;
  rawWeight: number;
  effectivePct: number;
}

export interface StrategyRatioSummary {
  rawSum: number;
  items: EffectiveAlgorithmRatio[];
  activeItems: EffectiveAlgorithmRatio[];
  summaryText: string;
}

/**
 * Computes effective normalized percentages for a weight/enabled configuration,
 * matching evaluateComposite()'s activeWeightSum normalization.
 */
export function computeStrategyRatios(
  weights: PredictorWeights,
  enabled: PredictorEnabledMap,
): StrategyRatioSummary {
  let rawSum = 0;
  for (const pred of PREDICTOR_LIST) {
    if (enabled[pred.id] && (weights[pred.id] ?? 0) > 0) {
      rawSum += Math.max(0, weights[pred.id] ?? 0);
    }
  }

  const items: EffectiveAlgorithmRatio[] = PREDICTOR_LIST.map((pred) => {
    const isOn = Boolean(enabled[pred.id]);
    const rawWeight = Math.max(0, weights[pred.id] ?? 0);
    const effectivePct =
      isOn && rawWeight > 0 && rawSum > 0
        ? Number(((rawWeight / rawSum) * 100).toFixed(1))
        : 0;
    return {
      id: pred.id,
      shortName: pred.shortName,
      isOn,
      rawWeight,
      effectivePct,
    };
  });

  const activeItems = items.filter((item) => item.isOn && item.rawWeight > 0);
  const summaryText =
    activeItems.length > 0
      ? activeItems.map((it) => `${it.shortName} ${it.effectivePct}%`).join(' · ')
      : '활성 알고리즘 없음 (균등 50점 기준)';

  return {
    rawSum,
    items,
    activeItems,
    summaryText,
  };
}
