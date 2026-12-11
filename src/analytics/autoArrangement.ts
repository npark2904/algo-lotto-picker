import type { ArrangementConfig } from '../types/lotto';
import { estimateRoundHitProbability } from './roundHitProbability';

export const AUTO_ARRANGEMENT_POOL_SIZES = [15, 18, 21, 24, 28, 32, 36, 40, 45] as const;
export const AUTO_ARRANGEMENT_SAMPLES = 20_000;
/** One seed for every candidate, so the candidates are compared on the same random draws. */
export const AUTO_ARRANGEMENT_SEED = 7;

export type AutoArrangementRetention = 0.85 | 0.9 | 0.95;

export const AUTO_ARRANGEMENT_RETENTION_OPTIONS: {
  value: AutoArrangementRetention;
  label: string;
}[] = [
  { value: 0.85, label: '전략 중시(85%)' },
  { value: 0.9, label: '균형(90%)' },
  { value: 0.95, label: '분산 중시(95%)' },
];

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
 * Smallest spread pool whose round-hit probability (random draws) keeps at least `retention`
 * of the best candidate's. A smaller pool follows the strategy scores more closely.
 */
export function findAutoArrangement(input: {
  /** The plan's games with this arrangement (duplicates are ignored). */
  buildTickets: (arrangement: ArrangementConfig) => number[][];
  retention: number;
}): AutoArrangementResult {
  const table = AUTO_ARRANGEMENT_POOL_SIZES.map((poolSize) => ({
    poolSize,
    hitProb: estimateRoundHitProbability(
      distinctGames(input.buildTickets({ mode: 'spread', poolSize })),
      AUTO_ARRANGEMENT_SAMPLES,
      AUTO_ARRANGEMENT_SEED,
    ),
  }));
  const maxHitProb = Math.max(...table.map((t) => t.hitProb));
  const chosen = table.find((t) => t.hitProb >= input.retention * maxHitProb - 1e-12) ?? table[table.length - 1];
  return { poolSize: chosen.poolSize, table, maxHitProb };
}
