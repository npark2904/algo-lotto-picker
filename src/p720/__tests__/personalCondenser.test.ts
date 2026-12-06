import { describe, expect, it } from 'vitest';
import { evaluateComposite } from '../algorithms/registry';
import {
  buildPositionalMasks,
  generatePensionTickets,
} from '../algorithms/ticketGenerator';
import { analyzeConvergence } from '../analytics/convergence';
import {
  DIGIT_POSITIONS,
  type DigitPos,
  type PensionDraw,
  type PensionPersonalInput,
  type PredictorEnabledMap,
  type PredictorWeights,
  type SixDigits,
} from '../types/p720';
import { DEFAULT_PENSION_FILTER } from '../utils/pensionRules';
import { DEFAULT_PERSONAL_INPUT } from '../utils/personalInput';

function makeDraws(count = 150): PensionDraw[] {
  let seed = 998877;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const draws: PensionDraw[] = [];
  for (let i = 0; i < count; i += 1) {
    draws.push({
      round: i + 1,
      date: '2026-01-01',
      group: 1 + Math.floor(rand() * 5),
      digits: DIGIT_POSITIONS.map(() => Math.floor(rand() * 10)) as SixDigits,
      bonusDigits: DIGIT_POSITIONS.map(() => Math.floor(rand() * 10)) as SixDigits,
    });
  }
  return draws;
}

