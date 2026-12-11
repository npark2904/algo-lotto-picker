import { drawContainsNumber } from '../analytics/frequency';
import type { LottoPredictor, PredictorContext, PredictorResult } from '../types/lotto';
import { resolveLearningDraws } from './learningWindow';
import { normalizeScoresTo100 } from './normalize';

export const gapHazardPredictor: LottoPredictor = {
  id: 'gapHazard',
  name: '오래 안 나온 번호 주기 분석',
  shortName: '오래 안 나온 번호',
  description:
    '각 번호가 당첨된 뒤 다음 당첨까지 걸린 간격을 분석해 오래 쉬고 있어 나올 때가 된 번호를 찾습니다.',
  defaultWeight: 25,
  periodUsage: { kind: 'window', minRounds: 156 },

  evaluate(ctx: PredictorContext): PredictorResult {
    // gap distribution: learning window only; current gap: full history
    const draws = ctx.allDraws.length > 0 ? ctx.allDraws : ctx.filteredDraws;
    const windowDraws = resolveLearningDraws(ctx, 156);
    const windowStart = Math.max(0, draws.length - windowDraws.length);
    const raw: Record<number, number> = {};
    const reasons: Record<number, string> = {};

    for (let num = 1; num <= 45; num += 1) {
      const gaps: number[] = [];
      let lastIdx = -1;

      for (let i = 0; i < draws.length; i += 1) {
        if (drawContainsNumber(draws[i], num, ctx.includeBonus)) {
          if (lastIdx !== -1 && lastIdx >= windowStart) {
            gaps.push(i - lastIdx - 1);
          }
          lastIdx = i;
        }
      }

      const currentGap = lastIdx === -1 ? draws.length : draws.length - 1 - lastIdx;

      if (gaps.length === 0) {
        raw[num] = currentGap * 0.1;
        reasons[num] = `현재 ${currentGap}회 연속 미출현`;
        continue;
      }

      const avgGap = gaps.reduce((a, b) => a + b, 0) / gaps.length;
      const leCount = gaps.filter((g) => g <= currentGap).length;
      const cdf = leCount / gaps.length;

      const atOrAbove = gaps.filter((g) => g >= currentGap);
      const hitSoon = atOrAbove.filter((g) => g <= currentGap + 2).length;
      const localHazard = atOrAbove.length >= 3 ? hitSoon / atOrAbove.length : cdf * 0.5;

      raw[num] = cdf * 0.65 + localHazard * 0.35;
      reasons[num] =
        `현재 ${currentGap}회 미출현 (학습 구간 평균 간격 ${avgGap.toFixed(1)}회, 상위 ${Math.round((1 - cdf) * 100)}%)`;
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
