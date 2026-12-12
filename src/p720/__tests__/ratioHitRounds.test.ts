import { describe, expect, it } from 'vitest';
import { runWalkForwardBacktest } from '../analytics/backtest';
import {
  applyP720SimplicityBand,
  optimizeP720RatiosAsync,
  p720SimplicityBandWidth,
  summarizeEnd2Hits,
  type P720RatioRawMetrics,
} from '../analytics/ratioOptimizer';
import {
  DIGIT_POSITIONS,
  type PensionDraw,
  type PensionPersonalInput,
  type PredictorEnabledMap,
  type PredictorId,
  type PredictorWeights,
  type SixDigits,
} from '../types/p720';
import { DEFAULT_PENSION_FILTER } from '../utils/pensionRules';
import { DEFAULT_PERSONAL_INPUT } from '../utils/personalInput';

function makeDraws(count: number): PensionDraw[] {
  let s = 72099999;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  return Array.from({ length: count }, (_, i) => ({
    round: i + 1,
    date: '2025-02-01',
    group: 1 + Math.floor(rand() * 5),
    digits: DIGIT_POSITIONS.map(() => Math.floor(rand() * 10)) as SixDigits,
    bonusDigits: DIGIT_POSITIONS.map(() => Math.floor(rand() * 10)) as SixDigits,
  }));
}

const PARAMS = { tolerancePct: 2.5, convergenceWindowOverride: null, emaHalfLife: 12, markovBlend: 0.7 };

function weightsOf(ids: PredictorId[], vec: number[]) {
  const weights = {} as PredictorWeights;
  const enabledMap = {} as PredictorEnabledMap;
  for (const id of [
    'meanReversion',
    'gapHazard',
    'emaMomentum',
    'markovSynergy',
    'metaAdaptive',
    'personalCondenser',
  ] as PredictorId[]) {
    weights[id] = 0;
    enabledMap[id] = false;
  }
  ids.forEach((id, i) => {
    weights[id] = vec[i] ?? 0;
    enabledMap[id] = (vec[i] ?? 0) > 0;
  });
  return { weights, enabledMap };
}

describe('P720 ratio search: hit-round metrics (Phase 9 I3)', () => {
  const draws = makeDraws(90);
  const personal: PensionPersonalInput = {
    ...DEFAULT_PERSONAL_INPUT,
    enabled: true,
    matchMode: 'positional',
    gamesA: [{ id: 'a', group: 1, digits: [3, 1, 4, 1, 5, 9], fillType: 'manual' }],
  };

  for (const withPersonal of [false, true]) {
    it(`search metrics equal the real backtest (12 tickets, personal picks ${withPersonal ? 'on' : 'off'})`, async () => {
      const ids: PredictorId[] = withPersonal
        ? ['meanReversion', 'gapHazard', 'personalCondenser']
        : ['meanReversion', 'gapHazard', 'emaMomentum'];
      const collected: P720RatioRawMetrics[] = [];
      const out = await optimizeP720RatiosAsync({
        allDraws: draws,
        testRoundCount: 6,
        combosPerRound: 12,
        unitMode: 'allGroupsSet',
        includeBonus: false,
        periodPreset: '1y',
        params: PARAMS,
        filter: DEFAULT_PENSION_FILTER,
        personalInput: withPersonal ? personal : undefined,
        selectedPredictorIds: ids,
        skipTimeGuard: true,
        preferSimpleRatios: true,
        collectEvaluated: collected,
      });
      expect(out.status).toBe('completed');
      expect(collected.length).toBeGreaterThan(10);
      // every 7th vector: the search-path numbers equal a real walk-forward backtest
      for (let i = 0; i < collected.length; i += 7) {
        const m = collected[i];
        const { weights, enabledMap } = weightsOf(
          ids,
          m.vec,
        );
        const bt = runWalkForwardBacktest({
          allDraws: draws,
          testRoundCount: 6,
          combosPerRound: 12,
          unitMode: 'allGroupsSet',
          includeBonus: false,
          periodPreset: '1y',
          weights,
          enabledMap,
          params: PARAMS,
          filter: DEFAULT_PENSION_FILTER,
          personalInput: withPersonal ? personal : undefined,
        });
        const hits = summarizeEnd2Hits(bt.details);
        expect(m.rank7).toBe(bt.rankCounts.rank7);
        expect(m.rank6).toBe(bt.rankCounts.rank6);
        expect(m.totalPrize).toBe(bt.totalPrize);
        expect(m.hitRounds).toBe(hits.hitRounds);
        expect(m.sumPq as number).toBeCloseTo(hits.sumPq, 9);
      }
      if (out.status === 'completed') {
        expect(out.singleBaselines?.length).toBe(ids.length);
        for (const b of out.singleBaselines ?? []) expect(b.testedRounds).toBe(6);
      }
    });
  }

  it('the simplicity band prefers fewer algorithms within the band and keeps others behind', () => {
    // 50 rounds, 10 tickets each: p = 0.1 → Σp(1−p) = 4.5 → band = round(sqrt(9)) = 3
    expect(p720SimplicityBandWidth(4.5)).toBe(3);
    expect(p720SimplicityBandWidth(0)).toBe(1);
    const ranked = [
      { vec: [50, 50, 0], hitRounds: 12, sumPq: 4.5 },
      { vec: [100, 0, 0], hitRounds: 10, sumPq: 4.5 },
      { vec: [40, 30, 30], hitRounds: 11, sumPq: 4.5 },
      { vec: [0, 100, 0], hitRounds: 8, sumPq: 4.5 },
    ];
    const out = applyP720SimplicityBand(ranked);
    // band: hits ≥ 12 − 3 = 9 → first three, simplest first; hits 8 stays behind
    expect(out.map((c) => c.vec.join(','))).toEqual(['100,0,0', '50,50,0', '40,30,30', '0,100,0']);
  });
});