function makeSeededRng(seedInit: number): () => number {
  let s = seedInit >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WEIGHTS: PredictorWeights = {
  meanReversion: 35,
  gapHazard: 25,
  emaMomentum: 15,
  markovSynergy: 15,
  metaAdaptive: 0,
  personalCondenser: 10,
};

const ENABLED: PredictorEnabledMap = {
  meanReversion: true,
  gapHazard: true,
  emaMomentum: true,
  markovSynergy: true,
  metaAdaptive: false,
  personalCondenser: true,
};

describe('720PGC personalCondenser: randomized positional mask covering & unlucky reversal', () => {
  const draws = makeDraws(150);
  const conv = analyzeConvergence(draws, false, 2.5);

  it('covers all 6 digit positions across 3 combos of k=2 with randomized pairing', () => {
    const masksRun1 = buildPositionalMasks(3, 2, 2, 'uniform', null, makeSeededRng(111));
    const masksRun2 = buildPositionalMasks(3, 2, 2, 'uniform', null, makeSeededRng(222));

    expect(masksRun1).toHaveLength(3);
    const covered1 = new Set<DigitPos>();
    for (const m of masksRun1) {
      expect(m).toHaveLength(2);
      m.forEach((p) => covered1.add(p));
    }
    expect(covered1.size).toBe(6);

    const covered2 = new Set<DigitPos>();
    for (const m of masksRun2) {
      expect(m).toHaveLength(2);
      m.forEach((p) => covered2.add(p));
    }
    expect(covered2.size).toBe(6);

    // Different seeds should yield distinct randomized mask pairings
    expect(masksRun1).not.toEqual(masksRun2);
  });

  it('keeps user digits only at masked positions (1~2) and applies reversal penalty to unmasked positions', () => {
    const pickedDigits: SixDigits = [1, 2, 3, 4, 5, 6];
    const personalInput: PensionPersonalInput = {
      ...DEFAULT_PERSONAL_INPUT,
      enabled: true,
      gamesA: [{ id: 'a1', group: 3, digits: pickedDigits, fillType: 'manual' }],
      excludedByPos: [[], [], [], [], [], [9]], // exclude 9 at last position
      matchMode: 'positional',
      keepMinDigits: 1,
      keepMaxDigits: 2,
      reversePenaltyStrength: 0.85,
    };

    const evaluation = evaluateComposite(
      {
        allDraws: draws,
        filteredDraws: draws.slice(-52),
        includeBonus: false,
        convergence: conv,
        personalInput,
        personalLuck: null,
        params: {
          tolerancePct: 2.5,
          convergenceWindowOverride: null,
          emaHalfLife: 12,
          markovBlend: 0.7,
        },
      },
      WEIGHTS,
      ENABLED,
    );

    const tickets = generatePensionTickets(evaluation, personalInput, DEFAULT_PENSION_FILTER, {
      samplingMode: 'top',
      seed: 4242,
      drawsForSynergy: draws,
      purchasePlan: {
        slots: [{ id: 's1', mode: 'allGroupsSet', count: 3 }],
      },
      slotEvaluations: [
        {
          evaluation,
          strategyLabel: '균형 복합',
          usePersonalPicks: true,
          weights: WEIGHTS,
          enabledMap: ENABLED,
        },
      ],
    });

    expect(tickets).toHaveLength(3);

    const allMasked = new Set<DigitPos>();
    for (const t of tickets) {
      expect(t.maskedPositions.length).toBeGreaterThanOrEqual(1);
      expect(t.maskedPositions.length).toBeLessThanOrEqual(2);
      expect(t.digits[5]).not.toBe(9); // excluded digit respected

      for (const pos of DIGIT_POSITIONS) {
        if (t.maskedPositions.includes(pos)) {
          expect(t.digitSources[pos]).toBe('A');
          expect(t.digits[pos]).toBe(pickedDigits[pos]);
          allMasked.add(pos);
        } else {
          expect(t.digitSources[pos]).toBe('STAT');
        }
      }
    }

    // Across 3 tickets with 1~2 masked positions each, multiple positions are covered
    expect(allMasked.size).toBeGreaterThanOrEqual(3);

    // Verify strong reversal penalty suppresses the picked digit on unmasked positions when in 'top' mode
    const reversalInput: PensionPersonalInput = {
      ...personalInput,
      keepMinDigits: 1,
      keepMaxDigits: 1,
      reversePenaltyStrength: 1.0, // full suppression on unmasked positions
    };
    const revTickets = generatePensionTickets(evaluation, reversalInput, DEFAULT_PENSION_FILTER, {
      samplingMode: 'top',
      seed: 777,
      drawsForSynergy: draws,
      purchasePlan: { slots: [{ id: 's1', mode: 'allGroupsSet', count: 1 }] },
      slotEvaluations: [
        {
          evaluation,
          strategyLabel: '강한 역전',
          usePersonalPicks: true,
          weights: WEIGHTS,
          enabledMap: ENABLED,
        },
      ],
    });
    const rt = revTickets[0];
    expect(rt.maskedPositions).toHaveLength(1);
    for (const pos of DIGIT_POSITIONS) {
      if (!rt.maskedPositions.includes(pos)) {
        // With strength 1.0 (score -> 0.5), unmasked position should avoid the picked digit
        expect(rt.digits[pos]).not.toBe(pickedDigits[pos]);
      }
    }
  });

  it('supports anyPosition shuffle mode drawing kept digits from user multiset pool', () => {
    const personalInput: PensionPersonalInput = {
      ...DEFAULT_PERSONAL_INPUT,
      enabled: true,
      gamesA: [{ id: 'a1', group: null, digits: [7, 7, 8, 8, 9, 9], fillType: 'manual' }],
      matchMode: 'anyPosition',
      keepMinDigits: 2,
      keepMaxDigits: 2,
      reversePenaltyStrength: 0.7,
    };

    const evaluation = evaluateComposite(
      {
        allDraws: draws,
        filteredDraws: draws.slice(-52),
        includeBonus: false,
        convergence: conv,
        personalInput,
        personalLuck: null,
        params: {
          tolerancePct: 2.5,
          convergenceWindowOverride: null,
          emaHalfLife: 12,
          markovBlend: 0.7,
        },
      },
      WEIGHTS,
      ENABLED,
    );

    const tickets = generatePensionTickets(evaluation, personalInput, DEFAULT_PENSION_FILTER, {
      samplingMode: 'weighted',
      seed: 555,
      drawsForSynergy: draws,
      slotEvaluations: [
        {
          evaluation,
          strategyLabel: '자리무관 테스트',
          usePersonalPicks: true,
          weights: WEIGHTS,
          enabledMap: ENABLED,
        },
      ],
    });

    const t = tickets[0];
    expect(t.maskedPositions).toHaveLength(2);
    for (const pos of t.maskedPositions) {
      expect(t.digitSources[pos]).toBe('A');
      expect([7, 8, 9]).toContain(t.digits[pos]);
    }
  });
});
