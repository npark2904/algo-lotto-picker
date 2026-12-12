/**
 * Spread (coverage) arrangement: builds games inside a number pool so that games overlap as little
 * as possible. Port of `spreadTickets` / `violCount` in scripts/research/lotto_research.ts with all
 * per-number weights fixed to 1 (weighting lowered the round-hit probability in the experiments,
 * doc/HANDOFF_PRO_AUTOMATION.md §6) and 4 extra restarts while a constraint is still violated.
 *
 * Optional `numberBonus` (Phase 7 G5) adds a small per-number term. Its multiples of 0.002 stay
 * below the 0.05 step of the coverage objective (at most 6 × 0.008 = 0.048 per game), so it only
 * decides between candidates whose coverage terms are equal: the strategy picks which numbers go
 * together without changing how many 3-number subsets the games cover.
 *
 * Deterministic: the same inputs and the same rng sequence always give the same games.
 */
import { crowdZ } from '../analytics/crowdScore';
import type { CombinationFilterConfig } from '../types/lotto';
import type { PersonalQuota } from './ticketGenerator';

const ALPHA = 0.5; // penalty per re-used pair
const BETA = 0.05; // penalty per re-used number
const MAX_ITER = 30;
const DEFAULT_RESTARTS = 2;
const DEFAULT_EXTRA_RESTARTS = 4;
const DUPLICATE_PENALTY = 10;

/** Coverage state shared by the games of one arrangement (and across slips of one plan). */
export interface SpreadState {
  /** How many games cover each 3-number subset, index x*2116 + y*46 + z with x<y<z. */
  cov: Uint16Array;
  /** Pair usage count, index x*46 + y with x<y. */
  pairCnt: Uint16Array;
  /** Number usage count, index = number. */
  useCnt: Uint16Array;
}

export function createSpreadState(): SpreadState {
  return {
    cov: new Uint16Array(46 * 46 * 46),
    pairCnt: new Uint16Array(46 * 46),
    useCnt: new Uint16Array(46),
  };
}

