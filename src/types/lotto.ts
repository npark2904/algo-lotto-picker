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
  | 'personalCondenser';

export type PredictorWeights = Record<PredictorId, number>;

export type PredictorEnabledMap = Record<PredictorId, boolean>;

export interface AlgorithmParams {
  tolerancePct: number;
  convergenceWindowOverride: number | null;
  emaHalfLife: number;
  markovBlend: number;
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

export interface LottoPredictor {
  id: PredictorId;
  name: string;
  shortName: string;
  description: string;
  defaultWeight: number;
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

export interface PurchasePlan {
  slips: SlipPlan[];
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
  top15PoolHits: number;
  top15Numbers: number[];
  generatedLines: number[][];
  roundCost: number;
  roundPrize: number;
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
