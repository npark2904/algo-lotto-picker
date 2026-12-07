import type {
  CombinationFilterConfig,
  CompositeEvaluation,
  GeneratedTicket,
  LottoDraw,
  PersonalCondenserInput,
  PurchasePlan,
  SlipGroupKey,
  TicketNumberSource,
} from '../types/lotto';
import {
  computeTicketMetrics,
  passesCombinationFilter,
} from '../utils/combinatorics';
import { getPersonalNumberFrequencies } from '../utils/personalInput';
import { getSlipGroupStats, normalizePurchasePlan } from '../utils/purchasePlan';
import { createSecureHybridRng } from '../utils/secureRng';
import { buildCoOccurrenceMatrix } from './markovSynergy';

export interface SlipEvaluationInput {
  evaluation: CompositeEvaluation;
  strategyLabel: string;
  usePersonalPicks?: boolean;
  filterConfig?: CombinationFilterConfig;
}

export interface GenerateTicketsOptions {
  totalGames?: number;
  samplingMode?: 'weighted' | 'top';
  seed?: number;
  rng?: () => number;
  nistHex?: string | null;
  drawsForSynergy?: LottoDraw[];
  includeBonus?: boolean;
  purchasePlan?: PurchasePlan;
  slipEvaluations?: SlipEvaluationInput[];
}

function createRng(options: GenerateTicketsOptions): () => number {
  if (typeof options.rng === 'function') {
    return options.rng;
  }
  if (options.seed !== undefined) {
    // Deterministic seeded PRNG strictly for unit tests and reproducible walk-forward backtests
    let state = options.seed >>> 0;
    return () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 4294967296;
    };
  }
  return createSecureHybridRng(options.nistHex);
}

function weightedSampleWithoutReplacement(
  pool: number[],
  count: number,
  scores: Record<number, number>,
  rng: () => number,
  temperature = 14,
): number[] {
  const remaining = [...pool];
  const chosen: number[] = [];

  while (chosen.length < count && remaining.length > 0) {
    let maxScore = -Infinity;
    for (const n of remaining) {
      if ((scores[n] ?? 50) > maxScore) maxScore = scores[n] ?? 50;
    }
    const weights = remaining.map((n) =>
      Math.exp(((scores[n] ?? 50) - maxScore) / Math.max(4, temperature)),
    );
    const total = weights.reduce((a, b) => a + b, 0);
    let r = rng() * total;
    let pickIdx = remaining.length - 1;
    for (let i = 0; i < remaining.length; i += 1) {
      r -= weights[i];
      if (r <= 0) {
        pickIdx = i;
        break;
      }
    }
    chosen.push(remaining[pickIdx]);
    remaining.splice(pickIdx, 1);
  }

  return chosen;
}

/**
 * Covering partition across L lines so every number in the group is distributed
 * within [minPick, maxPick] per line while minimizing overlap across lines.
 */
function buildCoveringSlices(
  candidates: number[],
  lineCount: number,
  minPick: number,
  maxPick: number,
  scores: Record<number, number>,
): number[][] {
  const sorted = [...candidates].sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0));
  if (sorted.length === 0 || lineCount <= 0) {
    return Array.from({ length: Math.max(0, lineCount) }, () => []);
  }

  const clampedMax = Math.min(maxPick, sorted.length, 5);
  const clampedMin = Math.min(minPick, clampedMax);
  const slices: number[][] = Array.from({ length: lineCount }, () => []);

  // Ideal quota per line aims to cover all candidates once across lineCount lines
  const idealTotal = Math.max(lineCount * clampedMin, Math.min(sorted.length, lineCount * clampedMax));
  const baseQuota = Math.floor(idealTotal / lineCount);
  const extraCount = idealTotal % lineCount;

  let cursor = 0;
  for (let pass = 0; pass < clampedMax; pass += 1) {
    for (let line = 0; line < lineCount; line += 1) {
      const targetForLine = Math.max(
        clampedMin,
        Math.min(clampedMax, baseQuota + (line < extraCount ? 1 : 0)),
      );
      if (slices[line].length < targetForLine) {
        const num = sorted[cursor % sorted.length];
        if (!slices[line].includes(num)) {
          slices[line].push(num);
        }
        cursor += 1;
      }
    }
  }

  return slices;
}

