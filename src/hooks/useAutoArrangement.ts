import { useCallback, useEffect, useRef, useState } from 'react';
import { generateTickets, type SlipEvaluationInput } from '../algorithms/ticketGenerator';
import {
  findAutoArrangement,
  type AutoArrangementResult,
  type AutoArrangementRetention,
} from '../analytics/autoArrangement';
import type {
  ArrangementConfig,
  CombinationFilterConfig,
  CompositeEvaluation,
  PersonalCondenserInput,
  PurchasePlan,
} from '../types/lotto';
import { countDistinctGames, normalizePurchasePlan } from '../utils/purchasePlan';

const AUTO_REFIT_DEBOUNCE_MS = 300;

export interface AutoArrangementControls {
  retention: AutoArrangementRetention;
  setRetention: (next: AutoArrangementRetention) => void;
  /** Table of the last fit (this session only). */
  lastResult: AutoArrangementResult | null;
  running: boolean;
  /** Fits the pool size now and saves it. */
  run: () => void;
  /** Fits without saving anything (one-click setup decides later whether to apply). */
  compute: (retention: AutoArrangementRetention) => AutoArrangementResult;
}

/** What the "re-fit when the plan changes" option watches: game count, fixed and excluded numbers. */
function planShapeKey(plan: PurchasePlan): string {
  return [
    countDistinctGames(plan),
    ...plan.slips.map(
      (s) => `${[...(s.fixedNumbers ?? [])].sort((a, b) => a - b).join('.')}/${[...(s.excludedNumbers ?? [])]
        .sort((a, b) => a - b)
        .join('.')}`,
    ),
  ].join('|');
}

/**
 * PRO "자동 배치 맞춤": tries the candidate pool sizes on the current plan and keeps the smallest
 * one within the chosen share of the best round-hit probability. With `arrangement.auto` on
 * (and PRO), it fits again when the game count or the fixed/excluded numbers change.
 */
export function useAutoArrangement(input: {
  isPremium: boolean;
  evaluation: CompositeEvaluation;
  personalInput: PersonalCondenserInput;
  filterConfig: CombinationFilterConfig;
  purchasePlan: PurchasePlan;
  slipEvaluations: SlipEvaluationInput[];
  arrangementSeed: number;
  onChangePurchasePlan: (next: PurchasePlan) => void;
}): AutoArrangementControls {
  const [retention, setRetention] = useState<AutoArrangementRetention>(0.9);
  const [lastResult, setLastResult] = useState<AutoArrangementResult | null>(null);
  const [running, setRunning] = useState(false);
  const latest = useRef(input);
  latest.current = input;

  const compute = useCallback((ret: AutoArrangementRetention): AutoArrangementResult => {
    const { evaluation, personalInput, filterConfig, purchasePlan, slipEvaluations, arrangementSeed } =
      latest.current;
    const plan = normalizePurchasePlan(purchasePlan);
    return findAutoArrangement({
      retention: ret,
      buildTickets: (arrangement: ArrangementConfig) =>
        generateTickets(evaluation, personalInput, filterConfig, {
          samplingMode: 'top',
          purchasePlan: { ...plan, arrangement },
          slipEvaluations,
          arrangementSeed,
        }).map((t) => t.numbers),
    });
  }, []);

  const fit = useCallback(
    (ret: AutoArrangementRetention) => {
      const result = compute(ret);
      setLastResult(result);
      const current = latest.current.purchasePlan.arrangement;
      if (current?.mode !== 'spread' || current.poolSize !== result.poolSize) {
        latest.current.onChangePurchasePlan({
          ...latest.current.purchasePlan,
          arrangement: { mode: 'spread', poolSize: result.poolSize, auto: current?.auto ?? false },
        });
      }
    },
    [compute],
  );

  const run = useCallback(() => {
    if (!latest.current.isPremium) return;
    setRunning(true);
    // let the busy state render before the synchronous work
    window.setTimeout(() => {
      try {
        fit(retention);
      } finally {
        setRunning(false);
      }
    }, 20);
  }, [fit, retention]);

  // re-fit when the plan's shape changes (PRO, spread, auto on)
  const shape = planShapeKey(normalizePurchasePlan(input.purchasePlan));
  const arrangement = input.purchasePlan.arrangement;
  const autoOn = Boolean(input.isPremium && arrangement?.mode === 'spread' && arrangement.auto);
  const lastShape = useRef<string | null>(null);
  useEffect(() => {
    if (!autoOn) {
      lastShape.current = null;
      return;
    }
    if (lastShape.current === null) {
      // turning the option on does not fit by itself; the next plan change does
      lastShape.current = shape;
      return;
    }
    if (lastShape.current === shape) return;
    lastShape.current = shape;
    const timer = window.setTimeout(() => fit(retention), AUTO_REFIT_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [autoOn, shape, fit, retention]);

  return { retention, setRetention, lastResult, running, run, compute };
}
