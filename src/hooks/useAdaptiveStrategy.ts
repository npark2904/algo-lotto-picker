import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ADAPTIVE_PRESET_ID,
  balancedFallback,
  computeAdaptiveWeights,
  type AdaptiveStrategy,
} from '../analytics/adaptiveWeights';
import type {
  AlgorithmParams,
  LottoDraw,
  PeriodPreset,
  PredictorEnabledMap,
  PredictorWeights,
} from '../types/lotto';

/** Below this many draws every algorithm is neutral, so there is nothing to adapt to. */
const MIN_DRAWS = 31;

export interface AdaptiveStrategyControls {
  /** `activePreset === 'adaptive'`: weights are recomputed whenever the draws change. */
  active: boolean;
  computing: boolean;
  /** The latest computation (this session only). */
  lastResult: AdaptiveStrategy | null;
  /** PRO "성적표대로 맞추기": puts the current result on the sliders once. */
  applyOnce: () => void;
  /** On: PRO "매주 자동 적응". Off: anyone (the computed ratio stays as manual values). */
  setActive: (on: boolean) => void;
}

type ApplyFn = (weights: PredictorWeights, enabled: PredictorEnabledMap, activePreset: string) => void;

function sameStrategy(
  a: { weights: PredictorWeights; enabled: PredictorEnabledMap },
  weights: PredictorWeights,
  enabled: PredictorEnabledMap,
): boolean {
  for (const id of Object.keys(a.weights) as (keyof PredictorWeights)[]) {
    if ((a.weights[id] ?? 0) !== (weights[id] ?? 0)) return false;
    if (Boolean(a.enabled[id]) !== Boolean(enabled[id])) return false;
  }
  return true;
}

/**
 * Scoreboard-driven weights. While `activePreset` is 'adaptive' the result is written into the
 * ordinary weights whenever the draws, period or parameters change, so generation, sliders and
 * the optimizers all read it like any other ratio; the backtest recomputes it per round.
 * The engine runs for anyone with 'adaptive' saved; only switching it on is PRO.
 */
export function useAdaptiveStrategy(input: {
  isPremium: boolean;
  allDraws: LottoDraw[];
  periodPreset: Exclude<PeriodPreset, 'custom'>;
  params: AlgorithmParams;
  includeBonus: boolean;
  activePreset: string;
  weights: PredictorWeights;
  enabledMap: PredictorEnabledMap;
  onApply: ApplyFn;
}): AdaptiveStrategyControls {
  const active = input.activePreset === ADAPTIVE_PRESET_ID;
  const [computing, setComputing] = useState(false);
  const [lastResult, setLastResult] = useState<AdaptiveStrategy | null>(null);
  const latest = useRef(input);
  latest.current = input;
  const runIdRef = useRef(0);

  /** Computes after the next paint (the first run grades ~30 rounds and takes a moment). */
  const compute = useCallback((): Promise<AdaptiveStrategy | null> => {
    const myRun = runIdRef.current + 1;
    runIdRef.current = myRun;
    setComputing(true);
    return new Promise((resolve) => {
      setTimeout(() => {
        const cur = latest.current;
        if (cur.allDraws.length < MIN_DRAWS || runIdRef.current !== myRun) {
          if (runIdRef.current === myRun) setComputing(false);
          resolve(null);
          return;
        }
        const res = computeAdaptiveWeights({
          allDraws: cur.allDraws,
          periodPreset: cur.periodPreset,
          params: cur.params,
          includeBonus: cur.includeBonus,
          fallback: balancedFallback(),
        });
        if (runIdRef.current !== myRun) {
          resolve(null);
          return;
        }
        setLastResult(res);
        setComputing(false);
        resolve(res);
      }, 30);
    });
  }, []);

  // keep the saved ratio in step with the latest draws while adaptive is on
  useEffect(() => {
    if (!active || input.allDraws.length < MIN_DRAWS) return;
    let cancelled = false;
    void compute().then((res) => {
      if (cancelled || !res) return;
      const cur = latest.current;
      if (cur.activePreset !== ADAPTIVE_PRESET_ID) return;
      if (!sameStrategy(res, cur.weights, cur.enabledMap)) {
        cur.onApply(res.weights, res.enabled, ADAPTIVE_PRESET_ID);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [active, input.allDraws, input.periodPreset, input.params, input.includeBonus, compute]);

  const applyOnce = useCallback(() => {
    if (!latest.current.isPremium) return;
    void compute().then((res) => {
      if (!res) return;
      latest.current.onApply(res.weights, res.enabled, 'custom');
    });
  }, [compute]);

  const setActive = useCallback(
    (on: boolean) => {
      const cur = latest.current;
      if (!on) {
        runIdRef.current += 1;
        setComputing(false);
        if (cur.activePreset === ADAPTIVE_PRESET_ID) cur.onApply(cur.weights, cur.enabledMap, 'custom');
        return;
      }
      if (!cur.isPremium) return;
      void compute().then((res) => {
        if (!res) return;
        latest.current.onApply(res.weights, res.enabled, ADAPTIVE_PRESET_ID);
      });
    },
    [compute],
  );

  return { active, computing, lastResult, applyOnce, setActive };
}
