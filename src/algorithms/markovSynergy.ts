import type { LottoDraw, LottoPredictor, PredictorContext, PredictorResult } from '../types/lotto';
import { decayWeight, resolveDecayHalfLife, resolveLearningDraws } from './learningWindow';
import { normalizeScoresTo100 } from './normalize';

export function buildCoOccurrenceMatrix(
  draws: LottoDraw[],
  includeBonus: boolean,
): Float64Array[] {
  const matrix: Float64Array[] = Array.from({ length: 46 }, () => new Float64Array(46));
  const counts = new Float64Array(46);
  const n = Math.max(1, draws.length);

  for (const d of draws) {
    const nums = includeBonus ? [...d.numbers, d.bonus] : d.numbers;
    for (let i = 0; i < nums.length; i += 1) {
      const a = nums[i];
      counts[a] += 1;
      for (let j = i + 1; j < nums.length; j += 1) {
        const b = nums[j];
        matrix[a][b] += 1;
        matrix[b][a] += 1;
      }
    }
  }

  // Convert to normalized lift ratio
  const lift: Float64Array[] = Array.from({ length: 46 }, () => new Float64Array(46));
  for (let a = 1; a <= 45; a += 1) {
    for (let b = 1; b <= 45; b += 1) {
      if (a === b) continue;
      const expected = (counts[a] * counts[b]) / n;
      lift[a][b] = expected > 0.5 ? matrix[a][b] / expected : 1;
    }
  }
  return lift;
}

export const markovSynergyPredictor: LottoPredictor = {
  id: 'markovSynergy',
  name: '직전 회차 연관 번호 분석',
  shortName: '직전 회차 연관 번호',
  description:
    '지난주 당첨 번호들이 나왔을 때 바로 다음 회차에 잘 따라 나오는 연관 번호를 찾습니다.',
  defaultWeight: 15,
  periodUsage: { kind: 'window', minRounds: 156 },

  evaluate(ctx: PredictorContext): PredictorResult {
    // transitions are counted inside the learning window; its last draw is the latest draw
    const draws = resolveLearningDraws(ctx, 156);
    const raw: Record<number, number> = {};
    const reasons: Record<number, string> = {};

    if (draws.length < 2) {
      for (let num = 1; num <= 45; num += 1) {
        raw[num] = 50;
        reasons[num] = '전이 학습을 위한 회차 이력 부족';
      }
      return {
        id: this.id,
        name: this.name,
        description: this.description,
        scores: raw,
        reasons,
      };
    }

    const trans: number[][] = Array.from({ length: 46 }, () => new Array(46).fill(0));
    const prevCounts = new Float64Array(46);
    const halfLife = resolveDecayHalfLife(ctx.params);

    for (let t = 1; t < draws.length; t += 1) {
      // transition into draw t: the latest transition (t = last) has age 0
      const w = decayWeight(draws.length - 1 - t, halfLife);
      const prevNums = ctx.includeBonus
        ? [...draws[t - 1].numbers, draws[t - 1].bonus]
        : draws[t - 1].numbers;
      const currNums = ctx.includeBonus
        ? [...draws[t].numbers, draws[t].bonus]
        : draws[t].numbers;

      for (const p of prevNums) {
        prevCounts[p] += w;
        for (const c of currNums) {
          trans[p][c] += w;
        }
      }
    }

    const latest = draws[draws.length - 1];
    const latestNums = ctx.includeBonus
      ? [...latest.numbers, latest.bonus]
      : latest.numbers;
    const baseP = ctx.includeBonus ? 7 / 45 : 6 / 45;
    const blend = Math.max(0.2, Math.min(1, ctx.params.markovBlend || 0.7));

    for (let num = 1; num <= 45; num += 1) {
      let probSum = 0;
      let bestPrev = latestNums[0];
      let bestLift = -1;

      for (const prev of latestNums) {
        // Laplace smoothing towards baseP
        const smoothed = (trans[prev][num] + 2 * baseP) / (prevCounts[prev] + 2);
        probSum += smoothed;
        const lift = smoothed / baseP;
        if (lift > bestLift) {
          bestLift = lift;
          bestPrev = prev;
        }
      }

      const avgProb = probSum / latestNums.length;
      raw[num] = avgProb * blend + baseP * (1 - blend);
      reasons[num] =
        `직전 ${latest.round}회 [${bestPrev}번] 후속 전이 강도 ${(bestLift * 100).toFixed(0)}% (평균 전이율 ${(avgProb * 100).toFixed(1)}%)`;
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
