import { PREDICTOR_LIST } from '../algorithms/registry';
import type {
  AlgorithmParams,
  LottoDraw,
  PeriodPreset,
  PersonalCondenserInput,
  PredictorId,
} from '../types/lotto';
import { analyzeConvergence } from './convergence';
import { filterDrawsByPeriod } from './frequency';

/** Algorithms graded on their own (불운 역전 depends on the user's markings, so it is left out). */
export const SCOREBOARD_PREDICTOR_IDS: PredictorId[] = PREDICTOR_LIST.map((p) => p.id).filter(
  (id) => id !== 'personalCondenser',
);

/** Expected winners in a random top 15 (6 × 15 / 45) and the per-round sd of that count. */
const RANDOM_TOP15_MEAN = 2;
const RANDOM_TOP15_SD = 1.087;

export interface AlgorithmRoundMetric {
  /** Winning numbers (6, bonus excluded) inside the algorithm's top 15. */
  top15: number;
  /** Share of (winner, non-winner) pairs where the winner scored higher; ties count half. 0.5 = random. */
  auc: number;
}

export type RoundAlgorithmMetrics = Record<PredictorId, AlgorithmRoundMetric>;

export interface ScoreboardContext {
  periodPreset: PeriodPreset;
  params: AlgorithmParams;
  includeBonus: boolean;
}

export interface AlgorithmScoreRow {
  id: PredictorId;
  avgTop15Hits: number;
  avgAuc: number;
  band: 'above' | 'within' | 'below';
}

export interface AlgorithmScoreboard {
  rows: AlgorithmScoreRow[];
  randomBand: [number, number];
  /** Rounds actually graded (fewer than asked when the history is short). */
  rounds: number;
}

const EMPTY_PERSONAL: PersonalCondenserInput = {
  enabled: false,
  groupA: [],
  groupB: [],
  excluded: [],
  pickMinA: 1,
  pickMaxA: 2,
  pickMinB: 1,
  pickMaxB: 2,
  condensedLines: 0,
  hedgeLines: 5,
};

/** Per-round results are shared by the scoreboard and adaptive weights; keep the cache bounded. */
const ROUND_CACHE_LIMIT = 4000;
const roundCache = new Map<string, RoundAlgorithmMetrics>();

/** Content hash of the draws (round numbers and balls), so equal-length but different data never collide. */
function hashDraws(draws: LottoDraw[]): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (const d of draws) {
    const vals = [d.round, ...d.numbers, d.bonus];
    for (const v of vals) {
      h1 = Math.imul(h1 ^ v, 0x01000193) >>> 0;
      h2 = Math.imul(h2 + v, 0x5bd1e995) >>> 0;
    }
  }
  return `${h1.toString(36)}${h2.toString(36)}`;
}

function paramsKey(ctx: ScoreboardContext): string {
  const p = ctx.params;
  return `${ctx.periodPreset}|${ctx.includeBonus ? 1 : 0}|${p.tolerancePct}|${p.convergenceWindowOverride ?? 'a'}|${p.emaHalfLife}|${p.markovBlend}`;
}

/** Top-15 hits and AUC of one score table against the 6 winning numbers. */
export function gradeScores(scores: Record<number, number>, winners: number[]): AlgorithmRoundMetric {
  const win = new Set(winners);
  const order = Array.from({ length: 45 }, (_, k) => k + 1).sort(
    (a, b) => (scores[b] ?? 0) - (scores[a] ?? 0) || a - b,
  );
  let top15 = 0;
  for (let r = 0; r < 15; r += 1) if (win.has(order[r])) top15 += 1;
  let favorable = 0;
  let pairs = 0;
  for (const w of win) {
    const sw = scores[w] ?? 0;
    for (let l = 1; l <= 45; l += 1) {
      if (win.has(l)) continue;
      const sl = scores[l] ?? 0;
      pairs += 1;
      if (sw > sl) favorable += 1;
      else if (sw === sl) favorable += 0.5;
    }
  }
  return { top15, auc: pairs > 0 ? favorable / pairs : 0.5 };
}

/**
 * Grades every algorithm on `target`, using only `history` (the draws before it).
 * Cached by (history content and length, target, period, parameters).
 */
