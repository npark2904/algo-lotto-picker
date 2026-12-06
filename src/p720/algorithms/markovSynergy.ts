import {
  DIGIT_POSITIONS,
  GROUP_NUMBERS,
  type PensionDraw,
  type PensionPredictor,
  type PredictorContext,
  type PredictorResult,
  type SlotReasons,
  type SlotScores,
} from '../types/p720';
import { createEmptySlotScores, normalizeSlotScores } from './normalize';

/**
 * Builds 5 adjacent-digit lift matrices (pos, pos+1) of size 10x10.
 */
export function buildAdjacentDigitMatrix(
  draws: PensionDraw[],
  includeBonus: boolean,
): Float64Array[][] {
  const pairMatrices: Float64Array[][] = Array.from({ length: 5 }, () =>
    Array.from({ length: 10 }, () => new Float64Array(10)),
  );
  const posCounts: Float64Array[] = Array.from({ length: 6 }, () => new Float64Array(10));
  let totalObs = 0;

  const addDigits = (digits: readonly number[]) => {
    totalObs += 1;
    for (let pos = 0; pos < 6; pos += 1) {
      const d = digits[pos];
      if (d >= 0 && d <= 9) posCounts[pos][d] += 1;
      if (pos < 5) {
        const nextD = digits[pos + 1];
        if (d >= 0 && d <= 9 && nextD >= 0 && nextD <= 9) {
          pairMatrices[pos][d][nextD] += 1;
        }
      }
    }
  };

  for (const draw of draws) {
    addDigits(draw.digits);
    if (includeBonus) addDigits(draw.bonusDigits);
  }

  const n = Math.max(1, totalObs);
  const lift: Float64Array[][] = Array.from({ length: 5 }, () =>
    Array.from({ length: 10 }, () => new Float64Array(10)),
  );

  for (let pos = 0; pos < 5; pos += 1) {
    for (let a = 0; a <= 9; a += 1) {
      for (let b = 0; b <= 9; b += 1) {
        const expected = (posCounts[pos][a] * posCounts[pos + 1][b]) / n;
        lift[pos][a][b] = expected > 0.5 ? pairMatrices[pos][a][b] / expected : 1;
      }
    }
  }

  return lift;
}

export const markovSynergyPredictor: PensionPredictor = {
  id: 'markovSynergy',
  name: '직전 회차 연관 숫자 분석',
  shortName: '직전 회차 연관',
  description:
    '직전 회차 같은 자리에서 다음 회차로 이어지는 1차 마르코프 전이와 인접 자릿수 간 연관성을 분석합니다.',
  defaultWeight: 15,

  evaluate(ctx: PredictorContext): PredictorResult {
    const draws = ctx.allDraws.length > 0 ? ctx.allDraws : ctx.filteredDraws;

    if (draws.length < 2) {
      const emptyReasons: SlotReasons = {
        group: {},
        digits: [{}, {}, {}, {}, {}, {}],
      };
      for (const g of GROUP_NUMBERS) emptyReasons.group[g] = '전이 학습을 위한 회차 이력 부족';
      for (const pos of DIGIT_POSITIONS) {
        for (let d = 0; d <= 9; d += 1) emptyReasons.digits[pos][d] = '전이 학습을 위한 회차 이력 부족';
      }
      return {
        id: this.id,
        name: this.name,
        description: this.description,
        scores: createEmptySlotScores(50),
        reasons: emptyReasons,
      };
    }

    const blend = Math.max(0.2, Math.min(1, ctx.params.markovBlend || 0.7));
    const latest = draws[draws.length - 1];

    // Group transitions (1..5 -> 1..5)
    const groupTrans = Array.from({ length: 6 }, () => new Float64Array(6));
    const groupPrevCounts = new Float64Array(6);
    for (let t = 1; t < draws.length; t += 1) {
      const p = draws[t - 1].group;
      const c = draws[t].group;
      if (p >= 1 && p <= 5 && c >= 1 && c <= 5) {
        groupPrevCounts[p] += 1;
        groupTrans[p][c] += 1;
      }
    }

    const rawGroup: Record<number, number> = {};
    const groupReasons: Record<number, string> = {};
    const baseGroupP = 0.2;
    const prevGroup = latest.group;
    for (const g of GROUP_NUMBERS) {
      const smoothed = (groupTrans[prevGroup][g] + 2 * baseGroupP) / (groupPrevCounts[prevGroup] + 2);
      const lift = smoothed / baseGroupP;
      rawGroup[g] = smoothed * blend + baseGroupP * (1 - blend);
      groupReasons[g] = `직전 ${latest.round}회 [${prevGroup}조] 후속 전이 강도 ${(lift * 100).toFixed(0)}%`;
    }

    // Per-position transitions (0..9 -> 0..9)
    const rawDigits: SlotScores['digits'] = [{}, {}, {}, {}, {}, {}];
    const digitReasons: SlotReasons['digits'] = [{}, {}, {}, {}, {}, {}];
    const baseDigitP = 0.1;

    for (const pos of DIGIT_POSITIONS) {
      const trans = Array.from({ length: 10 }, () => new Float64Array(10));
      const prevCounts = new Float64Array(10);

      for (let t = 1; t < draws.length; t += 1) {
        const pMain = draws[t - 1].digits[pos];
        const cMain = draws[t].digits[pos];
        prevCounts[pMain] += 1;
        trans[pMain][cMain] += 1;
        if (ctx.includeBonus) {
          const pBonus = draws[t - 1].bonusDigits[pos];
          const cBonus = draws[t].bonusDigits[pos];
          prevCounts[pBonus] += 1;
          trans[pBonus][cBonus] += 1;
        }
      }

      const latestVal = latest.digits[pos];
      for (let d = 0; d <= 9; d += 1) {
        const smoothed = (trans[latestVal][d] + 2 * baseDigitP) / (prevCounts[latestVal] + 2);
        const lift = smoothed / baseDigitP;
        rawDigits[pos][d] = smoothed * blend + baseDigitP * (1 - blend);
        digitReasons[pos][d] =
          `직전 ${latest.round}회 [${latestVal}] 후속 전이 강도 ${(lift * 100).toFixed(0)}% (전이율 ${(smoothed * 100).toFixed(1)}%)`;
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
