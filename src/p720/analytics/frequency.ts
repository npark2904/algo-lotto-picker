import {
  DIGIT_POSITIONS,
  GROUP_NUMBERS,
  type AllSlotFrequencies,
  type DigitPos,
  type PensionDraw,
  type PeriodFilter,
  type SlotStat,
} from '../types/p720';

export function filterDrawsByPeriod(
  draws: PensionDraw[],
  filter: PeriodFilter,
): PensionDraw[] {
  if (draws.length === 0) return [];
  const sorted = [...draws].sort((a, b) => a.round - b.round);

  switch (filter.preset) {
    case '3m':
      return sorted.slice(-13);
    case '6m':
      return sorted.slice(-26);
    case '1y':
      return sorted.slice(-52);
    case '3y':
      return sorted.slice(-156);
    case 'custom': {
      const minR = filter.startRound ?? sorted[0].round;
      const maxR = filter.endRound ?? sorted[sorted.length - 1].round;
      const lo = Math.min(minR, maxR);
      const hi = Math.max(minR, maxR);
      return sorted.filter((d) => d.round >= lo && d.round <= hi);
    }
    case 'all':
    default:
      return sorted;
  }
}

export function getTheoreticalGroupProbability(): number {
  return 1 / 5;
}

export function getTheoreticalDigitProbability(): number {
  return 1 / 10;
}

export function drawHasDigitAtPos(
  draw: PensionDraw,
  pos: DigitPos,
  digit: number,
  includeBonus: boolean,
): boolean {
  if (draw.digits[pos] === digit) return true;
  if (includeBonus && draw.bonusDigits[pos] === digit) return true;
  return false;
}

export function computeAllSlotFrequencies(
  draws: PensionDraw[],
  includeBonus: boolean,
  referenceAllDraws: PensionDraw[] = draws,
): AllSlotFrequencies {
  const n = draws.length;
  const ref = referenceAllDraws.length > 0 ? referenceAllDraws : draws;
  const refLen = ref.length;

  // Group slot (1..5): bonus is common to all groups so always 1st-prize group
  const groupCounts = new Int32Array(6);
  for (const d of draws) {
    if (d.group >= 1 && d.group <= 5) {
      groupCounts[d.group] += 1;
    }
  }

  const pGroup = getTheoreticalGroupProbability();
  const groupExpectedCount = n * pGroup;
  const groupExpectedRatePct = pGroup * 100;
  const groupSigma = n > 0 ? Math.sqrt(n * pGroup * (1 - pGroup)) : 1;

  const groupStats: SlotStat[] = GROUP_NUMBERS.map((g) => {
    const count = groupCounts[g];
    const ratePct = n > 0 ? (count / n) * 100 : 0;
    const diffPct = ratePct - groupExpectedRatePct;
    const zScore = n > 0 && groupSigma > 0 ? (count - groupExpectedCount) / groupSigma : 0;

    let currentGap = refLen;
    let lastSeenRound: number | null = null;
    for (let i = refLen - 1; i >= 0; i -= 1) {
      if (ref[i].group === g) {
        currentGap = refLen - 1 - i;
        lastSeenRound = ref[i].round;
        break;
      }
    }

    return {
      slot: 'group',
      val: g,
      count,
      ratePct,
      expectedCount: groupExpectedCount,
      expectedRatePct: groupExpectedRatePct,
      diffPct,
      zScore,
      currentGap,
      lastSeenRound,
    };
  });

  // Digit slots 0..5 (each 0..9)
  const trialsPerDraw = includeBonus ? 2 : 1;
  const effectiveDigitObs = n * trialsPerDraw;
  const pDigit = getTheoreticalDigitProbability();
  const digitExpectedCount = effectiveDigitObs * pDigit;
  const digitExpectedRatePct = pDigit * 100;
  const digitSigma =
    effectiveDigitObs > 0 ? Math.sqrt(effectiveDigitObs * pDigit * (1 - pDigit)) : 1;

  const digitsStats = DIGIT_POSITIONS.map((pos) => {
    const counts = new Int32Array(10);
    for (const d of draws) {
      const mainD = d.digits[pos];
      if (mainD >= 0 && mainD <= 9) counts[mainD] += 1;
      if (includeBonus) {
        const bonusD = d.bonusDigits[pos];
        if (bonusD >= 0 && bonusD <= 9) counts[bonusD] += 1;
      }
    }

    return Array.from({ length: 10 }, (_, val): SlotStat => {
      const count = counts[val];
      const ratePct = effectiveDigitObs > 0 ? (count / effectiveDigitObs) * 100 : 0;
      const diffPct = ratePct - digitExpectedRatePct;
      const zScore =
        effectiveDigitObs > 0 && digitSigma > 0
          ? (count - digitExpectedCount) / digitSigma
          : 0;

      let currentGap = refLen;
      let lastSeenRound: number | null = null;
      for (let i = refLen - 1; i >= 0; i -= 1) {
        if (drawHasDigitAtPos(ref[i], pos, val, includeBonus)) {
          currentGap = refLen - 1 - i;
          lastSeenRound = ref[i].round;
          break;
        }
      }

      return {
        slot: pos,
        val,
        count,
        ratePct,
        expectedCount: digitExpectedCount,
        expectedRatePct: digitExpectedRatePct,
        diffPct,
        zScore,
        currentGap,
        lastSeenRound,
      };
    });
  }) as AllSlotFrequencies['digits'];

  return {
    group: groupStats,
    digits: digitsStats,
    drawCount: n,
    effectiveDigitObs,
  };
}
