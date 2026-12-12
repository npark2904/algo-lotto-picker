import type { LottoDraw, NumberStat, PeriodFilter } from '../types/lotto';

export function getTheoreticalProbability(includeBonus: boolean): number {
  return includeBonus ? 7 / 45 : 6 / 45;
}

export function drawContainsNumber(
  draw: LottoDraw,
  num: number,
  includeBonus: boolean,
): boolean {
  if (draw.numbers.includes(num)) return true;
  return includeBonus && draw.bonus === num;
}

export function filterDrawsByPeriod(
  allDraws: LottoDraw[],
  filter: PeriodFilter,
): LottoDraw[] {
  if (allDraws.length === 0) return [];
  const sorted = [...allDraws].sort((a, b) => a.round - b.round);

  switch (filter.preset) {
    case '3m':
      return sorted.slice(-13);
    case '6m':
      return sorted.slice(-26);
    case '1y':
      return sorted.slice(-52);
    case '3y':
      return sorted.slice(-156);
    case 'all':
      return sorted;
    case 'custom': {
      const start = filter.startRound ?? sorted[0].round;
      const end = filter.endRound ?? sorted[sorted.length - 1].round;
      const minR = Math.min(start, end);
      const maxR = Math.max(start, end);
      const filtered = sorted.filter((d) => d.round >= minR && d.round <= maxR);
      return filtered.length > 0 ? filtered : sorted.slice(-52);
    }
    default:
      return sorted.slice(-52);
  }
}

export function computeNumberFrequencies(
  draws: LottoDraw[],
  includeBonus: boolean,
  referenceDrawsForGap?: LottoDraw[],
  /** Recency half-life in rounds (Phase 9B). 0 or missing = every draw counts the same. */
  decayHalfLife = 0,
): NumberStat[] {
  const n = draws.length;
  const p = getTheoreticalProbability(includeBonus);
  const expectedRatePct = p * 100;
  const expectedCount = n * p;
  const decayOn = Number.isFinite(decayHalfLife) && decayHalfLife >= 1 && n > 0;
  // weighted counts and the effective sample size (Σw)² / Σw² (= n when every weight is 1)
  const wCounts = decayOn ? new Float64Array(46) : null;
  let wSum = 0;
  let wSqSum = 0;
  const counts = new Int32Array(46);
  for (let idx = 0; idx < draws.length; idx += 1) {
    const draw = draws[idx];
    const w = decayOn ? Math.pow(0.5, (n - 1 - idx) / decayHalfLife) : 1;
    wSum += w;
    wSqSum += w * w;
    for (const num of draw.numbers) {
      counts[num] += 1;
      if (wCounts) wCounts[num] += w;
    }
    if (includeBonus) {
      counts[draw.bonus] += 1;
      if (wCounts) wCounts[draw.bonus] += w;
    }
  }
  const nEff = decayOn ? (wSum * wSum) / wSqSum : n;
  const sigma = nEff > 0 ? Math.sqrt((p * (1 - p)) / nEff) : 0;

  const gapDraws = referenceDrawsForGap && referenceDrawsForGap.length > 0 ? referenceDrawsForGap : draws;
  const lastSeenRound = new Int32Array(46).fill(-1);
  const currentGap = new Int32Array(46).fill(gapDraws.length);

  for (let idx = gapDraws.length - 1; idx >= 0; idx -= 1) {
    const draw = gapDraws[idx];
    const dist = gapDraws.length - 1 - idx;
    for (const num of draw.numbers) {
      if (lastSeenRound[num] === -1) {
        lastSeenRound[num] = draw.round;
        currentGap[num] = dist;
      }
    }
    if (includeBonus && lastSeenRound[draw.bonus] === -1) {
      lastSeenRound[draw.bonus] = draw.round;
      currentGap[draw.bonus] = dist;
    }
  }

  const stats: NumberStat[] = [];
  for (let num = 1; num <= 45; num += 1) {
    const count = counts[num];
    const rate = n > 0 ? (wCounts ? wCounts[num] / wSum : count / n) : 0;
    const ratePct = rate * 100;
    const diffPct = ratePct - expectedRatePct;
    const zScore = sigma > 0 ? (rate - p) / sigma : 0;
    stats.push({
      num,
      count,
      ratePct,
      expectedCount,
      expectedRatePct,
      diffPct,
      zScore,
      currentGap: currentGap[num],
      lastSeenRound: lastSeenRound[num] === -1 ? null : lastSeenRound[num],
    });
  }

  return stats;
}
