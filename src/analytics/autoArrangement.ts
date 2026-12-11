import type { ArrangementConfig } from '../types/lotto';
import { estimateRoundHitProbability } from './roundHitProbability';

export const AUTO_ARRANGEMENT_POOL_SIZES = [15, 18, 21, 24, 28, 32, 36, 40, 45] as const;
export const AUTO_ARRANGEMENT_SAMPLES = 20_000;
/** One seed for every candidate, so the candidates are compared on the same random draws. */
export const AUTO_ARRANGEMENT_SEED = 7;
/**
 * Probability margin (absolute) within which a smaller pool counts as "as good as the best".
 * The Monte Carlo standard error at 20,000 samples is about 0.35%p (Phase 7 G5, user-confirmed).
 */
export const AUTO_ARRANGEMENT_TOLERANCE = 0.005;

export interface AutoArrangementResult {
  poolSize: number;
  /** Round-hit probability under random draws, per candidate pool size. */
  table: { poolSize: number; hitProb: number }[];
  maxHitProb: number;
}

function distinctGames(games: number[][]): number[][] {
  return Array.from(new Map(games.map((g) => [g.join(','), g])).values());
}

/**
 * Smallest spread pool whose round-hit probability (random draws) is within `tolerance` of the
 * best candidate's. This is the rule behind `recommendedPoolSize`; the app uses that table, and
 * this function measures and checks it (tests, scripts/research/pool_tolerance_table.ts).
 */
export function findAutoArrangement(input: {
  /** The plan's games with this arrangement (duplicates are ignored). */
  buildTickets: (arrangement: ArrangementConfig) => number[][];
  tolerance?: number;
}): AutoArrangementResult {
  const tolerance = input.tolerance ?? AUTO_ARRANGEMENT_TOLERANCE;
  const table = AUTO_ARRANGEMENT_POOL_SIZES.map((poolSize) => ({
    poolSize,
    hitProb: estimateRoundHitProbability(
      distinctGames(input.buildTickets({ mode: 'spread', poolSize })),
      AUTO_ARRANGEMENT_SAMPLES,
      AUTO_ARRANGEMENT_SEED,
    ),
  }));
  const maxHitProb = Math.max(...table.map((t) => t.hitProb));
  const chosen = table.find((t) => t.hitProb >= maxHitProb - tolerance - 1e-12) ?? table[table.length - 1];
  return { poolSize: chosen.poolSize, table, maxHitProb };
}
