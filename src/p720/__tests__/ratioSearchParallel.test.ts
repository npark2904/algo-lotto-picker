import { describe, expect, it } from 'vitest';
import {
  optimizeP720RatiosAsync,
  optimizeP720RatiosSliced,
  P720RatioSlice,
  type P720RatioOptimizerOptions,
  type P720RatioOptimizerOutput,
  type P720RatioSliceRunner,
} from '../analytics/ratioOptimizer';
import {
  DIGIT_POSITIONS,
  type PensionDraw,
  type PensionPersonalInput,
  type PredictorId,
  type SixDigits,
} from '../types/p720';
import { DEFAULT_PENSION_FILTER } from '../utils/pensionRules';
import { DEFAULT_PERSONAL_INPUT } from '../utils/personalInput';

function makeDraws(count: number): PensionDraw[] {
  let s = 4242421;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  return Array.from({ length: count }, (_, i) => ({
    round: i + 1,
    date: '2025-03-01',
    group: 1 + Math.floor(rand() * 5),
    digits: DIGIT_POSITIONS.map(() => Math.floor(rand() * 10)) as SixDigits,
    bonusDigits: DIGIT_POSITIONS.map(() => Math.floor(rand() * 10)) as SixDigits,
  }));
}

const PARAMS = { tolerancePct: 2.5, convergenceWindowOverride: null, emaHalfLife: 12, markovBlend: 0.7 };
const PERSONAL: PensionPersonalInput = {
  ...DEFAULT_PERSONAL_INPUT,
  enabled: true,
  matchMode: 'positional',
  gamesA: [{ id: 'a', group: 1, digits: [3, 1, 4, 1, 5, 9], fillType: 'manual' }],
};

/** In-process slices: the same wiring as the Web Worker path, without workers. */
function inProcessRunner(opts: P720RatioOptimizerOptions, sliceCount: number): P720RatioSliceRunner {
  const slices: P720RatioSlice[] = [];
  return {
    sliceCount,
    init: async (i, onRound) => {
      slices[i] = new P720RatioSlice(opts);
      return slices[i].precompute(onRound);
    },
    evaluate: (i, vecs, onCount) => slices[i].evaluate(vecs, onCount),
    finish: (collected, info, onProgress, elapsedOffsetMs) =>
      slices[0].finish(collected, info, onProgress, undefined, elapsedOffsetMs),
  };
}

function shape(out: P720RatioOptimizerOutput) {
  if (out.status !== 'completed') return out.status;
  return {
    mode: out.mode,
    evaluatedCount: out.evaluatedCount,
    totalTheoreticalCombos: out.totalTheoreticalCombos,
    personalLockedOff: out.personalLockedOff,
    avgBaseHits: out.avgBaseHits,
    top: out.topResults.map((r) => ({
      rank: r.rank,
      weights: r.weights,
      hitRounds: r.hitRounds,
      baseHits: r.baseHits,
      rankCounts: r.backtestResult.rankCounts,
      totalPrize: r.backtestResult.totalPrize,
    })),
    baselines: (out.singleBaselines ?? []).map((b) => [b.id, b.hitRounds, b.testedRounds]),
  };
}

describe('P720 ratio search split over slices equals the single-thread search (Phase 9 I4)', () => {
  const draws = makeDraws(90);
  const base = {
    allDraws: draws,
    includeBonus: false,
    periodPreset: '1y' as const,
    params: PARAMS,
    filter: DEFAULT_PENSION_FILTER,
    skipTimeGuard: true,
    preferSimpleRatios: true,
  };

  it('exhaustive search (K=4, personal picks on, 12 tickets), 3 slices', async () => {
    const ids: PredictorId[] = ['meanReversion', 'gapHazard', 'emaMomentum', 'personalCondenser'];
    const opts: P720RatioOptimizerOptions = {
      ...base,
      testRoundCount: 4,
      combosPerRound: 12,
      unitMode: 'allGroupsSet',
      personalInput: PERSONAL,
      selectedPredictorIds: ids,
    };
    const single = await optimizeP720RatiosAsync(opts);
    const sliced = await optimizeP720RatiosSliced(opts, inProcessRunner(opts, 3));
    expect(single.status).toBe('completed');
    expect(shape(sliced)).toEqual(shape(single));
  }, 120_000);

  it('zoom-grid search (K=6), 4 slices', async () => {
    const ids: PredictorId[] = [
      'meanReversion',
      'gapHazard',
      'emaMomentum',
      'markovSynergy',
      'metaAdaptive',
      'personalCondenser',
    ];
    const opts: P720RatioOptimizerOptions = {
      ...base,
      testRoundCount: 2,
      combosPerRound: 3,
      unitMode: 'singleTicket',
      personalInput: PERSONAL,
      selectedPredictorIds: ids,
    };
    const single = await optimizeP720RatiosAsync(opts);
    const sliced = await optimizeP720RatiosSliced(opts, inProcessRunner(opts, 4));
    expect(single.status === 'completed' && single.mode).toBe('zoom_grid');
    expect(shape(sliced)).toEqual(shape(single));
  }, 240_000);

  it('a stopped search returns an aborted status or the candidates finished so far', async () => {
    const opts: P720RatioOptimizerOptions = {
      ...base,
      testRoundCount: 3,
      combosPerRound: 2,
      unitMode: 'allGroupsSet',
      selectedPredictorIds: ['meanReversion', 'gapHazard', 'emaMomentum'],
    };
    let calls = 0;
    const out = await optimizeP720RatiosSliced(opts, inProcessRunner(opts, 2), undefined, () => {
      calls += 1;
      return calls > 3;
    });
    expect(['aborted', 'completed']).toContain(out.status);
  }, 120_000);
});
