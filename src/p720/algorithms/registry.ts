import {
  DIGIT_POSITIONS,
  GROUP_NUMBERS,
  type CompositeEvaluation,
  type PensionPredictor,
  type PredictorContext,
  type PredictorEnabledMap,
  type PredictorId,
  type PredictorResult,
  type PredictorWeights,
  type SlotScores,
} from '../types/p720';
import { emaMomentumPredictor } from './emaMomentum';
import { gapHazardPredictor } from './gapHazard';
import { markovSynergyPredictor } from './markovSynergy';
import { meanReversionPredictor } from './meanReversion';
import { metaAdaptivePredictor } from './metaAdaptive';
import { personalCondenserPredictor } from './personalCondenser';

export const PREDICTOR_LIST: PensionPredictor[] = [
  meanReversionPredictor,
  gapHazardPredictor,
  emaMomentumPredictor,
  markovSynergyPredictor,
  metaAdaptivePredictor,
  personalCondenserPredictor,
];

export const PREDICTOR_MAP: Record<PredictorId, PensionPredictor> = {
  meanReversion: meanReversionPredictor,
  gapHazard: gapHazardPredictor,
  emaMomentum: emaMomentumPredictor,
  markovSynergy: markovSynergyPredictor,
  metaAdaptive: metaAdaptivePredictor,
  personalCondenser: personalCondenserPredictor,
};

export interface PredictorPreset {
  id: string;
  label: string;
  description: string;
  category?: 'single' | 'combo';
  weights: PredictorWeights;
  enabled: PredictorEnabledMap;
}

