import { describe, expect, it } from 'vitest';
import { evaluateComposite } from '../algorithms/registry';
import { generatePensionTickets } from '../algorithms/ticketGenerator';
import { analyzeConvergence } from '../analytics/convergence';
import {
  DIGIT_POSITIONS,
  type CompositeEvaluation,
  type PensionDraw,
  type PensionPersonalInput,
  type PredictorEnabledMap,
  type PredictorWeights,
  type PurchasePlan,
  type PurchaseSlotPlan,
  type SixDigits,
} from '../types/p720';
import { DEFAULT_PENSION_FILTER } from '../utils/pensionRules';
import { DEFAULT_PERSONAL_INPUT } from '../utils/personalInput';

function makeDraws(count: number): PensionDraw[] {
  let seed = 31337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  return Array.from({ length: count }, (_, i) => ({
    round: i + 1,
    date: '2026-01-01',
    group: 1 + Math.floor(rand() * 5),
    digits: DIGIT_POSITIONS.map(() => Math.floor(rand() * 10)) as SixDigits,
    bonusDigits: DIGIT_POSITIONS.map(() => Math.floor(rand() * 10)) as SixDigits,
  }));
}

const WEIGHTS: PredictorWeights = {
  meanReversion: 35,
  gapHazard: 25,
  emaMomentum: 15,
  markovSynergy: 15,
  metaAdaptive: 0,
  personalCondenser: 0,
};
const ENABLED: PredictorEnabledMap = {
  meanReversion: true,
  gapHazard: true,
  emaMomentum: true,
  markovSynergy: true,
  metaAdaptive: false,
  personalCondenser: false,
};
const PARAMS = { tolerancePct: 2.5, convergenceWindowOverride: null, emaHalfLife: 12, markovBlend: 0.7 };
const NO_PERSONAL: PensionPersonalInput = { ...DEFAULT_PERSONAL_INPUT, enabled: false };

type ScoreKind = 'real' | 'biased' | 'tied';

function makeEvaluation(kind: ScoreKind, personal: PensionPersonalInput = NO_PERSONAL): CompositeEvaluation {
  const draws = makeDraws(150);
  const base = evaluateComposite(
    {
      allDraws: draws,
      filteredDraws: draws.slice(-52),
      includeBonus: false,
      convergence: analyzeConvergence(draws, false, 2.5),
      personalInput: personal,
      personalLuck: null,
      params: PARAMS,
    },
    WEIGHTS,
    ENABLED,
  );
  if (kind === 'real') return base;
  // `results` empty -> the generator reads the pure-stat scores from compositeScores directly.
  const digits = DIGIT_POSITIONS.map(() => {
    const rec: Record<number, number> = {};
    for (let d = 0; d <= 9; d += 1) rec[d] = kind === 'tied' ? 50 : 98 - d * 9; // 0 strongly preferred
    return rec;
  });
  return { ...base, results: {}, compositeScores: { ...base.compositeScores, digits } } as CompositeEvaluation;
}

function planOf(total: number, mode: 'allGroupsSet' | 'singleTicket'): PurchasePlan {
  const slots: PurchaseSlotPlan[] = [];
  for (let left = total, i = 0; left > 0; left -= 10, i += 1) {
    slots.push({ id: `s${i}`, mode, count: Math.min(10, left) });
  }
  return { slots };
}

function generate(
  evaluation: CompositeEvaluation,
  plan: PurchasePlan,
  opts: { filterOn?: boolean; seed?: number; personal?: PensionPersonalInput; usePersonal?: boolean } = {},
) {
  const personal = opts.personal ?? NO_PERSONAL;
  return generatePensionTickets(
    evaluation,
    personal,
    opts.filterOn === false ? { ...DEFAULT_PENSION_FILTER, enabled: false } : DEFAULT_PENSION_FILTER,
    {
      samplingMode: 'top',
      seed: opts.seed ?? 7,
      drawsForSynergy: makeDraws(150),
      purchasePlan: plan,
      ...(opts.usePersonal !== undefined
        ? {
            strategy: {
              evaluation,
              strategyLabel: 't',
              usePersonalPicks: opts.usePersonal,
              weights: WEIGHTS,
              enabledMap: ENABLED,
            },
          }
        : {}),
    },
  );
}

const distinct = (tickets: { digits: SixDigits }[], k: number) =>
  new Set(tickets.map((t) => t.digits.slice(6 - k).join(''))).size;

