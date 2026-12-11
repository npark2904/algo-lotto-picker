import type { LottoPredictor, PredictorContext, PredictorResult } from '../types/lotto';
import { getDecadeIndex } from '../utils/ballColors';
import { getPersonalNumberFrequencies } from '../utils/personalInput';
import { gapHazardPredictor } from './gapHazard';
import { meanReversionPredictor } from './meanReversion';
import { normalizeScoresTo100 } from './normalize';

export const personalCondenserPredictor: LottoPredictor = {
  id: 'personalCondenser',
  name: '불운 역전 마킹 집중 분석',
  shortName: '불운 역전',
  description:
    '내가 마킹한 1·2차 불운 역전 용지(최대 10게임)에서 반복 등장한 핵심 번호와 통계 지표를 결합해 점수를 계산합니다.',
  defaultWeight: 10,
  periodUsage: { kind: 'full' },

  evaluate(ctx: PredictorContext): PredictorResult {
    const { excluded } = ctx.personalInput;
    const setEx = new Set(excluded);
    const { freqA, freqB, totalGamesA, totalGamesB, uniqueA, uniqueB } =
      getPersonalNumberFrequencies(ctx.personalInput);

    const revRes = meanReversionPredictor.evaluate(ctx);
    const gapRes = gapHazardPredictor.evaluate(ctx);

    const raw: Record<number, number> = {};
    const reasons: Record<number, string> = {};

    const hasPersonalPicks = uniqueA.length > 0 || uniqueB.length > 0;

    // Personal luck bonus if historical records exist
    const luckBonus = (num: number): number => {
      if (!ctx.personalLuck || ctx.personalLuck.evaluatedCount === 0) return 0;
      const dec = getDecadeIndex(num);
      const decRate = ctx.personalLuck.decadeHitRates[dec] ?? 13.3;
      const oddBoost =
        num % 2 === 1
          ? (ctx.personalLuck.oddRateA - 50) * 0.12
          : (50 - ctx.personalLuck.oddRateA) * 0.12;
      return (decRate - ctx.personalLuck.expectedDensity) * 0.4 + oddBoost;
    };

    if (!hasPersonalPicks) {
      for (let num = 1; num <= 45; num += 1) {
        if (setEx.has(num)) {
          raw[num] = 0;
          reasons[num] = '사용자 제외수로 지정됨';
        } else {
          raw[num] = 50 + luckBonus(num);
          reasons[num] = '1·2차 불운 역전 용지 미입력 (중립 기준 적용)';
        }
      }
      return {
        id: this.id,
        name: this.name,
        description: this.description,
        scores: normalizeScoresTo100(raw),
        reasons,
      };
    }

    // Rank inside Group A and Group B by game appearance frequency + objective convergence + gap + personal luck
    const objScore = (num: number) =>
      revRes.scores[num] * 0.55 + gapRes.scores[num] * 0.45 + luckBonus(num);

    const rankedA = [...uniqueA].sort(
      (x, y) => (freqA[y] ?? 0) - (freqA[x] ?? 0) || objScore(y) - objScore(x),
    );
    const rankedB = uniqueB
      .filter((n) => !(freqA[n] > 0))
      .sort((x, y) => (freqB[y] ?? 0) - (freqB[x] ?? 0) || objScore(y) - objScore(x));

    for (let num = 1; num <= 45; num += 1) {
      if (setEx.has(num)) {
        raw[num] = 0;
        reasons[num] = '사용자 제외수로 배제됨';
        continue;
      }

      const countA = freqA[num] ?? 0;
      const countB = freqB[num] ?? 0;

      if (countA > 0) {
        const rank = rankedA.indexOf(num) + 1;
        const base = objScore(num);
        const ratioA = totalGamesA > 0 ? countA / totalGamesA : 0;
        const ratioB = totalGamesB > 0 ? countB / totalGamesB : 0;
        const ratioBonus = ratioA * 24 + ratioB * 8;
        const tierBase = rank <= Math.max(2, Math.ceil(rankedA.length / 2)) ? 66 : 46;

        raw[num] = tierBase + ratioBonus + base * 0.3;
        reasons[num] = `1차 마킹 용지 ${countA}/${totalGamesA}게임 등장${
          countB > 0 ? ` (+ 2차 ${countB}/${totalGamesB}게임)` : ''
        } · 핵심 후보 ${rank}순위`;
      } else if (countB > 0) {
        const rank = rankedB.indexOf(num) + 1;
        const base = objScore(num);
        const ratioB = totalGamesB > 0 ? countB / totalGamesB : 0;

        raw[num] = 52 + ratioB * 20 + base * 0.28;
        reasons[num] = `2차 후보 용지 ${countB}/${totalGamesB}게임 등장 · 교차 보완 ${rank}순위`;
      } else {
        // Residual pool C: boost high-convergence complements to fill remaining slots
        const base = objScore(num);
        raw[num] = 30 + base * 0.65;
        reasons[num] = `미선택 잔여 풀 — 통계 수렴 보완 점수 ${base.toFixed(0)}점`;
      }
    }

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      scores: normalizeScoresTo100(raw),
      reasons,
    };
  },
};
