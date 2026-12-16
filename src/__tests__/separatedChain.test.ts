import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  completeEnabledMap,
  completePredictorWeights,
  evaluateComposite,
  PREDICTOR_LIST,
  PREDICTOR_MAP,
  PREDICTOR_PRESETS,
} from '../algorithms/registry';
import { colorBase, separatedChainPredictor } from '../algorithms/separatedChain';
import { runWalkForwardBacktest } from '../analytics/backtest';
import { analyzeConvergence } from '../analytics/convergence';
import { filterDrawsByPeriod } from '../analytics/frequency';
import type {
  LottoDraw,
  PeriodPreset,
  PersonalCondenserInput,
  PredictorContext,
} from '../types/lotto';
import { DEFAULT_COMBINATION_FILTER } from '../utils/combinatorics';
import { DEFAULT_PARAMS } from '../utils/defaults';
import { normalizePurchasePlan } from '../utils/purchasePlan';
import { computeStrategyRatios } from '../utils/strategyRatio';

const payload = JSON.parse(
  fs.readFileSync(new URL('../../data/lotto_draws.json', import.meta.url), 'utf8'),
) as { draws: LottoDraw[] };
const allReal = [...payload.draws].sort((a, b) => a.round - b.round);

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

function ctxFor(
  draws: LottoDraw[],
  preset: Exclude<PeriodPreset, 'custom'> = '1y',
  includeBonus = false,
): PredictorContext {
  return {
    allDraws: draws,
    filteredDraws: filterDrawsByPeriod(draws, { preset }),
    includeBonus,
    convergence: analyzeConvergence(draws, includeBonus, DEFAULT_PARAMS.tolerancePct, null),
    personalInput: EMPTY_PERSONAL,
    personalLuck: null,
    params: DEFAULT_PARAMS,
  };
}

function makeDraw(round: number, numbers: number[], bonus = 45): LottoDraw {
  return {
    round,
    date: `2025-01-${String((round % 28) + 1).padStart(2, '0')}`,
    numbers: [...numbers].sort((a, b) => a - b),
    bonus,
    firstPrizeAmount: 2_000_000_000,
    firstPrizeWinners: 10,
  };
}