function scoreComboWithSynergy(
  numbers: number[],
  compositeScores: Record<number, number>,
  synergyMatrix: Float64Array[] | null,
): number {
  let sum = 0;
  for (const n of numbers) {
    sum += compositeScores[n] ?? 50;
  }
  const avgScore = sum / numbers.length;
  if (!synergyMatrix) return avgScore;

  let liftSum = 0;
  let pairs = 0;
  for (let i = 0; i < numbers.length; i += 1) {
    for (let j = i + 1; j < numbers.length; j += 1) {
      liftSum += synergyMatrix[numbers[i]][numbers[j]];
      pairs += 1;
    }
  }
  const avgLift = pairs > 0 ? liftSum / pairs : 1;
  return avgScore + (avgLift - 1) * 10;
}

function findBestComplementCombination(
  fixedNumbers: number[],
  candidatePool: number[],
  compositeScores: Record<number, number>,
  synergyMatrix: Float64Array[] | null,
  filter: CombinationFilterConfig,
  usedKeys: Set<string>,
  samplingMode: 'weighted' | 'top',
  rng: () => number,
  lineIdx: number,
): number[] {
  const needed = 6 - fixedNumbers.length;
  if (needed <= 0) {
    return fixedNumbers.slice(0, 6).sort((a, b) => a - b);
  }

  const sortedPool = [...candidatePool].sort(
    (a, b) => (compositeScores[b] ?? 0) - (compositeScores[a] ?? 0),
  );

  // If pool is smaller than needed, supplement from 1..45 excluding fixedNumbers
  let workingPool = sortedPool;
  if (workingPool.length < needed) {
    const fixedSet = new Set(fixedNumbers);
    workingPool = Array.from({ length: 45 }, (_, i) => i + 1).filter(
      (n) => !fixedSet.has(n),
    );
  }

  const attemptLimits = [
    filter,
    { ...filter, minAC: Math.max(5, filter.minAC - 2), minSum: 80, maxSum: 195 },
    { ...filter, enabled: false },
  ];

  for (const activeFilter of attemptLimits) {
    let bestCombo: number[] | null = null;
    let bestScore = -Infinity;

    // Candidate 0: deterministic top slice (shifted slightly by lineIdx to avoid clones when fixedNumbers empty)
    const offset = fixedNumbers.length === 0 ? Math.min(lineIdx, Math.max(0, workingPool.length - needed)) : 0;
    const deterministicSlice = [
      ...fixedNumbers,
      ...workingPool.slice(offset, offset + needed),
    ].sort((a, b) => a - b);
    const detKey = deterministicSlice.join(',');
    if (
      deterministicSlice.length === 6 &&
      !usedKeys.has(detKey) &&
      passesCombinationFilter(deterministicSlice, activeFilter)
    ) {
      if (samplingMode === 'top') {
        return deterministicSlice;
      }
      bestCombo = deterministicSlice;
      bestScore = scoreComboWithSynergy(deterministicSlice, compositeScores, synergyMatrix);
    }

    const trials = samplingMode === 'top' ? 160 : 220;
    const temp = samplingMode === 'top' ? 9 : 16;

    for (let t = 0; t < trials; t += 1) {
      const picked = weightedSampleWithoutReplacement(
        workingPool,
        needed,
        compositeScores,
        rng,
        temp,
      );
      const full = [...fixedNumbers, ...picked].sort((a, b) => a - b);
      if (full.length !== 6) continue;
      const key = full.join(',');
      if (usedKeys.has(key)) continue;
      if (!passesCombinationFilter(full, activeFilter)) continue;

      const s = scoreComboWithSynergy(full, compositeScores, synergyMatrix);
      if (samplingMode === 'weighted' && t > 20 && bestCombo) {
        // Accept high quality weighted draw early to preserve natural diversity across lines
        if (s >= bestScore * 0.94) {
          return full;
        }
      }
      if (s > bestScore) {
        bestScore = s;
        bestCombo = full;
      }
    }

    if (bestCombo) {
      return bestCombo;
    }
  }

  // Absolute fallback: take top available unique numbers
  const fallback = [...fixedNumbers, ...workingPool.slice(0, needed)].sort((a, b) => a - b);
  return fallback;
}

