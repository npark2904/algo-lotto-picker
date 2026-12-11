import { drawContainsNumber } from '../analytics/frequency';
import type { LottoPredictor, PredictorContext, PredictorResult } from '../types/lotto';
import { resolveLearningDraws } from './learningWindow';
import { normalizeScoresTo100 } from './normalize';

export const emaMomentumPredictor: LottoPredictor = {
  id: 'emaMomentum',
  name: '최근 자주 나온 번호 추세',
  shortName: '최근 자주 나온 번호',
  description:
    '최근 회차에 더 큰 비중을 두어 요즘 당첨 흐름이 좋은 인기 번호를 포착합니다.',
  defaultWeight: 15,
  periodUsage: { kind: 'window', minRounds: 13 },

  evaluate(ctx: PredictorContext): PredictorResult {
    const draws = resolveLearningDraws(ctx, 13);
    const halfLife = Math.max(3, ctx.params.emaHalfLife || 10);
    const n = draws.length;

    const raw: Record<number, number> = {};
    const reasons: Record<number, string> = {};

    let totalWeight = 0;
    const weights = new Float64Array(n);
    for (let i = 0; i < n; i += 1) {
      const age = n - 1 - i;
      const w = Math.pow(0.5, age / halfLife);
      weights[i] = w;
      totalWeight += w;
    }

    const recent10 = draws.slice(-10);

    for (let num = 1; num <= 45; num += 1) {
      let weightedHits = 0;
      let recentCount = 0;

      for (let i = 0; i < n; i += 1) {
        if (drawContainsNumber(draws[i], num, ctx.includeBonus)) {
          weightedHits += weights[i];
        }
      }
      for (const d of recent10) {
        if (drawContainsNumber(d, num, ctx.includeBonus)) {
          recentCount += 1;
        }
      }

      const emaRate = totalWeight > 0 ? (weightedHits / totalWeight) * 100 : 0;
      raw[num] = emaRate;
      reasons[num] =
        `EMA 가중 출현율 ${emaRate.toFixed(1)}% · 최근 ${recent10.length}회 중 ${recentCount}회 출현`;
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
