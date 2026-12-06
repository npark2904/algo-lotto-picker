import {
  DIGIT_POSITIONS,
  type DigitPos,
  type ManualPensionPickRecord,
  type PensionDraw,
  type PensionPersonalLuckStats,
} from '../types/p720';

function countMultisetHits(pick: readonly number[], actual: readonly number[]): number {
  const counts = new Int32Array(10);
  for (const d of actual) {
    if (d >= 0 && d <= 9) counts[d] += 1;
  }
  let hits = 0;
  for (const d of pick) {
    if (d >= 0 && d <= 9 && counts[d] > 0) {
      hits += 1;
      counts[d] -= 1;
    }
  }
  return hits;
}

export function analyzePersonalLuck(
  history: ManualPensionPickRecord[],
  allDraws: PensionDraw[],
): PensionPersonalLuckStats | null {
  if (history.length === 0 || allDraws.length === 0) return null;

  const drawByRound = new Map<number, PensionDraw>();
  for (const d of allDraws) {
    drawByRound.set(d.round, d);
  }

  let evaluatedRounds = 0;
  let sumPosHitsA = 0;
  let sumAnyHitsA = 0;
  let countGamesA = 0;
  let sumPosHitsB = 0;
  let countGamesB = 0;
  let groupAttempts = 0;
  let groupHits = 0;

  const posAttempts = new Int32Array(6);
  const posHits = new Int32Array(6);

  for (const rec of history) {
    const draw = drawByRound.get(rec.targetRound);
    if (!draw) continue;
    evaluatedRounds += 1;

    for (const g of rec.gamesA) {
      countGamesA += 1;
      let posHitInGame = 0;
      for (const pos of DIGIT_POSITIONS) {
        posAttempts[pos] += 1;
        if (g.digits[pos] === draw.digits[pos]) {
          posHits[pos] += 1;
          posHitInGame += 1;
        }
      }
      sumPosHitsA += posHitInGame;
      sumAnyHitsA += countMultisetHits(g.digits, draw.digits);
      if (g.group !== null) {
        groupAttempts += 1;
        if (g.group === draw.group) groupHits += 1;
      }
    }

    for (const g of rec.gamesB) {
      countGamesB += 1;
      let posHitInGame = 0;
      for (const pos of DIGIT_POSITIONS) {
        posAttempts[pos] += 1;
        if (g.digits[pos] === draw.digits[pos]) {
          posHits[pos] += 1;
          posHitInGame += 1;
        }
      }
      sumPosHitsB += posHitInGame;
      if (g.group !== null) {
        groupAttempts += 1;
        if (g.group === draw.group) groupHits += 1;
      }
    }
  }

  if (evaluatedRounds === 0 || (countGamesA === 0 && countGamesB === 0)) {
    return null;
  }

  const positionHitRates = DIGIT_POSITIONS.map((pos) =>
    posAttempts[pos] > 0 ? Number(((posHits[pos] / posAttempts[pos]) * 100).toFixed(1)) : 10,
  ) as [number, number, number, number, number, number];

  let bestPosition: DigitPos = 5;
  let worstPosition: DigitPos = 0;
  let bestRate = -1;
  let worstRate = Infinity;
  for (const pos of DIGIT_POSITIONS) {
    if (positionHitRates[pos] > bestRate) {
      bestRate = positionHitRates[pos];
      bestPosition = pos;
    }
    if (positionHitRates[pos] < worstRate) {
      worstRate = positionHitRates[pos];
      worstPosition = pos;
    }
  }

  const avgPosHitsA = countGamesA > 0 ? sumPosHitsA / countGamesA : 0;
  const avgAnyHitsA = countGamesA > 0 ? sumAnyHitsA / countGamesA : 0;
  const avgPosHitsB = countGamesB > 0 ? sumPosHitsB / countGamesB : 0;
  const totalGames = countGamesA + countGamesB;

  return {
    evaluatedCount: evaluatedRounds,
    avgPosHitsA: Number(avgPosHitsA.toFixed(2)),
    avgAnyHitsA: Number(avgAnyHitsA.toFixed(2)),
    avgPosHitsB: Number(avgPosHitsB.toFixed(2)),
    avgTotalPosHits: Number(
      (totalGames > 0 ? (sumPosHitsA + sumPosHitsB) / totalGames : 0).toFixed(2),
    ),
    groupHitRatePct:
      groupAttempts > 0 ? Number(((groupHits / groupAttempts) * 100).toFixed(1)) : 20,
    positionHitRates,
    bestPosition,
    worstPosition,
  };
}
