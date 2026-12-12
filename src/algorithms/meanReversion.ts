import { computeNumberFrequencies } from '../analytics/frequency';
import type { LottoPredictor, PredictorContext, PredictorResult } from '../types/lotto';
import { resolveDecayHalfLife } from './learningWindow';
import { normalizeScoresTo100 } from './normalize';

export const meanReversionPredictor: LottoPredictor = {
  id: 'meanReversion',
  name: '평균 수렴 회귀 (Mean-Reversion)',
  shortName: '평균 수렴',
  description:
    '도출된 평균 수렴 주기(W*) 내에서 이론 평균 대비 과소 출현한 결손도와 번호별 평균 복귀 소요 회차 도달 임박도를 결합합니다.',
  defaultWeight: 35,
  periodUsage: { kind: 'full' },

  evaluate(ctx: PredictorContext): PredictorResult {
    const sourceDraws = ctx.allDraws.length > 0 ? ctx.allDraws : ctx.filteredDraws;
    const targetW = Math.max(
      1,
      Math.min(sourceDraws.length, ctx.convergence.targetWindow || 52),
    );
    const windowDraws = sourceDraws.slice(-targetW);
    const stats = computeNumberFrequencies(
      windowDraws,
      ctx.includeBonus,
      sourceDraws,
      resolveDecayHalfLife(ctx.params),
    );

    const raw: Record<number, number> = {};
    const reasons: Record<number, string> = {};

    for (const stat of stats) {
      const deficitZ = -stat.zScore;
      const ret = ctx.convergence.numberReturns[stat.num];
      let returnUrgency = 0;

      if (ret && ret.currentlyUnderMean) {
        const avgRet = Math.max(5, ret.avgReturnDraws);
        const ratio = ret.underMeanStreak / avgRet;
        // Peak urgency near historical average return horizon, still positive after crossing it
        returnUrgency =
          ratio <= 1.25
            ? Math.exp(-Math.pow(ratio - 1.0, 2) / 0.45)
            : Math.max(0.45, 1.0 - (ratio - 1.25) * 0.2);
      }

      raw[stat.num] = deficitZ * 0.72 + returnUrgency * 1.15;

      const sign = stat.diffPct >= 0 ? '+' : '';
      const retNote =
        ret && ret.currentlyUnderMean
          ? ` · 저평가 ${ret.underMeanStreak}회째(평균복귀 ${ret.avgReturnDraws}회)`
          : '';
      reasons[stat.num] =
        `수렴창 ${targetW}회 출현 ${stat.count}회(기대 ${stat.expectedCount.toFixed(1)}회, ${sign}${stat.diffPct.toFixed(1)}%p)${retNote}`;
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
