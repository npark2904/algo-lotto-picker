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
  opts: { topBuffer?: number; filterOn?: boolean; seed?: number; personal?: PensionPersonalInput; usePersonal?: boolean } = {},
) {
  const personal = opts.personal ?? NO_PERSONAL;
  return generatePensionTickets(
    evaluation,
    personal,
    opts.filterOn === false ? { ...DEFAULT_PENSION_FILTER, enabled: false } : DEFAULT_PENSION_FILTER,
    {
      samplingMode: 'top',
      topBuffer: opts.topBuffer,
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


const key = (t: { group: number | null; digits: SixDigits }) => `${t.group ?? '-'}-${t.digits.join('')}`;
const distinctSuffix = (tickets: { digits: SixDigits }[], k: number) =>
  new Set(tickets.map((t) => t.digits.slice(6 - k).join(''))).size;
const meanScore = (tickets: { compositeScore: number }[]) =>
  tickets.reduce((s, t) => s + t.compositeScore, 0) / tickets.length;

describe('720PGC final-ticket top buffer', () => {
  const ev = makeEvaluation('real');

  for (const total of [10, 30]) {
    it(`default (no buffer) is deterministic for ${total} tickets`, () => {
      const plan = planOf(total, 'singleTicket');
      const a = generate(ev, plan, { seed: 1 }).map(key);
      const b = generate(ev, plan, { seed: 2 }).map(key);
      expect(b).toEqual(a);
    });

    it(`buffer makes every draw different for ${total} tickets`, () => {
      const plan = planOf(total, 'singleTicket');
      const runs = Array.from({ length: 8 }, (_, s) => generate(ev, plan, { seed: 100 + s, topBuffer: 0.25 }).map(key));
      const unique = new Set(runs.map((r) => r.join(','))).size;
      expect(unique).toBe(runs.length);
      // two draws rarely share many tickets
      let shared = 0;
      let pairs = 0;
      for (let i = 0; i < runs.length; i += 1) {
        for (let j = i + 1; j < runs.length; j += 1) {
          shared += runs[i].filter((x, k) => x === runs[j][k]).length / total;
          pairs += 1;
        }
      }
      expect(shared / pairs).toBeLessThan(0.3);
    });

    it(`buffer keeps suffix coverage and score level for ${total} tickets`, () => {
      const plan = planOf(total, 'singleTicket');
      const base = generate(ev, plan, { seed: 1 });
      for (let s = 0; s < 6; s += 1) {
        const buf = generate(ev, plan, { seed: 200 + s, topBuffer: 0.25 });
        expect(buf).toHaveLength(total);
        expect(new Set(buf.map(key)).size).toBe(total);
        expect(distinctSuffix(buf, 1)).toBe(distinctSuffix(base, 1));
        expect(distinctSuffix(buf, 2)).toBe(distinctSuffix(base, 2));
        expect(meanScore(buf)).toBeGreaterThan(meanScore(base) - 8);
      }
    });
  }

  it('a single ticket also changes between draws and stays unique', () => {
    const plan = planOf(1, 'singleTicket');
    const runs = Array.from({ length: 20 }, (_, s) => generate(ev, plan, { seed: 300 + s, topBuffer: 0.25 }).map(key).join(','));
    expect(new Set(runs).size).toBeGreaterThanOrEqual(10);
  });

  it('buffer 0 behaves like no buffer', () => {
    const plan = planOf(10, 'singleTicket');
    expect(generate(ev, plan, { seed: 5, topBuffer: 0 }).map(key)).toEqual(generate(ev, plan, { seed: 5 }).map(key));
  });
});
