import type { ArrangementConfig, PredictorEnabledMap, PredictorWeights, PurchasePlan } from '../types/lotto';
import { normalizePurchasePlan } from './purchasePlan';

/**
 * Settings that produced a backtest result, kept by the comparison list so the user can
 * go back to them: strategy and arrangement. (Per-slip strategies were removed in Phase 7 G2.)
 */
export interface StrategySnapshot {
  weights: PredictorWeights;
  enabledMap: PredictorEnabledMap;
  activePreset: string;
  arrangement?: ArrangementConfig;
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
  };
}

/**
 * Applies a snapshot's arrangement to the current plan. Slip rows and numbers never change.
 */
export function applySnapshotToPlan(plan: PurchasePlan, snapshot: StrategySnapshot): PurchasePlan {
  const normalized = normalizePurchasePlan(plan);
  const arrangement = snapshot.arrangement ?? normalized.arrangement;
  return arrangement ? { slips: normalized.slips, arrangement } : { slips: normalized.slips };
}

/** Short arrangement label such as "분산 32" or "집중". */
export function describeArrangement(arrangement: ArrangementConfig | undefined): string {
  if (!arrangement || arrangement.mode === 'concentrated') return '집중';
  return `분산 · 후보 ${arrangement.poolSize}개`;
}