describe('separatedChain (Phase 13 교정분리 연쇄 분석)', () => {
  it('declares metadata, periodUsage(minRounds 30), and avoids forbidden wording', () => {
    expect(separatedChainPredictor.id).toBe('separatedChain');
    expect(separatedChainPredictor.name).toBe('교정분리 연쇄 분석');
    expect(separatedChainPredictor.shortName).toBe('교정분리 연쇄');
    expect(separatedChainPredictor.defaultWeight).toBe(0);
    expect(separatedChainPredictor.periodUsage).toEqual({ kind: 'window', minRounds: 30 });

    const forbidden = ['정확도 향상', '당첨 보장', '회수율 상승'];
    const res = separatedChainPredictor.evaluate(ctxFor(allReal));
    const texts = [
      separatedChainPredictor.name,
      separatedChainPredictor.shortName,
      separatedChainPredictor.description,
      ...Object.values(res.reasons),
    ];
    for (const txt of texts) {
      for (const word of forbidden) {
        expect(txt).not.toContain(word);
      }
    }
  });

  it('computes Lotto colorBase(x) across all 5 color bands (0, 10, 20, 30, 40)', () => {
    expect(colorBase(1)).toBe(0);
    expect(colorBase(10)).toBe(0);
    expect(colorBase(11)).toBe(10);
    expect(colorBase(20)).toBe(10);
    expect(colorBase(21)).toBe(20);
    expect(colorBase(30)).toBe(20);
    expect(colorBase(31)).toBe(30);
    expect(colorBase(40)).toBe(30);
    expect(colorBase(41)).toBe(40);
    expect(colorBase(45)).toBe(40);
  });

  it('returns scores in 5..98 for every number and is strictly deterministic', () => {
    const ctx = ctxFor(allReal);
    const a = separatedChainPredictor.evaluate(ctx);
    const b = separatedChainPredictor.evaluate(ctx);

    for (let num = 1; num <= 45; num += 1) {
      expect(a.scores[num]).toBeGreaterThanOrEqual(5);
      expect(a.scores[num]).toBeLessThanOrEqual(98);
      expect(typeof a.reasons[num]).toBe('string');
      expect(a.reasons[num].length).toBeGreaterThan(5);
    }
    expect(b.scores).toEqual(a.scores);
    expect(b.reasons).toEqual(a.reasons);
  });

  it('returns neutral score 50 for histories shorter than 30 rounds', () => {
    for (const len of [0, 1, 5, 29]) {
      const res = separatedChainPredictor.evaluate(ctxFor(allReal.slice(0, len)));
      for (let num = 1; num <= 45; num += 1) {
        expect(res.scores[num]).toBe(50);
        expect(res.reasons[num]).toContain('최소 30회');
      }
    }
  });

  it('changes scores when the reference period changes (3m vs 1y vs 3y)', () => {
    const s3m = separatedChainPredictor.evaluate(ctxFor(allReal, '3m')).scores;
    const s1y = separatedChainPredictor.evaluate(ctxFor(allReal, '1y')).scores;
    const s3y = separatedChainPredictor.evaluate(ctxFor(allReal, '3y')).scores;
    expect(s3m).not.toEqual(s1y);
    expect(s1y).not.toEqual(s3y);
  });

  it('respects strict causality (mutating future rounds never alters past evaluation)', () => {
    const cutoff = 300;
    const baseSlice = allReal.slice(0, cutoff);
    const baseRes = separatedChainPredictor.evaluate(ctxFor(baseSlice, '1y'));

    const mutatedAll = allReal.map((d, idx) =>
      idx >= cutoff
        ? { ...d, numbers: [1, 2, 3, 4, 5, 6], bonus: 7 }
        : d,
    );
    const futureMutatedSlice = mutatedAll.slice(0, cutoff);
    const nextRes = separatedChainPredictor.evaluate(ctxFor(futureMutatedSlice, '1y'));
    expect(nextRes.scores).toEqual(baseRes.scores);
    expect(nextRes.reasons).toEqual(baseRes.reasons);

    // Walk-forward backtest using only-separatedChain is also invariant to future-round mutations
    const onlyPreset = PREDICTOR_PRESETS.find((p) => p.id === 'only-separatedChain')!;
    const subDraws = allReal.slice(0, 120);
    const btA = runWalkForwardBacktest({
      allDraws: subDraws,
      testRoundCount: 5,
      gamesPerRound: 3,
      includeBonus: false,
      periodPreset: '1y',
      weights: onlyPreset.weights,
      enabledMap: onlyPreset.enabled,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
    });
    const subDrawsFutureChanged = [
      ...subDraws.slice(0, 118),
      { ...subDraws[118], numbers: [1, 2, 3, 4, 5, 6], bonus: 7 },
      { ...subDraws[119], numbers: [40, 41, 42, 43, 44, 45], bonus: 39 },
    ];
    const btB = runWalkForwardBacktest({
      allDraws: subDrawsFutureChanged,
      testRoundCount: 5,
      gamesPerRound: 3,
      includeBonus: false,
      periodPreset: '1y',
      weights: onlyPreset.weights,
      enabledMap: onlyPreset.enabled,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
    });
    expect(btB.details.filter((d) => d.round <= 118)).toEqual(
      btA.details.filter((d) => d.round <= 118),
    );
    // Round 119's prediction (generatedLines / top15Numbers) also only used rounds <= 118
    const r119A = btA.details.find((d) => d.round === 119)!;
    const r119B = btB.details.find((d) => d.round === 119)!;
    expect(r119B.top15Numbers).toEqual(r119A.top15Numbers);
    expect(r119B.generatedLines).toEqual(r119A.generatedLines);
  });

  it('reacts to separated arithmetic chain (교정분리 합/차 & 0·10 교차합) beyond ordinary difference', () => {
    // Base 29 rounds: small numbers [1..6], avoiding k=25 in transitions
    const draws: LottoDraw[] = [];
    for (let r = 1; r <= 29; r += 1) {
      draws.push(makeDraw(r, [1, 2, 3, 4, 5, 6], 7));
    }
    // Recent 4 transitions (rounds 30..34): repeatedly create k=25 via 20-band separated ops
    // 21 <-> {24, 26}: 21+24-20=25 (교정분리 합) & |21-26|+20=25 (교정분리 차).
    // Notice for num 21 in the latest draw (round 34): NO number in 1..45 has |21 - c| = 25.
    draws.push(makeDraw(30, [2, 3, 4, 5, 21, 41], 7));
    draws.push(makeDraw(31, [11, 12, 13, 14, 24, 26], 19));
    draws.push(makeDraw(32, [31, 32, 33, 34, 21, 42], 35));
    draws.push(makeDraw(33, [15, 16, 17, 18, 24, 26], 19));
    draws.push(makeDraw(34, [2, 3, 4, 5, 21, 41], 7));

    const res = separatedChainPredictor.evaluate(ctxFor(draws, 'all'));
    // Both 24 (교정분리 합) and 26 (교정분리 차) must be lifted well above neutral 50
    expect(res.scores[24]).toBeGreaterThan(60);
    expect(res.scores[26]).toBeGreaterThan(60);
    expect(res.reasons[24]).toContain('교정분리 합');
    expect(res.reasons[26]).toContain('교정분리 차');
    expect(res.reasons[24]).toContain('k=25');
    expect(res.reasons[26]).toContain('k=25');

    // Also test 0-band + 10-band cross addition (a + b):
    // Base rounds use [1..6] so k=24 never appears in baseline.
    // {5,6,7,8} <-> {16,17,18,19} creates k=24 in 4 pairs per transition, while |19-5|=14 only in 1 pair.
    const crossDraws: LottoDraw[] = [];
    for (let r = 1; r <= 29; r += 1) {
      crossDraws.push(makeDraw(r, [1, 2, 3, 4, 5, 6], 7));
    }
    crossDraws.push(makeDraw(30, [5, 6, 7, 8, 25, 35], 2));
    crossDraws.push(makeDraw(31, [16, 17, 18, 19, 26, 36], 3));
    crossDraws.push(makeDraw(32, [5, 6, 7, 8, 25, 35], 2));
    crossDraws.push(makeDraw(33, [16, 17, 18, 19, 26, 36], 3));
    crossDraws.push(makeDraw(34, [5, 40, 41, 42, 44, 45], 2));

    const crossRes = separatedChainPredictor.evaluate(ctxFor(crossDraws, 'all'));
    expect(crossRes.scores[19]).toBeGreaterThan(60);
    expect(crossRes.reasons[19]).toContain('0·10 교차합');
    expect(crossRes.reasons[19]).toContain('k=24');
  });

  it('detects stepping-stone (징검다리) pattern from round m-2 interrupted at round m-1', () => {
    // Base 30 rounds: tight numbers [11..16] so k=37 never appears internally
    const draws: LottoDraw[] = [];
    for (let r = 1; r <= 30; r += 1) {
      draws.push(makeDraw(r, [11, 12, 13, 14, 15, 16], 17));
    }
    // Round 31 (m-2): strong internal gap k=37 (|2 - 39| = 37 and |3 - 40| = 37)
    draws.push(makeDraw(31, [2, 3, 21, 22, 39, 40], 17));
    // Round 32 (m-1): does not continue k=37 at all (neither transition nor internal)
    draws.push(makeDraw(32, [11, 12, 13, 14, 15, 16], 17));

    const res = separatedChainPredictor.evaluate(ctxFor(draws, 'all'));
    for (const num of [2, 3, 39, 40]) {
      expect(res.reasons[num]).toContain('징검다리 k=37 보정');
      expect(res.scores[num]).toBeGreaterThan(60);
      expect(res.scores[num]).toBeGreaterThan(res.scores[25]);
    }
  });

  it('applies 9=0 (±9) resonance and exhaustion decay on previous transition destinations', () => {
    const res = separatedChainPredictor.evaluate(ctxFor(allReal, '1y'));
    const allReasons = Object.values(res.reasons);
    expect(allReasons.some((r) => r.includes('9=0 동치(±9) 공명'))).toBe(true);
    expect(allReasons.some((r) => r.includes('직전 전이 종착지 소진 감쇠'))).toBe(true);
  });

  it('completes one evaluation on the full real history under 50ms', () => {
    const ctx = ctxFor(allReal, 'all');
    separatedChainPredictor.evaluate(ctx); // warm-up
    const times: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const t0 = performance.now();
      separatedChainPredictor.evaluate(ctx);
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    expect(times[2]).toBeLessThan(50);
  });

  it('maintains registry, saved-state backward compatibility, and server/PHP default keys', () => {
    const ids = PREDICTOR_LIST.map((p) => p.id);
    expect(ids).toContain('separatedChain');
    expect(PREDICTOR_MAP.separatedChain).toBe(separatedChainPredictor);

    const onlyPreset = PREDICTOR_PRESETS.find((p) => p.id === 'only-separatedChain');
    expect(onlyPreset).toBeDefined();
    expect(onlyPreset?.category).toBe('single');
    expect(onlyPreset?.weights.separatedChain).toBe(100);
    expect(onlyPreset?.enabled.separatedChain).toBe(true);

    for (const preset of PREDICTOR_PRESETS) {
      if (preset.id !== 'only-separatedChain') {
        expect(preset.weights.separatedChain).toBe(0);
        expect(preset.enabled.separatedChain).toBe(false);
      }
    }

    const legacyWeights = {
      meanReversion: 35,
      gapHazard: 25,
      emaMomentum: 15,
      markovSynergy: 15,
      hurstSpectral: 0,
      windowRule: 0,
      analogSegment: 0,
      personalCondenser: 10,
    };
    const legacyEnabled = {
      meanReversion: true,
      gapHazard: true,
      emaMomentum: true,
      markovSynergy: true,
      hurstSpectral: false,
      windowRule: false,
      analogSegment: false,
      personalCondenser: true,
    };
    expect(completePredictorWeights(legacyWeights).separatedChain).toBe(0);
    expect(completeEnabledMap(legacyEnabled).separatedChain).toBe(false);
    expect(completePredictorWeights(null).separatedChain).toBe(0);

    const ctx = ctxFor(allReal.slice(-200));
    const a = evaluateComposite(
      ctx,
      legacyWeights as unknown as Parameters<typeof evaluateComposite>[1],
      legacyEnabled as unknown as Parameters<typeof evaluateComposite>[2],
      { skipDisabled: true },
    );
    const b = evaluateComposite(
      ctx,
      completePredictorWeights(legacyWeights),
      completeEnabledMap(legacyEnabled),
      { skipDisabled: true },
    );
    expect(a.compositeScores).toEqual(b.compositeScores);

    const ratio = computeStrategyRatios(
      completePredictorWeights(legacyWeights),
      completeEnabledMap(legacyEnabled),
    );
    expect(ratio.items.find((i) => i.id === 'separatedChain')?.effectivePct).toBe(0);

    // purchasePlan sanitizeWeights / sanitizeEnabled keeps separatedChain
    const plan = normalizePurchasePlan({
      slips: [
        {
          id: 's1',
          rows: ['A', 'B'],
          presetId: 'slip-custom',
          customWeights: { ...legacyWeights, separatedChain: 40 },
          customEnabled: { ...legacyEnabled, separatedChain: true },
        },
      ],
    } as never);
    expect(plan.slips[0].customWeights?.separatedChain).toBe(40);
    expect(plan.slips[0].customEnabled?.separatedChain).toBe(true);

    // Node & PHP default user state keys match
    const mjs = fs.readFileSync(new URL('../../server/lottoService.mjs', import.meta.url), 'utf8');
    const php = fs.readFileSync(
      new URL('../../php/lotto/api/lib/LottoService.php', import.meta.url),
      'utf8',
    );
    expect(mjs).toMatch(/analogSegment: 0,\s*separatedChain: 0,/);
    expect(php).toMatch(/'analogSegment' => 0,\s*'separatedChain' => 0,/);

    // BacktestTab excludes separatedChain from RATIO_SEARCH_DEFAULT_IDS
    const backtestTab = fs.readFileSync(
      new URL('../components/BacktestTab.tsx', import.meta.url),
      'utf8',
    );
    expect(backtestTab).toMatch(/RATIO_SEARCH_DEFAULT_IDS[\s\S]*separatedChain/);
  });

  it('respects includeBonus and decayHalfLife options cleanly', () => {
    const noBonus = separatedChainPredictor.evaluate(ctxFor(allReal, '1y', false));
    const withBonus = separatedChainPredictor.evaluate(ctxFor(allReal, '1y', true));
    expect(withBonus.scores).not.toEqual(noBonus.scores);

    const baseCtx = ctxFor(allReal, '1y', false);
    const decayOff = separatedChainPredictor.evaluate({
      ...baseCtx,
      params: { ...DEFAULT_PARAMS, decayHalfLife: 0 },
    });
    const decayOn = separatedChainPredictor.evaluate({
      ...baseCtx,
      params: { ...DEFAULT_PARAMS, decayHalfLife: 15 },
    });
    expect(decayOff.scores).toEqual(noBonus.scores);
    expect(decayOn.scores).not.toEqual(noBonus.scores);
  });
});
