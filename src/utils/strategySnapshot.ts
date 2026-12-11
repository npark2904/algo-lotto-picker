import type {
  AlgorithmParams,
  ArrangementConfig,
  CombinationFilterConfig,
  PredictorEnabledMap,
  PredictorWeights,
  PurchasePlan,
} from '../types/lotto';
import { normalizePurchasePlan } from './purchasePlan';

/** Per-slip strategy part of a snapshot (slip structure and numbers are not part of it). */
export interface SlipStrategySnapshot {
  presetId?: string;
  customWeights?: PredictorWeights;
  customEnabled?: PredictorEnabledMap;
  customParams?: AlgorithmParams;
  customFilterConfig?: CombinationFilterConfig;
}

/**
 * Settings that produced a backtest result, kept by the comparison list so the user can
 * go back to them: base strategy, arrangement and per-slip strategies.
 */
export interface StrategySnapshot {
  weights: PredictorWeights;
  enabledMap: PredictorEnabledMap;
  activePreset: string;
  arrangement?: ArrangementConfig;
  slipStrategies: SlipStrategySnapshot[];
}

export function captureStrategySnapshot(input: {
  weights: PredictorWeights;
  enabledMap: PredictorEnabledMap;
  activePreset: string;
  purchasePlan: PurchasePlan;
}): StrategySnapshot {
  const plan = normalizePurchasePlan(input.purchasePlan);
  return {
    weights: { ...input.weights },
    enabledMap: { ...input.enabledMap },
    activePreset: input.activePreset,
    ...(plan.arrangement ? { arrangement: { ...plan.arrangement } } : {}),
    slipStrategies: plan.slips.map((slip) => ({
      presetId: slip.presetId,
      customWeights: slip.customWeights ? { ...slip.customWeights } : undefined,
      customEnabled: slip.customEnabled ? { ...slip.customEnabled } : undefined,
      customParams: slip.customParams ? { ...slip.customParams } : undefined,
      customFilterConfig: slip.customFilterConfig ? { ...slip.customFilterConfig } : undefined,
    })),
  };
}

/**
 * Applies a snapshot's arrangement and per-slip strategies to the current plan. Slips are matched by
 * position; slips the snapshot does not know keep their settings. Slip rows and numbers never change.
 */
export function applySnapshotToPlan(plan: PurchasePlan, snapshot: StrategySnapshot): PurchasePlan {
  const normalized = normalizePurchasePlan(plan);
  const slips = normalized.slips.map((slip, idx) => {
    const snap = snapshot.slipStrategies[idx];
    if (!snap) return slip;
    return {
      ...slip,
      presetId: snap.presetId,
      customWeights: snap.customWeights,
      customEnabled: snap.customEnabled,
      customParams: snap.customParams,
      customFilterConfig: snap.customFilterConfig,
    };
  });
  const arrangement = snapshot.arrangement ?? normalized.arrangement;
  return arrangement ? { slips, arrangement } : { slips };
}

/** Short arrangement label such as "분산 32" or "집중". */
export function describeArrangement(arrangement: ArrangementConfig | undefined): string {
  if (!arrangement || arrangement.mode === 'concentrated') return '집중';
  return `분산 ${arrangement.poolSize}`;
}
