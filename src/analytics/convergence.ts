import type {
  ConvergenceAnalysis,
  ConvergencePoint,
  LottoDraw,
  NumberReturnStat,
} from '../types/lotto';
import { getTheoreticalProbability } from './frequency';

const CANDIDATE_WINDOWS = [
  10, 15, 20, 30, 40, 50, 60, 75, 90, 105, 120, 150, 180, 220, 260, 300,
];

function buildPrefixCounts(draws: LottoDraw[], includeBonus: boolean): Int32Array[] {
  const n = draws.length;
  const prefix: Int32Array[] = new Array(n + 1);
  prefix[0] = new Int32Array(46);

  for (let i = 0; i < n; i += 1) {
    const next = new Int32Array(prefix[i]);
    const draw = draws[i];
    for (const num of draw.numbers) {
      next[num] += 1;
    }
    if (includeBonus) {
      next[draw.bonus] += 1;
    }
    prefix[i + 1] = next;
  }

  return prefix;
}

export function analyzeConvergence(
  allDraws: LottoDraw[],
  includeBonus: boolean,
  tolerancePct = 2.5,
  targetWindowOverride: number | null = null,
): ConvergenceAnalysis {
  const n = allDraws.length;
  const p = getTheoreticalProbability(includeBonus);
  const pPct = p * 100;

  if (n === 0) {
    const emptyReturns: Record<number, NumberReturnStat> = {};
    for (let num = 1; num <= 45; num += 1) {
      emptyReturns[num] = {
        num,
        avgReturnDraws: 30,
        returnSampleCount: 0,
        currentlyUnderMean: false,
        underMeanStreak: 0,
      };
    }
    return {
      points: [],
      convergedWindow: 52,
      convergedMonths: 12,
      convergedYears: 1,
      tolerancePct,
      avgOverallReturnDraws: 30,
      numberReturns: emptyReturns,
      targetWindow: 52,
    };
  }

  const prefix = buildPrefixCounts(allDraws, includeBonus);
  const windows = CANDIDATE_WINDOWS.filter((w) => w <= n);
  if (windows.length === 0) {
    windows.push(n);
  }

  const points: ConvergencePoint[] = [];
  for (const w of windows) {
    const maxStart = n - w;
    const stride = maxStart > 220 ? Math.max(1, Math.floor(maxStart / 200)) : 1;
    let madSum = 0;
    let stdSum = 0;
    let sampleCount = 0;

    for (let start = 0; start <= maxStart; start += stride) {
      const end = start + w;
      const prefEnd = prefix[end];
      const prefStart = prefix[start];
      let absSum = 0;
      let sqSum = 0;
      for (let num = 1; num <= 45; num += 1) {
        const count = prefEnd[num] - prefStart[num];
        const diff = (count / w) * 100 - pPct;
        absSum += Math.abs(diff);
        sqSum += diff * diff;
      }
      madSum += absSum / 45;
      stdSum += Math.sqrt(sqSum / 45);
      sampleCount += 1;
    }

    const empiricalMAD = sampleCount > 0 ? madSum / sampleCount : 0;
    const empiricalStd = sampleCount > 0 ? stdSum / sampleCount : 0;
    const theoreticalMAD =
      Math.sqrt(2 / Math.PI) * Math.sqrt((p * (1 - p)) / w) * 100;

    points.push({
      windowSize: w,
      empiricalMAD: Number(empiricalMAD.toFixed(3)),
      theoreticalMAD: Number(theoreticalMAD.toFixed(3)),
      empiricalStd: Number(empiricalStd.toFixed(3)),
      sampleCount,
    });
  }

  // Compute convergedWindow W* where empiricalMAD <= tolerancePct (with linear interpolation)
  let convergedWindow = points[points.length - 1].windowSize;
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    if (pt.empiricalMAD <= tolerancePct) {
      if (i === 0) {
        convergedWindow = pt.windowSize;
      } else {
        const prev = points[i - 1];
        const denom = prev.empiricalMAD - pt.empiricalMAD;
        if (denom > 0.0001) {
          const ratio = (prev.empiricalMAD - tolerancePct) / denom;
          convergedWindow = Math.round(
            prev.windowSize + ratio * (pt.windowSize - prev.windowSize),
          );
        } else {
          convergedWindow = pt.windowSize;
        }
      }
      break;
    }
  }

  const convergedYears = Number((convergedWindow / 52).toFixed(2));
  const convergedMonths = Math.max(1, Math.round((convergedWindow / 52) * 12));

  // Number-specific return-to-mean time estimation using rolling window R
  const rollingR = Math.min(30, Math.max(10, Math.floor(n / 4)));
  const rollingSigma = Math.sqrt((p * (1 - p)) / rollingR);
  const numberReturns: Record<number, NumberReturnStat> = {};
  let totalReturnSum = 0;
  let totalReturnCount = 0;

  for (let num = 1; num <= 45; num += 1) {
    let inUnderMean = false;
    let entryIdx = -1;
    const durations: number[] = [];

    for (let endIdx = rollingR; endIdx <= n; endIdx += 1) {
      const count = prefix[endIdx][num] - prefix[endIdx - rollingR][num];
      const z = rollingSigma > 0 ? (count / rollingR - p) / rollingSigma : 0;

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
        ? durations.reduce((acc, v) => acc + v, 0) / durations.length
        : Math.max(12, Math.round(convergedWindow * 0.45));

    if (durations.length > 0) {
      totalReturnSum += avgReturn;
      totalReturnCount += 1;
    }

    numberReturns[num] = {
      num,
      avgReturnDraws: Number(avgReturn.toFixed(1)),
      returnSampleCount: durations.length,
      currentlyUnderMean: inUnderMean,
      underMeanStreak: inUnderMean && entryIdx !== -1 ? n - entryIdx + 1 : 0,
    };
  }

  const avgOverallReturnDraws =
    totalReturnCount > 0
      ? Number((totalReturnSum / totalReturnCount).toFixed(1))
      : Math.max(15, Math.round(convergedWindow * 0.45));

  const targetWindow = Math.min(
    n,
    Math.max(10, targetWindowOverride ?? convergedWindow),
  );

  return {
    points,
    convergedWindow,
    convergedMonths,
    convergedYears,
    tolerancePct,
    avgOverallReturnDraws,
    numberReturns,
    targetWindow,
  };
}