export function getRoundAlgorithmMetrics(
  history: LottoDraw[],
  target: LottoDraw,
  ctx: ScoreboardContext,
): RoundAlgorithmMetrics {
  const key = `${history.length}|${hashDraws(history)}|${hashDraws([target])}|${paramsKey(ctx)}`;
  const hitCache = roundCache.get(key);
  if (hitCache) return hitCache;

  const filtered = filterDrawsByPeriod(history, { preset: ctx.periodPreset });
  let convergence: ReturnType<typeof analyzeConvergence> | null = null;
  const out = {} as RoundAlgorithmMetrics;
  for (const id of SCOREBOARD_PREDICTOR_IDS) {
    const predictor = PREDICTOR_LIST.find((p) => p.id === id)!;
    if (id === 'meanReversion' && !convergence) {
      convergence = analyzeConvergence(
        history,
        ctx.includeBonus,
        ctx.params.tolerancePct,
        ctx.params.convergenceWindowOverride,
      );
    }
    const res = predictor.evaluate({
      allDraws: history,
      filteredDraws: filtered,
      includeBonus: ctx.includeBonus,
      convergence: convergence ?? analyzeConvergence([], ctx.includeBonus, ctx.params.tolerancePct, null),
      personalInput: EMPTY_PERSONAL,
      personalLuck: null,
      params: ctx.params,
    });
    out[id] = gradeScores(res.scores, target.numbers);
  }

  if (roundCache.size >= ROUND_CACHE_LIMIT) {
    const oldest = roundCache.keys().next().value;
    if (oldest !== undefined) roundCache.delete(oldest);
  }
  roundCache.set(key, out);
  return out;
}

/** "Random" range of the average top-15 hits over R rounds: 2.00 ± 1.96 × 1.087 / √R. */
export function randomTop15Band(rounds: number): [number, number] {
  const r = Math.max(1, rounds);
  const half = (1.96 * RANDOM_TOP15_SD) / Math.sqrt(r);
  return [RANDOM_TOP15_MEAN - half, RANDOM_TOP15_MEAN + half];
}

function sortByRound(draws: LottoDraw[]): LottoDraw[] {
  return [...draws].sort((a, b) => a.round - b.round);
}

function buildScoreboard(perRound: RoundAlgorithmMetrics[]): AlgorithmScoreboard {
  const R = perRound.length;
  const band = randomTop15Band(R);
  const rows: AlgorithmScoreRow[] = SCOREBOARD_PREDICTOR_IDS.map((id) => {
    let top = 0;
    let auc = 0;
    for (const m of perRound) {
      top += m[id].top15;
      auc += m[id].auc;
    }
    const avgTop15Hits = R > 0 ? top / R : 0;
    const avgAuc = R > 0 ? auc / R : 0.5;
    return {
      id,
      avgTop15Hits,
      avgAuc,
      band: R === 0 ? 'within' : avgTop15Hits > band[1] ? 'above' : avgTop15Hits < band[0] ? 'below' : 'within',
    };
  });
  return { rows, randomBand: band, rounds: R };
}

/** Grades each algorithm alone on the latest `rounds` draws; round t only sees draws before t. */
export function computeAlgorithmScoreboard(
  opts: { allDraws: LottoDraw[]; rounds: number } & ScoreboardContext,
): AlgorithmScoreboard {
  const sorted = sortByRound(opts.allDraws);
  const R = Math.max(0, Math.min(Math.floor(opts.rounds), sorted.length - 1));
  const perRound: RoundAlgorithmMetrics[] = [];
  for (let idx = sorted.length - R; idx < sorted.length; idx += 1) {
    perRound.push(getRoundAlgorithmMetrics(sorted.slice(0, idx), sorted[idx], opts));
  }
  return buildScoreboard(perRound);
}

/** Same as computeAlgorithmScoreboard, yielding between rounds so the screen stays responsive. */
export async function computeAlgorithmScoreboardAsync(
  opts: { allDraws: LottoDraw[]; rounds: number } & ScoreboardContext,
  shouldAbort?: () => boolean,
): Promise<AlgorithmScoreboard | null> {
  const sorted = sortByRound(opts.allDraws);
  const R = Math.max(0, Math.min(Math.floor(opts.rounds), sorted.length - 1));
  const perRound: RoundAlgorithmMetrics[] = [];
  for (let idx = sorted.length - R; idx < sorted.length; idx += 1) {
    if (shouldAbort?.()) return null;
    perRound.push(getRoundAlgorithmMetrics(sorted.slice(0, idx), sorted[idx], opts));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  return buildScoreboard(perRound);
}
