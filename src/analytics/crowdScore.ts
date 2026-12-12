/**
 * Crowd score of a lotto combination (Phase 9B): how many other buyers tend to pick the same kind of
 * combination. Higher = more popular. It does not change the win probability; it only matters for
 * the share of a 1st~3rd prize.
 *
 * The coefficients come from `scripts/research/lotto_crowd_study.mjs` (report
 * `scripts/research/p9b_crowd_report.md`): ridge regression of log(4th-prize winners / expected) on
 * 45 per-number indicators and 4 combination features, trained on rounds 101~791. Fixed constants,
 * not retrained at build time. Back-tests over rounds up to 791 are in-sample for this model.
 *
 * The score depends on the numbers only (never on the previous draw), so generation and the
 * back-test compute the same value.
 */

/** Per-number effect (index = number - 1), on the centered indicator. */
const NUMBER_EFFECT = [
  -0.01169, -0.00088, 0.01141, 0.00833, 0.00571, -0.00092, 0.0178, -0.00478, 0.01489, 0.01481, 0.01288,
  0.01978, -0.01082, -0.02519, -0.02808, -0.01703, 0.02787, 0.00307, 0.00078, 0.01419, -0.0248, -0.0179,
  -0.00318, 0.0124, 0.01177, 0.01028, 0.01942, -0.02281, -0.04153, -0.00927, 0.00974, 0.00367, 0.02783,
  0.00502, -0.00832, -0.01302, 0.0161, 0.00212, 0.00792, 0.02928, -0.01237, -0.01599, -0.01501, -0.00815,
  -0.0153,
];
/** Mean of each number's indicator on the training rounds. */
const NUMBER_MEAN = [
  0.14616, 0.1288, 0.12735, 0.14182, 0.14472, 0.12446, 0.13314, 0.14327, 0.10275, 0.13748, 0.14761, 0.14472,
  0.14038, 0.14182, 0.13603, 0.12301, 0.14038, 0.13748, 0.14182, 0.1563, 0.13025, 0.11288, 0.11577, 0.13748,
  0.12012, 0.1259, 0.15774, 0.12735, 0.11867, 0.11577, 0.13603, 0.10999, 0.13603, 0.16932, 0.12156, 0.1259,
  0.13603, 0.12156, 0.13169, 0.14182, 0.13025, 0.12301, 0.13603, 0.13169, 0.14761,
];
/** Features: same-last-digit pairs, consecutive pairs, number sum, most numbers in one slip row. */
const FEATURE_EFFECT = [0.01027, -0.00201, -0.0395, 0.00421];
const FEATURE_MEAN = [1.19392, 0.67149, 137.28365, 2.18669];
const FEATURE_SD = [0.95939, 0.75168, 31.06625, 0.57305];

/** Mean and standard deviation of the score over all random combinations (400,000 samples). */
export const CROWD_SCORE_MEAN = -0.003;
export const CROWD_SCORE_SD = 0.05791;
/** Slope of the Poisson model: log(expected 1st-prize winners) rises by this per score unit. */
const CROWD_SLOPE = 0.96644;
/** E[exp(slope · (score − mean))] over random combinations, so the average combination is 1. */
const CROWD_EXP_NORM = 1.00157;

/** −Σ effect · mean over all 45 numbers: the centered indicator sum is (Σ effect of the six numbers) + this. */
const NUMBER_BASE = -NUMBER_EFFECT.reduce((a, e, i) => a + e * NUMBER_MEAN[i], 0);

/** Score of an ascending list of six numbers. */
export function crowdScoreSorted(nums: ArrayLike<number>): number {
  let s = NUMBER_BASE;
  let sameLast = 0;
  let consecutive = 0;
  let sum = 0;
  let maxRow = 0;
  const rowCount = [0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 6; i += 1) {
    const x = nums[i];
    s += NUMBER_EFFECT[x - 1];
    sum += x;
    const r = Math.floor((x - 1) / 7);
    rowCount[r] += 1;
    if (rowCount[r] > maxRow) maxRow = rowCount[r];
    if (i > 0 && x - nums[i - 1] === 1) consecutive += 1;
    for (let j = i + 1; j < 6; j += 1) if (x % 10 === nums[j] % 10) sameLast += 1;
  }
  const feats = [sameLast, consecutive, sum, maxRow];
  for (let k = 0; k < 4; k += 1) s += (FEATURE_EFFECT[k] * (feats[k] - FEATURE_MEAN[k])) / FEATURE_SD[k];
  return s;
}

/** Score of six numbers in any order. */
export function crowdScore(numbers: number[]): number {
  return crowdScoreSorted([...numbers].sort((a, b) => a - b));
}

/**
 * Tie-break value in [-1, 1] for an ascending combination: +1 = much more popular than the average
 * combination, -1 = much less. Clamped at ±3 standard deviations.
 */
export function crowdZ(nums: ArrayLike<number>): number {
  const z = (crowdScoreSorted(nums) - CROWD_SCORE_MEAN) / (3 * CROWD_SCORE_SD);
  return z > 1 ? 1 : z < -1 ? -1 : z;
}

/**
 * Estimated likelihood that other buyers pick this combination, relative to the average combination
 * (1.00 = average). An estimate from past winner counts, not a measurement of the current round.
 */
export function crowdMultiplier(numbers: number[]): number {
  return Math.exp(CROWD_SLOPE * (crowdScore(numbers) - CROWD_SCORE_MEAN)) / CROWD_EXP_NORM;
}

/** Mean `crowdMultiplier` of several games (1.00 = average combination). */
export function averageCrowdMultiplier(games: number[][]): number {
  if (games.length === 0) return 1;
  return games.reduce((a, g) => a + crowdMultiplier(g), 0) / games.length;
}
