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

import { buildAssistantRequestText, requestableTickets } from '../utils/assistantRequest';
import type { GeneratedPensionTicket, SavedPensionTicketSet } from '../types/p720';

function planOf(total: number, mode: 'allGroupsSet' | 'singleTicket'): PurchasePlan {
  const slots: PurchaseSlotPlan[] = [];
  for (let left = total, i = 0; left > 0; left -= 10, i += 1) {
    slots.push({ id: `s${i}`, mode, count: Math.min(10, left) });
  }
  return { slots };
}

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

function makeSet(plan: PurchasePlan, mark?: (t: GeneratedPensionTicket, i: number) => GeneratedPensionTicket): SavedPensionTicketSet {
  const tickets = generatePensionTickets(EV, NO_PERSONAL, DEFAULT_PENSION_FILTER, {
    samplingMode: 'top',
    seed: 3,
    drawsForSynergy: makeDraws(150),
    purchasePlan: plan,
    strategy: { evaluation: EV, strategyLabel: 't', usePersonalPicks: false, weights: WEIGHTS, enabledMap: ENABLED },
  });
  return {
    id: 's',
    createdAt: '2026-12-13',
    targetRound: 1300,
    presetName: 'p',
    purchasePlan: plan,
    tickets: mark ? tickets.map(mark) : tickets,
  };
}

describe('720PGC AI assistant request text (Phase 11)', () => {
  it('check request lists every saved number with its alternatives, the sheet count and the result format', () => {
    const set = makeSet(planOf(10, 'singleTicket'));
    const text = buildAssistantRequestText(set, 'check');
    expect(text).toContain('1300회차');
    expect(text).toContain('구매는 하지 않습니다');
    expect(text).toContain('[번호] 10개 · 10장 · 10,000원');
    for (const t of set.tickets) {
      expect(text).toContain(`${t.group}조 ${t.digits.join('')}`);
      const alt = t.backups.map((b) => `${b.group}조 ${b.digits.join('')}`).join(', ');
      expect(text).toContain(`대안 번호도 확인: ${alt}`);
    }
    expect(text).not.toContain('매진이면 이 순서로 대체');
    expect(text).toContain('[결과]');
  });

  it('check request includes numbers already marked as purchased', () => {
    const set = makeSet(planOf(10, 'singleTicket'), (t, i) => (i < 2 ? { ...t, purchased: true } : t));
    expect(requestableTickets(set, 'check')).toHaveLength(10);
    expect(buildAssistantRequestText(set, 'check')).toContain('[번호] 10개');
  });

  it('buy request sends only the purchase-checked numbers with alternatives, the cap and the confirmation before payment', () => {
    const set = makeSet(planOf(10, 'singleTicket'), (t, i) => (i < 3 ? { ...t, purchased: true } : t));
    expect(requestableTickets(set, 'buy')).toHaveLength(3);
    const text = buildAssistantRequestText(set, 'buy');
    expect(text).toContain('구매해 주세요');
    expect(text).toContain('[번호] 3개 · 3장 · 3,000원');
    expect(text).toContain('3,000원 안에서 진행');
    expect(text).toContain('결제 전에 번호와 금액을 저에게 확인받아 주세요');
    const first = set.tickets[0];
    const alt = first.backups.map((b) => `${b.group}조 ${b.digits.join('')}`).join(', ');
    expect(text).toContain(`매진이면 이 순서로 대체: ${alt}`);
    expect(text).not.toContain(set.tickets[5].digits.join(''));
  });

  it('has no buy targets when nothing is purchase-checked, and counts 1~5조 sets as 5 sheets', () => {
    const none = makeSet(planOf(10, 'singleTicket'));
    expect(requestableTickets(none, 'buy')).toHaveLength(0);
    const set = makeSet(planOf(10, 'allGroupsSet'), (t, i) => (i < 2 ? { ...t, purchased: true } : t));
    const text = buildAssistantRequestText(set, 'buy');
    expect(text).toContain('[번호] 2개 · 10장 · 10,000원');
    expect(text).toContain('1~5조 세트');
  });

  it('contains no account or payment details', () => {
    const set = makeSet(planOf(10, 'singleTicket'), (t) => ({ ...t, purchased: true }));
    for (const kind of ['check', 'buy'] as const) {
      expect(buildAssistantRequestText(set, kind)).not.toMatch(/@|비밀번호|password|token|카드번호/i);
    }
  });
});
