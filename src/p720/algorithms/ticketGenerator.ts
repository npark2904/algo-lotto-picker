import {
  DIGIT_POSITIONS,
  GROUP_NUMBERS,
  type BackupCandidate,
  type CompositeEvaluation,
  type DigitPos,
  type DigitSource,
  type GeneratedPensionTicket,
  type MaskBiasMode,
  type PensionDraw,
  type PensionFilterConfig,
  type PensionPersonalInput,
  type PensionPersonalLuckStats,
  type PredictorEnabledMap,
  type PredictorId,
  type PredictorWeights,
  type PurchasePlan,
  type PurchaseSlotPlan,
  type SixDigits,
  type SlotScores,
} from '../types/p720';
import { createSecureHybridRng } from '../../utils/secureRng';
import {
  computePensionMetrics,
  DEFAULT_PENSION_FILTER,
  passesPensionFilter,
} from '../utils/pensionRules';
import {
  getPersonalDigitFrequencies,
  normalizePersonalInput,
  type PersonalDigitFrequencies,
} from '../utils/personalInput';
import { normalizePurchasePlan } from '../utils/purchasePlan';
import { buildAdjacentDigitMatrix } from './markovSynergy';

export interface SlotEvaluationInput {
  evaluation: CompositeEvaluation;
  strategyLabel: string;
  usePersonalPicks?: boolean;
  filterConfig?: PensionFilterConfig;
  weights?: PredictorWeights;
  enabledMap?: PredictorEnabledMap;
}

export interface GeneratePensionTicketsOptions {
  samplingMode?: 'weighted' | 'top';
  seed?: number;
  rng?: () => number;
  nistHex?: string | null;
  drawsForSynergy?: PensionDraw[];
  includeBonus?: boolean;
  purchasePlan?: PurchasePlan;
  /** Strategy details shared by every purchase item (evaluation overrides, label, personal-pick use). */
  strategy?: SlotEvaluationInput;
  personalLuck?: PensionPersonalLuckStats | null;
}

const STAT_PREDICTOR_IDS: readonly PredictorId[] = [
  'meanReversion',
  'gapHazard',
  'emaMomentum',
  'markovSynergy',
  'metaAdaptive',
] as const;

function createRng(options: GeneratePensionTicketsOptions): () => number {
  if (typeof options.rng === 'function') {
    return options.rng;
  }
  if (options.seed !== undefined) {
    let state = options.seed >>> 0;
    return () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 4294967296;
    };
  }
  return createSecureHybridRng(options.nistHex);
}

