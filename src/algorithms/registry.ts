import type {
  CompositeEvaluation,
  LottoPredictor,
  PredictorContext,
  PredictorEnabledMap,
  PredictorId,
  PredictorResult,
  PredictorWeights,
} from '../types/lotto';
import { emaMomentumPredictor } from './emaMomentum';
import { gapHazardPredictor } from './gapHazard';
import { hurstSpectralPredictor } from './hurstSpectral';
import { markovSynergyPredictor } from './markovSynergy';
import { meanReversionPredictor } from './meanReversion';
import { personalCondenserPredictor } from './personalCondenser';
import { analogSegmentPredictor } from './analogSegment';
import { separatedChainPredictor } from './separatedChain';
import { windowRulePredictor } from './windowRule';

/**
 * Plugin-style predictor registry.
 * Adding a new algorithm module only requires registering it here.
 */
export const PREDICTOR_LIST: LottoPredictor[] = [
  meanReversionPredictor,
  gapHazardPredictor,
  emaMomentumPredictor,
  markovSynergyPredictor,
  hurstSpectralPredictor,
  windowRulePredictor,
  analogSegmentPredictor,
  separatedChainPredictor,
  personalCondenserPredictor,
];

export const PREDICTOR_MAP: Record<PredictorId, LottoPredictor> = {
  meanReversion: meanReversionPredictor,
  gapHazard: gapHazardPredictor,
  emaMomentum: emaMomentumPredictor,
  markovSynergy: markovSynergyPredictor,
  hurstSpectral: hurstSpectralPredictor,
  windowRule: windowRulePredictor,
  analogSegment: analogSegmentPredictor,
  separatedChain: separatedChainPredictor,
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
      hurstSpectral: 0,
      windowRule: 0,
      analogSegment: 0,
      separatedChain: 0,
      personalCondenser: 0,
    },
    enabled: {
      meanReversion: true,
      gapHazard: false,
      emaMomentum: false,
      markovSynergy: false,
      hurstSpectral: false,
      windowRule: false,
      analogSegment: false,
      separatedChain: false,
      personalCondenser: false,
    },
  },
  {
    id: 'only-gapHazard',
    label: '오래 안 나온 번호 단독',
    description: '장기 미출현(콜드 넘버) 갭 위상 점수(100%)만 사용',
    category: 'single',
    weights: {
      meanReversion: 0,
      gapHazard: 100,
      emaMomentum: 0,
      markovSynergy: 0,
      hurstSpectral: 0,
      windowRule: 0,
      analogSegment: 0,
      separatedChain: 0,
      personalCondenser: 0,
    },
    enabled: {
      meanReversion: false,
      gapHazard: true,
      emaMomentum: false,
      markovSynergy: false,
      hurstSpectral: false,
      windowRule: false,
      analogSegment: false,
      separatedChain: false,
      personalCondenser: false,
    },
  },
  {
    id: 'only-emaMomentum',
    label: '최근 자주 나온 번호 단독',
    description: '최근 단기 출현 추세(핫 넘버 EMA 모멘텀 100%)만 사용',
    category: 'single',
    weights: {
      meanReversion: 0,
      gapHazard: 0,
      emaMomentum: 100,
      markovSynergy: 0,
      hurstSpectral: 0,
      windowRule: 0,
      analogSegment: 0,
      separatedChain: 0,
      personalCondenser: 0,
    },
    enabled: {
      meanReversion: false,
      gapHazard: false,
      emaMomentum: true,
      markovSynergy: false,
      hurstSpectral: false,
      windowRule: false,
      analogSegment: false,
      separatedChain: false,
      personalCondenser: false,
    },
  },
  {
    id: 'only-markovSynergy',
    label: '연관 번호 단독',
    description: '역대 동반 출현 시너지(마코프 연관성 100%)만 사용',
    category: 'single',
    weights: {
      meanReversion: 0,
      gapHazard: 0,
      emaMomentum: 0,
      markovSynergy: 100,
      hurstSpectral: 0,
      windowRule: 0,
      analogSegment: 0,
      separatedChain: 0,
      personalCondenser: 0,
    },
    enabled: {
      meanReversion: false,
      gapHazard: false,
      emaMomentum: false,
      markovSynergy: true,
      hurstSpectral: false,
      windowRule: false,
      analogSegment: false,
      separatedChain: false,
      personalCondenser: false,
    },
  },
  {
    id: 'only-hurstSpectral',
    label: 'AI 변곡점·공명 단독',
    description: 'AI 흐름 전환·복합 공명 분석 점수(100%)만 사용',
    category: 'single',
    weights: {
      meanReversion: 0,
      gapHazard: 0,
      emaMomentum: 0,
      markovSynergy: 0,
      hurstSpectral: 100,
      windowRule: 0,
      analogSegment: 0,
      separatedChain: 0,
      personalCondenser: 0,
    },
    enabled: {
      meanReversion: false,
      gapHazard: false,
      emaMomentum: false,
      markovSynergy: false,
      hurstSpectral: true,
      windowRule: false,
      analogSegment: false,
      separatedChain: false,
      personalCondenser: false,
    },
  },
  {
    id: 'only-windowRule',
    label: '구간 규칙 학습 단독',
    description: '설정한 기간에서 학습한 출현 규칙 점수(100%)만 사용',
    category: 'single',
    weights: {
      meanReversion: 0,
      gapHazard: 0,
      emaMomentum: 0,
      markovSynergy: 0,
      hurstSpectral: 0,
      windowRule: 100,
      analogSegment: 0,
      separatedChain: 0,
      personalCondenser: 0,
    },
    enabled: {
      meanReversion: false,
      gapHazard: false,
      emaMomentum: false,
      markovSynergy: false,
      hurstSpectral: false,
      windowRule: true,
      analogSegment: false,
      separatedChain: false,
      personalCondenser: false,
    },
  },
  {
    id: 'only-analogSegment',
    label: '유사 구간 탐색 단독',
    description: '지금과 닮은 과거 구간 직후의 출현 점수(100%)만 사용',
    category: 'single',
    weights: {
      meanReversion: 0,
      gapHazard: 0,
      emaMomentum: 0,
      markovSynergy: 0,
      hurstSpectral: 0,
      windowRule: 0,
      analogSegment: 100,
      separatedChain: 0,
      personalCondenser: 0,
    },
    enabled: {
      meanReversion: false,
      gapHazard: false,
      emaMomentum: false,
      markovSynergy: false,
      hurstSpectral: false,
      windowRule: false,
      analogSegment: true,
      separatedChain: false,
      personalCondenser: false,
    },
  },
  {
    id: 'only-separatedChain',
    label: '교정분리 연쇄 단독',
    description: '교정분리 연산과 직전 회차 간 연쇄 간격수(사슬)·징검다리 패턴 점수(100%)만 사용',
    category: 'single',
    weights: {
      meanReversion: 0,
      gapHazard: 0,
      emaMomentum: 0,
      markovSynergy: 0,
      hurstSpectral: 0,
      windowRule: 0,
      analogSegment: 0,
      separatedChain: 100,
      personalCondenser: 0,
    },
    enabled: {
      meanReversion: false,
      gapHazard: false,
      emaMomentum: false,
      markovSynergy: false,
      hurstSpectral: false,
      windowRule: false,
      analogSegment: false,
      separatedChain: true,
      personalCondenser: false,
    },
  },
  {
    id: 'only-personalCondenser',
    label: '불운 역전 단독',
    description: '1단계에서 마킹한 불운 역전 번호 가중치(100%)만 사용',
    category: 'single',
    weights: {
      meanReversion: 0,
      gapHazard: 0,
      emaMomentum: 0,
      markovSynergy: 0,
      hurstSpectral: 0,
      windowRule: 0,
      analogSegment: 0,
      separatedChain: 0,
      personalCondenser: 100,
    },
    enabled: {
      meanReversion: false,
      gapHazard: false,
      emaMomentum: false,
      markovSynergy: false,
      hurstSpectral: false,
      windowRule: false,
      analogSegment: false,
      separatedChain: false,
      personalCondenser: true,
    },
  },
  {
    id: 'balanced',
    label: '균형 복합',
    description: '평균 수렴(35%) + 오래 안 나온 번호(25%) + 최근 자주 나온 번호(15%) + 연관 번호(15%) + 불운 역전(10%)',
    category: 'combo',
    weights: {
      meanReversion: 35,
      gapHazard: 25,
      emaMomentum: 15,
      markovSynergy: 15,
      hurstSpectral: 0,
      windowRule: 0,
      analogSegment: 0,
      separatedChain: 0,
      personalCondenser: 10,
    },
    enabled: {
      meanReversion: true,
      gapHazard: true,
      emaMomentum: true,
      markovSynergy: true,
      hurstSpectral: false,
      windowRule: false,
      analogSegment: false,
      separatedChain: false,
      personalCondenser: true,
    },
  },
  {
    id: 'aiResonance',
    label: 'AI 공명 · 수렴 복합',
    description: 'AI 변곡점·공명(50%) + 평균 수렴(25%) + 오래 안 나온 번호(10%) + 연관 번호(10%) + 최근 추세(5%)',
    category: 'combo',
    weights: {
      meanReversion: 25,
      gapHazard: 10,
      emaMomentum: 5,
      markovSynergy: 10,
      hurstSpectral: 50,
      windowRule: 0,
      analogSegment: 0,
      separatedChain: 0,
      personalCondenser: 0,
    },
    enabled: {
      meanReversion: true,
      gapHazard: true,
      emaMomentum: true,
      markovSynergy: true,
      hurstSpectral: true,
      windowRule: false,
      analogSegment: false,
      separatedChain: false,
      personalCondenser: false,
    },
  },
  {
    id: 'convergence',
    label: '평균 수렴 집중',
    description: '수렴 주기 W* 내 과소 출현 및 평균 복귀 임박 번호 집중 공략',
    weights: {
      meanReversion: 60,
      gapHazard: 25,
      emaMomentum: 5,
      markovSynergy: 10,
      hurstSpectral: 0,
      windowRule: 0,
      analogSegment: 0,
      separatedChain: 0,
      personalCondenser: 0,
    },
    enabled: {
      meanReversion: true,
      gapHazard: true,
      emaMomentum: true,
      markovSynergy: true,
      hurstSpectral: false,
      windowRule: false,
      analogSegment: false,
      separatedChain: false,
      personalCondenser: false,
    },
  },
  {
    id: 'condenser',
    label: '불운 역전 집중',
    description: '1·2차 불운 역전 마킹 번호를 한 줄당 1~2개씩 나눠 담고 나머지 자리를 통계 상위 번호로 채움',
    weights: {
      meanReversion: 35,
      gapHazard: 20,
      emaMomentum: 10,
      markovSynergy: 10,
      hurstSpectral: 0,
      windowRule: 0,
      analogSegment: 0,
      separatedChain: 0,
      personalCondenser: 25,
    },
    enabled: {
      meanReversion: true,
      gapHazard: true,
      emaMomentum: true,
      markovSynergy: true,
      hurstSpectral: false,
      windowRule: false,
      analogSegment: false,
      separatedChain: false,
      personalCondenser: true,
    },
  },
  {
    id: 'hotCold',
    label: '핫·콜드 조화',
    description: '단기 상승 모멘텀(핫 넘버)과 미출현 회귀(콜드 넘버)를 반반 결합',
    weights: {
      meanReversion: 30,
      gapHazard: 20,
      emaMomentum: 35,
      markovSynergy: 15,
      hurstSpectral: 0,
      windowRule: 0,
      analogSegment: 0,
      separatedChain: 0,
      personalCondenser: 0,
    },
    enabled: {
      meanReversion: true,
      gapHazard: true,
      emaMomentum: true,
      markovSynergy: true,
      hurstSpectral: false,
      windowRule: false,
      analogSegment: false,
      separatedChain: false,
      personalCondenser: false,
    },
  },
];

