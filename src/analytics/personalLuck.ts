import type {
  LottoDraw,
  ManualPickRecord,
  PersonalLuckStats,
} from '../types/lotto';
import { getDecadeIndex } from '../utils/ballColors';

export function analyzePersonalLuck(
  history: ManualPickRecord[],
  allDraws: LottoDraw[],
): PersonalLuckStats | null {
  if (history.length === 0 || allDraws.length === 0) return null;

  const drawByRound = new Map<number, LottoDraw>();
  for (const d of allDraws) {
    drawByRound.set(d.round, d);
  }

  let evaluatedCount = 0;
  let hitsA = 0;
  let hitsB = 0;
  let sizeA = 0;
  let oddHitsA = 0;
  let lowHitsA = 0;
  const decadeAttempts = [0, 0, 0, 0, 0];
  const decadeHits = [0, 0, 0, 0, 0];

  for (const rec of history) {
    const draw = drawByRound.get(rec.targetRound);
    if (!draw) continue;
    evaluatedCount += 1;

    const winSet = new Set(draw.numbers);
    const hitNums = new Set<number>();

    for (const num of rec.groupA) {
      sizeA += 1;
      const dec = getDecadeIndex(num);
      decadeAttempts[dec] += 1;
      if (winSet.has(num)) {
        hitsA += 1;
        hitNums.add(num);
        decadeHits[dec] += 1;
        if (num % 2 === 1) oddHitsA += 1;
        if (num <= 22) lowHitsA += 1;
      }
    }

    for (const num of rec.groupB) {
      if (winSet.has(num)) {
        hitsB += 1;
        hitNums.add(num);
      }
    }
  }

  if (evaluatedCount === 0) return null;

  const decadeHitRates: Record<number, number> = {};
  for (let d = 0; d < 5; d += 1) {
    decadeHitRates[d] =
      decadeAttempts[d] > 0
        ? Number(((decadeHits[d] / decadeAttempts[d]) * 100).toFixed(1))
        : 0;
  }

  return {
    evaluatedCount,
    avgHitsA: Number((hitsA / evaluatedCount).toFixed(2)),
    avgHitsB: Number((hitsB / evaluatedCount).toFixed(2)),
    avgTotalHits: Number(((hitsA + hitsB) / evaluatedCount).toFixed(2)),
    densityA: sizeA > 0 ? Number(((hitsA / sizeA) * 100).toFixed(1)) : 0,
    expectedDensity: Number(((6 / 45) * 100).toFixed(1)),
    oddRateA: hitsA > 0 ? Number(((oddHitsA / hitsA) * 100).toFixed(1)) : 50,
    lowRateA: hitsA > 0 ? Number(((lowHitsA / hitsA) * 100).toFixed(1)) : 50,
    decadeHitRates,
  };
}
