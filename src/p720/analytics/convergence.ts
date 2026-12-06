import {
  DIGIT_POSITIONS,
  GROUP_NUMBERS,
  type ConvergenceAnalysis,
  type ConvergencePoint,
  type PensionDraw,
  type ValueReturnStat,
} from '../types/p720';
import { getTheoreticalDigitProbability, getTheoreticalGroupProbability } from './frequency';

const CANDIDATE_WINDOWS = [
  10, 15, 20, 30, 40, 50, 60, 75, 90, 105, 120, 150, 180, 220,
];

function buildGroupPrefixCounts(draws: PensionDraw[]): Int32Array[] {
  const n = draws.length;
  const prefix: Int32Array[] = new Array(n + 1);
  prefix[0] = new Int32Array(6); // indices 1..5
  for (let i = 0; i < n; i += 1) {
    const next = new Int32Array(prefix[i]);
    const g = draws[i].group;
    if (g >= 1 && g <= 5) next[g] += 1;
    prefix[i + 1] = next;
  }
  return prefix;
}

function buildDigitPrefixCounts(draws: PensionDraw[], includeBonus: boolean): Int32Array[][] {
  const n = draws.length;
  return DIGIT_POSITIONS.map((pos) => {
    const prefix: Int32Array[] = new Array(n + 1);
    prefix[0] = new Int32Array(10);
    for (let i = 0; i < n; i += 1) {
      const next = new Int32Array(prefix[i]);
      const d = draws[i].digits[pos];
      if (d >= 0 && d <= 9) next[d] += 1;
      if (includeBonus) {
        const b = draws[i].bonusDigits[pos];
        if (b >= 0 && b <= 9) next[b] += 1;
      }
      prefix[i + 1] = next;
    }
    return prefix;
  });
}

function computeConvergedWindow(
  points: ConvergencePoint[],
  tolerancePct: number,
  fallback: number,
): number {
  if (points.length === 0) return fallback;
  let converged = points[points.length - 1].windowSize;
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    if (pt.empiricalMAD <= tolerancePct) {
      if (i === 0) {
        converged = pt.windowSize;
      } else {
        const prev = points[i - 1];
        const denom = prev.empiricalMAD - pt.empiricalMAD;
        if (denom > 0.0001) {
          const ratio = (prev.empiricalMAD - tolerancePct) / denom;
          converged = Math.round(prev.windowSize + ratio * (pt.windowSize - prev.windowSize));
        } else {
          converged = pt.windowSize;
        }
      }
      break;
    }
  }
  return converged;
}

function computeReturnStats(
  prefix: Int32Array[],
  n: number,
  keys: readonly number[],
  p: number,
  trialsPerDraw: number,
  convergedWindow: number,
): { stats: Record<number, ValueReturnStat>; avgReturn: number; returnCount: number } {
  const rollingR = Math.min(30, Math.max(10, Math.floor(n / 4)));
  const obsPerWindow = rollingR * trialsPerDraw;
  const rollingSigma = Math.sqrt((p * (1 - p)) / obsPerWindow);
  const stats: Record<number, ValueReturnStat> = {};
  let totalSum = 0;
  let totalCount = 0;

  for (const val of keys) {
    let inUnderMean = false;
    let entryIdx = -1;
    const durations: number[] = [];

    for (let endIdx = rollingR; endIdx <= n; endIdx += 1) {
      const count = prefix[endIdx][val] - prefix[endIdx - rollingR][val];
      const z = rollingSigma > 0 ? (count / obsPerWindow - p) / rollingSigma : 0;
      if (!inUnderMean && z < -1.0) {
        inUnderMean = true;
        entryIdx = endIdx;
      } else if (inUnderMean && z >= -0.2) {
        durations.push(endIdx - entryIdx);
        inUnderMean = false;
        entryIdx = -1;
      }
    }

    const avgReturn =
      durations.length > 0
        ? durations.reduce((a, b) => a + b, 0) / durations.length
        : Math.max(12, Math.round(convergedWindow * 0.45));

    if (durations.length > 0) {
      totalSum += avgReturn;
      totalCount += 1;
    }

    stats[val] = {
      val,
      avgReturnDraws: Number(avgReturn.toFixed(1)),
      returnSampleCount: durations.length,
      currentlyUnderMean: inUnderMean,
      underMeanStreak: inUnderMean && entryIdx !== -1 ? n - entryIdx + 1 : 0,
    };
  }

  return { stats, avgReturn: totalSum, returnCount: totalCount };
}

