import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { gapHazardPredictor } from '../algorithms/gapHazard';
import { markovSynergyPredictor } from '../algorithms/markovSynergy';
import { meanReversionPredictor } from '../algorithms/meanReversion';
import { runWalkForwardBacktest } from '../analytics/backtest';
import { analyzeConvergence } from '../analytics/convergence';
import type {
  AlgorithmParams,
  LottoDraw,
  PredictorContext,
  PredictorEnabledMap,
  PredictorWeights,
} from '../types/lotto';
import { DEFAULT_COMBINATION_FILTER } from '../utils/combinatorics';

/**
 * Phase 9B step 0: baseline of the code before the time-decay change. With the decay off
 * (`decayHalfLife` missing or 0) the scores and the backtest must stay bit-identical to this file.
 * Regenerate only on purpose: `UPDATE_BASELINE=1 npx vitest run src/__tests__/phase9bBaseline.test.ts`.
 */
const BASELINE_FILE = path.resolve(__dirname, 'phase9bBaseline.json');

function makeDraws(count: number): LottoDraw[] {
  let seed = 7;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const draws: LottoDraw[] = [];
  for (let i = 0; i < count; i += 1) {
    const pool = Array.from({ length: 45 }, (_, k) => k + 1);
    for (let j = pool.length - 1; j > 0; j -= 1) {
      const k = Math.floor(rand() * (j + 1));
      [pool[j], pool[k]] = [pool[k], pool[j]];
    }
    draws.push({
      round: i + 1,
      date: `2022-01-${String((i % 28) + 1).padStart(2, '0')}`,
      numbers: pool.slice(0, 6).sort((a, b) => a - b),
      bonus: pool[6],
      firstPrizeAmount: 2000000000,
      firstPrizeWinners: 10,
    });
  }
  return draws;
}

const PARAMS: AlgorithmParams = {
  tolerancePct: 2.5,
  convergenceWindowOverride: null,
  emaHalfLife: 10,
  markovBlend: 0.7,
};

const WEIGHTS: PredictorWeights = {
  meanReversion: 35,
  gapHazard: 25,
  emaMomentum: 15,
  markovSynergy: 15,
  hurstSpectral: 10,
  windowRule: 0,
  analogSegment: 0,
  separatedChain: 0,
  personalCondenser: 0,
} as PredictorWeights;

const ENABLED: PredictorEnabledMap = {
  meanReversion: true,
  gapHazard: true,
  emaMomentum: true,
  markovSynergy: true,
  hurstSpectral: true,
  windowRule: false,
  analogSegment: false,
  separatedChain: false,
  personalCondenser: false,
} as PredictorEnabledMap;

function contextFor(draws: LottoDraw[], filteredCount: number, includeBonus: boolean): PredictorContext {
  return {
    allDraws: draws,
    filteredDraws: filteredCount > 0 ? draws.slice(-filteredCount) : [],
    includeBonus,
    convergence: analyzeConvergence(draws, includeBonus, 2.5),
    personalInput: {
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
    },
    personalLuck: null,
    params: PARAMS,
  };
}

function collect() {
  const draws = makeDraws(400);
  const scores: Record<string, number[]> = {};
  const cases: Array<[string, number, boolean]> = [
    ['f52', 52, false],
    ['f200', 200, false],
    ['all', 0, false],
    ['f52bonus', 52, true],
  ];
  for (const [label, filtered, bonus] of cases) {
    const ctx = contextFor(draws, filtered, bonus);
    for (const p of [meanReversionPredictor, gapHazardPredictor, markovSynergyPredictor]) {
      const res = p.evaluate(ctx);
      scores[`${p.id}:${label}`] = Array.from({ length: 45 }, (_, i) => res.scores[i + 1]);
    }
  }
  const bt = runWalkForwardBacktest({
    allDraws: draws.slice(0, 260),
    testRoundCount: 20,
    gamesPerRound: 3,
    includeBonus: false,
    weights: WEIGHTS,
    enabledMap: ENABLED,
    params: PARAMS,
    filter: DEFAULT_COMBINATION_FILTER,
  });
  const backtest = {
    hitRounds: bt.hitRounds,
    totalPrize: bt.totalPrize,
    avgMatchesPerGame: bt.avgMatchesPerGame,
    avgTop15PoolHits: bt.avgTop15PoolHits,
    rankCounts: bt.rankCounts,
    firstRoundNumbers: bt.details.slice(0, 3).map((d) => JSON.stringify(d)),
  };
  return { scores, backtest };
}

describe('Phase 9B baseline (decay off = unchanged)', () => {
  it('matches the stored baseline', () => {
    const now = collect();
    if (process.env.UPDATE_BASELINE === '1') {
      fs.writeFileSync(BASELINE_FILE, JSON.stringify(now, null, 1));
    }
    const stored = JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8'));
    expect(now).toEqual(stored);
  });

  it('does not change when decayHalfLife is 0 or invalid', () => {
    const base = collect();
    const draws = makeDraws(400);
    for (const bad of [0, NaN, -5, 0.5, undefined]) {
      const ctx = contextFor(draws, 200, false);
      ctx.params = { ...PARAMS, decayHalfLife: bad } as AlgorithmParams;
      for (const p of [meanReversionPredictor, gapHazardPredictor, markovSynergyPredictor]) {
        const res = p.evaluate(ctx);
        const got = Array.from({ length: 45 }, (_, i) => res.scores[i + 1]);
        expect(got).toEqual(base.scores[`${p.id}:f200`]);
      }
    }
  });
});
