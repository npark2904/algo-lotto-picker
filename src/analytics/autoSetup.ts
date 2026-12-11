import type {
  AlgorithmParams,
  BacktestResult,
  CombinationFilterConfig,
  CustomPreset,
  LottoDraw,
  ManualPickRecord,
  PeriodPreset,
  PersonalCondenserInput,
  PredictorEnabledMap,
  PredictorWeights,
  PurchasePlan,
} from '../types/lotto';
import { resetSlipStrategies } from '../utils/purchasePlan';
import { runWalkForwardBacktestAsync } from './backtest';

export const AUTO_SETUP_TRAIN_ROUNDS = 50;
export const AUTO_SETUP_VALIDATION_ROUNDS = 30;

export interface AutoSetupCandidate {
  id: string;
  label: string;
  weights: PredictorWeights;
  enabled: PredictorEnabledMap;
}

export interface AutoSetupProgress {
  phase: 'train' | 'validate';
  /** Candidates finished (train) or 0/1 (validate). */
  done: number;
  total: number;
  label: string;
}

export interface AutoSetupInput {
  /** All draws up to the latest round. */
  allDraws: LottoDraw[];
  includeBonus: boolean;
  periodPreset?: Exclude<PeriodPreset, 'custom'>;
  params: AlgorithmParams;
  filter: CombinationFilterConfig;
  personalInput?: PersonalCondenserInput;
  manualPickHistory?: ManualPickRecord[];
  customPresets?: CustomPreset[];
  /** The plan to evaluate (with the arrangement to use); every slip is put on the candidate. */
  purchasePlan: PurchasePlan;
  candidates: AutoSetupCandidate[];
  trainRounds?: number;
  validationRounds?: number;
}

export interface AutoSetupTrainEntry {
  candidate: AutoSetupCandidate;
  result: BacktestResult;
}

export interface AutoSetupResult {
  chosenIndex: number;
  chosen: AutoSetupCandidate;
  /** Training range: the rounds right before the validation range. One entry per candidate. */
  train: AutoSetupTrainEntry[];
  trainRange: { start: number; end: number };
  /** Validation range (latest rounds), only for the chosen candidate, with random-draw stats. */
  validation: BacktestResult;
  validationRange: { start: number; end: number };
}

export function countWins(result: BacktestResult): number {
  const r = result.rankCounts;
  return r.rank1 + r.rank2 + r.rank3 + r.rank4 + r.rank5;
}

/**
 * Index of the best training result: most hit rounds, then most wins, then the earlier candidate.
 */
export function pickAutoSetupCandidate(results: BacktestResult[]): number {
  let best = -1;
  for (let i = 0; i < results.length; i += 1) {
    if (best < 0) {
      best = i;
      continue;
    }
    const a = results[i];
    const b = results[best];
    if (a.hitRounds > b.hitRounds || (a.hitRounds === b.hitRounds && countWins(a) > countWins(b))) {
      best = i;
    }
  }
  return best;
}

/**
 * One-click setup, strategy part: backtests every candidate on the training range (the
 * `trainRounds` rounds before the validation range) with the real purchase plan, picks the best
 * by hit rounds, then backtests only that one on the validation range (latest `validationRounds`
 * rounds). The validation result never changes the choice. Returns null when cancelled.
 */
export async function runAutoSetup(
  input: AutoSetupInput,
  onProgress?: (p: AutoSetupProgress) => void,
  shouldAbort?: () => boolean,
): Promise<AutoSetupResult | null> {
  if (input.candidates.length === 0) return null;
  const trainRounds = input.trainRounds ?? AUTO_SETUP_TRAIN_ROUNDS;
  const validationRounds = input.validationRounds ?? AUTO_SETUP_VALIDATION_ROUNDS;
  const sorted = [...input.allDraws].sort((a, b) => a.round - b.round);
  if (sorted.length <= validationRounds) return null;
  const latestRound = sorted[sorted.length - 1].round;
  const trainDraws = sorted.slice(0, sorted.length - validationRounds);
  const plan = resetSlipStrategies(input.purchasePlan);
  const gamesPerRound = plan.slips.reduce((acc, s) => acc + s.rows.length, 0);

  const base = {
    includeBonus: input.includeBonus,
    periodPreset: input.periodPreset,
    params: input.params,
    filter: input.filter,
    personalInput: input.personalInput,
    manualPickHistory: input.manualPickHistory,
    customPresets: input.customPresets,
    purchasePlan: plan,
    gamesPerRound,
  };

  const train: AutoSetupTrainEntry[] = [];
  for (let i = 0; i < input.candidates.length; i += 1) {
    if (shouldAbort?.()) return null;
    const candidate = input.candidates[i];
    onProgress?.({ phase: 'train', done: i, total: input.candidates.length, label: candidate.label });
    const result = await runWalkForwardBacktestAsync(
      {
        ...base,
        allDraws: trainDraws,
        testRoundCount: trainRounds,
        weights: candidate.weights,
        enabledMap: candidate.enabled,
      },
      undefined,
      shouldAbort,
    );
    if (!result) return null;
    train.push({ candidate, result });
  }

  const chosenIndex = pickAutoSetupCandidate(train.map((t) => t.result));
  const chosen = input.candidates[chosenIndex];
  if (shouldAbort?.()) return null;
  onProgress?.({ phase: 'validate', done: 0, total: 1, label: chosen.label });
  const validation = await runWalkForwardBacktestAsync(
    {
      ...base,
      allDraws: sorted,
      testRoundCount: validationRounds,
      weights: chosen.weights,
      enabledMap: chosen.enabled,
      computeNullStats: true,
    },
    undefined,
    shouldAbort,
  );
  if (!validation) return null;

  const trainEnd = trainDraws[trainDraws.length - 1].round;
  const trainTested = train[0].result.testedRounds;
  return {
    chosenIndex,
    chosen,
    train,
    trainRange: { start: trainEnd - trainTested + 1, end: trainEnd },
    validation,
    validationRange: { start: latestRound - validation.testedRounds + 1, end: latestRound },
  };
}
