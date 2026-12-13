import { describe, expect, it } from 'vitest';
import { evaluateComposite } from '../algorithms/registry';
import { generatePensionTickets } from '../algorithms/ticketGenerator';
import { analyzeConvergence } from '../analytics/convergence';
import {
  DIGIT_POSITIONS,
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

import {
  applyReplacement,
  collectSoldOutDigitKeys,
  markTicketSoldOut,
  suggestSoldOutReplacements,
  ticketSoldOutKey,
} from '../utils/soldOutReplace';
import { markSoldOutInSet, replaceTicketInSet } from '../utils/savedTickets';
import type { GeneratedPensionTicket, SavedPensionTicketSet } from '../types/p720';

const EV = evaluateComposite(
  {
    allDraws: makeDraws(150),
    filteredDraws: makeDraws(150).slice(-52),
    includeBonus: false,
    convergence: analyzeConvergence(makeDraws(150), false, 2.5),
    personalInput: NO_PERSONAL,
    personalLuck: null,
    params: PARAMS,
  },
  WEIGHTS,
  ENABLED,
);

function planOf(total: number, mode: 'allGroupsSet' | 'singleTicket', extra: Partial<PurchaseSlotPlan> = {}): PurchasePlan {
  const slots: PurchaseSlotPlan[] = [];
  for (let left = total, i = 0; left > 0; left -= 10, i += 1) {
    slots.push({ id: `s${i}`, mode, count: Math.min(10, left), ...extra });
  }
  return { slots };
}

function build(plan: PurchasePlan, seed = 7): GeneratedPensionTicket[] {
  return generatePensionTickets(EV, NO_PERSONAL, DEFAULT_PENSION_FILTER, {
    samplingMode: 'top',
    topBuffer: 0.25,
    seed,
    drawsForSynergy: makeDraws(150),
    purchasePlan: plan,
    strategy: { evaluation: EV, strategyLabel: 't', usePersonalPicks: false, weights: WEIGHTS, enabledMap: ENABLED },
  });
}

function suggest(
  target: GeneratedPensionTicket,
  tickets: GeneratedPensionTicket[],
  plan: PurchasePlan,
  extra: { count?: number; seed?: number; otherTickets?: GeneratedPensionTicket[]; extraExcludeDigits?: string[] } = {},
) {
  let s = (extra.seed ?? 11) >>> 0;
  const rng = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  return suggestSoldOutReplacements({
    target,
    tickets,
    otherTickets: extra.otherTickets,
    plan,
    evaluation: EV,
    weights: WEIGHTS,
    enabledMap: ENABLED,
    personalInput: NO_PERSONAL,
    usePersonalPicks: false,
    filterConfig: DEFAULT_PENSION_FILTER,
    drawsForSynergy: makeDraws(150),
    includeBonus: false,
    extraExcludeDigits: extra.extraExcludeDigits,
    count: extra.count ?? 3,
    rng,
  });
}

const dk = (t: { digits: ArrayLike<number> }) => Array.from(t.digits).join('');
const distinctSuffix = (tickets: { digits: SixDigits }[], k: number) =>
  new Set(tickets.map((t) => t.digits.slice(6 - k).join(''))).size;

describe('720PGC sold-out replacement (Phase 11)', () => {
  it('gives distinct candidates that collide with no other number and keep suffix coverage', () => {
    for (const total of [10, 30]) {
      const plan = planOf(total, 'singleTicket');
      const tickets = build(plan);
      for (const target of [tickets[0], tickets[Math.floor(total / 2)], tickets[total - 1]]) {
        const cands = suggest(target, tickets, plan, { count: 3 });
        expect(cands).toHaveLength(3);
        const others = new Set(tickets.filter((t) => t.index !== target.index).map(dk));
        expect(new Set(cands.map((c) => c.digits.join(''))).size).toBe(3);
        for (const c of cands) {
          expect(others.has(c.digits.join(''))).toBe(false);
          expect(c.digits.join('')).not.toBe(dk(target));
          // each candidate keeps the end-digit spread of the whole purchase
          const next = tickets.map((t) => (t.index === target.index ? { ...t, digits: c.digits } : t));
          expect(distinctSuffix(next, 1)).toBeGreaterThanOrEqual(distinctSuffix(tickets, 1));
          expect(distinctSuffix(next, 2)).toBeGreaterThanOrEqual(distinctSuffix(tickets, 2));
        }
      }
    }
  });

  it('respects fixed and excluded digits of the purchase item', () => {
    const plan = planOf(10, 'singleTicket', { fixedDigits: [7, null, null, null, null, null], excludedByPos: [[], [], [], [], [], [0, 1, 2]] });
    const tickets = build(plan);
    for (const target of tickets.slice(0, 4)) {
      for (const c of suggest(target, tickets, plan)) {
        expect(c.digits[0]).toBe(7);
        expect([0, 1, 2]).not.toContain(c.digits[5]);
      }
    }
  });

  it('does not suggest numbers marked sold out, including ones from other tickets and extra exclusions', () => {
    const plan = planOf(10, 'singleTicket');
    const tickets = build(plan);
    const target = tickets[0];
    const first = suggest(target, tickets, plan, { count: 3, seed: 5 });
    const soldTickets = tickets.map((t, i) =>
      i === 1 ? markTicketSoldOut(t, first[0].key) : t,
    );
    const second = suggest(target, soldTickets, plan, { count: 3, seed: 5, extraExcludeDigits: [first[1].key] });
    const banned = new Set([first[0], first[1]].map((c) => c.digits.join('')));
    for (const c of second) expect(banned.has(c.digits.join(''))).toBe(false);
  });

  it('avoids numbers held by other saved sets of the same round', () => {
    const plan = planOf(10, 'singleTicket');
    const tickets = build(plan, 7);
    const other = build(plan, 8);
    const target = tickets[0];
    const otherKeys = new Set(other.map(dk));
    for (const c of suggest(target, tickets, plan, { otherTickets: other })) {
      expect(otherKeys.has(c.digits.join(''))).toBe(false);
    }
  });

  it('returns group null for 1~5조 sets and a single group for single tickets', () => {
    const setPlan = planOf(10, 'allGroupsSet');
    const sets = build(setPlan);
    const c1 = suggest(sets[0], sets, setPlan)[0];
    expect(c1.group).toBeNull();
    expect(c1.groups).toEqual([1, 2, 3, 4, 5]);
    expect(c1.key.startsWith('*-')).toBe(true);
    const singlePlan = planOf(10, 'singleTicket');
    const singles = build(singlePlan);
    const c2 = suggest(singles[0], singles, singlePlan)[0];
    expect(c2.group).toBeGreaterThanOrEqual(1);
    expect(c2.group).toBeLessThanOrEqual(5);
  });

  it('changes numbers between calls (random) but stays deterministic for one rng', () => {
    const plan = planOf(10, 'singleTicket');
    const tickets = build(plan);
    const a = suggest(tickets[0], tickets, plan, { seed: 1 }).map((c) => c.digits.join(''));
    const a2 = suggest(tickets[0], tickets, plan, { seed: 1 }).map((c) => c.digits.join(''));
    const b = suggest(tickets[0], tickets, plan, { seed: 2 }).map((c) => c.digits.join(''));
    expect(a2).toEqual(a);
    expect(b.join()).not.toBe(a.join());
  });

  it('applies a replacement: new numbers, history, sold-out record, purchase mark cleared, fresh backups', () => {
    const plan = planOf(10, 'singleTicket');
    const tickets = build(plan).map((t, i) => (i === 3 ? { ...t, purchased: true } : t));
    const target = tickets[3];
    const cand = suggest(target, tickets, plan)[0];
    const next = applyReplacement(target, cand, '2026-12-13T00:00:00.000Z');
    expect(dk(next)).toBe(cand.digits.join(''));
    expect(next.purchased).toBe(false);
    expect(next.soldOutKeys).toEqual([ticketSoldOutKey(target)]);
    expect(next.replacedFrom).toEqual([{ group: target.group, digits: target.digits, at: '2026-12-13T00:00:00.000Z' }]);
    expect(next.index).toBe(target.index);
    expect(next.slotIndex).toBe(target.slotIndex);
    expect(next.sum).toBe(cand.digits.reduce((a, b) => a + b, 0));
    expect(next.backups).toEqual(cand.backups);
    // the replaced (sold-out) number is never offered again
    const again = suggest(next, tickets.map((t) => (t.index === next.index ? next : t)), plan, { count: 6 });
    expect(again.every((c) => c.digits.join('') !== dk(target))).toBe(true);
    expect(collectSoldOutDigitKeys([next]).has(dk(target))).toBe(true);
  });

  it('backups of a candidate avoid the other numbers of the purchase', () => {
    const plan = planOf(10, 'singleTicket');
    const tickets = build(plan);
    const cands = suggest(tickets[0], tickets, plan);
    const others = new Set(tickets.filter((t) => t.index !== tickets[0].index).map(dk));
    for (const c of cands) for (const b of c.backups) expect(others.has(b.digits.join(''))).toBe(false);
  });

  it('updates a saved set and keeps old data (without the new fields) working', () => {
    const plan = planOf(10, 'singleTicket');
    const tickets = build(plan);
    const set: SavedPensionTicketSet = { id: 'x', createdAt: '2026-12-13', targetRound: 999, presetName: 'p', purchasePlan: plan, tickets };
    expect(tickets[0].soldOutKeys).toBeUndefined();
    const cand = suggest(tickets[2], tickets, plan)[0];
    const replaced = replaceTicketInSet(set, tickets[2].index, cand);
    expect(replaced.tickets.map((t) => t.index)).toEqual(tickets.map((t) => t.index));
    expect(dk(replaced.tickets[2])).toBe(cand.digits.join(''));
    expect(replaced.tickets.filter((_t, i) => i !== 2).every((t, i) => t === tickets.filter((_u, j) => j !== 2)[i])).toBe(true);
    const marked = markSoldOutInSet(replaced, tickets[5].index, cand.key);
    expect(marked.tickets[5].soldOutKeys).toEqual([cand.key]);
  });
});