function weightedPickOne(
  pool: number[],
  scores: Record<number, number>,
  rng: () => number,
  temperature = 14,
): number {
  if (pool.length === 0) return 0;
  if (pool.length === 1) return pool[0];

  let maxScore = -Infinity;
  for (const v of pool) {
    const s = scores[v] ?? 50;
    if (s > maxScore) maxScore = s;
  }

  const weights = pool.map((v) =>
    Math.exp(((scores[v] ?? 50) - maxScore) / Math.max(4, temperature)),
  );
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < pool.length; i += 1) {
    r -= weights[i];
    if (r <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

function getPositionSelectionWeights(
  maskBias: MaskBiasMode,
  personalLuck?: PensionPersonalLuckStats | null,
): number[] {
  if (maskBias === 'suffixWeighted') {
    return [0.6, 0.7, 0.85, 1.0, 1.25, 1.5];
  }
  if (maskBias === 'luckAdaptive' && personalLuck && personalLuck.evaluatedCount >= 5) {
    const raw = DIGIT_POSITIONS.map((pos) => {
      const rate = personalLuck.positionHitRates[pos] ?? 10;
      return Math.max(0.4, (rate + 5) / 15);
    });
    return raw;
  }
  return [1, 1, 1, 1, 1, 1];
}

/**
 * Generates randomized positional masks across `comboCount` combos.
 * Guarantees balanced coverage across all 6 positions while keeping exact pairing random.
 */
export function buildPositionalMasks(
  comboCount: number,
  keepMin: number,
  keepMax: number,
  maskBias: MaskBiasMode,
  personalLuck: PensionPersonalLuckStats | null | undefined,
  rng: () => number,
  lockedPositions?: Set<DigitPos>,
): DigitPos[][] {
  const posWeights = getPositionSelectionWeights(maskBias, personalLuck);
  const coverCount = new Int32Array(6);
  const masks: DigitPos[][] = [];

  for (let i = 0; i < comboCount; i += 1) {
    const available = DIGIT_POSITIONS.filter((p) => !lockedPositions?.has(p));
    if (available.length === 0) {
      masks.push([]);
      continue;
    }

    const lo = Math.min(keepMin, available.length);
    const hi = Math.min(Math.max(lo, keepMax), available.length);
    const k = lo === hi ? lo : lo + Math.floor(rng() * (hi - lo + 1));

    const chosen: DigitPos[] = [];
    const chosenSet = new Set<DigitPos>();

    while (chosen.length < k) {
      const remaining = available.filter((p) => !chosenSet.has(p));
      if (remaining.length === 0) break;

      let minCov = Infinity;
      for (const p of remaining) {
        if (coverCount[p] < minCov) minCov = coverCount[p];
      }
      const bucket = remaining.filter((p) => coverCount[p] === minCov);

      const totalW = bucket.reduce<number>((acc, p) => acc + posWeights[p], 0);
      let r = rng() * totalW;
      let picked = bucket[bucket.length - 1];
      for (const p of bucket) {
        r -= posWeights[p];
        if (r <= 0) {
          picked = p;
          break;
        }
      }
      chosen.push(picked);
      chosenSet.add(picked);
      coverCount[picked] += 1;
    }

    masks.push(chosen.sort((a, b) => a - b));
  }

  return masks;
}

export function getPureStatSlotScores(
  evaluation: CompositeEvaluation,
  weights?: PredictorWeights,
  enabledMap?: PredictorEnabledMap,
): SlotScores {
  const activeStatIds = STAT_PREDICTOR_IDS.filter((id) => {
    if (!evaluation.results[id]) return false;
    if (enabledMap && !enabledMap[id]) return false;
    if (weights && (weights[id] ?? 0) <= 0) return false;
    return true;
  });

  if (activeStatIds.length === 0) {
    // Fallback: use meanReversion + gapHazard from breakdown if available, else compositeScores
    const fallbackIds = STAT_PREDICTOR_IDS.filter((id) => Boolean(evaluation.results[id]));
    if (fallbackIds.length === 0) return evaluation.compositeScores;

    const group: Record<number, number> = {};
    for (const g of GROUP_NUMBERS) {
      group[g] =
        fallbackIds.reduce((s, id) => s + (evaluation.results[id]?.scores.group[g] ?? 50), 0) /
        fallbackIds.length;
    }
    const digits = DIGIT_POSITIONS.map((pos) => {
      const rec: Record<number, number> = {};
      for (let d = 0; d <= 9; d += 1) {
        rec[d] =
          fallbackIds.reduce(
            (s, id) => s + (evaluation.results[id]?.scores.digits[pos][d] ?? 50),
            0,
          ) / fallbackIds.length;
      }
      return rec;
    }) as SlotScores['digits'];
    return { group, digits };
  }

  let wSum = 0;
  for (const id of activeStatIds) {
    wSum += weights ? Math.max(0, weights[id]) : 1;
  }

  const group: Record<number, number> = {};
  for (const g of GROUP_NUMBERS) {
    let acc = 0;
    for (const id of activeStatIds) {
      const w = weights ? Math.max(0, weights[id]) : 1;
      acc += (evaluation.results[id]?.scores.group[g] ?? 50) * w;
    }
    group[g] = wSum > 0 ? acc / wSum : 50;
  }

  const digits = DIGIT_POSITIONS.map((pos) => {
    const rec: Record<number, number> = {};
    for (let d = 0; d <= 9; d += 1) {
      let acc = 0;
      for (const id of activeStatIds) {
        const w = weights ? Math.max(0, weights[id]) : 1;
        acc += (evaluation.results[id]?.scores.digits[pos][d] ?? 50) * w;
      }
      rec[d] = wSum > 0 ? acc / wSum : 50;
    }
    return rec;
  }) as SlotScores['digits'];

  return { group, digits };
}

function buildReversedScoresForPos(
  pos: DigitPos,
  statScores: Record<number, number>,
  personalInput: PensionPersonalInput,
  freq: PersonalDigitFrequencies,
): Record<number, number> {
  const alpha = Math.max(0, Math.min(1, personalInput.reversePenaltyStrength));
  const out: Record<number, number> = {};
  const maxA = Math.max(1, freq.totalGamesA);
  const maxB = Math.max(1, freq.totalGamesB);

  for (let d = 0; d <= 9; d += 1) {
    const base = statScores[d] ?? 50;
    let intensity = 0;
    if (personalInput.matchMode === 'anyPosition') {
      const cA = freq.anyDigitFreqA[d] ?? 0;
      const cB = freq.anyDigitFreqB[d] ?? 0;
      intensity = Math.min(1, (cA > 0 ? 1.0 : 0) + (cB > 0 ? 0.55 : 0));
    } else {
      const cA = freq.freqA[pos][d] ?? 0;
      const cB = freq.freqB[pos][d] ?? 0;
      intensity = Math.min(
        1,
        (cA > 0 ? 0.7 + 0.3 * (cA / maxA) : 0) + (cB > 0 ? 0.55 * (cB / maxB) : 0),
      );
    }
    out[d] = Math.max(0.5, base * (1 - alpha * intensity));
  }
  return out;
}

function scoreDigitsWithSynergy(
  digits: SixDigits,
  compositeScores: SlotScores,
  adjacentMatrix: Float64Array[][] | null,
): number {
  let sum = 0;
  for (const pos of DIGIT_POSITIONS) {
    sum += compositeScores.digits[pos][digits[pos]] ?? 50;
  }
  const avg = sum / 6;
  if (!adjacentMatrix) return avg;

  let liftSum = 0;
  for (let pos = 0; pos < 5; pos += 1) {
    liftSum += adjacentMatrix[pos][digits[pos]][digits[pos + 1]];
  }
  const avgLift = liftSum / 5;
  return avg + (avgLift - 1) * 10;
}

function buildDigitPoolForPos(excludedDigits: number[]): number[] {
  const exSet = new Set(excludedDigits);
  const pool = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter((d) => !exSet.has(d));
  return pool.length > 0 ? pool : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
}

function buildGroupPool(excludedGroups: number[]): number[] {
  const exSet = new Set(excludedGroups);
  const pool = GROUP_NUMBERS.filter((g) => !exSet.has(g));
  return pool.length > 0 ? pool : [...GROUP_NUMBERS];
}

export function chooseGroupForTicket(
  slot: PurchaseSlotPlan,
  evaluation: CompositeEvaluation,
  pureStatScores: SlotScores,
  personalInput: PensionPersonalInput,
  freq: PersonalDigitFrequencies,
  usePersonal: boolean,
  samplingMode: 'weighted' | 'top',
  rng: () => number,
): { group: number | null; groups: number[]; groupSource: DigitSource } {
  if (slot.mode === 'allGroupsSet') {
    return { group: null, groups: [1, 2, 3, 4, 5], groupSource: 'STAT' };
  }

  if (slot.fixedGroup !== undefined && slot.fixedGroup !== null) {
    return { group: slot.fixedGroup, groups: [slot.fixedGroup], groupSource: 'FIXED' };
  }

  const mergedExcludedGroups = Array.from(
    new Set([...personalInput.excludedGroups, ...(slot.excludedGroups ?? [])]),
  );
  const pool = buildGroupPool(mergedExcludedGroups);

  // If personal picks have group(s), apply probabilistic keep(35%) vs stat-reversal(65%)
  const pickGroupsA = Object.keys(freq.groupFreqA).map(Number).filter((g) => pool.includes(g));
  const pickGroupsB = Object.keys(freq.groupFreqB).map(Number).filter((g) => pool.includes(g));
  const hasGroupPicks = usePersonal && personalInput.enabled && (pickGroupsA.length > 0 || pickGroupsB.length > 0);

  if (hasGroupPicks && rng() < 0.35) {
    const srcPool = pickGroupsA.length > 0 ? pickGroupsA : pickGroupsB;
    const tag: DigitSource = pickGroupsA.length > 0 ? 'A' : 'B';
    const picked =
      samplingMode === 'top'
        ? [...srcPool].sort(
            (a, b) =>
              (evaluation.compositeScores.group[b] ?? 50) -
              (evaluation.compositeScores.group[a] ?? 50),
          )[0]
        : weightedPickOne(srcPool, evaluation.compositeScores.group, rng, 14);
    return { group: picked, groups: [picked], groupSource: tag };
  }

  const scoresToUse = { ...pureStatScores.group };
  if (hasGroupPicks) {
    const alpha = personalInput.reversePenaltyStrength;
    for (const g of pool) {
      const cA = freq.groupFreqA[g] ?? 0;
      const cB = freq.groupFreqB[g] ?? 0;
      const intensity = cA > 0 ? 1.0 : cB > 0 ? 0.55 : 0;
      scoresToUse[g] = Math.max(1, (scoresToUse[g] ?? 50) * (1 - alpha * intensity));
    }
  }

  const chosen =
    samplingMode === 'top'
      ? [...pool].sort((a, b) => (scoresToUse[b] ?? 50) - (scoresToUse[a] ?? 50))[0]
      : weightedPickOne(pool, scoresToUse, rng, 12);

  return { group: chosen, groups: [chosen], groupSource: 'STAT' };
}

export function generateSingleSixDigits(params: {
  mask: DigitPos[];
  fixedDigits: (number | null)[];
  excludedByPos: number[][];
  evaluation: CompositeEvaluation;
  pureStatScores: SlotScores;
  personalInput: PensionPersonalInput;
  freq: PersonalDigitFrequencies;
  usePersonal: boolean;
  adjacentMatrix: Float64Array[][] | null;
  filter: PensionFilterConfig;
  usedDigitKeys: Set<string>;
  usedSuffix1Counts: Int32Array;
  usedSuffix2Keys: Set<string>;
  totalCombos: number;
  samplingMode: 'weighted' | 'top';
  rng: () => number;
  comboOffset: number;
}): { digits: SixDigits; sources: [DigitSource, DigitSource, DigitSource, DigitSource, DigitSource, DigitSource]; score: number } {
  const {
    mask,
    fixedDigits,
    excludedByPos,
    evaluation,
    pureStatScores,
    personalInput,
    freq,
    usePersonal,
    adjacentMatrix,
    filter,
    usedDigitKeys,
    usedSuffix1Counts,
    usedSuffix2Keys,
    totalCombos,
    samplingMode,
    rng,
    comboOffset,
  } = params;

  const maskSet = new Set<DigitPos>(mask);
  const poolsByPos = DIGIT_POSITIONS.map((pos) => buildDigitPoolForPos(excludedByPos[pos] ?? []));

  // Precompute reversal-adjusted scores for mask-OFF positions
  const reversalScoresByPos = DIGIT_POSITIONS.map((pos) =>
    usePersonal && personalInput.enabled && freq.hasAnyPicks
      ? buildReversedScoresForPos(pos, pureStatScores.digits[pos], personalInput, freq)
      : pureStatScores.digits[pos],
  );

  // Precompute personal candidate pools for mask-ON positions
  const anyPickPoolA = Object.keys(freq.anyDigitFreqA).map(Number);
  const anyPickPoolB = Object.keys(freq.anyDigitFreqB).map(Number);

  const pickDigitAtPos = (
    pos: DigitPos,
    deterministicRankIdx: number,
    rightDigit: number | null,
  ): { digit: number; source: DigitSource } => {
    const fixed = fixedDigits[pos];
    if (fixed !== null && fixed !== undefined) {
      return { digit: fixed, source: 'FIXED' };
    }

    const pool = poolsByPos[pos];
    const poolSet = new Set(pool);

    if (usePersonal && personalInput.enabled && freq.hasAnyPicks && maskSet.has(pos)) {
      if (personalInput.matchMode === 'anyPosition') {
        const candsA = anyPickPoolA.filter((d) => poolSet.has(d));
        const candsB = anyPickPoolB.filter((d) => poolSet.has(d));
        const chosenPool = candsA.length > 0 ? candsA : candsB;
        const srcTag: DigitSource = candsA.length > 0 ? 'A' : 'B';
        if (chosenPool.length > 0) {
          const digitScores: Record<number, number> = {};
          for (const d of chosenPool) {
            const fScore =
              srcTag === 'A'
                ? (freq.anyDigitFreqA[d] ?? 0) * 14
                : (freq.anyDigitFreqB[d] ?? 0) * 12;
            const liftBonus =
              adjacentMatrix && rightDigit !== null && pos < 5
                ? (adjacentMatrix[pos][d][rightDigit] - 1) * 10
                : 0;
            digitScores[d] = (evaluation.compositeScores.digits[pos][d] ?? 50) + fScore + liftBonus;
          }
          if (samplingMode === 'top') {
            const sorted = [...chosenPool].sort((a, b) => digitScores[b] - digitScores[a]);
            return {
              digit: sorted[deterministicRankIdx % sorted.length],
              source: srcTag,
            };
          }
          return {
            digit: weightedPickOne(chosenPool, digitScores, rng, 15),
            source: srcTag,
          };
        }
      } else {
        const candsA = Object.keys(freq.freqA[pos])
          .map(Number)
          .filter((d) => poolSet.has(d));
        const candsB = Object.keys(freq.freqB[pos])
          .map(Number)
          .filter((d) => poolSet.has(d));
        const chosenPool = candsA.length > 0 ? candsA : candsB;
        const srcTag: DigitSource = candsA.length > 0 ? 'A' : 'B';
        if (chosenPool.length > 0) {
          const digitScores: Record<number, number> = {};
          for (const d of chosenPool) {
            const fScore =
              srcTag === 'A'
                ? (freq.freqA[pos][d] ?? 0) * 16
                : (freq.freqB[pos][d] ?? 0) * 13;
            const liftBonus =
              adjacentMatrix && rightDigit !== null && pos < 5
                ? (adjacentMatrix[pos][d][rightDigit] - 1) * 10
                : 0;
            digitScores[d] = (evaluation.compositeScores.digits[pos][d] ?? 50) + fScore + liftBonus;
          }
          if (samplingMode === 'top') {
            const sorted = [...chosenPool].sort((a, b) => digitScores[b] - digitScores[a]);
            return {
              digit: sorted[deterministicRankIdx % sorted.length],
              source: srcTag,
            };
          }
          return {
            digit: weightedPickOne(chosenPool, digitScores, rng, 15),
            source: srcTag,
          };
        }
      }
    }

    // Mask OFF (unlucky reversal applied) or no personal picks -> pure statistical selection
    // Apply reverse conditional synergy from rightDigit + orthogonal suffix covering across combos
    const baseScores = reversalScoresByPos[pos];
    const condScores: Record<number, number> = {};
    const minSuffix1Count =
      pos === 5 && totalCombos >= 2
        ? Math.min(...pool.map((d) => usedSuffix1Counts[d] ?? 0))
        : 0;

    for (const d of pool) {
      let s = baseScores[d] ?? 50;
      if (adjacentMatrix && rightDigit !== null && pos < 5) {
        s += (adjacentMatrix[pos][d][rightDigit] - 1) * 12;
      }
      if (pos === 5 && totalCombos >= 2) {
        const cnt = usedSuffix1Counts[d] ?? 0;
        if (cnt > minSuffix1Count) {
          // Strongly encourage orthogonal coverage of top suffix digits across combos
          s -= (cnt - minSuffix1Count) * (samplingMode === 'top' ? 60 : 28);
        }
      } else if (pos === 4 && rightDigit !== null && totalCombos >= 2) {
        if (usedSuffix2Keys.has(`${d}${rightDigit}`)) {
          s -= samplingMode === 'top' ? 35 : 18;
        }
      }
      condScores[d] = Math.max(0.5, s);
    }

    if (samplingMode === 'top') {
      const sorted = [...pool].sort((a, b) => (condScores[b] ?? 50) - (condScores[a] ?? 50));
      return {
        digit: sorted[deterministicRankIdx % sorted.length],
        source: 'STAT',
      };
    }
    return {
      digit: weightedPickOne(pool, condScores, rng, 14),
      source: 'STAT',
    };
  };

  const filterAttempts: PensionFilterConfig[] = [
    filter,
    { ...filter, minSum: Math.max(6, filter.minSum - 5), maxSum: Math.min(48, filter.maxSum + 5) },
    { ...filter, enabled: false },
  ];

  for (const activeFilter of filterAttempts) {
    let bestDigits: SixDigits | null = null;
    let bestSources: [DigitSource, DigitSource, DigitSource, DigitSource, DigitSource, DigitSource] | null = null;
    let bestScore = -Infinity;

    const trialCount = samplingMode === 'top' ? 40 : 36;
    for (let trial = 0; trial < trialCount; trial += 1) {
      const digitsArr = new Array<number>(6);
      const sourcesArr = new Array<DigitSource>(6);

      // Suffix-first reverse conditional generation (5 -> 4 -> 3 -> 2 -> 1 -> 0)
      for (let pos = 5 as number; pos >= 0; pos -= 1) {
        const rightDigit = pos < 5 ? digitsArr[pos + 1] : null;
        const rankShift =
          samplingMode === 'top'
            ? trial === 0
              ? 0
              : pos < 5 && (trial + pos + comboOffset) % 3 === 0
                ? Math.min(9, Math.floor(trial / 3) + 1)
                : pos === 5 && trial >= 6
                  ? Math.min(9, Math.floor((trial - 2) / 4))
                  : 0
            : 0;
        const picked = pickDigitAtPos(pos as DigitPos, rankShift, rightDigit);
        digitsArr[pos] = picked.digit;
        sourcesArr[pos] = picked.source;
      }

      const cand = digitsArr as SixDigits;
      const key = cand.join('');
      if (usedDigitKeys.has(key)) continue;
      if (!passesPensionFilter(cand, activeFilter)) continue;

      let s = scoreDigitsWithSynergy(cand, evaluation.compositeScores, adjacentMatrix);
      if (totalCombos >= 2) {
        // Bonus for orthogonal suffix diversity in final beam selection
        const s1Count = usedSuffix1Counts[cand[5]] ?? 0;
        s -= s1Count * 8;
        if (usedSuffix2Keys.has(`${cand[4]}${cand[5]}`)) {
          s -= 4;
        }
      }
      if (s > bestScore) {
        bestScore = s;
        bestDigits = cand;
        bestSources = sourcesArr as [
          DigitSource,
          DigitSource,
          DigitSource,
          DigitSource,
          DigitSource,
          DigitSource,
        ];
      }
      if (samplingMode === 'top' && trial === 0 && bestDigits) {
        break;
      }
    }

    if (bestDigits && bestSources) {
      return { digits: bestDigits, sources: bestSources, score: bestScore };
    }
  }

  // Last-resort unique fallback (avoid usedDigitKeys whenever possible)
  let fallbackDigits = DIGIT_POSITIONS.map((pos, idx) => {
    const fixed = fixedDigits[pos];
    if (fixed !== null && fixed !== undefined) return fixed;
    const pool = poolsByPos[pos];
    return pool[(comboOffset + idx + Math.floor(rng() * pool.length)) % pool.length];
  }) as SixDigits;
  for (let attempt = 0; attempt < 500; attempt += 1) {
    if (!usedDigitKeys.has(fallbackDigits.join(''))) break;
    fallbackDigits = DIGIT_POSITIONS.map((pos) => {
      const fixed = fixedDigits[pos];
      if (fixed !== null && fixed !== undefined) return fixed;
      const pool = poolsByPos[pos];
      return pool[Math.floor(rng() * pool.length)];
    }) as SixDigits;
  }
  const fallbackSources = DIGIT_POSITIONS.map((pos) =>
    fixedDigits[pos] !== null && fixedDigits[pos] !== undefined ? 'FIXED' : 'STAT',
  ) as [DigitSource, DigitSource, DigitSource, DigitSource, DigitSource, DigitSource];

  return {
    digits: fallbackDigits,
    sources: fallbackSources,
    score: scoreDigitsWithSynergy(fallbackDigits, evaluation.compositeScores, adjacentMatrix),
  };
}

function generateBackupCandidates(
  mainGroup: number | null,
  mainDigits: SixDigits,
  evaluation: CompositeEvaluation,
  excludedByPos: number[][],
  excludedGroups: number[],
  adjacentMatrix: Float64Array[][] | null,
  rng: () => number,
): BackupCandidate[] {
  const backups: BackupCandidate[] = [];
  const used = new Set<string>([mainDigits.join('')]);
  const groupPool = buildGroupPool(excludedGroups);

  // Backup 1 & 2: preserve suffix 2 digits (for 6th/7th rank affinity) while rotating front digits
  // Backup 3: full next-tier alternative
  for (let bIdx = 0; bIdx < 3; bIdx += 1) {
    const keepSuffix2 = bIdx < 2;
    let candDigits: SixDigits | null = null;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const arr = DIGIT_POSITIONS.map((pos) => {
        if (keepSuffix2 && pos >= 4) return mainDigits[pos];
        const pool = buildDigitPoolForPos(excludedByPos[pos] ?? []);
        const sorted = [...pool].sort(
          (a, c) =>
            (evaluation.compositeScores.digits[pos][c] ?? 50) -
            (evaluation.compositeScores.digits[pos][a] ?? 50),
        );
        const topSlice = sorted.slice(0, Math.min(5, sorted.length));
        return topSlice[Math.floor(rng() * topSlice.length)];
      }) as SixDigits;
      const key = arr.join('');
      if (!used.has(key)) {
        used.add(key);
        candDigits = arr;
        break;
      }
    }
    if (!candDigits) {
      candDigits = DIGIT_POSITIONS.map((pos) => {
        if (keepSuffix2 && pos >= 4) return mainDigits[pos];
        const pool = buildDigitPoolForPos(excludedByPos[pos] ?? []);
        return pool[(mainDigits[pos] + bIdx + 1) % pool.length];
      }) as SixDigits;
    }

    const candGroup =
      mainGroup !== null
        ? groupPool[(groupPool.indexOf(mainGroup) + bIdx + 1) % groupPool.length]
        : groupPool[bIdx % groupPool.length];

    backups.push({
      group: candGroup,
      digits: candDigits,
      compositeScore: Number(
        scoreDigitsWithSynergy(candDigits, evaluation.compositeScores, adjacentMatrix).toFixed(2),
      ),
      note: keepSuffix2 ? '끝 2자리 유지 · 앞자리 변형 대안' : '차순위 통계 조합 대안',
    });
  }

  return backups;
}

export function generatePensionTickets(
  baseEvaluation: CompositeEvaluation,
  rawPersonalInput: PensionPersonalInput,
  filterConfig: PensionFilterConfig = DEFAULT_PENSION_FILTER,
  options: GeneratePensionTicketsOptions = {},
): GeneratedPensionTicket[] {
  const rng = createRng(options);
  const samplingMode = options.samplingMode ?? 'weighted';
  const personalInput = normalizePersonalInput(rawPersonalInput);
  const freq = getPersonalDigitFrequencies(personalInput);

  const adjacentMatrix =
    options.drawsForSynergy && options.drawsForSynergy.length > 0
      ? buildAdjacentDigitMatrix(options.drawsForSynergy, Boolean(options.includeBonus))
      : null;

  const plan = normalizePurchasePlan(options.purchasePlan);
  const totalCombos = plan.slots.reduce((acc, s) => acc + s.count, 0);

  // Build randomized covering positional masks across all generated combos
  const globalMasks = buildPositionalMasks(
    totalCombos,
    personalInput.keepMinDigits,
    personalInput.keepMaxDigits,
    personalInput.maskBias,
    options.personalLuck,
    rng,
  );

  const tickets: GeneratedPensionTicket[] = [];
  const usedDigitKeys = new Set<string>();
  const usedSuffix1Counts = new Int32Array(10);
  const usedSuffix2Keys = new Set<string>();
  let globalComboIdx = 0;

  for (let sIdx = 0; sIdx < plan.slots.length; sIdx += 1) {
    const slot = plan.slots[sIdx];
    const slotEvalMeta = options.strategy;
    const activeEval = slotEvalMeta?.evaluation ?? baseEvaluation;
    const activeLabel = slotEvalMeta?.strategyLabel ?? '현재 전략';
    const activeFilter = slotEvalMeta?.filterConfig ?? filterConfig;
    const usePersonal =
      slotEvalMeta?.usePersonalPicks !== undefined
        ? slotEvalMeta.usePersonalPicks
        : personalInput.enabled;

    const pureStatScores = getPureStatSlotScores(
      activeEval,
      slotEvalMeta?.weights,
      slotEvalMeta?.enabledMap,
    );

    const fixedDigits: (number | null)[] = Array.from(
      { length: 6 },
      (_, p) => slot.fixedDigits?.[p] ?? null,
    );
    const mergedExcludedByPos = DIGIT_POSITIONS.map((pos) =>
      Array.from(
        new Set([
          ...(personalInput.excludedByPos[pos] ?? []),
          ...(slot.excludedByPos?.[pos] ?? []),
        ]),
      ),
    );
    const mergedExcludedGroups = Array.from(
      new Set([...personalInput.excludedGroups, ...(slot.excludedGroups ?? [])]),
    );

    const slotUsedDigitKeys = new Set<string>();
    const slotUsedSuffix1Counts = new Int32Array(10);
    const slotUsedSuffix2Keys = new Set<string>();
    const allowDupWithOthers = Boolean(slot.allowSameNumbersWithOtherSets);

    for (let c = 0; c < slot.count; c += 1) {
      const rawMask = globalMasks[globalComboIdx] ?? [];
      // Remove locked fixed positions from personal mask
      const effectiveMask = rawMask.filter((p) => fixedDigits[p] === null);

      const { digits, sources, score } = generateSingleSixDigits({
        mask: effectiveMask,
        fixedDigits,
        excludedByPos: mergedExcludedByPos,
        evaluation: activeEval,
        pureStatScores,
        personalInput,
        freq,
        usePersonal,
        adjacentMatrix,
        filter: activeFilter,
        usedDigitKeys: allowDupWithOthers ? slotUsedDigitKeys : usedDigitKeys,
        usedSuffix1Counts: allowDupWithOthers ? slotUsedSuffix1Counts : usedSuffix1Counts,
        usedSuffix2Keys: allowDupWithOthers ? slotUsedSuffix2Keys : usedSuffix2Keys,
        totalCombos: allowDupWithOthers ? slot.count : totalCombos,
        samplingMode,
        rng,
        comboOffset: globalComboIdx,
      });

      const digitKey = digits.join('');
      usedDigitKeys.add(digitKey);
      usedSuffix1Counts[digits[5]] += 1;
      usedSuffix2Keys.add(`${digits[4]}${digits[5]}`);
      slotUsedDigitKeys.add(digitKey);
      slotUsedSuffix1Counts[digits[5]] += 1;
      slotUsedSuffix2Keys.add(`${digits[4]}${digits[5]}`);

      const { group, groups, groupSource } = chooseGroupForTicket(
        slot,
        activeEval,
        pureStatScores,
        personalInput,
        freq,
        usePersonal,
        samplingMode,
        rng,
      );

      const metrics = computePensionMetrics(digits);
      const keptLabels = effectiveMask
        .filter((p) => sources[p] === 'A' || sources[p] === 'B')
        .map((p) => ['십만', '만', '천', '백', '십', '일'][p]);

      const summaryParts: string[] = [];
      if (keptLabels.length > 0) {
        summaryParts.push(`직감 유지 [${keptLabels.join('·')}] / 나머지 불운 역전 회피`);
      } else if (slot.fixedDigits?.some((x) => x !== null)) {
        summaryParts.push('지정 고정수 포함 통계 추천');
      } else {
        summaryParts.push('1~4번 통계 복합 점수 추천');
      }

      const backups = generateBackupCandidates(
        group,
        digits,
        activeEval,
        mergedExcludedByPos,
        mergedExcludedGroups,
        adjacentMatrix,
        rng,
      );

      tickets.push({
        index: globalComboIdx + 1,
        slotIndex: sIdx + 1,
        mode: slot.mode,
        group,
        groups,
        digits,
        digitSources: sources,
        groupSource,
        maskedPositions: effectiveMask,
        sum: metrics.sum,
        oddCount: metrics.oddCount,
        highCount: metrics.highCount,
        maxRepeatDigit: metrics.maxRepeatDigit,
        maxConsecutiveSame: metrics.maxConsecutiveSame,
        maxConsecutiveRun: metrics.maxConsecutiveRun,
        compositeScore: Number(score.toFixed(2)),
        strategyLabel: activeLabel,
        summary: summaryParts.join(' · '),
        backups,
      });

      globalComboIdx += 1;
    }
  }

  return tickets;
}