/**
 * Saved weights from before an algorithm existed lack its key: fill every missing (or invalid)
 * weight with 0 so sliders, ratios and the engine all read a number.
 */
export function completePredictorWeights(
  weights: Partial<Record<string, unknown>> | null | undefined,
): PredictorWeights {
  const out = {} as PredictorWeights;
  for (const p of PREDICTOR_LIST) {
    const v = Number(weights?.[p.id]);
    out[p.id] = Number.isFinite(v) ? v : 0;
  }
  return out;
}

/** Same as completePredictorWeights for on/off maps: a missing key means off. */
export function completeEnabledMap(
  enabled: Partial<Record<string, unknown>> | null | undefined,
): PredictorEnabledMap {
  const out = {} as PredictorEnabledMap;
  for (const p of PREDICTOR_LIST) out[p.id] = enabled?.[p.id] === true;
  return out;
}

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

  const compositeScores: Record<number, number> = {};
  const breakdown: Record<number, Record<PredictorId, number>> = {};

  for (let num = 1; num <= 45; num += 1) {
    let weightedSum = 0;
    const numBreak = {} as Record<PredictorId, number>;

    for (const predictor of PREDICTOR_LIST) {
      const id = predictor.id;
      const rawScore = results[id]?.scores[num] ?? 50;
      const w = enabledMap[id] ? Math.max(0, weights[id] ?? 0) : 0;
      numBreak[id] = Number(rawScore.toFixed(1));
      weightedSum += rawScore * w;
    }

    breakdown[num] = numBreak;
    compositeScores[num] =
      activeWeightSum > 0 ? Number((weightedSum / activeWeightSum).toFixed(6)) : 50;
  }

  const topNumbers = Array.from({ length: 45 }, (_, i) => i + 1).sort(
    (a, b) => compositeScores[b] - compositeScores[a],
  );

  return {
    compositeScores,
    breakdown,
    results: results as Record<PredictorId, PredictorResult>,
    topNumbers,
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