export interface PersonalQuota {
  setA: Set<number>;
  setB: Set<number>;
  minA: number;
  maxA: number;
  minB: number;
  maxB: number;
}

export interface TopComboResult {
  numbers: number[];
  scoreSum: number;
}

function compareTopCombos(a: TopComboResult, b: TopComboResult): number {
  if (Math.abs(b.scoreSum - a.scoreSum) > 1e-9) {
    return b.scoreSum - a.scoreSum;
  }
  for (let i = 0; i < 6; i += 1) {
    if (a.numbers[i] !== b.numbers[i]) return a.numbers[i] - b.numbers[i];
  }
  return 0;
}

function searchTopCombosWithFilter(
  count: number,
  sortedPool: number[],
  compositeScores: Record<number, number>,
  activeFilter: CombinationFilterConfig,
  takenKeys: Set<string>,
  personalQuota: PersonalQuota | null,
  fixedNumbers: number[] = [],
): TopComboResult[] {
  const fixedList = fixedNumbers.slice(0, 6);
  if (count <= 0) return [];
  if (fixedList.length >= 6) {
    const combo = [...fixedList].sort((a, b) => a - b);
    const key = combo.join(',');
    if (takenKeys.has(key)) return [];
    const scoreSum = combo.reduce((acc, num) => acc + (compositeScores[num] ?? 50), 0);
    return [{ numbers: combo, scoreSum }];
  }

  const fixedSet = new Set(fixedList);
  const searchPool = fixedSet.size > 0 ? sortedPool.filter((num) => !fixedSet.has(num)) : sortedPool;
  if (searchPool.length + fixedList.length < 6) return [];

  const n = searchPool.length;
  const scores = searchPool.map((num) => compositeScores[num] ?? 50);
  const prefixScore = new Float64Array(n + 1);
  for (let i = 0; i < n; i += 1) {
    prefixScore[i + 1] = prefixScore[i] + scores[i];
  }

  // Mark suffixes where all remaining elements share the exact same score (sorted ascending)
  const suffixUniformScore = new Uint8Array(n);
  const tailScore = scores[n - 1];
  for (let i = n - 1; i >= 0; i -= 1) {
    if (
      Math.abs(scores[i] - tailScore) <= 1e-9 &&
      (i === n - 1 || suffixUniformScore[i + 1] === 1)
    ) {
      suffixUniformScore[i] = 1;
    }
  }

  const isA = new Uint8Array(n);
  const isB = new Uint8Array(n);
  const suffixA = new Int32Array(n + 1);
  const suffixB = new Int32Array(n + 1);
  if (personalQuota) {
    for (let i = 0; i < n; i += 1) {
      if (personalQuota.setA.has(searchPool[i])) isA[i] = 1;
      if (personalQuota.setB.has(searchPool[i])) isB[i] = 1;
    }
    for (let i = n - 1; i >= 0; i -= 1) {
      suffixA[i] = suffixA[i + 1] + isA[i];
      suffixB[i] = suffixB[i + 1] + isB[i];
    }
  }

  const results: TopComboResult[] = [];
  const seenLocal = new Set<string>();
  const picked: number[] = [...fixedList];
  const MAX_NODES = 20000;
  let nodes = 0;

  const insertResult = (item: TopComboResult) => {
    results.push(item);
    results.sort(compareTopCombos);
    if (results.length > count) {
      results.pop();
    }
  };

  const dfs = (
    idx: number,
    curSum: number,
    curNumSum: number,
    cntA: number,
    cntB: number,
  ) => {
    if (nodes >= MAX_NODES) return;
    nodes += 1;

    const needed = 6 - picked.length;
    if (needed === 0) {
      if (
        personalQuota &&
        (cntA < personalQuota.minA ||
          cntA > personalQuota.maxA ||
          cntB < personalQuota.minB ||
          cntB > personalQuota.maxB)
      ) {
        return;
      }
      if (
        activeFilter.enabled &&
        (curNumSum < activeFilter.minSum || curNumSum > activeFilter.maxSum)
      ) {
        return;
      }
      const combo = [...picked].sort((a, b) => a - b);
      const key = combo.join(',');
      if (takenKeys.has(key) || seenLocal.has(key)) return;
      if (!passesCombinationFilter(combo, activeFilter)) return;
      seenLocal.add(key);
      insertResult({ numbers: combo, scoreSum: curSum });
      return;
    }

    if (idx + needed > n) return;

    if (activeFilter.enabled) {
      const maxRemNumSum = needed * 45 - (needed * (needed - 1)) / 2;
      if (curNumSum + maxRemNumSum < activeFilter.minSum) return;
      const minRemNumSum = needed + (needed * (needed - 1)) / 2;
      if (curNumSum + minRemNumSum > activeFilter.maxSum) return;
    }

    if (results.length >= count) {
      const worst = results[results.length - 1];
      const maxRem = prefixScore[idx + needed] - prefixScore[idx];
      const maxPossible = curSum + maxRem;
      if (maxPossible < worst.scoreSum - 1e-9) {
        return;
      }
      if (
        Math.abs(maxPossible - worst.scoreSum) <= 1e-9 &&
        suffixUniformScore[idx] === 1
      ) {
        // Remaining numbers all tie in score and are ordered ascending -> lower bound on sorted 6-tuple
        const boundCombo = [...picked, ...searchPool.slice(idx, idx + needed)].sort(
          (a, b) => a - b,
        );
        let canBeat = false;
        for (let i = 0; i < 6; i += 1) {
          if (boundCombo[i] !== worst.numbers[i]) {
            canBeat = boundCombo[i] < worst.numbers[i];
            break;
          }
        }
        if (!canBeat) return;
      }
    }

    if (personalQuota) {
      if (cntA > personalQuota.maxA || cntA + suffixA[idx] < personalQuota.minA) return;
      if (cntB > personalQuota.maxB || cntB + suffixB[idx] < personalQuota.minB) return;
    }

    const numVal = searchPool[idx];
    picked.push(numVal);
    dfs(
      idx + 1,
      curSum + scores[idx],
      curNumSum + numVal,
      cntA + isA[idx],
      cntB + isB[idx],
    );
    picked.pop();

    dfs(idx + 1, curSum, curNumSum, cntA, cntB);
  };

  const startSum = fixedList.reduce((acc, num) => acc + (compositeScores[num] ?? 50), 0);
  const startNumSum = fixedList.reduce((acc, num) => acc + num, 0);
  const startCntA = personalQuota ? fixedList.filter((num) => personalQuota.setA.has(num)).length : 0;
  const startCntB = personalQuota ? fixedList.filter((num) => personalQuota.setB.has(num)).length : 0;

  dfs(0, startSum, startNumSum, startCntA, startCntB);
  return results;
}

