export interface LottoDraw {
  round: number;
  date: string;
  numbers: number[];
  bonus: number;
  firstPrizeAmount: number;
  firstPrizeWinners: number;
  secondPrizeAmount?: number;
  thirdPrizeAmount?: number;
  fourthPrizeAmount?: number;
  fifthPrizeAmount?: number;
}

export interface DrawsPayload {
  draws: LottoDraw[];
  source: 'dhlottery' | 'fallback-seed' | string;
  lastSyncedAt: string | null;
  latestRound: number;
  warning?: string;
}

export type PeriodPreset = '3m' | '6m' | '1y' | '3y' | 'all' | 'custom';

export interface PeriodFilter {
  preset: PeriodPreset;
  startRound?: number;
  endRound?: number;
}

export interface NumberStat {
  num: number;
  count: number;
  ratePct: number;
  expectedCount: number;
  expectedRatePct: number;
  diffPct: number;
  zScore: number;
  currentGap: number;
  lastSeenRound: number | null;
}

export interface ConvergencePoint {
  windowSize: number;
  empiricalMAD: number;
  theoreticalMAD: number;
  empiricalStd: number;
  sampleCount: number;
}

export interface NumberReturnStat {
  num: number;
  avgReturnDraws: number;
  returnSampleCount: number;
  currentlyUnderMean: boolean;
  underMeanStreak: number;
}

export interface ConvergenceAnalysis {
  points: ConvergencePoint[];
  convergedWindow: number;
  convergedMonths: number;
  convergedYears: number;
  tolerancePct: number;
  avgOverallReturnDraws: number;
  numberReturns: Record<number, NumberReturnStat>;
  targetWindow: number;
}

export type PredictorId =
  | 'meanReversion'
  | 'gapHazard'
  | 'emaMomentum'
  | 'markovSynergy'
  | 'hurstSpectral'
  | 'windowRule'
  | 'analogSegment'
  | 'separatedChain'
  | 'personalCondenser';

export type PredictorWeights = Record<PredictorId, number>;

export type PredictorEnabledMap = Record<PredictorId, boolean>;

export interface AlgorithmParams {
  tolerancePct: number;
  convergenceWindowOverride: number | null;
  emaHalfLife: number;
  markovBlend: number;
  /**
   * Recency weighting of the learning window (Phase 9B): a draw `age` rounds before the latest one
   * counts 0.5^(age / decayHalfLife). Missing, 0 or invalid (NaN, < 1) = every draw counts the same.
   */
  decayHalfLife?: number;
}

export type PersonalPickFillType = 'manual' | 'semi' | 'auto';

export interface PersonalPickGame {
  id: string;
  numbers: number[];
  fillType: PersonalPickFillType;
  autoNumbers?: number[];
}

export interface FavoritePersonalPickSet {
  id: string;
  name: string;
  gamesA: PersonalPickGame[];
  gamesB: PersonalPickGame[];
  createdAt: string;
}

export interface PersonalCondenserInput {
  enabled: boolean;
  groupA: number[];
  groupB: number[];
  gamesA?: PersonalPickGame[];
  gamesB?: PersonalPickGame[];
  favoriteSets?: FavoritePersonalPickSet[];
  excluded: number[];
  pickMinA: number;
  pickMaxA: number;
  pickMinB: number;
  pickMaxB: number;
  condensedLines: number;
  hedgeLines: number;
}

export interface ManualPickRecord {
  id: string;
  createdAt: string;
  targetRound: number;
  groupA: number[];
  groupB: number[];
  gamesA?: PersonalPickGame[];
  gamesB?: PersonalPickGame[];
  note?: string;
}

export interface PersonalLuckStats {
  evaluatedCount: number;
  avgHitsA: number;
  avgHitsB: number;
  avgTotalHits: number;
  densityA: number;
  expectedDensity: number;
  oddRateA: number;
  lowRateA: number;
  decadeHitRates: Record<number, number>;
}

export interface PredictorContext {
  allDraws: LottoDraw[];
  filteredDraws: LottoDraw[];
  includeBonus: boolean;
  convergence: ConvergenceAnalysis;
  personalInput: PersonalCondenserInput;
  personalLuck: PersonalLuckStats | null;
  params: AlgorithmParams;
}

export interface PredictorResult {
  id: PredictorId;
  name: string;
  description: string;
  scores: Record<number, number>;
  reasons: Record<number, string>;
}

/**
 * How an algorithm uses the reference period (predict period buttons).
 * window: learns from the last max(period length, minRounds) draws. full: always uses all history.
 */
export type PredictorPeriodUsage = { kind: 'window'; minRounds: number } | { kind: 'full' };

export interface LottoPredictor {
  id: PredictorId;
  name: string;
  shortName: string;
  description: string;
  defaultWeight: number;
  periodUsage?: PredictorPeriodUsage;
  evaluate(ctx: PredictorContext): PredictorResult;
}

export type TicketNumberSource = 'A' | 'B' | 'STAT' | 'FIXED';

export type SlipGroupKey = 'A' | 'B' | 'C' | 'D' | 'E';

