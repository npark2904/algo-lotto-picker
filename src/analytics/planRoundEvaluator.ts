import { PlanArranger, type PlanSlipRequest, type TopComboResult } from '../algorithms/ticketGenerator';
import type { ArrangementConfig, LottoDraw } from '../types/lotto';
import { evaluateMatchRank } from '../utils/combinatorics';

/** Wins of a set of games in one round; every count is weighted by how many rows share a game. */
export interface RoundTally {
  rank1: number;
  rank2: number;
  rank3: number;
  rank4: number;
  rank5: number;
  miss: number;
  totalMatches: number;
  /** At least one game won 5th prize or better. */
  won: boolean;
}

export function emptyTally(): RoundTally {
  return { rank1: 0, rank2: 0, rank3: 0, rank4: 0, rank5: 0, miss: 0, totalMatches: 0, won: false };
}

export function addTally(into: RoundTally, t: RoundTally): void {
  into.rank1 += t.rank1;
  into.rank2 += t.rank2;
  into.rank3 += t.rank3;
  into.rank4 += t.rank4;
  into.rank5 += t.rank5;
  into.miss += t.miss;
  into.totalMatches += t.totalMatches;
  if (t.won) into.won = true;
}

export function tallyPicks(picks: TopComboResult[], groupCounts: number[], target: LottoDraw): RoundTally {
  const t = emptyTally();
  for (let g = 0; g < picks.length; g += 1) {
    const mult = groupCounts[g] ?? 1;
    const res = evaluateMatchRank(picks[g].numbers, target.numbers, target.bonus);
    t.totalMatches += res.matchCount * mult;
    if (res.rank === 1) t.rank1 += mult;
    else if (res.rank === 2) t.rank2 += mult;
    else if (res.rank === 3) t.rank3 += mult;
    else if (res.rank === 4) t.rank4 += mult;
    else if (res.rank === 5) t.rank5 += mult;
    else t.miss += mult;
    if (res.rank !== 0) t.won = true;
  }
  return t;
}

/** One slip's choice: `key` must be equal exactly when `build()` would give the same games. */
export interface RoundSlipChoice {
  key: string;
  build: () => PlanSlipRequest;
}

const ROUND_CACHE_LIMIT = 20_000;

/**
 * Evaluates purchase plans for one backtest round with the same arrangement code as
 * generateTickets (`PlanArranger`, seed = round). Consecutive calls keep the slips they share
 * at the front, so changing slip s re-arranges only slips s, s+1, …; whole plans seen before
 * come from a cache.
 */
export class SpreadRoundEvaluator {
  private readonly arranger: PlanArranger;
  private readonly chain: number[] = [];
  private readonly frames: RoundTally[] = [];
  private readonly keyIds: Map<string, number>[];
  private readonly allowSameMemo = new Map<string, TopComboResult[]>();
  private readonly planCache = new Map<string, RoundTally>();

  constructor(
    arrangement: ArrangementConfig | undefined,
    private readonly target: LottoDraw,
    private readonly groupCounts: number[][],
    private readonly allowSame: boolean[],
  ) {
    this.arranger = new PlanArranger(arrangement, target.round);
    this.keyIds = groupCounts.map(() => new Map<string, number>());
  }

  private idOf(slip: number, key: string): number {
    const ids = this.keyIds[slip];
    let id = ids.get(key);
    if (id === undefined) {
      id = ids.size;
      ids.set(key, id);
    }
    return id;
  }

  /**
   * Tally of slips 0..limit-1 (all by default). With `onlySlip`, only that slip's tally
   * (the earlier slips are still arranged, because they change its games).
   */
  evaluate(choices: RoundSlipChoice[], limit = choices.length, onlySlip?: number): RoundTally {
    const ids = new Array<number>(limit);
    for (let s = 0; s < limit; s += 1) ids[s] = this.idOf(s, choices[s].key);
    const cacheKey = onlySlip === undefined && limit === this.groupCounts.length ? ids.join(',') : null;
    if (cacheKey !== null) {
      const hit = this.planCache.get(cacheKey);
      if (hit) return hit;
    }

    let d = 0;
    while (d < this.chain.length && d < limit && this.chain[d] === ids[d]) d += 1;
    this.arranger.popTo(d);
    this.chain.length = d;
    this.frames.length = d;
    for (let s = d; s < limit; s += 1) {
      const key = choices[s].key;
      const picks = this.arranger.push(
        choices[s].build(),
        this.allowSame[s] ? { map: this.allowSameMemo, key: `${s}|${key}` } : undefined,
      );
      this.chain.push(ids[s]);
      this.frames.push(tallyPicks(picks, this.groupCounts[s], this.target));
    }

    if (onlySlip !== undefined) return this.frames[onlySlip] ?? emptyTally();
    const total = emptyTally();
    for (let s = 0; s < limit; s += 1) addTally(total, this.frames[s]);
    if (cacheKey !== null) {
      if (this.planCache.size >= ROUND_CACHE_LIMIT) this.planCache.clear();
      this.planCache.set(cacheKey, total);
    }
    return total;
  }
}