export const PREDICTOR_PRESETS: PredictorPreset[] = [
  {
    id: 'only-meanReversion',
    label: '평균 수렴 단독',
    description: '수렴 주기 W* 대비 부족 출현·회귀 압력 점수(100%)만 사용',
    category: 'single',
    weights: {
      meanReversion: 100,
      gapHazard: 0,
      emaMomentum: 0,
      markovSynergy: 0,
      metaAdaptive: 0,
      personalCondenser: 0,
    },
    enabled: {
      meanReversion: true,
      gapHazard: false,
      emaMomentum: false,
      markovSynergy: false,
      metaAdaptive: false,
      personalCondenser: false,
    },
  },
  {
    id: 'only-gapHazard',
    label: '오래 안 나온 숫자 단독',
    description: '장기 미출현(콜드 숫자) 갭 위험률 점수(100%)만 사용',
    category: 'single',
    weights: {
      meanReversion: 0,
      gapHazard: 100,
      emaMomentum: 0,
      markovSynergy: 0,
      metaAdaptive: 0,
      personalCondenser: 0,
    },
    enabled: {
      meanReversion: false,
      gapHazard: true,
      emaMomentum: false,
      markovSynergy: false,
      metaAdaptive: false,
      personalCondenser: false,
    },
  },
  {
    id: 'only-emaMomentum',
    label: '최근 자주 나온 숫자 단독',
    description: '최근 단기 출현 추세(EMA 모멘텀 100%)만 사용',
    category: 'single',
    weights: {
      meanReversion: 0,
      gapHazard: 0,
      emaMomentum: 100,
      markovSynergy: 0,
      metaAdaptive: 0,
      personalCondenser: 0,
    },
    enabled: {
      meanReversion: false,
      gapHazard: false,
      emaMomentum: true,
      markovSynergy: false,
      metaAdaptive: false,
      personalCondenser: false,
    },
  },
  {
    id: 'only-markovSynergy',
    label: '연관 숫자 단독',
    description: '직전 회차 전이 및 인접 자리 연관성(100%)만 사용',
    category: 'single',
    weights: {
      meanReversion: 0,
      gapHazard: 0,
      emaMomentum: 0,
      markovSynergy: 100,
      metaAdaptive: 0,
      personalCondenser: 0,
    },
    enabled: {
      meanReversion: false,
      gapHazard: false,
      emaMomentum: false,
      markovSynergy: true,
      metaAdaptive: false,
      personalCondenser: false,
    },
  },
  {
    id: 'only-metaAdaptive',
    label: 'AI 메타 적응형 단독',
    description: '자리별 자기교정 메타 학습 + 교차 시차 + 끝자리 패턴 디코더(100%)만 사용',
    category: 'single',
    weights: {
      meanReversion: 0,
      gapHazard: 0,
      emaMomentum: 0,
      markovSynergy: 0,
      metaAdaptive: 100,
      personalCondenser: 0,
    },
    enabled: {
      meanReversion: false,
      gapHazard: false,
      emaMomentum: false,
      markovSynergy: false,
      metaAdaptive: true,
      personalCondenser: false,
    },
  },
  {
    id: 'only-personalCondenser',
    label: '불운 역전 단독',
    description: '1단계 직감 픽 + 랜덤 자리 마스크 커버링(100%)만 사용',
    category: 'single',
    weights: {
      meanReversion: 0,
      gapHazard: 0,
      emaMomentum: 0,
      markovSynergy: 0,
      metaAdaptive: 0,
      personalCondenser: 100,
    },
    enabled: {
      meanReversion: false,
      gapHazard: false,
      emaMomentum: false,
      markovSynergy: false,
      metaAdaptive: false,
      personalCondenser: true,
    },
  },
  {
    id: 'balanced',
    label: '균형 복합',
    description: '평균 수렴(35%) + 미출현 주기(25%) + 최근 추세(15%) + 연관 숫자(15%) + 불운 역전(10%)',
    category: 'combo',
    weights: {
      meanReversion: 35,
      gapHazard: 25,
      emaMomentum: 15,
      markovSynergy: 15,
      metaAdaptive: 0,
      personalCondenser: 10,
    },
    enabled: {
      meanReversion: true,
      gapHazard: true,
      emaMomentum: true,
      markovSynergy: true,
      metaAdaptive: false,
      personalCondenser: true,
    },
  },
  {
    id: 'aiHybrid',
    label: 'AI 메타 · 끝자리 집중',
    description: 'AI 메타 적응형(45%) + 평균 수렴(20%) + 갭(15%) + 추세(10%) + 연관(10%)',
    category: 'combo',
    weights: {
      meanReversion: 20,
      gapHazard: 15,
      emaMomentum: 10,
      markovSynergy: 10,
      metaAdaptive: 45,
      personalCondenser: 0,
    },
    enabled: {
      meanReversion: true,
      gapHazard: true,
      emaMomentum: true,
      markovSynergy: true,
      metaAdaptive: true,
      personalCondenser: false,
    },
  },
  {
    id: 'convergence',
    label: '평균 수렴 집중',
    description: '수렴 주기 W* 내 과소 출현 및 평균 복귀 임박 숫자 집중 공략',
    category: 'combo',
    weights: {
      meanReversion: 60,
      gapHazard: 25,
      emaMomentum: 5,
      markovSynergy: 10,
      metaAdaptive: 0,
      personalCondenser: 0,
    },
    enabled: {
      meanReversion: true,
      gapHazard: true,
      emaMomentum: true,
      markovSynergy: true,
      metaAdaptive: false,
      personalCondenser: false,
    },
  },
  {
    id: 'condenser',
    label: '불운 역전 집중',
    description: '직감 픽에서 랜덤 1~2자리만 유지하고 나머지 자리는 통계 역전 보완',
    category: 'combo',
    weights: {
      meanReversion: 35,
      gapHazard: 20,
      emaMomentum: 10,
      markovSynergy: 10,
      metaAdaptive: 0,
      personalCondenser: 25,
    },
    enabled: {
      meanReversion: true,
      gapHazard: true,
      emaMomentum: true,
      markovSynergy: true,
      metaAdaptive: false,
      personalCondenser: true,
    },
  },
  {
    id: 'hotCold',
    label: '핫·콜드 조화',
    description: '단기 상승 모멘텀(핫 숫자)과 미출현 회귀(콜드 숫자) 결합',
    category: 'combo',
    weights: {
      meanReversion: 30,
      gapHazard: 20,
      emaMomentum: 35,
      markovSynergy: 15,
      metaAdaptive: 0,
      personalCondenser: 0,
    },
    enabled: {
      meanReversion: true,
      gapHazard: true,
      emaMomentum: true,
      markovSynergy: true,
      metaAdaptive: false,
      personalCondenser: false,
    },
  },
];

