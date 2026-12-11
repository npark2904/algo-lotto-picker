import { createSeededRng } from '../algorithms/spreadArrangement';

/** Probability that one game wins 5th prize or better (3+ of 6 matched) under a random draw. */
export const SINGLE_GAME_WIN_PROB = 194130 / 8145060;

/**
 * Monte Carlo estimate of the probability that, for a uniformly random draw, at least one of the
 * given games matches 3 or more numbers. Port of `nullHitProb` in scripts/research/lotto_research.ts.
 * Deterministic for a given seed. Pass distinct games only (duplicates do not change the result,
 * they only cost time).
 */
export function estimateRoundHitProbability(
  tickets: number[][],
  samples = 20000,
  seed = 1,
): number {
  const games = tickets.filter((t) => Array.isArray(t) && t.length >= 6);
  if (games.length === 0 || samples <= 0) return 0;
  const rng = createSeededRng(seed);
  const mark = new Uint8Array(46);
  const nums = Array.from({ length: 45 }, (_, k) => k + 1);
  let hits = 0;
  for (let m = 0; m < samples; m += 1) {
    for (let i = 0; i < 6; i += 1) {
      const j = i + Math.floor(rng() * (45 - i));
      [nums[i], nums[j]] = [nums[j], nums[i]];
      mark[nums[i]] = 1;
    }
    for (const T of games) {
      const c = mark[T[0]] + mark[T[1]] + mark[T[2]] + mark[T[3]] + mark[T[4]] + mark[T[5]];
      if (c >= 3) {
        hits += 1;
        break;
      }
    }
    for (let i = 0; i < 6; i += 1) mark[nums[i]] = 0;
  }
  return hits / samples;
}

/**
 * For independent rounds with hit probabilities `probs`, the number of hit rounds X follows a
 * Poisson-binomial distribution. Returns E[X] and P(X < observed) + 0.5·P(X = observed).
 */
export function poissonBinomialPercentile(
  probs: number[],
  observed: number,
): { expected: number; percentile: number } {
  let dist = new Float64Array(probs.length + 1);
  dist[0] = 1;
  let expected = 0;
  probs.forEach((raw, k) => {
    const p = Math.max(0, Math.min(1, Number.isFinite(raw) ? raw : 0));
    expected += p;
    const next = new Float64Array(probs.length + 1);
    for (let x = 0; x <= k; x += 1) {
      next[x] += dist[x] * (1 - p);
      next[x + 1] += dist[x] * p;
    }
    dist = next;
  });
  const obs = Math.floor(observed);
  let below = 0;
  for (let x = 0; x < Math.min(obs, dist.length); x += 1) below += dist[x];
  const at = obs >= 0 && obs < dist.length ? dist[obs] : 0;
  const percentile = obs < 0 ? 0 : Math.min(1, below + 0.5 * at);
  return { expected, percentile };
}
