import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PREDICTOR_PRESETS } from '../algorithms/registry';
import { runWalkForwardBacktest, runWalkForwardBacktestAsync } from '../analytics/backtest';
import type { LottoDraw, PurchasePlan } from '../types/lotto';
import { DEFAULT_COMBINATION_FILTER } from '../utils/combinatorics';
import { DEFAULT_PARAMS } from '../utils/defaults';
import { normalizePurchasePlan } from '../utils/purchasePlan';
import {
  applySnapshotToPlan,
  captureStrategySnapshot,
  describeArrangement,
} from '../utils/strategySnapshot';

const payload = JSON.parse(
  fs.readFileSync(new URL('../../data/lotto_draws.json', import.meta.url), 'utf8'),
) as { draws: LottoDraw[] };
const draws = [...payload.draws].sort((a, b) => a.round - b.round).slice(-300);
const balanced = PREDICTOR_PRESETS.find((p) => p.id === 'balanced')!;

const plan: PurchasePlan = {
  slips: [
    { id: 's1', rows: ['A', 'A', 'B', 'C', 'D'], fixedNumbers: [7], excludedNumbers: [1, 2] },
    { id: 's2', rows: ['A', 'B', 'C'], presetId: 'only-emaMomentum' },
    { id: 's3', rows: ['A', 'B'], allowSameNumbersWithOtherSets: true },
  ],
  arrangement: { mode: 'spread', poolSize: 28 },
};

describe('validation card uses the real purchase plan', () => {
  it('async card run (with null stats) equals runWalkForwardBacktest', async () => {
    const opts = {
      allDraws: draws,
      testRoundCount: 12,
      gamesPerRound: 10,
      includeBonus: false,
      periodPreset: '1y' as const,
      weights: balanced.weights,
      enabledMap: balanced.enabled,
      params: DEFAULT_PARAMS,
      filter: DEFAULT_COMBINATION_FILTER,
      purchasePlan: plan,
      computeNullStats: true,
    };
    const direct = runWalkForwardBacktest(opts);
    const card = await runWalkForwardBacktestAsync(opts);
    expect(card).toEqual(direct);
    expect(direct.gamesPerRound).toBe(10);
    expect(direct.nullStats).toBeDefined();
    // 3 slips, spread over the top 28: fixed 7 in every slip-1 game, no excluded numbers there
    for (const d of direct.details) {
      const slip1 = d.generatedLines.slice(0, 5);
      slip1.forEach((line) => {
        expect(line).toContain(7);
        expect(line).not.toContain(1);
        expect(line).not.toContain(2);
      });
    }
  });

  it('keeps the arrangement when the plan is rebuilt from its slips', () => {
    const normalized = normalizePurchasePlan(plan);
    const rebuilt = normalizePurchasePlan({ ...normalized, slips: normalized.slips.slice(0, 2) });
    expect(rebuilt.arrangement).toEqual({ mode: 'spread', poolSize: 28 });
  });
});

describe('comparison list snapshots', () => {
  it('a snapshot taken when a run starts keeps those settings when they change during the run (Phase 8 7-B)', () => {
    const weights = { ...balanced.weights };
    const enabledMap = { ...balanced.enabled };
    const running: PurchasePlan = { slips: plan.slips, arrangement: { mode: 'spread', poolSize: 28 } };
    const atStart = captureStrategySnapshot({ weights, enabledMap, activePreset: 'balanced', purchasePlan: running });
    const before = JSON.parse(JSON.stringify(atStart));
    // the user edits the same objects before the result comes back
    const firstId = Object.keys(weights)[0] as keyof typeof weights;
    weights[firstId] = (weights[firstId] ?? 0) + 17;
    enabledMap[firstId] = !enabledMap[firstId];
    running.arrangement!.poolSize = 40;
    running.arrangement!.mode = 'concentrated';
    expect(atStart).toEqual(before);
  });

  it('captures and restores strategy and arrangement, never the slips', () => {
    const snap = captureStrategySnapshot({
      weights: balanced.weights,
      enabledMap: balanced.enabled,
      activePreset: 'balanced',
      purchasePlan: plan,
    });
    expect(snap.arrangement).toEqual({ mode: 'spread', poolSize: 28 });
    expect(snap.activePreset).toBe('balanced');
    expect('slipStrategies' in snap).toBe(false);

    // user changes things afterwards
    const changed: PurchasePlan = {
      slips: [plan.slips[0], plan.slips[1], plan.slips[2], { id: 's4', rows: ['A'] }],
      arrangement: { mode: 'concentrated', poolSize: 40 },
    };
    const restored = applySnapshotToPlan(changed, snap);
    expect(restored.arrangement).toEqual({ mode: 'spread', poolSize: 28 });
    // slip structure and numbers are untouched
    expect(restored.slips).toHaveLength(4);
    expect(restored.slips[0].rows).toEqual(['A', 'A', 'B', 'C', 'D']);
    expect(restored.slips[0].fixedNumbers).toEqual([7]);
  });

  it('describes the arrangement briefly', () => {
    expect(describeArrangement({ mode: 'spread', poolSize: 32 })).toBe('분산 · 후보 32개');
    expect(describeArrangement({ mode: 'concentrated', poolSize: 32 })).toBe('집중');
    expect(describeArrangement(undefined)).toBe('집중');
  });
});
