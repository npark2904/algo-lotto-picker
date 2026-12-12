import { describe, expect, it } from 'vitest';
import { evaluateComposite } from '../algorithms/registry';
import { generatePensionTickets } from '../algorithms/ticketGenerator';
import { analyzeConvergence } from '../analytics/convergence';
import {
  DIGIT_POSITIONS,
  type PensionDraw,
  type PredictorEnabledMap,
  type PredictorWeights,
  type PurchasePlan,
  type SixDigits,
} from '../types/p720';
import { DEFAULT_PENSION_FILTER } from '../utils/pensionRules';
import { DEFAULT_PERSONAL_INPUT } from '../utils/personalInput';
import { normalizePurchasePlan } from '../utils/purchasePlan';

function makeDraws(count: number): PensionDraw[] {
  let seed = 424242;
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

// A plan saved before the per-item strategy was removed: every item carries strategy fields.
const LEGACY_PLAN = {
  slots: [
    {
      id: 'a',
      mode: 'allGroupsSet',
      count: 2,
      presetId: 'slot-custom',
      customWeights: { meanReversion: 100 },
      customEnabled: { meanReversion: true },
      customParams: { tolerancePct: 9 },
      customFilterConfig: { enabled: false },
      fixedDigits: [null, null, null, null, null, 7],
    },
    { id: 'b', mode: 'singleTicket', count: 3, presetId: 'convergence' },
  ],
} as unknown as PurchasePlan;

describe('720PGC: per-item strategy removal (Phase 9 I1)', () => {
  it('drops old per-item strategy fields when a saved plan is normalized, keeps the rest', () => {
    const plan = normalizePurchasePlan(LEGACY_PLAN);
    expect(plan.slots).toHaveLength(2);
    for (const slot of plan.slots) {
      const keys = Object.keys(slot);
      expect(keys).not.toContain('presetId');
      expect(keys.filter((k) => k.startsWith('custom'))).toEqual([]);
    }
    expect(plan.slots[0].count).toBe(2);
    expect(plan.slots[0].fixedDigits?.[5]).toBe(7);
    expect(plan.slots[1].mode).toBe('singleTicket');
  });

  it('generates the same numbers for an old saved plan as for a plain plan', () => {
    const draws = makeDraws(120);
    const conv = analyzeConvergence(draws, false, 2.5);
    const evaluation = evaluateComposite(
      {
        allDraws: draws,
        filteredDraws: draws.slice(-52),
        includeBonus: false,
        convergence: conv,
        personalInput: { ...DEFAULT_PERSONAL_INPUT, enabled: false },
        personalLuck: null,
        params: { tolerancePct: 2.5, convergenceWindowOverride: null, emaHalfLife: 12, markovBlend: 0.7 },
      },
      WEIGHTS,
      ENABLED,
    );
    const generate = (plan: PurchasePlan) =>
      generatePensionTickets(evaluation, { ...DEFAULT_PERSONAL_INPUT, enabled: false }, DEFAULT_PENSION_FILTER, {
        samplingMode: 'top',
        seed: 99,
        drawsForSynergy: draws,
        purchasePlan: plan,
      }).map((t) => `${t.group}-${t.digits.join('')}`);

    const fromLegacy = generate(normalizePurchasePlan(LEGACY_PLAN));
    const plain = normalizePurchasePlan({
      slots: [
        { id: 'a', mode: 'allGroupsSet', count: 2, fixedDigits: [null, null, null, null, null, 7] },
        { id: 'b', mode: 'singleTicket', count: 3 },
      ],
    } as PurchasePlan);
    expect(fromLegacy).toEqual(generate(plain));
    expect(fromLegacy.length).toBeGreaterThan(0);
  });
});
