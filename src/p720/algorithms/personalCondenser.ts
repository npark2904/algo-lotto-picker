import {
  DIGIT_POSITIONS,
  GROUP_NUMBERS,
  type PensionPredictor,
  type PredictorContext,
  type PredictorResult,
  type SlotReasons,
  type SlotScores,
} from '../types/p720';
import { getPersonalDigitFrequencies } from '../utils/personalInput';
import { gapHazardPredictor } from './gapHazard';
import { meanReversionPredictor } from './meanReversion';
import { normalizeSlotScores } from './normalize';

export const personalCondenserPredictor: PensionPredictor = {
  id: 'personalCondenser',
  name: '내 직감 · 불운 역전 분석',
  shortName: '불운 역전',
  description:
    '내가 뽑은 1·2차 직감 픽(조·6자리)의 반복 출현 빈도와 통계 지표를 결합하며, 랜덤 자리 마스크 커버링을 통해 선택 자리는 보존하고 나머지 자리는 역전 회피를 수행합니다.',
  defaultWeight: 10,

  evaluate(ctx: PredictorContext): PredictorResult {
    const { excludedByPos, excludedGroups, matchMode } = ctx.personalInput;
    const exGroupSet = new Set(excludedGroups);
    const {
      freqA,
      freqB,
      groupFreqA,
      groupFreqB,
      anyDigitFreqA,
      anyDigitFreqB,
      totalGamesA,
      totalGamesB,
      hasAnyPicks,
    } = getPersonalDigitFrequencies(ctx.personalInput);

    const revRes = meanReversionPredictor.evaluate(ctx);
    const gapRes = gapHazardPredictor.evaluate(ctx);

    const rawGroup: Record<number, number> = {};
    const groupReasons: Record<number, string> = {};
    const rawDigits: SlotScores['digits'] = [{}, {}, {}, {}, {}, {}];
    const digitReasons: SlotReasons['digits'] = [{}, {}, {}, {}, {}, {}];

    const groupObjScore = (g: number) =>
      revRes.scores.group[g] * 0.55 + gapRes.scores.group[g] * 0.45;

    const digitObjScore = (pos: number, d: number) => {
      const base = revRes.scores.digits[pos][d] * 0.55 + gapRes.scores.digits[pos][d] * 0.45;
      if (!ctx.personalLuck || ctx.personalLuck.evaluatedCount === 0) return base;
      const posRate = ctx.personalLuck.positionHitRates[pos] ?? 10;
      return base + (posRate - 10) * 0.35;
    };

    // Group scores (1..5)
    for (const g of GROUP_NUMBERS) {
      if (exGroupSet.has(g)) {
        rawGroup[g] = 0;
        groupReasons[g] = '사용자 제외 조로 배제됨';
        continue;
      }
      const cA = groupFreqA[g] ?? 0;
      const cB = groupFreqB[g] ?? 0;
      const obj = groupObjScore(g);
      if (!hasAnyPicks) {
        rawGroup[g] = 50 + (obj - 50) * 0.2;
        groupReasons[g] = '직감 조 미입력 (중립 기준 적용)';
      } else if (cA > 0) {
        const ratioA = totalGamesA > 0 ? cA / totalGamesA : 0;
        rawGroup[g] = 66 + ratioA * 24 + obj * 0.28;
        groupReasons[g] = `1차 직감 ${cA}회 등장${cB > 0 ? ` (+2차 ${cB}회)` : ''}`;
      } else if (cB > 0) {
        const ratioB = totalGamesB > 0 ? cB / totalGamesB : 0;
        rawGroup[g] = 52 + ratioB * 20 + obj * 0.25;
        groupReasons[g] = `2차 후보 ${cB}회 등장`;
      } else {
        rawGroup[g] = 32 + obj * 0.62;
        groupReasons[g] = `미선택 잔여 조 — 통계 수렴 점수 ${obj.toFixed(0)}점`;
      }
    }

    // Digit scores (0..5 x 0..9)
    for (const pos of DIGIT_POSITIONS) {
      const exSet = new Set(excludedByPos[pos] ?? []);
      for (let d = 0; d <= 9; d += 1) {
        if (exSet.has(d)) {
          rawDigits[pos][d] = 0;
          digitReasons[pos][d] = '사용자 제외 숫자로 배제됨';
          continue;
        }

        const obj = digitObjScore(pos, d);
        if (!hasAnyPicks) {
          rawDigits[pos][d] = 50 + (obj - 50) * 0.2;
          digitReasons[pos][d] = '1·2차 직감 픽 미입력 (중립 기준 적용)';
          continue;
        }

        const cA = matchMode === 'anyPosition' ? anyDigitFreqA[d] ?? 0 : freqA[pos][d] ?? 0;
        const cB = matchMode === 'anyPosition' ? anyDigitFreqB[d] ?? 0 : freqB[pos][d] ?? 0;
        const denomA = matchMode === 'anyPosition' ? Math.max(1, totalGamesA * 6) : Math.max(1, totalGamesA);
        const denomB = matchMode === 'anyPosition' ? Math.max(1, totalGamesB * 6) : Math.max(1, totalGamesB);

        if (cA > 0) {
          const ratioA = cA / denomA;
          const ratioB = cB / denomB;
          rawDigits[pos][d] = 66 + Math.min(28, ratioA * 28 + ratioB * 10) + obj * 0.28;
          digitReasons[pos][d] =
            matchMode === 'anyPosition'
              ? `1차 픽 전체 중 ${cA}회 등장${cB > 0 ? ` (+2차 ${cB}회)` : ''} · 자리무관 후보`
              : `1차 픽 해당 자리 ${cA}/${totalGamesA}게임 등장${cB > 0 ? ` (+2차 ${cB}/${totalGamesB}게임)` : ''}`;
        } else if (cB > 0) {
          const ratioB = cB / denomB;
          rawDigits[pos][d] = 52 + Math.min(22, ratioB * 22) + obj * 0.25;
          digitReasons[pos][d] =
            matchMode === 'anyPosition'
              ? `2차 후보 전체 중 ${cB}회 등장 · 교차 보완`
              : `2차 후보 해당 자리 ${cB}/${totalGamesB}게임 등장`;
        } else {
          rawDigits[pos][d] = 30 + obj * 0.65;
          digitReasons[pos][d] = `미선택 잔여 숫자 — 통계 수렴 보완 ${obj.toFixed(0)}점`;
        }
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
