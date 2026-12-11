/**
 * Phase 7 G5: for each distinct game count, round-hit probability (random draws) per spread pool
 * size, and the smallest pool within TOLERANCE of the best. Scores are random (the structure, not
 * the labels, decides the probability), averaged over several score seeds.
 *
 * Run: node_modules/.bin/esbuild scripts/research/pool_tolerance_table.ts --bundle --platform=node \
 *        --format=esm --outfile=<tmp>/pool.mjs && node <tmp>/pool.mjs
 */
import { createSeededRng } from '../../src/algorithms/spreadArrangement';
import { generateTickets } from '../../src/algorithms/ticketGenerator';
import { AUTO_ARRANGEMENT_POOL_SIZES } from '../../src/analytics/autoArrangement';
import { estimateRoundHitProbability } from '../../src/analytics/roundHitProbability';
import type { CompositeEvaluation, PersonalCondenserInput, PurchasePlan, SlipGroupKey, SlipPlan } from '../../src/types/lotto';
import { DEFAULT_COMBINATION_FILTER } from '../../src/utils/combinatorics';

const TOLERANCE = 0.005;
const SAMPLES = 100_000;
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const GAME_COUNTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 25, 30, 40, 50];
const KEYS: SlipGroupKey[] = ['A', 'B', 'C', 'D', 'E'];
const EMPTY: PersonalCondenserInput = {
  enabled: false, groupA: [], groupB: [], excluded: [], pickMinA: 1, pickMaxA: 2, pickMinB: 1, pickMaxB: 2,
  condensedLines: 0, hedgeLines: 5,
};

function randomEvaluation(seed: number): CompositeEvaluation {
  const rng = createSeededRng(seed);
  const compositeScores: Record<number, number> = {};
  for (let n = 1; n <= 45; n += 1) compositeScores[n] = 5 + rng() * 93;
  const topNumbers = Array.from({ length: 45 }, (_, i) => i + 1).sort((a, b) => compositeScores[b] - compositeScores[a]);
  return { compositeScores, breakdown: {}, results: {} as CompositeEvaluation['results'], topNumbers };
}
function makePlan(games: number): PurchasePlan {
  const slips: SlipPlan[] = [];
  let rem = games;
  while (rem > 0) {
    const c = Math.min(5, rem);
    slips.push({ id: `s${slips.length + 1}`, rows: KEYS.slice(0, c), presetId: 'current' });
    rem -= c;
  }
  return { slips };
}

console.log(`games | ${AUTO_ARRANGEMENT_POOL_SIZES.join(' | ')} | max | pick(${TOLERANCE * 100}%p) | old90`);
for (const games of GAME_COUNTS) {
  const probs = AUTO_ARRANGEMENT_POOL_SIZES.map((poolSize) => {
    let sum = 0;
    for (const seed of SEEDS) {
      const tickets = generateTickets(randomEvaluation(seed), EMPTY, DEFAULT_COMBINATION_FILTER, {
        samplingMode: 'top',
        purchasePlan: { ...makePlan(games), arrangement: { mode: 'spread', poolSize } },
        arrangementSeed: seed,
      }).map((t) => t.numbers);
      sum += estimateRoundHitProbability(tickets, SAMPLES, 1000 + seed);
    }
    return sum / SEEDS.length;
  });
  const max = Math.max(...probs);
  const pick = AUTO_ARRANGEMENT_POOL_SIZES[probs.findIndex((p) => p >= max - TOLERANCE)];
  const old = AUTO_ARRANGEMENT_POOL_SIZES[probs.findIndex((p) => p >= 0.9 * max)];
  console.log(`${games} | ${probs.map((p) => (p * 100).toFixed(1)).join(' | ')} | ${(max * 100).toFixed(1)} | ${pick} | ${old}`);
}