export interface SlipPlan {
  id: string;
  rows: SlipGroupKey[];
  allowSameNumbersWithOtherSets?: boolean;
  presetId?: string;
  customWeights?: PredictorWeights;
  customEnabled?: PredictorEnabledMap;
  customParams?: AlgorithmParams;
  customFilterConfig?: CombinationFilterConfig;
  fixedNumbers?: number[];
  excludedNumbers?: number[];
}

export type ArrangementMode = 'spread' | 'concentrated';

export interface ArrangementConfig {
  mode: ArrangementMode;
  /** 15~45. Used only in spread mode: how many top-scored numbers the tickets may use. */
  poolSize: number;
  /** Retired PRO "keep auto arrangement" flag (Phase 7: the pool size always follows the table). Kept so old saved states parse; nothing reads it. */
  auto?: boolean;
  /**
   * Phase 9B "고배당" option, spread mode only: prefer combinations fewer buyers pick when the
   * coverage objective ties. 1 = normal, 2 = strong. Missing or 0 = off. The win probability does
   * not change.
   */
  crowdAvoid?: 1 | 2;
}

export interface PurchasePlan {
  slips: SlipPlan[];
  /** Missing → the engine behaves as 'concentrated' (legacy). */
  arrangement?: ArrangementConfig;
}

export interface GeneratedTicket {
  index: number;
  mode: 'condensed' | 'hedge' | 'ensemble' | 'auto';
  numbers: number[];
  sources: Record<number, TicketNumberSource>;
  sum: number;
  oddCount: number;
  highCount: number;
  ac: number;
  maxConsecutive: number;
  compositeScore: number;
  summary: string;
  slipIndex?: number;
  rowLetter?: 'A' | 'B' | 'C' | 'D' | 'E';
  groupKey?: SlipGroupKey;
  setLabel?: string;
  strategyLabel?: string;
}

export interface CombinationFilterConfig {
  enabled: boolean;
  minSum: number;
  maxSum: number;
  minOdd: number;
  maxOdd: number;
  minHigh: number;
  maxHigh: number;
  maxConsecutive: number;
  maxSameDecade: number;
  minAC: number;
}

export interface SavedTicketSet {
  id: string;
  createdAt: string;
  targetRound: number;
  presetName: string;
  purchasePlan?: PurchasePlan;
  tickets: GeneratedTicket[];
}

export interface CustomPreset {
  id: string;
  label: string;
  weights: PredictorWeights;
  enabled: PredictorEnabledMap;
  createdAt: string;
}

export interface UserState {
  savedTickets: SavedTicketSet[];
  manualPickHistory: ManualPickRecord[];
  customPresets: CustomPreset[];
  activePreset: string;
  weights: PredictorWeights;
  enabledMap?: PredictorEnabledMap;
  params?: AlgorithmParams;
  filterConfig?: CombinationFilterConfig;
  personalInput: PersonalCondenserInput;
  purchasePlan: PurchasePlan;
}

export interface CompositeEvaluation {
  compositeScores: Record<number, number>;
  breakdown: Record<number, Record<PredictorId, number>>;
  results: Record<PredictorId, PredictorResult>;
  topNumbers: number[];
}

export interface BacktestRoundDetail {
  round: number;
  date: string;
  actualNumbers: number[];
  actualBonus: number;
  bestMatches: number;
  bestRankLabel: string;
  bestLineIndex: number;
  /** Each slip's own top-15 hits, averaged with the slip's distinct game count as weight. */
  top15PoolHits: number;
  /** Top 15 of the first slip's strategy (shown in the popover). */
  top15Numbers: number[];
  /** True when slips use different strategies, so top15Numbers covers the first slip only. */
  top15FirstSlipOnly?: boolean;
  generatedLines: number[][];
  roundCost: number;
  roundPrize: number;
  /** Number of games in this round that won 5th prize or better (3+ matches). */
  winCount: number;
  /** Probability, under a uniformly random draw, that this round's distinct games produce at least one win. */
  nullHitProb?: number;
}

export interface BacktestResult {
  testedRounds: number;
  gamesPerRound: number;
  totalGames: number;
  totalCost: number;
  totalPrize: number;
  roiPct: number;
  avgMatchesPerGame: number;
  randomExpectedPerGame: number;
  liftPct: number;
  avgTop15PoolHits: number;
  /** Rounds where at least one game won 5th prize or better. */
  hitRounds: number;
  /** totalGames × 194130/8145060: expected number of winning games under random draws. */
  expectedWinsRandom: number;
  /** Present only when BacktestOptions.computeNullStats is on. */
  nullStats?: {
    /** Σ per-round nullHitProb. */
    expectedHitRounds: number;
    /** 0~1. P(X < hitRounds) + 0.5·P(X = hitRounds) for X ~ Poisson-binomial(nullHitProb). */
    percentile: number;
  };
  rankCounts: {
    rank1: number;
    rank2: number;
    rank3: number;
    rank4: number;
    rank5: number;
    miss: number;
  };
  details: BacktestRoundDetail[];
}

/** Extras saved together with tuned weights (one save, so nothing is overwritten). */
export interface TunedApplyOptions {
  /** Every slip back on the current strategy. */
  resetSlipStrategies?: boolean;
  /** Replaces the plan's arrangement. */
  arrangement?: ArrangementConfig;
  /** Active preset id to record instead of 'custom' (e.g. a built-in preset that was chosen). */
  activePreset?: string;
}