export function findTopCombinationsDeterministic(
  count: number,
  sortedPool: number[],
  compositeScores: Record<number, number>,
  filter: CombinationFilterConfig,
  usedKeys: Set<string>,
  personalQuota: PersonalQuota | null,
  fixedNumbers: number[] = [],
): TopComboResult[] {
  if (count <= 0) return [];

  const attemptFilters: CombinationFilterConfig[] = [
    filter,
    { ...filter, minAC: Math.max(5, filter.minAC - 2), minSum: 80, maxSum: 195 },
    { ...filter, enabled: false },
  ];

  const combined: TopComboResult[] = [];
  const takenKeys = new Set<string>(usedKeys);

  for (const activeFilter of attemptFilters) {
    if (combined.length >= count) break;
    const rem = count - combined.length;
    const found = searchTopCombosWithFilter(
      rem,
      sortedPool,
      compositeScores,
      activeFilter,
      takenKeys,
      personalQuota,
      fixedNumbers,
    );
    for (const item of found) {
      const key = item.numbers.join(',');
      if (!takenKeys.has(key)) {
        takenKeys.add(key);
        combined.push(item);
        if (combined.length >= count) break;
      }
    }
  }

  // Fallback without personal quota if user's quota+filter constraints left fewer than requested
  if (combined.length < count && personalQuota) {
    const rem = count - combined.length;
    const fallbackFound = searchTopCombosWithFilter(
      rem,
      sortedPool,
      compositeScores,
      { ...filter, enabled: false },
      takenKeys,
      null,
      fixedNumbers,
    );
    for (const item of fallbackFound) {
      const key = item.numbers.join(',');
      if (!takenKeys.has(key)) {
        takenKeys.add(key);
        combined.push(item);
        if (combined.length >= count) break;
      }
    }
  }

  return combined.slice(0, count);
}

