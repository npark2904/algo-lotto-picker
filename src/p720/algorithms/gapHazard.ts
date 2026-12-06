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

function computeGapHazardForSeries(
  length: number,
  matchAt: (idx: number) => boolean,
): { score: number; reason: string } {
  const gaps: number[] = [];
  let lastIdx = -1;

  for (let i = 0; i < length; i += 1) {
    if (matchAt(i)) {
      if (lastIdx !== -1) {
        gaps.push(i - lastIdx - 1);
      }
      lastIdx = i;
    }
  }

  const currentGap = lastIdx === -1 ? length : length - 1 - lastIdx;
  if (gaps.length === 0) {
    return {
      score: currentGap * 0.1,
      reason: `현재 ${currentGap}회 연속 미출현`,
    };
  }

  const avgGap = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  const cdf = gaps.filter((g) => g <= currentGap).length / gaps.length;
  const atOrAbove = gaps.filter((g) => g >= currentGap);
  const hitSoon = atOrAbove.filter((g) => g <= currentGap + 2).length;
  const localHazard = atOrAbove.length >= 3 ? hitSoon / atOrAbove.length : cdf * 0.5;

  return {
    score: cdf * 0.65 + localHazard * 0.35,
    reason: `현재 ${currentGap}회 미출현 (역대 평균 간격 ${avgGap.toFixed(1)}회, 상위 ${Math.round((1 - cdf) * 100)}%)`,
  };
}

export const gapHazardPredictor: PensionPredictor = {
  id: 'gapHazard',
  name: '오래 안 나온 숫자 주기 분석',
  shortName: '오래 안 나온 숫자',
  description:
    '각 조와 자릿수별로 당첨 후 다음 당첨까지 걸린 간격 분포를 분석해 출현 시기가 임박한 숫자를 찾습니다.',
  defaultWeight: 25,

  evaluate(ctx: PredictorContext): PredictorResult {
    const draws = ctx.allDraws.length > 0 ? ctx.allDraws : ctx.filteredDraws;
    const rawGroup: Record<number, number> = {};
    const groupReasons: Record<number, string> = {};

    for (const g of GROUP_NUMBERS) {
      const res = computeGapHazardForSeries(draws.length, (i) => draws[i].group === g);
      rawGroup[g] = res.score;
      groupReasons[g] = res.reason;
    }

    const rawDigits: SlotScores['digits'] = [{}, {}, {}, {}, {}, {}];
    const digitReasons: SlotReasons['digits'] = [{}, {}, {}, {}, {}, {}];

    for (const pos of DIGIT_POSITIONS) {
      for (let d = 0; d <= 9; d += 1) {
        const res = computeGapHazardForSeries(draws.length, (i) =>
          drawHasDigitAtPos(draws[i], pos, d, ctx.includeBonus),
        );
        rawDigits[pos][d] = res.score;
        digitReasons[pos][d] = res.reason;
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
