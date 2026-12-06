import { drawHasDigitAtPos } from '../analytics/frequency';
import {
  DIGIT_POSITIONS,
  GROUP_NUMBERS,
  type PensionPredictor,
  type PredictorContext,
  type PredictorResult,
  type SlotReasons,
  type SlotScores,
} from '../types/p720';
import { normalizeSlotScores } from './normalize';

export const emaMomentumPredictor: PensionPredictor = {
  id: 'emaMomentum',
  name: '최근 자주 나온 숫자 추세',
  shortName: '최근 자주 나온 숫자',
  description:
    '최근 회차에 반감기 가중치(EMA)를 두어 조와 각 자릿수별 단기 상승 흐름을 포착합니다.',
  defaultWeight: 15,

  evaluate(ctx: PredictorContext): PredictorResult {
    const draws = ctx.filteredDraws.length > 0 ? ctx.filteredDraws : ctx.allDraws;
    const halfLife = Math.max(3, ctx.params.emaHalfLife || 12);
    const n = draws.length;

    const weights = new Float64Array(n);
    let totalWeight = 0;
    for (let i = 0; i < n; i += 1) {
      const age = n - 1 - i;
      const w = Math.pow(0.5, age / halfLife);
      weights[i] = w;
      totalWeight += w;
    }

    const recent10 = draws.slice(-10);

    const rawGroup: Record<number, number> = {};
    const groupReasons: Record<number, string> = {};
    for (const g of GROUP_NUMBERS) {
      let weightedHits = 0;
      let recentCount = 0;
      for (let i = 0; i < n; i += 1) {
        if (draws[i].group === g) weightedHits += weights[i];
      }
      for (const d of recent10) {
        if (d.group === g) recentCount += 1;
      }
      const emaRate = totalWeight > 0 ? (weightedHits / totalWeight) * 100 : 0;
      rawGroup[g] = emaRate;
      groupReasons[g] = `EMA 가중 출현율 ${emaRate.toFixed(1)}% · 최근 ${recent10.length}회 중 ${recentCount}회 출현`;
    }

    const rawDigits: SlotScores['digits'] = [{}, {}, {}, {}, {}, {}];
    const digitReasons: SlotReasons['digits'] = [{}, {}, {}, {}, {}, {}];

    for (const pos of DIGIT_POSITIONS) {
      for (let digit = 0; digit <= 9; digit += 1) {
        let weightedHits = 0;
        let recentCount = 0;
        for (let i = 0; i < n; i += 1) {
          if (drawHasDigitAtPos(draws[i], pos, digit, ctx.includeBonus)) {
            weightedHits += weights[i];
          }
        }
        for (const d of recent10) {
          if (drawHasDigitAtPos(d, pos, digit, ctx.includeBonus)) {
            recentCount += 1;
          }
        }
        const emaRate = totalWeight > 0 ? (weightedHits / totalWeight) * 100 : 0;
        rawDigits[pos][digit] = emaRate;
        digitReasons[pos][digit] =
          `EMA 가중 출현율 ${emaRate.toFixed(1)}% · 최근 ${recent10.length}회 중 ${recentCount}회 출현`;
      }
    }

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      scores: normalizeSlotScores({ group: rawGroup, digits: rawDigits }),
      reasons: { group: groupReasons, digits: digitReasons },
    };
  },
};
