import { computeAllSlotFrequencies } from '../analytics/frequency';
import {
  DIGIT_POSITIONS,
  type PensionPredictor,
  type PredictorContext,
  type PredictorResult,
  type SlotReasons,
  type SlotScores,
} from '../types/p720';
import { normalizeSlotScores } from './normalize';

export const meanReversionPredictor: PensionPredictor = {
  id: 'meanReversion',
  name: '평균 수렴 회귀 (Mean-Reversion)',
  shortName: '평균 수렴',
  description:
    '조(1~5) 및 6개 자릿수(0~9) 각각에 대해 수렴 주기(W*) 내 과소 출현 결손도와 평균 복귀 임박도를 결합합니다.',
  defaultWeight: 35,

  evaluate(ctx: PredictorContext): PredictorResult {
    const sourceDraws = ctx.allDraws.length > 0 ? ctx.allDraws : ctx.filteredDraws;
    const targetW = Math.max(1, Math.min(sourceDraws.length, ctx.convergence.targetWindow || 52));
    const groupW = Math.max(
      1,
      Math.min(sourceDraws.length, ctx.convergence.groupTargetWindow || targetW),
    );

    const groupStats = computeAllSlotFrequencies(
      sourceDraws.slice(-groupW),
      ctx.includeBonus,
      sourceDraws,
    ).group;
    const digitStatsAll = computeAllSlotFrequencies(
      sourceDraws.slice(-targetW),
      ctx.includeBonus,
      sourceDraws,
    ).digits;

    const rawGroup: Record<number, number> = {};
    const groupReasons: Record<number, string> = {};

    for (const stat of groupStats) {
      const deficitZ = -stat.zScore;
      const ret = ctx.convergence.groupReturns[stat.val];
      let returnUrgency = 0;
      if (ret && ret.currentlyUnderMean) {
        const avgRet = Math.max(5, ret.avgReturnDraws);
        const ratio = ret.underMeanStreak / avgRet;
        returnUrgency =
          ratio <= 1.25
            ? Math.exp(-Math.pow(ratio - 1.0, 2) / 0.45)
            : Math.max(0.45, 1.0 - (ratio - 1.25) * 0.2);
      }
      rawGroup[stat.val] = deficitZ * 0.72 + returnUrgency * 1.15;
      const sign = stat.diffPct >= 0 ? '+' : '';
      const retNote =
        ret && ret.currentlyUnderMean
          ? ` · 저평가 ${ret.underMeanStreak}회째(평균복귀 ${ret.avgReturnDraws}회)`
          : '';
      groupReasons[stat.val] =
        `수렴창 ${groupW}회 출현 ${stat.count}회(기대 ${stat.expectedCount.toFixed(1)}회, ${sign}${stat.diffPct.toFixed(1)}%p)${retNote}`;
    }

    const rawDigits = DIGIT_POSITIONS.map((pos) => {
      const rec: Record<number, number> = {};
      const rsn: Record<number, string> = {};
      for (const stat of digitStatsAll[pos]) {
        const deficitZ = -stat.zScore;
        const ret = ctx.convergence.digitReturns[pos][stat.val];
        let returnUrgency = 0;
        if (ret && ret.currentlyUnderMean) {
          const avgRet = Math.max(5, ret.avgReturnDraws);
          const ratio = ret.underMeanStreak / avgRet;
          returnUrgency =
            ratio <= 1.25
              ? Math.exp(-Math.pow(ratio - 1.0, 2) / 0.45)
              : Math.max(0.45, 1.0 - (ratio - 1.25) * 0.2);
        }
        rec[stat.val] = deficitZ * 0.72 + returnUrgency * 1.15;
        const sign = stat.diffPct >= 0 ? '+' : '';
        const retNote =
          ret && ret.currentlyUnderMean
            ? ` · 저평가 ${ret.underMeanStreak}회째(평균복귀 ${ret.avgReturnDraws}회)`
            : '';
        rsn[stat.val] =
          `수렴창 ${targetW}회 출현 ${stat.count}회(기대 ${stat.expectedCount.toFixed(1)}회, ${sign}${stat.diffPct.toFixed(1)}%p)${retNote}`;
      }
      return { rec, rsn };
    });

    const rawScores: SlotScores = {
      group: rawGroup,
      digits: rawDigits.map((x) => x.rec) as SlotScores['digits'],
    };
    const reasons: SlotReasons = {
      group: groupReasons,
      digits: rawDigits.map((x) => x.rsn) as SlotReasons['digits'],
    };

    return {
      id: this.id,
      name: this.name,
      description: this.description,
      scores: normalizeSlotScores(rawScores),
      reasons,
    };
  },
};