export function evaluateCompositeFromResults(
  results: Partial<Record<PredictorId, PredictorResult>>,
  weights: PredictorWeights,
  enabledMap: PredictorEnabledMap,
): CompositeEvaluation {
  let activeWeightSum = 0;
  for (const predictor of PREDICTOR_LIST) {
    if (enabledMap[predictor.id] && (weights[predictor.id] ?? 0) > 0) {
      activeWeightSum += weights[predictor.id];
    }
  }

  const groupScores: Record<number, number> = {};
  const groupBreak: Record<number, Record<PredictorId, number>> = {};

  for (const g of GROUP_NUMBERS) {
    let weightedSum = 0;
    const b = {} as Record<PredictorId, number>;
    for (const pred of PREDICTOR_LIST) {
      const id = pred.id;
      const rawScore = results[id]?.scores.group[g] ?? 50;
      const w = enabledMap[id] ? Math.max(0, weights[id] ?? 0) : 0;
      b[id] = Number(rawScore.toFixed(1));
      weightedSum += rawScore * w;
    }
    groupBreak[g] = b;
    groupScores[g] = activeWeightSum > 0 ? Number((weightedSum / activeWeightSum).toFixed(6)) : 50;
  }

  const digitScores = DIGIT_POSITIONS.map(() => ({})) as SlotScores['digits'];
  const digitBreak = DIGIT_POSITIONS.map(() => ({})) as CompositeEvaluation['breakdown']['digits'];

  for (const pos of DIGIT_POSITIONS) {
    for (let d = 0; d <= 9; d += 1) {
      let weightedSum = 0;
      const b = {} as Record<PredictorId, number>;
      for (const pred of PREDICTOR_LIST) {
        const id = pred.id;
        const rawScore = results[id]?.scores.digits[pos][d] ?? 50;
        const w = enabledMap[id] ? Math.max(0, weights[id] ?? 0) : 0;
        b[id] = Number(rawScore.toFixed(1));
        weightedSum += rawScore * w;
      }
      digitBreak[pos][d] = b;
      digitScores[pos][d] =
        activeWeightSum > 0 ? Number((weightedSum / activeWeightSum).toFixed(6)) : 50;
    }
  }

  const topGroups = [...GROUP_NUMBERS].sort((a, b) => groupScores[b] - groupScores[a]);
  const topDigitsByPos = DIGIT_POSITIONS.map((pos) =>
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].sort((a, b) => digitScores[pos][b] - digitScores[pos][a]),
  ) as CompositeEvaluation['topDigitsByPos'];

  return {
    compositeScores: { group: groupScores, digits: digitScores },
    breakdown: { group: groupBreak, digits: digitBreak },
    results: results as Record<PredictorId, PredictorResult>,
    topDigitsByPos,
    topGroups,
  };
}

export function evaluateComposite(
  ctx: PredictorContext,
  weights: PredictorWeights,
  enabledMap: PredictorEnabledMap,
  options?: { skipDisabled?: boolean },
): CompositeEvaluation {
  const results: Partial<Record<PredictorId, PredictorResult>> = {};

  for (const predictor of PREDICTOR_LIST) {
    const isActive = Boolean(enabledMap[predictor.id] && (weights[predictor.id] ?? 0) > 0);
    if (options?.skipDisabled && !isActive) {
      continue;
    }
    results[predictor.id] = predictor.evaluate(ctx);
  }

  return evaluateCompositeFromResults(results, weights, enabledMap);
}

/**
 * 해당 전략/프리셋이 1단계 '불운 역전(personalCondenser)' 알고리즘을 실질적으로 사용하는지 판별합니다.
 */
export function usesPersonalCondenser(
  weights?: Partial<PredictorWeights> | null,
  enabledMap?: Partial<PredictorEnabledMap> | null,
): boolean {
  return Boolean(enabledMap?.personalCondenser && (weights?.personalCondenser ?? 0) > 0);
}

/**
 * 1단계 마킹 번호가 없을 때 불운 역전(personalCondenser)을 강제로 OFF(0%) 처리한 전략 사본을 반환합니다.
 */
export function stripPersonalCondenser(
  weights: PredictorWeights,
  enabledMap: PredictorEnabledMap,
): { weights: PredictorWeights; enabledMap: PredictorEnabledMap } {
  return {
    weights: { ...weights, personalCondenser: 0 },
    enabledMap: { ...enabledMap, personalCondenser: false },
  };
}

/**
 * 1단계 마킹 번호가 없을 때 프리셋 자체를 비활성화해야 하는지 판별합니다.
 * ('balanced' 균형 복합은 불운 역전만 제외하고 계속 사용할 수 있습니다.)
 */
export function isPresetDisabledWithoutPersonal(
  presetId: string,
  weights?: Partial<PredictorWeights> | null,
  enabledMap?: Partial<PredictorEnabledMap> | null,
  hasPersonalMarkings = false,
): boolean {
  if (hasPersonalMarkings) return false;
  if (presetId === 'balanced') return false;
  return usesPersonalCondenser(weights, enabledMap);
}

/**
 * 1단계 마킹 번호가 없을 때 '균형 복합' 프리셋에 '(불운 역전 제외)' 표기를 붙입니다.
 */
export function getPresetDisplayLabel(
  presetId: string,
  label: string,
  hasPersonalMarkings: boolean,
): string {
  if (!hasPersonalMarkings && presetId === 'balanced') {
    return `${label} (불운 역전 제외)`;
  }
  return label;
}
