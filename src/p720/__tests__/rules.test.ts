import { describe, expect, it } from 'vitest';
import type { PensionDraw, SixDigits } from '../types/p720';
import {
  computePensionMetrics,
  countPositionMatches,
  countSuffixMatches,
  DEFAULT_PENSION_FILTER,
  evaluateGeneratedTicket,
  evaluateSinglePensionTicket,
  passesPensionFilter,
  PENSION_PRIZES,
} from '../utils/pensionRules';
import { normalizePersonalInput } from '../utils/personalInput';
import { normalizePurchasePlan, summarizePurchasePlan } from '../utils/purchasePlan';

const SAMPLE_DRAW: PensionDraw = {
  round: 344,
  date: '2026-12-03',
  group: 2,
  digits: [9, 8, 0, 3, 1, 7],
  bonusDigits: [0, 2, 3, 9, 8, 6],
};

describe('720PGC rules, prize evaluation, and filters', () => {
  it('evaluates 1st through 7th ranks and bonus accurately including dual hits', () => {
    expect(evaluateSinglePensionTicket(2, [9, 8, 0, 3, 1, 7], SAMPLE_DRAW)).toMatchObject({
      mainRank: 1,
      mainLabel: '1등',
      mainPrize: PENSION_PRIZES[1],
      bonusMatched: false,
      suffixMatchLen: 6,
    });

    expect(evaluateSinglePensionTicket(4, [9, 8, 0, 3, 1, 7], SAMPLE_DRAW)).toMatchObject({
      mainRank: 2,
      mainLabel: '2등',
      mainPrize: PENSION_PRIZES[2],
      suffixMatchLen: 6,
    });

    expect(evaluateSinglePensionTicket(1, [1, 8, 0, 3, 1, 7], SAMPLE_DRAW).mainRank).toBe(3);
    expect(evaluateSinglePensionTicket(1, [1, 2, 0, 3, 1, 7], SAMPLE_DRAW).mainRank).toBe(4);
    expect(evaluateSinglePensionTicket(1, [1, 2, 4, 3, 1, 7], SAMPLE_DRAW).mainRank).toBe(5);
    expect(evaluateSinglePensionTicket(1, [1, 2, 4, 5, 1, 7], SAMPLE_DRAW).mainRank).toBe(6);
    expect(evaluateSinglePensionTicket(1, [1, 2, 4, 5, 6, 7], SAMPLE_DRAW).mainRank).toBe(7);
    expect(evaluateSinglePensionTicket(2, [9, 8, 0, 3, 1, 8], SAMPLE_DRAW)).toMatchObject({
      mainRank: 0,
      suffixMatchLen: 0,
      posMatchedCount: 5,
    });

    // Bonus match on same ticket as 0-main or even with main prize
    const bonusEval = evaluateSinglePensionTicket(5, [0, 2, 3, 9, 8, 6], SAMPLE_DRAW);
    expect(bonusEval.bonusMatched).toBe(true);
    expect(bonusEval.totalPrize).toBe(PENSION_PRIZES.bonus);

    const dualDraw: PensionDraw = {
      round: 999,
      date: '2026-12-10',
      group: 1,
      digits: [1, 2, 3, 4, 5, 7],
      bonusDigits: [9, 2, 3, 4, 5, 6],
    };
    expect(countSuffixMatches([9, 2, 3, 4, 5, 6], dualDraw.bonusDigits)).toBe(6);
    expect(countPositionMatches([9, 8, 0, 3, 1, 8], SAMPLE_DRAW.digits)).toBe(5);
  });

  it('scores allGroupsSet 5-sheet set as 1x 1st + 4x 2nd when 6 digits match', () => {
    const res = evaluateGeneratedTicket(
      {
        mode: 'allGroupsSet',
        group: null,
        groups: [1, 2, 3, 4, 5],
        digits: [9, 8, 0, 3, 1, 7],
      },
      SAMPLE_DRAW,
    );

    expect(res.bestMainRank).toBe(1);
    expect(res.rankCounts[1]).toBe(1);
    expect(res.rankCounts[2]).toBe(4);
    expect(res.totalCost).toBe(5000);
    expect(res.totalPrize).toBe(PENSION_PRIZES[1] + 4 * PENSION_PRIZES[2]);

    // 7th place (last digit 7) on 5-sheet set => 5 x 1,000 = 5,000원
    const rank7Set = evaluateGeneratedTicket(
      {
        mode: 'allGroupsSet',
        group: null,
        groups: [1, 2, 3, 4, 5],
        digits: [0, 0, 0, 0, 0, 7],
      },
      SAMPLE_DRAW,
    );
    expect(rank7Set.rankCounts[7]).toBe(5);
    expect(rank7Set.totalPrize).toBe(5000);
    expect(rank7Set.netProfit).toBe(0);
  });

  it('validates pension combination filters and metrics', () => {
    const valid: SixDigits = [9, 8, 0, 3, 1, 7];
    const m = computePensionMetrics(valid);
    expect(m).toEqual({
      sum: 28,
      oddCount: 4,
      highCount: 3,
      maxRepeatDigit: 1,
      maxConsecutiveSame: 1,
      maxConsecutiveRun: 2,
    });
    expect(passesPensionFilter(valid, DEFAULT_PENSION_FILTER)).toBe(true);

    // Fails maxRepeatDigit (4 same digits) & maxConsecutiveSame (4 in a row)
    expect(passesPensionFilter([5, 5, 5, 5, 1, 2], DEFAULT_PENSION_FILTER)).toBe(false);
    // Fails maxConsecutiveRun (4 ascending run)
    expect(passesPensionFilter([1, 2, 3, 4, 8, 9], DEFAULT_PENSION_FILTER)).toBe(false);
    // Fails sum bounds
    expect(passesPensionFilter([0, 0, 1, 1, 2, 2], DEFAULT_PENSION_FILTER)).toBe(false);
  });

  it('normalizes personalInput and purchasePlan safely', () => {
    const pi = normalizePersonalInput({
      keepMinDigits: 2,
      keepMaxDigits: 1, // clamped >= keepMinDigits
      reversePenaltyStrength: 2.5,
      gamesA: [{ id: 'a1', group: 7, digits: [1, 2, 3, 4, 5, 6], fillType: 'manual' }],
    });
    expect(pi.keepMinDigits).toBe(2);
    expect(pi.keepMaxDigits).toBe(2);
    expect(pi.reversePenaltyStrength).toBe(1);
    expect(pi.gamesA[0].group).toBeNull();

    const plan = normalizePurchasePlan({
      slots: [
        { id: 's1', mode: 'allGroupsSet', count: 2 },
        { id: 's2', mode: 'singleTicket', count: 3 },
      ],
    });
    expect(summarizePurchasePlan(plan)).toEqual({
      slotCount: 2,
      totalSets: 2,
      totalSingles: 3,
      totalDistinctCombos: 5,
      totalSheets: 13,
      totalBudget: 13000,
    });
  });
});