export function generateTickets(
  evaluation: CompositeEvaluation,
  personalInput: PersonalCondenserInput,
  filter: CombinationFilterConfig,
  options: GenerateTicketsOptions = {},
): GeneratedTicket[] {
  const rng = createRng(options);
  const samplingMode = options.samplingMode ?? 'weighted';
  const plan = options.purchasePlan;
  const synergyMatrix =
    !plan && options.drawsForSynergy && options.drawsForSynergy.length >= 10
      ? buildCoOccurrenceMatrix(options.drawsForSynergy, options.includeBonus ?? false)
      : null;

  const excludedSet = new Set(personalInput.excluded);
  const { freqA, freqB, uniqueA, uniqueB } = getPersonalNumberFrequencies(personalInput);
  const cleanA = uniqueA;
  const setA = new Set(cleanA);
  const cleanB = uniqueB.filter((n) => !setA.has(n));
  const setB = new Set(cleanB);

  const rankScoresA: Record<number, number> = {};
  for (const n of cleanA) {
    rankScoresA[n] = (freqA[n] ?? 0) * 100 + (evaluation.compositeScores[n] ?? 0);
  }
  const rankScoresB: Record<number, number> = {};
  for (const n of cleanB) {
    rankScoresB[n] = (freqB[n] ?? 0) * 100 + (evaluation.compositeScores[n] ?? 0);
  }

  const hasCondenserPicks = cleanA.length > 0 || cleanB.length > 0;

  if (plan) {
    const normalized = normalizePurchasePlan(plan);
    const slips = normalized.slips;

    const getSlipEval = (slipIdxZeroBased: number): SlipEvaluationInput => {
      const provided = options.slipEvaluations?.[slipIdxZeroBased];
      if (provided) return provided;
      return { evaluation, strategyLabel: '기본 전략', usePersonalPicks: true };
    };

    const usedKeys = new Set<string>();
    const arranged: GeneratedTicket[] = [];

    for (let s = 0; s < slips.length; s += 1) {
      const slip = slips[s];
      const slipEval = getSlipEval(s);
      const scores = slipEval.evaluation.compositeScores;
      const usePersonal = hasCondenserPicks && (slipEval.usePersonalPicks ?? true);

      const slipFixed = (slip.fixedNumbers ?? []).filter((n) => n >= 1 && n <= 45).slice(0, 6);
      const slipFixedSet = new Set(slipFixed);
      const slipExcludedSet = new Set(
        [...excludedSet, ...(slip.excludedNumbers ?? [])].filter((n) => !slipFixedSet.has(n)),
      );
      const slipBasePool = Array.from({ length: 45 }, (_, i) => i + 1).filter(
        (n) => !slipExcludedSet.has(n),
      );
      const effectivePool =
        slipBasePool.length >= 6 ? slipBasePool : Array.from({ length: 45 }, (_, i) => i + 1);

      const sortedPool = [...effectivePool].sort((a, b) => {
        const diff = (scores[b] ?? 50) - (scores[a] ?? 50);
        return Math.abs(diff) > 1e-9 ? diff : a - b;
      });

      let personalQuota: PersonalQuota | null = null;
      if (usePersonal) {
        const minA = cleanA.length > 0 ? Math.min(personalInput.pickMinA, cleanA.length) : 0;
        const maxA = cleanA.length > 0 ? Math.min(personalInput.pickMaxA, cleanA.length) : 0;
        const rawMinB = cleanB.length > 0 ? Math.min(personalInput.pickMinB, cleanB.length) : 0;
        const minB = Math.min(rawMinB, Math.max(0, 6 - minA));
        const maxB =
          cleanB.length > 0 ? Math.max(minB, Math.min(personalInput.pickMaxB, cleanB.length)) : 0;
        personalQuota = {
          setA,
          setB,
          minA,
          maxA: Math.max(minA, maxA),
          minB,
          maxB,
        };
      }

      const rows = slip.rows;
      const groupStats = getSlipGroupStats(rows);
      const priorityGroups = [...groupStats].sort(
        (a, b) => b.count - a.count || a.firstIdx - b.firstIdx,
      );

      const slipFilter = slipEval.filterConfig ?? filter;
      const slipTakenKeys = slip.allowSameNumbersWithOtherSets ? new Set<string>() : usedKeys;
      const topCombos = findTopCombinationsDeterministic(
        priorityGroups.length,
        sortedPool,
        scores,
        slipFilter,
        slipTakenKeys,
        personalQuota,
        slipFixed,
      );

      const comboByGroup = new Map<SlipGroupKey, TopComboResult>();
      priorityGroups.forEach((grp, idx) => {
        const item = topCombos[idx] ?? topCombos[topCombos.length - 1];
        if (item) {
          comboByGroup.set(grp.key, item);
          usedKeys.add(item.numbers.join(','));
        }
      });

      const buildTicketBase = (item: TopComboResult) => {
        const combo = item.numbers;
        const sources: Record<number, TicketNumberSource> = {};
        let cntFixed = 0;
        let cntA = 0;
        let cntB = 0;
        for (const num of combo) {
          if (slipFixedSet.has(num)) {
            sources[num] = 'FIXED';
            cntFixed += 1;
          } else if (usePersonal && setA.has(num)) {
            sources[num] = 'A';
            cntA += 1;
          } else if (usePersonal && setB.has(num)) {
            sources[num] = 'B';
            cntB += 1;
          } else {
            sources[num] = 'STAT';
          }
        }
        const metrics = computeTicketMetrics(combo);
        const avgScore = item.scoreSum / 6;
        const isCondensed = usePersonal && (cntA > 0 || cntB > 0);
        const summaryParts: string[] = [];
        if (cntFixed > 0) summaryParts.push(`고정 ${cntFixed}개`);
        if (isCondensed) {
          summaryParts.push(`1차 ${cntA}개`, `2차 ${cntB}개`);
        }
        const statCnt = 6 - cntFixed - cntA - cntB;
        if (summaryParts.length > 0 && statCnt > 0) {
          summaryParts.push(`통계 ${statCnt}개`);
        }
        return {
          mode: (isCondensed ? 'condensed' : 'ensemble') as 'condensed' | 'ensemble',
          numbers: combo,
          sources,
          sum: metrics.sum,
          oddCount: metrics.oddCount,
          highCount: metrics.highCount,
          ac: metrics.ac,
          maxConsecutive: metrics.maxConsecutive,
          compositeScore: Number(avgScore.toFixed(2)),
          strategyLabel: slipEval.strategyLabel,
          summary:
            summaryParts.length > 0
              ? `최고점 조합 · ${summaryParts.join(' + ')}`
              : '선택 전략 최고점 조합',
        };
      };

      const groupTotalMap = new Map<SlipGroupKey, number>(
        groupStats.map((g) => [g.key, g.count]),
      );
      const occMap = new Map<SlipGroupKey, number>();

      for (let rIdx = 0; rIdx < rows.length; rIdx += 1) {
        const groupKey = rows[rIdx];
        const item = comboByGroup.get(groupKey);
        if (!item) continue;
        const groupTotal = groupTotalMap.get(groupKey) ?? 1;
        const occ = (occMap.get(groupKey) ?? 0) + 1;
        occMap.set(groupKey, occ);
        const base = buildTicketBase(item);
        arranged.push({
          ...base,
          numbers: [...base.numbers],
          sources: { ...base.sources },
          index: arranged.length + 1,
          slipIndex: s + 1,
          rowLetter: groupKey,
          groupKey,
          setLabel:
            groupTotal > 1 ? `${groupKey}그룹 (${occ}/${groupTotal})` : `${groupKey} 단독`,
        });
      }
    }

    return arranged;
  }

  const condensedCount = hasCondenserPicks
    ? Math.max(0, Math.min(10, personalInput.condensedLines))
    : 0;
  const hedgeCount = hasCondenserPicks
    ? Math.max(0, Math.min(10, personalInput.hedgeLines))
    : options.totalGames ?? 5;

  const slicesA = buildCoveringSlices(
    cleanA,
    condensedCount,
    personalInput.pickMinA,
    personalInput.pickMaxA,
    rankScoresA,
  );

  // Ensure pickB leaves at least 1 slot if possible, and doesn't exceed 6 total
  const slicesB = buildCoveringSlices(
    cleanB,
    condensedCount,
    personalInput.pickMinB,
    personalInput.pickMaxB,
    rankScoresB,
  );

  // Pool C strictly excludes Group A and Group B trap numbers and excluded numbers
  const poolC = Array.from({ length: 45 }, (_, i) => i + 1).filter(
    (n) => !excludedSet.has(n) && !setA.has(n) && !setB.has(n),
  );
  const fullPool = Array.from({ length: 45 }, (_, i) => i + 1).filter(
    (n) => !excludedSet.has(n),
  );

  const usedKeys = new Set<string>();
  const tickets: GeneratedTicket[] = [];

  for (let i = 0; i < condensedCount; i += 1) {
    const pickA = slicesA[i] ?? [];
    const maxBAllowed = Math.max(0, 6 - pickA.length);
    const pickB = (slicesB[i] ?? []).slice(0, maxBAllowed);
    const fixed = [...pickA, ...pickB];

    const combo = findBestComplementCombination(
      fixed,
      poolC,
      evaluation.compositeScores,
      synergyMatrix,
      filter,
      usedKeys,
      samplingMode,
      rng,
      i,
    );
    usedKeys.add(combo.join(','));

    const sources: Record<number, TicketNumberSource> = {};
    for (const num of combo) {
      if (pickA.includes(num)) sources[num] = 'A';
      else if (pickB.includes(num)) sources[num] = 'B';
      else sources[num] = 'STAT';
    }

    const metrics = computeTicketMetrics(combo);
    const avgScore =
      combo.reduce((acc, n) => acc + (evaluation.compositeScores[n] ?? 50), 0) / 6;

    tickets.push({
      index: tickets.length + 1,
      mode: 'condensed',
      numbers: combo,
      sources,
      sum: metrics.sum,
      oddCount: metrics.oddCount,
      highCount: metrics.highCount,
      ac: metrics.ac,
      maxConsecutive: metrics.maxConsecutive,
      compositeScore: Number(avgScore.toFixed(1)),
      summary: `내 번호 반영 · 1차 ${pickA.length}개 + 2차 ${pickB.length}개 + 자동 채움 ${6 - pickA.length - pickB.length}개`,
    });
  }

  for (let i = 0; i < hedgeCount; i += 1) {
    const combo = findBestComplementCombination(
      [],
      fullPool,
      evaluation.compositeScores,
      synergyMatrix,
      filter,
      usedKeys,
      samplingMode,
      rng,
      i,
    );
    usedKeys.add(combo.join(','));

    const sources: Record<number, TicketNumberSource> = {};
    for (const num of combo) {
      sources[num] = 'STAT';
    }

    const metrics = computeTicketMetrics(combo);
    const avgScore =
      combo.reduce((acc, n) => acc + (evaluation.compositeScores[n] ?? 50), 0) / 6;

    tickets.push({
      index: tickets.length + 1,
      mode: hasCondenserPicks ? 'hedge' : 'ensemble',
      numbers: combo,
      sources,
      sum: metrics.sum,
      oddCount: metrics.oddCount,
      highCount: metrics.highCount,
      ac: metrics.ac,
      maxConsecutive: metrics.maxConsecutive,
      compositeScore: Number(avgScore.toFixed(1)),
      summary: hasCondenserPicks
        ? '알고리즘 자동 추천 조합'
        : '알고리즘 자동 추천 조합',
    });
  }

  return tickets;
}