/** Seeded generator (same as `rngOf` in the research script). */
export function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Mixes an arrangement seed and a slip index into one 32-bit seed. */
export function mixSeed(seed: number, salt: number): number {
  let h = (Math.floor(seed) ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = (h + Math.imul((salt + 1) >>> 0, 0xc2b2ae35)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0x27d4eb2f) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function decadeIdx(x: number): number {
  return x <= 10 ? 0 : x <= 20 ? 1 : x <= 30 ? 2 : x <= 40 ? 3 : 4;
}

const diffSeen = new Uint8Array(46);
const ZERO_BONUS = new Float64Array(46);

/**
 * Number of failed combination-filter items (same six checks as `passesCombinationFilter`).
 * `T` must be sorted ascending and have 6 numbers.
 */
export function countFilterViolations(T: number[], filter: CombinationFilterConfig): number {
  if (!filter.enabled) return 0;
  let sum = 0;
  let odd = 0;
  let high = 0;
  let maxCons = 1;
  let cons = 1;
  const dec = [0, 0, 0, 0, 0];
  for (let i = 0; i < 6; i += 1) {
    const x = T[i];
    sum += x;
    odd += x & 1;
    if (x >= 23) high += 1;
    dec[decadeIdx(x)] += 1;
    if (i > 0) {
      if (x === T[i - 1] + 1) {
        cons += 1;
        if (cons > maxCons) maxCons = cons;
      } else cons = 1;
    }
  }
  let distinct = 0;
  for (let i = 0; i < 6; i += 1) {
    for (let j = i + 1; j < 6; j += 1) {
      const d = T[j] - T[i];
      if (!diffSeen[d]) {
        diffSeen[d] = 1;
        distinct += 1;
      }
    }
  }
  for (let i = 0; i < 6; i += 1) for (let j = i + 1; j < 6; j += 1) diffSeen[T[j] - T[i]] = 0;
  const ac = distinct - 5;
  let v = 0;
  if (sum < filter.minSum || sum > filter.maxSum) v += 1;
  if (odd < filter.minOdd || odd > filter.maxOdd) v += 1;
  if (high < filter.minHigh || high > filter.maxHigh) v += 1;
  if (maxCons > filter.maxConsecutive) v += 1;
  if (Math.max(dec[0], dec[1], dec[2], dec[3], dec[4]) > filter.maxSameDecade) v += 1;
  if (ac < filter.minAC) v += 1;
  return v;
}

function countQuotaViolations(T: number[], quota: PersonalQuota | null): number {
  if (!quota) return 0;
  let a = 0;
  let b = 0;
  for (let i = 0; i < 6; i += 1) {
    if (quota.setA.has(T[i])) a += 1;
    else if (quota.setB.has(T[i])) b += 1;
  }
  return (
    Math.max(0, quota.minA - a) +
    Math.max(0, a - quota.maxA) +
    Math.max(0, quota.minB - b) +
    Math.max(0, b - quota.maxB)
  );
}

export interface SpreadArrangeOptions {
  /** Number of games to build. */
  count: number;
  /** Candidate numbers (fixed numbers may be included; they are always used anyway). */
  pool: number[];
  /** Numbers placed in every game. At most 6 are used. */
  fixedNumbers?: number[];
  filter: CombinationFilterConfig;
  personalQuota?: PersonalQuota | null;
  /** Coverage state; mutated as games are committed. */
  state: SpreadState;
  /** Keys ("1,2,3,4,5,6") of combinations that must not be produced. Not mutated. */
  usedKeys?: Set<string>;
  rng: () => number;
  restarts?: number;
  extraRestarts?: number;
  /** Wider candidate list tried only when the pool cannot yield a new (non-duplicate) combination. */
  fallbackPool?: number[];
  /**
   * Tie-break bonus per number (index = number, 0..45). Each value must be a multiple of 0.002 in
   * [0, 0.008] so it never outweighs a coverage difference. Omitted: no bonus (previous behaviour).
   */
  numberBonus?: ArrayLike<number>;
  /**
   * Phase 9B crowd avoidance as a tie-break only (0 = off, 1 = normal, 2 = strong). It adds a small
   * per-combination term that prefers combinations fewer buyers pick, never larger than the gap
   * between two different coverage results:
   * - 1: below half of the 0.002 step of `numberBonus`, so it only decides where the number bonus ties.
   * - 2: up to 0.02 and the number bonus is ignored (the term stays below the 0.05 step of the
   *   number-reuse penalty), so the crowd term decides every coverage tie.
   */
  crowdAvoid?: 0 | 1 | 2;
}

/** Largest allowed `numberBonus` value. */
export const MAX_NUMBER_BONUS = 0.008;

/** Largest |crowd term| per level of `crowdAvoid` (index = level). */
const CROWD_WEIGHT = [0, 0.0009, 0.02];

function cloneState(state: SpreadState): SpreadState {
  return { cov: state.cov.slice(), pairCnt: state.pairCnt.slice(), useCnt: state.useCnt.slice() };
}

/** The coverage objective (new 3-subsets − pair reuse − number reuse) of adding `games` to `base`. */
function coverageScore(base: SpreadState, games: number[][]): number {
  const { cov, pairCnt, useCnt } = cloneState(base);
  let s = 0;
  for (const T of games) {
    for (let a = 0; a < 6; a += 1) {
      const x = T[a];
      s -= BETA * useCnt[x];
      useCnt[x] += 1;
      for (let b = a + 1; b < 6; b += 1) {
        const y = T[b];
        s -= ALPHA * pairCnt[x * 46 + y];
        pairCnt[x * 46 + y] += 1;
        for (let c = b + 1; c < 6; c += 1) {
          const idx = x * 2116 + y * 46 + T[c];
          if (!cov[idx]) s += 1;
          cov[idx] += 1;
        }
      }
    }
  }
  return s;
}

/**
 * Builds `count` games with the spread objective. Returned games are sorted ascending.
 *
 * With `crowdAvoid` on, the plain arrangement (the result the option off gives, from the same rng
 * stream) is built too and the crowd-aware one is used only if its coverage objective is not lower.
 * Small plans can otherwise end a little below the plain result, because every earlier choice changes
 * the start of the next game.
 */
export function spreadArrangeGames(opts: SpreadArrangeOptions): number[][] {
  if (opts.crowdAvoid !== 1 && opts.crowdAvoid !== 2) return arrangeGamesCore(opts);
  const base = cloneState(opts.state);
  const plain = arrangeGamesCore({ ...opts, crowdAvoid: 0, state: cloneState(base) });
  const crowdRng = createSeededRng(Math.floor(opts.rng() * 4294967296));
  const crowd = arrangeGamesCore({ ...opts, rng: crowdRng, state: cloneState(base) });
  const chosen =
    coverageScore(base, crowd) >= coverageScore(base, plain) - 1e-9 ? crowd : plain;
  for (const T of chosen) applyGameToState(opts.state, T, 1);
  return chosen;
}

function arrangeGamesCore(opts: SpreadArrangeOptions): number[][] {
  const { state, filter, rng } = opts;
  const quota = opts.personalQuota ?? null;
  const restarts = opts.restarts ?? DEFAULT_RESTARTS;
  const extraRestarts = opts.extraRestarts ?? DEFAULT_EXTRA_RESTARTS;
  const fixed = Array.from(new Set((opts.fixedNumbers ?? []).filter((n) => n >= 1 && n <= 45)))
    .slice(0, 6)
    .sort((a, b) => a - b);
  const fixedSet = new Set(fixed);
  const needed = 6 - fixed.length;
  const used = new Set(opts.usedKeys ?? []);
  const { cov, pairCnt, useCnt } = state;
  const crowdLevel = opts.crowdAvoid === 1 || opts.crowdAvoid === 2 ? opts.crowdAvoid : 0;
  const crowdMax = CROWD_WEIGHT[crowdLevel];
  const baseBonus = opts.numberBonus ?? ZERO_BONUS;
  // Two phases per restart. Phase 1 is exactly the plain search (no crowd term, strategy bonus), so
  // the coverage never ends below what the option off would find. Phase 2 then only moves between
  // results of equal coverage: its crowd term is smaller than one step of every other objective
  // term (strong level: the strategy bonus is dropped so the term may reach 0.02 < 0.05).
  let crowdW = 0;
  let bonus: ArrayLike<number> = baseBonus;
  const crowdTerm = (T: number[]): number => (crowdW > 0 ? -crowdW * crowdZ(T) : 0);
  const setPhase = (crowdOn: boolean) => {
    crowdW = crowdOn ? crowdMax : 0;
    bonus = crowdOn && crowdLevel === 2 ? ZERO_BONUS : baseBonus;
  };

  // ascending order: the result depends only on which numbers are in the pool (and on numberBonus),
  // not on their score order
  const toCandidates = (list: number[]) =>
    Array.from(new Set(list.filter((n) => n >= 1 && n <= 45 && !fixedSet.has(n)))).sort((a, b) => a - b);
  let basePool = toCandidates(opts.pool);
  const widePool = opts.fallbackPool ? toCandidates(opts.fallbackPool) : null;
  if (basePool.length < needed && widePool && widePool.length >= needed) basePool = widePool;
  if (basePool.length < needed) {
    basePool = Array.from({ length: 45 }, (_, i) => i + 1).filter((n) => !fixedSet.has(n));
  }

  const objOf = (T: number[]): number => {
    let s = 0;
    for (let a = 0; a < 6; a += 1) {
      const x = T[a];
      s -= BETA * useCnt[x] - bonus[x];
      for (let b = a + 1; b < 6; b += 1) {
        const y = T[b];
        s -= ALPHA * pairCnt[x * 46 + y];
        for (let c = b + 1; c < 6; c += 1) {
          if (!cov[x * 2116 + y * 46 + T[c]]) s += 1;
        }
      }
    }
    return s + crowdTerm(T);
  };
  /** objOf's terms that involve only these five (ascending) numbers. */
  const objOfFive = (F: number[]): number => {
    let s = 0;
    for (let a = 0; a < 5; a += 1) {
      const x = F[a];
      s -= BETA * useCnt[x] - bonus[x];
      for (let b = a + 1; b < 5; b += 1) {
        const y = F[b];
        s -= ALPHA * pairCnt[x * 46 + y];
        for (let c = b + 1; c < 5; c += 1) {
          if (!cov[x * 2116 + y * 46 + F[c]]) s += 1;
        }
      }
    }
    return s;
  };
  const violOf = (T: number[]) => countFilterViolations(T, filter) + countQuotaViolations(T, quota);

  const buildOne = (pool: number[]): { T: number[]; v: number } => {
    if (needed <= 0) {
      const T = fixed.slice(0, 6);
      return { T, v: violOf(T) + (used.has(T.join(',')) ? DUPLICATE_PENALTY : 0) };
    }
    let bestT: number[] | null = null;
    let bestV = Infinity;
    let bestO = -Infinity;
    for (let rs = 0; rs < restarts || (bestV > 0 && rs < restarts + extraRestarts); rs += 1) {
      // shuffle pool to avoid positional bias on ties
      for (let i = pool.length - 1; i > 0; i -= 1) {
        const j = Math.floor(rng() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      // random init favoring less-used numbers: P ∝ 1 / (1 + useCnt)^2
      const cand = [...pool];
      const cur: number[] = [...fixed];
      while (cur.length < 6) {
        let tot = 0;
        const ws = cand.map((x) => {
          const v = 1 / ((1 + useCnt[x]) * (1 + useCnt[x]));
          tot += v;
          return v;
        });
        let r = rng() * tot;
        let pick = cand.length - 1;
        for (let i = 0; i < cand.length; i += 1) {
          r -= ws[i];
          if (r <= 0) {
            pick = i;
            break;
          }
        }
        cur.push(cand[pick]);
        cand.splice(pick, 1);
      }
      cur.sort((a, b) => a - b);
      let curV = violOf(cur) + (used.has(cur.join(',')) ? DUPLICATE_PENALTY : 0);
      let curO = 0;
      const T2 = [0, 0, 0, 0, 0, 0];
      const R = [0, 0, 0, 0, 0];
      const climb = () => {
        for (let iter = 0; iter < MAX_ITER; iter += 1) {
          let nT: number[] | null = null;
          let nV = curV;
          let nO = curO;
          for (let pos = 0; pos < 6; pos += 1) {
            if (fixedSet.has(cur[pos])) continue;
            // the other five numbers (ascending) and their part of the objective
            let k = 0;
            for (let q = 0; q < 6; q += 1) if (q !== pos) R[k++] = cur[q];
            const baseO = objOfFive(R);
            for (const x of pool) {
              if (cur.includes(x)) continue;
              // objective of R ∪ {x}: values lie on a 0.002 grid (0.05 without a bonus), far above the
              // rounding error, so with the 1e-12 margin every comparison below is decided exactly
              // as a full recount would
              let o = baseO - (BETA * useCnt[x] - bonus[x]);
              for (let i = 0; i < 5; i += 1) {
                const r = R[i];
                o -= ALPHA * pairCnt[x < r ? x * 46 + r : r * 46 + x];
              }
              for (let i = 0; i < 5; i += 1) {
                const a = R[i];
                for (let j = i + 1; j < 5; j += 1) {
                  const b = R[j];
                  const idx = x < a ? x * 2116 + a * 46 + b : x < b ? a * 2116 + x * 46 + b : a * 2116 + b * 46 + x;
                  if (!cov[idx]) o += 1;
                }
              }
              // nothing beats zero violations (the crowd term can add at most crowdW)
              if (nV === 0 && !(o + crowdW > nO + 1e-12)) continue;
              // sorted copy of cur with cur[pos] replaced by x
              let t = 0;
              let placed = false;
              for (let q = 0; q < 5; q += 1) {
                if (!placed && x < R[q]) {
                  T2[t++] = x;
                  placed = true;
                }
                T2[t++] = R[q];
              }
              if (!placed) T2[5] = x;
              const oc = crowdW > 0 ? o + crowdTerm(T2) : o;
              if (crowdW > 0 && nV === 0 && !(oc > nO + 1e-12)) continue;
              const v = violOf(T2);
              if (v > nV) continue;
              if (!(v < nV || oc > nO + 1e-12)) continue;
              if (used.has(T2.join(','))) continue;
              nT = T2.slice();
              nV = v;
              nO = oc;
            }
          }
          if (!nT) break;
          cur.splice(0, 6, ...nT);
          curV = nV;
          curO = nO;
        }
      };
      setPhase(false);
      curO = objOf(cur);
      climb();
      if (crowdMax > 0) {
        setPhase(true);
        curO = objOf(cur);
        climb();
        setPhase(false);
      }
      // ties keep the earlier restart (objective values lie on a 0.002 grid)
      if (curV < bestV || (curV === bestV && curO > bestO + 1e-12)) {
        bestT = cur.slice();
        bestV = curV;
        bestO = curO;
      }
    }
    return { T: bestT!, v: bestV };
  };

  const games: number[][] = [];
  const pool = [...basePool];
  for (let g = 0; g < opts.count; g += 1) {
    let { T } = buildOne(pool);
    if (used.has(T.join(',')) && widePool && widePool.length > pool.length) {
      // the pool is exhausted for this slip's constraints: widen once
      T = buildOne([...widePool]).T;
    }
    used.add(T.join(','));
    games.push(T);
    applyGameToState(state, T, 1);
  }
  return games;
}

function applyGameToState(state: SpreadState, T: number[], delta: 1 | -1): void {
  const { cov, pairCnt, useCnt } = state;
  for (let a = 0; a < 6; a += 1) {
    useCnt[T[a]] += delta;
    for (let b = a + 1; b < 6; b += 1) {
      pairCnt[T[a] * 46 + T[b]] += delta;
      for (let c = b + 1; c < 6; c += 1) cov[T[a] * 2116 + T[b] * 46 + T[c]] += delta;
    }
  }
}

/** Takes games produced by `spreadArrangeGames` back out of the state (exact undo). */
export function removeGamesFromSpreadState(state: SpreadState, games: number[][]): void {
  for (const T of games) applyGameToState(state, T, -1);
}
