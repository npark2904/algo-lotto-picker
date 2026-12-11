import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  createInProcessLottoRatioRunner,
  optimizeLottoRatiosAsync,
  optimizeLottoRatiosSliced,
  outlineLottoRatioSearch,
  splitLottoRatioRounds,
  type LottoRatioOptimizerOptions,
  type LottoRatioOptimizerOutput,
} from '../analytics/ratioOptimizer';
import type { LottoDraw, PredictorId, PurchasePlan } from '../types/lotto';
import { DEFAULT_COMBINATION_FILTER } from '../utils/combinatorics';
import { DEFAULT_PARAMS } from '../utils/defaults';
import { lottoRatioWorkerCount } from '../workers/ratioSearchParallel';

const all = (
  JSON.parse(fs.readFileSync(new URL('../../data/lotto_draws.json', import.meta.url), 'utf8')) as {
    draws: LottoDraw[];
  }
).draws
  .slice()
  .sort((a, b) => a.round - b.round)
  .slice(-150);

const plan = (games: number, poolSize: number): PurchasePlan => ({
  slips: Array.from({ length: Math.ceil(games / 5) }, (_, i) => ({
    id: `s${i + 1}`,
    rows: (['A', 'B', 'C', 'D', 'E'] as const).slice(0, Math.min(5, games - i * 5)),
  })),
  arrangement: { mode: 'spread', poolSize },
});

const baseOptions = (
  ids: PredictorId[],
  rounds: number,
  extra: Partial<LottoRatioOptimizerOptions> = {},
): LottoRatioOptimizerOptions => ({
  allDraws: all,
  testRoundCount: rounds,
  gamesPerRound: 5,
  includeBonus: false,
  params: DEFAULT_PARAMS,
  filter: DEFAULT_COMBINATION_FILTER,
  selectedPredictorIds: ids,
  skipTimeGuard: true,
  preferSimpleRatios: true,
  ...extra,
});

/** The outputs without the wall-clock fields. */
function comparable(out: LottoRatioOptimizerOutput) {
  if (out.status !== 'completed') return out;
  const { elapsedMs: _e, ...rest } = out;
  return rest;
}

async function expectSameAsSingleThread(opts: LottoRatioOptimizerOptions, slices: number) {
  const single = await optimizeLottoRatiosAsync(opts);
  const sliced = await optimizeLottoRatiosSliced(opts, createInProcessLottoRatioRunner(opts, slices));
  expect(single.status).toBe('completed');
  expect(comparable(sliced)).toEqual(comparable(single));
  return single;
}

describe('Phase 7 G6: parallel ratio search', () => {
  it('splits the training rounds into contiguous ranges differing by at most one', () => {
    expect(splitLottoRatioRounds(50, 4)).toEqual([
      [0, 13],
      [13, 26],
      [26, 38],
      [38, 50],
    ]);
    expect(splitLottoRatioRounds(3, 4)).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
    ]);
  });

  it('uses min(4, cores - 1) workers', () => {
    expect(lottoRatioWorkerCount(8)).toBe(4);
    expect(lottoRatioWorkerCount(4)).toBe(3);
    expect(lottoRatioWorkerCount(2)).toBe(1);
    expect(lottoRatioWorkerCount(0)).toBe(1); // unknown → 2 cores assumed
  });

  it('K=5 exhaustive search with a spread plan gives the single-thread result', async () => {
    const ids: PredictorId[] = ['meanReversion', 'gapHazard', 'emaMomentum', 'markovSynergy', 'hurstSpectral'];
    const opts = baseOptions(ids, 4, { gamesPerRound: 10, purchasePlan: plan(10, 36) });
    expect(outlineLottoRatioSearch(opts).mode).toBe('exhaustive');
    const out = await expectSameAsSingleThread(opts, 3);
    if (out.status === 'completed') expect(out.evaluatedCount).toBe(10_626);
  }, 120_000);

  it('exhaustive search without a plan gives the single-thread result', async () => {
    await expectSameAsSingleThread(baseOptions(['meanReversion', 'gapHazard', 'hurstSpectral'], 6), 4);
  });

  it('K=7 zoom_grid search (coarse grid, then zoom) gives the single-thread result', async () => {
    const ids: PredictorId[] = [
      'meanReversion',
      'gapHazard',
      'emaMomentum',
      'markovSynergy',
      'hurstSpectral',
      'windowRule',
      'analogSegment',
    ];
    const opts = baseOptions(ids, 4, { purchasePlan: plan(5, 24) });
    expect(outlineLottoRatioSearch(opts).mode).toBe('zoom_grid');
    await expectSameAsSingleThread(opts, 4);
  }, 120_000);

  it('stops when asked before the search starts', async () => {
    const opts = baseOptions(['meanReversion', 'gapHazard'], 6);
    const out = await optimizeLottoRatiosSliced(opts, createInProcessLottoRatioRunner(opts, 2, () => true), undefined, () => true);
    expect(out.status).toBe('aborted');
  });
});