export function analyzeConvergence(
  allDraws: PensionDraw[],
  includeBonus: boolean,
  tolerancePct = 2.5,
  targetWindowOverride: number | null = null,
): ConvergenceAnalysis {
  const n = allDraws.length;
  const pGroup = getTheoreticalGroupProbability();
  const pDigit = getTheoreticalDigitProbability();

  if (n === 0) {
    const emptyGroup: Record<number, ValueReturnStat> = {};
    for (const g of GROUP_NUMBERS) {
      emptyGroup[g] = {
        val: g,
        avgReturnDraws: 25,
        returnSampleCount: 0,
        currentlyUnderMean: false,
        underMeanStreak: 0,
      };
    }
    const emptyDigits = DIGIT_POSITIONS.map(() => {
      const rec: Record<number, ValueReturnStat> = {};
      for (let d = 0; d <= 9; d += 1) {
        rec[d] = {
          val: d,
          avgReturnDraws: 25,
          returnSampleCount: 0,
          currentlyUnderMean: false,
          underMeanStreak: 0,
        };
      }
      return rec;
    }) as ConvergenceAnalysis['digitReturns'];

    return {
      points: [],
      groupPoints: [],
      convergedWindow: 52,
      groupConvergedWindow: 52,
      convergedMonths: 12,
      convergedYears: 1,
      tolerancePct,
      avgOverallReturnDraws: 25,
      groupReturns: emptyGroup,
      digitReturns: emptyDigits,
      targetWindow: 52,
      groupTargetWindow: 52,
    };
  }

  const groupPrefix = buildGroupPrefixCounts(allDraws);
  const digitPrefixes = buildDigitPrefixCounts(allDraws, includeBonus);
  const windows = CANDIDATE_WINDOWS.filter((w) => w <= n);
  if (windows.length === 0) {
    windows.push(n);
  }

  const trialsPerDigitDraw = includeBonus ? 2 : 1;
  const pDigitPct = pDigit * 100;
  const pGroupPct = pGroup * 100;

  const points: ConvergencePoint[] = [];
  const groupPoints: ConvergencePoint[] = [];

  for (const w of windows) {
    const maxStart = n - w;
    const stride = maxStart > 220 ? Math.max(1, Math.floor(maxStart / 200)) : 1;

    let digitMadSum = 0;
    let digitStdSum = 0;
    let groupMadSum = 0;
    let groupStdSum = 0;
    let sampleCount = 0;

    for (let start = 0; start <= maxStart; start += stride) {
      const end = start + w;

      // Combined across all 6 digit slots (60 cells)
      let absSumD = 0;
      let sqSumD = 0;
      const obsD = w * trialsPerDigitDraw;
      for (const pos of DIGIT_POSITIONS) {
        const pEnd = digitPrefixes[pos][end];
        const pStart = digitPrefixes[pos][start];
        for (let d = 0; d <= 9; d += 1) {
          const count = pEnd[d] - pStart[d];
          const diff = (count / obsD) * 100 - pDigitPct;
          absSumD += Math.abs(diff);
          sqSumD += diff * diff;
        }
      }
      digitMadSum += absSumD / 60;
      digitStdSum += Math.sqrt(sqSumD / 60);

      // Group slot (5 cells)
      let absSumG = 0;
      let sqSumG = 0;
      const gEnd = groupPrefix[end];
      const gStart = groupPrefix[start];
      for (const g of GROUP_NUMBERS) {
        const count = gEnd[g] - gStart[g];
        const diff = (count / w) * 100 - pGroupPct;
        absSumG += Math.abs(diff);
        sqSumG += diff * diff;
      }
      groupMadSum += absSumG / 5;
      groupStdSum += Math.sqrt(sqSumG / 5);

      sampleCount += 1;
    }

    const digitEmpMAD = sampleCount > 0 ? digitMadSum / sampleCount : 0;
    const digitEmpStd = sampleCount > 0 ? digitStdSum / sampleCount : 0;
    const digitTheoMAD =
      Math.sqrt(2 / Math.PI) * Math.sqrt((pDigit * (1 - pDigit)) / (w * trialsPerDigitDraw)) * 100;

    points.push({
      windowSize: w,
      empiricalMAD: Number(digitEmpMAD.toFixed(3)),
      theoreticalMAD: Number(digitTheoMAD.toFixed(3)),
      empiricalStd: Number(digitEmpStd.toFixed(3)),
      sampleCount,
    });

    const groupEmpMAD = sampleCount > 0 ? groupMadSum / sampleCount : 0;
    const groupEmpStd = sampleCount > 0 ? groupStdSum / sampleCount : 0;
    const groupTheoMAD = Math.sqrt(2 / Math.PI) * Math.sqrt((pGroup * (1 - pGroup)) / w) * 100;

    groupPoints.push({
      windowSize: w,
      empiricalMAD: Number(groupEmpMAD.toFixed(3)),
      theoreticalMAD: Number(groupTheoMAD.toFixed(3)),
      empiricalStd: Number(groupEmpStd.toFixed(3)),
      sampleCount,
    });
  }

  const convergedWindow = computeConvergedWindow(points, tolerancePct, 52);
  const groupConvergedWindow = computeConvergedWindow(groupPoints, tolerancePct * 1.3, 52);

  const convergedYears = Number((convergedWindow / 52).toFixed(2));
  const convergedMonths = Math.max(1, Math.round((convergedWindow / 52) * 12));

  const groupRetRes = computeReturnStats(
    groupPrefix,
    n,
    GROUP_NUMBERS,
    pGroup,
    1,
    groupConvergedWindow,
  );

  let totalRetSum = 0;
  let totalRetCount = 0;
  const digitKeys = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
  const digitReturns = DIGIT_POSITIONS.map((pos) => {
    const res = computeReturnStats(
      digitPrefixes[pos],
      n,
      digitKeys,
      pDigit,
      trialsPerDigitDraw,
      convergedWindow,
    );
    totalRetSum += res.avgReturn;
    totalRetCount += res.returnCount;
    return res.stats;
  }) as ConvergenceAnalysis['digitReturns'];

  const avgOverallReturnDraws =
    totalRetCount > 0
      ? Number((totalRetSum / totalRetCount).toFixed(1))
      : Math.max(15, Math.round(convergedWindow * 0.45));

  const targetWindow = Math.min(n, Math.max(10, targetWindowOverride ?? convergedWindow));
  const groupTargetWindow = Math.min(
    n,
    Math.max(10, targetWindowOverride ?? groupConvergedWindow),
  );

  return {
    points,
    groupPoints,
    convergedWindow,
    groupConvergedWindow,
    convergedMonths,
    convergedYears,
    tolerancePct,
    avgOverallReturnDraws,
    groupReturns: groupRetRes.stats,
    digitReturns,
    targetWindow,
    groupTargetWindow,
  };
}