describe('720PGC suffix coverage (Phase 9 I2)', () => {
  const sizes = [5, 10, 15, 20, 30, 50, 100];

  for (const kind of ['real', 'biased', 'tied'] as ScoreKind[]) {
    for (const filterOn of [true, false]) {
      it(`covers last 1/2 digits fully: scores=${kind}, filter=${filterOn ? 'on' : 'off'}`, () => {
        const evaluation = makeEvaluation(kind);
        for (const n of sizes) {
          const tickets = generate(evaluation, planOf(n, 'allGroupsSet'), { filterOn });
          expect(tickets).toHaveLength(n);
          expect(distinct(tickets, 1)).toBe(Math.min(n, 10));
          expect(distinct(tickets, 2)).toBe(n);
          expect(new Set(tickets.map((t) => t.digits.join(''))).size).toBe(n);
          if (filterOn) {
            // every ticket obeys the active filter (relaxation never needed for these sizes)
            for (const t of tickets) {
              expect(t.sum).toBeGreaterThanOrEqual(DEFAULT_PENSION_FILTER.minSum - 5);
              expect(t.sum).toBeLessThanOrEqual(DEFAULT_PENSION_FILTER.maxSum + 5);
            }
          }
        }
      });
    }
  }

  it('single-ticket mode gets the same coverage', () => {
    const evaluation = makeEvaluation('biased');
    for (const n of [10, 30, 60]) {
      const tickets = generate(evaluation, planOf(n, 'singleTicket'));
      expect(distinct(tickets, 1)).toBe(Math.min(n, 10));
      expect(distinct(tickets, 2)).toBe(n);
    }
  });

  it('respects excluded last digits (0,1,2 excluded -> at most 7 distinct last digits)', () => {
    const evaluation = makeEvaluation('biased');
    for (const n of [5, 10, 20]) {
      const plan = planOf(n, 'allGroupsSet');
      plan.slots.forEach((s) => {
        s.excludedByPos = [[], [], [], [], [], [0, 1, 2]];
      });
      const tickets = generate(evaluation, plan);
      expect(tickets.every((t) => t.digits[5] > 2)).toBe(true);
      expect(distinct(tickets, 1)).toBe(Math.min(n, 7));
      expect(distinct(tickets, 2)).toBe(n);
    }
  });

  it('reaches the maximum when items have different constraints (generation order does not matter)', () => {
    const evaluation = makeEvaluation('real');
    // item A free (5), item B only last digits 0-4 (5): the maximum is 10 distinct last digits
    const planA: PurchasePlan = {
      slots: [
        { id: 'a', mode: 'allGroupsSet', count: 5 },
        { id: 'b', mode: 'allGroupsSet', count: 5, excludedByPos: [[], [], [], [], [], [5, 6, 7, 8, 9]] },
      ],
    };
    const ta = generate(evaluation, planA);
    expect(distinct(ta, 1)).toBe(10);
    expect(ta.slice(5).every((t) => t.digits[5] <= 4)).toBe(true);
    // item A free (9), item B fixed last digit 7 (1): 10 distinct last digits, B keeps its 7
    const planB: PurchasePlan = {
      slots: [
        { id: 'a', mode: 'allGroupsSet', count: 9 },
        { id: 'b', mode: 'allGroupsSet', count: 1, fixedDigits: [null, null, null, null, null, 7] },
      ],
    };
    const tb = generate(evaluation, planB);
    expect(tb[9].digits[5]).toBe(7);
    expect(distinct(tb, 1)).toBe(10);
    // output order and numbering follow the plan, not the generation order
    expect(tb.map((t) => t.index)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(tb.map((t) => t.slotIndex)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 2]);
  });

  it('keeps fixed digits and still covers the suffix', () => {
    const evaluation = makeEvaluation('real');
    const plan = planOf(20, 'allGroupsSet');
    plan.slots.forEach((s) => {
      s.fixedDigits = [3, null, null, null, null, null];
    });
    const tickets = generate(evaluation, plan);
    expect(tickets.every((t) => t.digits[0] === 3)).toBe(true);
    expect(distinct(tickets, 1)).toBe(10);
    expect(distinct(tickets, 2)).toBe(20);
  });

  it('is deterministic for the same seed', () => {
    const evaluation = makeEvaluation('real');
    const plan = planOf(30, 'allGroupsSet');
    const a = generate(evaluation, plan, { seed: 5 }).map((t) => `${t.group}-${t.digits.join('')}`);
    const b = generate(evaluation, plan, { seed: 5 }).map((t) => `${t.group}-${t.digits.join('')}`);
    expect(a).toEqual(b);
  });

  it('with "allow same numbers with other sets" every item is covered on its own', () => {
    const evaluation = makeEvaluation('real');
    const plan: PurchasePlan = {
      slots: [
        { id: 'a', mode: 'allGroupsSet', count: 10, allowSameNumbersWithOtherSets: true },
        { id: 'b', mode: 'allGroupsSet', count: 10, allowSameNumbersWithOtherSets: true },
      ],
    };
    const tickets = generate(evaluation, plan);
    expect(distinct(tickets.slice(0, 10), 1)).toBe(10);
    expect(distinct(tickets.slice(10), 1)).toBe(10);
    expect(distinct(tickets.slice(0, 10), 2)).toBe(10);
    expect(distinct(tickets.slice(10), 2)).toBe(10);
  });

  it('user digits kept at the last position come from the user set; the rest is spread', () => {
    const personal: PensionPersonalInput = {
      ...DEFAULT_PERSONAL_INPUT,
      enabled: true,
      gamesA: [
        { id: 'a1', group: 1, digits: [1, 2, 3, 4, 5, 1], fillType: 'manual' },
        { id: 'a2', group: 2, digits: [6, 7, 8, 9, 0, 4], fillType: 'manual' },
        { id: 'a3', group: 3, digits: [2, 3, 4, 5, 6, 8], fillType: 'manual' },
      ],
      matchMode: 'positional',
      keepMinDigits: 3,
      keepMaxDigits: 4,
    };
    const evaluation = makeEvaluation('real', personal);
    const tickets = generate(evaluation, planOf(9, 'allGroupsSet'), { personal, usePersonal: true });
    const kept = tickets.filter((t) => t.digitSources[5] === 'A' || t.digitSources[5] === 'B');
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.every((t) => [1, 4, 8].includes(t.digits[5]))).toBe(true);
    // all numbers stay distinct and the other (statistical) last digits are spread over the whole range
    expect(new Set(tickets.map((t) => t.digits.join(''))).size).toBe(9);
    expect(distinct(tickets, 1)).toBeGreaterThanOrEqual(7);
  });
});
