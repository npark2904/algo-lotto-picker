/** 0=십만, 1=만, 2=천, 3=백, 4=십, 5=일 */
export type DigitPos = 0 | 1 | 2 | 3 | 4 | 5;
export type SixDigits = [number, number, number, number, number, number];

export const DIGIT_POSITIONS: readonly DigitPos[] = [0, 1, 2, 3, 4, 5] as const;
export const DIGIT_POS_LABELS: readonly string[] = ['십만', '만', '천', '백', '십', '일'] as const;
export const GROUP_NUMBERS: readonly number[] = [1, 2, 3, 4, 5] as const;

export interface PensionDraw {
  round: number;
  date: string;
  group: number; // 1..5
  digits: SixDigits;
  bonusDigits: SixDigits;
}

export interface DrawsPayload {
  draws: PensionDraw[];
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

export interface SlotStat {
  slot: 'group' | DigitPos;
  val: number; // group: 1..5, digit: 0..9
  count: number;
  ratePct: number;
  expectedCount: number;
  expectedRatePct: number;
  diffPct: number;
  zScore: number;
  currentGap: number;
  lastSeenRound: number | null;
}

export interface AllSlotFrequencies {
  group: SlotStat[]; // length 5 (1..5)
  digits: [SlotStat[], SlotStat[], SlotStat[], SlotStat[], SlotStat[], SlotStat[]]; // each length 10 (0..9)
  drawCount: number;
  effectiveDigitObs: number; // N or 2N if includeBonus
}

export interface ConvergencePoint {
  windowSize: number;
  empiricalMAD: number;
  theoreticalMAD: number;
  empiricalStd: number;
  sampleCount: number;
}

export interface ValueReturnStat {
  val: number;
  avgReturnDraws: number;
  returnSampleCount: number;
  currentlyUnderMean: boolean;
  underMeanStreak: number;
}

export interface ConvergenceAnalysis {
  points: ConvergencePoint[]; // 6자리 통합 MAD 곡선
  groupPoints: ConvergencePoint[]; // 조 슬롯 MAD 곡선
  convergedWindow: number; // 대표 수렴 주기 W* (6자리 기준)
  groupConvergedWindow: number; // 조 슬롯 수렴 주기
  convergedMonths: number;
  convergedYears: number;
  tolerancePct: number;
  avgOverallReturnDraws: number;
  groupReturns: Record<number, ValueReturnStat>; // 1..5
  digitReturns: [
    Record<number, ValueReturnStat>,
    Record<number, ValueReturnStat>,
    Record<number, ValueReturnStat>,
    Record<number, ValueReturnStat>,
    Record<number, ValueReturnStat>,
    Record<number, ValueReturnStat>,
  ];
  targetWindow: number;
  groupTargetWindow: number;
}

export interface SlotScores {
  group: Record<number, number>; // 1..5
  digits: [
    Record<number, number>,
    Record<number, number>,
    Record<number, number>,
    Record<number, number>,
    Record<number, number>,
    Record<number, number>,
  ]; // each 0..9
}

export interface SlotReasons {
  group: Record<number, string>;
  digits: [
    Record<number, string>,
    Record<number, string>,
    Record<number, string>,
    Record<number, string>,
    Record<number, string>,
    Record<number, string>,
  ];
}

export type PredictorId =
  | 'meanReversion'
  | 'gapHazard'
  | 'emaMomentum'
  | 'markovSynergy'
  | 'metaAdaptive'
  | 'personalCondenser';

export type PredictorWeights = Record<PredictorId, number>;
export type PredictorEnabledMap = Record<PredictorId, boolean>;

export interface PensionAlgorithmParams {
  tolerancePct: number;
  convergenceWindowOverride: number | null;
  emaHalfLife: number;
  markovBlend: number;
}

export type PersonalMatchMode = 'positional' | 'anyPosition';
export type MaskBiasMode = 'uniform' | 'suffixWeighted' | 'luckAdaptive';
export type PersonalPickFillType = 'manual' | 'semi' | 'auto';

export interface PersonalPickEntry {
  id: string;
  group: number | null; // 1..5 or null
  digits: SixDigits;
  fillType: PersonalPickFillType;
  autoPositions?: DigitPos[];
}

/** 자주 구매하는 번호 세트 (불운 역전 1·2차 픽을 이름 붙여 저장). */
export interface FavoritePensionPickSet {
  id: string;
  name: string;
  gamesA: PersonalPickEntry[];
  gamesB: PersonalPickEntry[];
  createdAt: string;
}

export interface PensionPersonalInput {
  enabled: boolean;
  gamesA: PersonalPickEntry[]; // 1차 직감 픽 (최대 5게임)
  gamesB: PersonalPickEntry[]; // 2차 후보 픽 (최대 5게임)
  favoriteSets?: FavoritePensionPickSet[]; // 자주 구매 번호 리스트 (최대 20세트)
  excludedByPos: number[][]; // length 6, each 0..9
  excludedGroups: number[]; // 1..5 (max 4)
  matchMode: PersonalMatchMode;
  maskBias: MaskBiasMode;
  keepMinDigits: number; // 1..3
  keepMaxDigits: number; // 1..4
  reversePenaltyStrength: number; // 0..1
}

export interface ManualPensionPickRecord {
  id: string;
  createdAt: string;
  targetRound: number;
  gamesA: PersonalPickEntry[];
  gamesB: PersonalPickEntry[];
  note?: string;
}

export interface PensionPersonalLuckStats {
  evaluatedCount: number;
  avgPosHitsA: number; // 0..6 (exact position matches per A game)
  avgAnyHitsA: number; // 0..6 (multiset digit matches regardless of position)
  avgPosHitsB: number;
  avgTotalPosHits: number;
  groupHitRatePct: number; // % (random 20%)
  positionHitRates: [number, number, number, number, number, number]; // % per pos (random 10%)
  bestPosition: DigitPos;
  worstPosition: DigitPos;
}

export interface PensionFilterConfig {
  enabled: boolean;
  minSum: number;
  maxSum: number;
  minOdd: number;
  maxOdd: number;
  minHigh: number;
  maxHigh: number;
  maxRepeatDigit: number; // 동일 숫자 최대 중복 횟수 (예: 3)
  maxConsecutiveSame: number; // 연속 동일 숫자 최대 길이 (예: 2)
  maxConsecutiveRun: number; // 연속 증가/감소(연번) 최대 길이 (예: 3)
}

export type PurchaseUnitMode = 'allGroupsSet' | 'singleTicket';

export interface PurchaseSlotPlan {
  id: string;
  mode: PurchaseUnitMode;
  count: number; // 1..10 (sets or single tickets)
  allowSameNumbersWithOtherSets?: boolean;
  fixedDigits?: (number | null)[]; // length 6
  fixedGroup?: number | null; // 1..5
  excludedByPos?: number[][]; // length 6
  excludedGroups?: number[]; // 1..5
}

export interface PurchasePlan {
  slots: PurchaseSlotPlan[];
}

export type DigitSource = 'A' | 'B' | 'STAT' | 'FIXED';

export interface BackupCandidate {
  group: number | null;
  digits: SixDigits;
  compositeScore: number;
  note: string;
  digitSources?: [DigitSource, DigitSource, DigitSource, DigitSource, DigitSource, DigitSource];
  groupSource?: DigitSource;
  maskedPositions?: DigitPos[];
  summary?: string;
  isOriginalPrimary?: boolean;
}

export interface GeneratedPensionTicket {
  index: number;
  slotIndex: number; // 1-based purchase slot index
  mode: PurchaseUnitMode;
  group: number | null; // singleTicket -> 1..5, allGroupsSet -> null (all 1..5)
  groups: number[]; // [1,2,3,4,5] for allGroupsSet, [g] for singleTicket
  digits: SixDigits;
  digitSources: [DigitSource, DigitSource, DigitSource, DigitSource, DigitSource, DigitSource];
  groupSource: DigitSource;
  maskedPositions: DigitPos[]; // positions chosen to keep user intuition
  sum: number;
  oddCount: number;
  highCount: number;
  maxRepeatDigit: number;
  maxConsecutiveSame: number;
  maxConsecutiveRun: number;
  compositeScore: number;
  strategyLabel: string;
  summary: string;
  backups: BackupCandidate[];
  purchased?: boolean;
  /** 이 번호 자리에서 매진으로 확인된 번호(`조-6자리`, 1~5조 세트는 `*-6자리`). 최대 30개. */
  soldOutKeys?: string[];
  /** 매진 교체 이력(오래된 순). 최대 10개. */
  replacedFrom?: { group: number | null; digits: SixDigits; at: string }[];
}

export interface SavedPensionTicketSet {
  id: string;
  createdAt: string;
  targetRound: number;
  presetName: string;
  purchasePlan?: PurchasePlan;
  tickets: GeneratedPensionTicket[];
}

export interface CustomPreset {
  id: string;
  label: string;
  weights: PredictorWeights;
  enabled: PredictorEnabledMap;
  createdAt: string;
}

export interface PensionUserState {
  savedTickets: SavedPensionTicketSet[];
  manualPickHistory: ManualPensionPickRecord[];
  customPresets: CustomPreset[];
  activePreset: string;
  weights: PredictorWeights;
  enabledMap?: PredictorEnabledMap;
  params?: PensionAlgorithmParams;
  filterConfig?: PensionFilterConfig;
  personalInput: PensionPersonalInput;
  purchasePlan: PurchasePlan;
}

export interface PredictorContext {
  allDraws: PensionDraw[];
  filteredDraws: PensionDraw[];
  includeBonus: boolean;
  convergence: ConvergenceAnalysis;
  personalInput: PensionPersonalInput;
  personalLuck: PensionPersonalLuckStats | null;
  params: PensionAlgorithmParams;
}

export interface PredictorResult {
  id: PredictorId;
  name: string;
  description: string;
  scores: SlotScores;
  reasons: SlotReasons;
}

export interface PensionPredictor {
  id: PredictorId;
  name: string;
  shortName: string;
  description: string;
  defaultWeight: number;
  evaluate(ctx: PredictorContext): PredictorResult;
}

export interface CompositeEvaluation {
  compositeScores: SlotScores;
  breakdown: {
    group: Record<number, Record<PredictorId, number>>;
    digits: [
      Record<number, Record<PredictorId, number>>,
      Record<number, Record<PredictorId, number>>,
      Record<number, Record<PredictorId, number>>,
      Record<number, Record<PredictorId, number>>,
      Record<number, Record<PredictorId, number>>,
      Record<number, Record<PredictorId, number>>,
    ];
  };
  results: Record<PredictorId, PredictorResult>;
  topDigitsByPos: [number[], number[], number[], number[], number[], number[]];
  topGroups: number[];
}

export type PensionRank = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 0;

export interface SingleTicketEvalResult {
  mainRank: PensionRank; // 1..7 or 0
  mainLabel: string;
  mainPrize: number;
  bonusMatched: boolean;
  bonusPrize: number;
  totalPrize: number;
  suffixMatchLen: number; // 0..6 (from right)
  posMatchedCount: number; // exact position matches out of 6
}

export interface TicketSetEvalResult {
  bestMainRank: PensionRank;
  hasBonus: boolean;
  totalPrize: number;
  totalCost: number;
  netProfit: number;
  rankCounts: Record<1 | 2 | 3 | 4 | 5 | 6 | 7 | 'bonus', number>;
  bestLabel: string;
  suffixMatchLen: number;
}

export interface PensionBacktestRoundDetail {
  round: number;
  date: string;
  actualGroup: number;
  actualDigits: SixDigits;
  actualBonusDigits: SixDigits;
  bestRankLabel: string;
  bestSuffixLen: number;
  roundCost: number;
  roundPrize: number;
  top3PosHits: number; // 0..6 positions where actual digit was in top-3 composite scores
  generatedTickets: {
    mode: PurchaseUnitMode;
    group: number | null;
    digits: SixDigits;
    maskedPositions: DigitPos[];
    rankLabel: string;
    prize: number;
  }[];
}

export interface PensionBacktestResult {
  testedRounds: number;
  ticketsPerRound: number; // total physical sheets (set=5 sheets, single=1 sheet)
  combosPerRound: number; // distinct 6-digit entries generated per round
  totalCost: number;
  totalPrize: number;
  roiPct: number;
  rank7HitRatePct: number; // random = 10%
  rank7LiftPct: number;
  rank6HitRatePct: number; // random = 1%
  rank6LiftPct: number;
  avgTop3PosHits: number; // out of 6 (random = 1.80, 30%)
  posTop3Rates: [number, number, number, number, number, number]; // % per position
  rankCounts: {
    rank1: number;
    rank2: number;
    rank3: number;
    rank4: number;
    rank5: number;
    rank6: number;
    rank7: number;
    bonus: number;
    miss: number;
  };
  details: PensionBacktestRoundDetail[];
}
