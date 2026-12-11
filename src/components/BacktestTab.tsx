import { BarChart3, FlaskConical, ListPlus, Loader2, Play, Trash2, Undo2 } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import {
  getPresetDisplayLabel,
  isPresetDisabledWithoutPersonal,
  PREDICTOR_LIST,
  PREDICTOR_PRESETS,
  stripPersonalCondenser,
  usesPersonalCondenser,
} from '../algorithms/registry';
import { ADAPTIVE_PRESET_ID } from '../analytics/adaptiveWeights';
import { runWalkForwardBacktestAsync } from '../analytics/backtest';
import type { LottoOptimizedRatioResult } from '../analytics/ratioOptimizer';
import {
  buildLottoCandidatePresets,
  type LottoOptimizedComboResult,
} from '../analytics/strategyOptimizer';
import {
  runLottoRatiosInWorker,
  runLottoStrategiesInWorker,
} from '../workers/optimizerWorkerClient';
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
  PredictorId,
  PredictorWeights,
  PurchasePlan,
  TunedApplyOptions,
} from '../types/lotto';
import { useBackOverlay } from '../utils/backNavigation';
import { getPersonalNumberFrequencies, normalizePersonalInput } from '../utils/personalInput';
import { normalizePurchasePlan, resetSlipStrategies, summarizePurchasePlan } from '../utils/purchasePlan';
import {
  captureStrategySnapshot,
  describeArrangement,
  type StrategySnapshot,
} from '../utils/strategySnapshot';
import { BacktestDetailModal } from './BacktestDetailModal';
import { NumericInput } from './NumericInput';
import type { OptimizerValidationSummary } from './OptimizerScopeFields';
import type { RatioOptimizerRunResponse } from './RatioOptimizerModal';
import { SlipSettingsCard } from './SlipSettingsCard';
import type { SlipNumberTab } from './SlipNumberModal';
import type { OptimizerRunResponse } from './StrategyOptimizerModal';

/**
 * Algorithms ticked by default in "자동 전략 찾기": the two research algorithms (default weight 0)
 * stay off so the 5% grid does not grow from 5 to 7 dimensions unless the user asks for it.
 */
const RATIO_SEARCH_DEFAULT_IDS: string[] = PREDICTOR_LIST.map((p) => p.id).filter(
  (id) => id !== 'windowRule' && id !== 'analogSegment',
);

// The two PRO search modals live in their own chunk: they stay mounted (closed) so their state
// survives between opens, but their code loads after the main bundle.
const StrategyOptimizerModal = React.lazy(() =>
  import('./StrategyOptimizerModal').then((m) => ({ default: m.StrategyOptimizerModal })),
);
const RatioOptimizerModal = React.lazy(() =>
  import('./RatioOptimizerModal').then((m) => ({ default: m.RatioOptimizerModal })),
);

interface BacktestTabProps {
  isPremium?: boolean;
  allDraws: LottoDraw[];
  includeBonus: boolean;
  periodPreset: Exclude<PeriodPreset, 'custom'>;
  weights: PredictorWeights;
  enabledMap: PredictorEnabledMap;
  activePreset: string;
  customPresets: CustomPreset[];
  params: AlgorithmParams;
  filterConfig: CombinationFilterConfig;
  personalInput: PersonalCondenserInput;
  manualPickHistory: ManualPickRecord[];
  purchasePlan: PurchasePlan;
  resolvedDefaultSlipPresetId: string;
  onSelectSlipStrategy: (slipIdx: number, presetId: string) => void;
  onOpenSlipCustomModal: (slipIdx: number) => void;
  onOpenSlipNumberModal: (slipIdx: number, tab: SlipNumberTab) => void;
  onToggleSlipAllowDuplicate: (slipIdx: number, allow: boolean) => void;
  onApplyOptimizedStrategies: (presetIds: string[]) => void;
  onApplyTunedWeights: (
    weights: PredictorWeights,
    enabledMap: PredictorEnabledMap,
    presetLabel?: string,
    options?: TunedApplyOptions,
  ) => void;
  /** The ratio optimizer is opened from the strategy card, so its open state lives in the parent. */
  ratioOptimizerOpen: boolean;
  onCloseRatioOptimizer: () => void;
  /** Comparison list: go back to the settings of a stored result. */
  onRestoreSettings: (snapshot: StrategySnapshot) => void;
}

const LOTTO_TEST_ROUND_OPTIONS = [
  { value: 20, label: '최근 20회차' },
  { value: 30, label: '최근 30회차' },
  { value: 52, label: '최근 52회차 (1년)' },
  { value: 100, label: '최근 100회차' },
];

const MAX_COMPARISON_ITEMS = 8;

interface ComparisonItem {
  id: string;
  name: string;
  rangeStart: number;
  rangeEnd: number;
  testedRounds: number;
  hitRounds: number;
  totalWins: number;
  topPct: number | null;
  snapshot: StrategySnapshot;
}

function countWins(result: BacktestResult): number {
  const r = result.rankCounts;
  return r.rank1 + r.rank2 + r.rank3 + r.rank4 + r.rank5;
}

/** "상위 c%" of the hit-round count against random draws, clamped to 1~99. */
function toTopPct(result: BacktestResult): number | null {
  if (!result.nullStats) return null;
  return Math.max(1, Math.min(99, Math.round(100 * (1 - result.nullStats.percentile))));
}

/** Optimizer result pill: rounds with at least one win out of the tested rounds. */
function hitRoundsPill(result: BacktestResult) {
  return {
    label: '당첨 회차',
    count: result.hitRounds,
    highlight: true,
    text: `당첨 회차 ${result.hitRounds}/${result.testedRounds}`,
  };
}

/** Validation line: what random draws would give for the same games. */
function nullStatsSummary(result: BacktestResult): string {
  if (!result.nullStats) return '';
  const top = toTopPct(result);
  return `무작위 기대 ${result.nullStats.expectedHitRounds.toFixed(1)}회${top !== null ? ` · 상위 ${top}%` : ''}`;
}

const AUTO_SEARCH_FOOTER = '당첨 회차가 많은 순 · 같으면 소액 당첨 안정성 순 · 언제든 중단 가능';

function resultRangeOf(result: BacktestResult | null): { start: number; end: number } | null {
  if (!result || result.details.length === 0) return null;
  const rounds = result.details.map((d) => d.round);
  return { start: Math.min(...rounds), end: Math.max(...rounds) };
}

/**
 * Step 3 lower half: per-slip settings card, validation card (always the real purchase plan),
 * comparison list and the two optimizer modals.
 */
export const BacktestTab: React.FC<BacktestTabProps> = ({
  isPremium = false,
  allDraws,
  includeBonus,
  periodPreset,
  weights,
  enabledMap,
  activePreset,
  customPresets,
  params,
  filterConfig,
  personalInput,
  manualPickHistory,
  purchasePlan,
  resolvedDefaultSlipPresetId,
  onSelectSlipStrategy,
  onOpenSlipCustomModal,
  onOpenSlipNumberModal,
  onToggleSlipAllowDuplicate,
  onApplyOptimizedStrategies,
  onApplyTunedWeights,
  ratioOptimizerOpen,
  onCloseRatioOptimizer,
  onRestoreSettings,
}) => {
  const [testRounds, setTestRounds] = useState(30);
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [resultSnapshot, setResultSnapshot] = useState<StrategySnapshot | null>(null);
  const [comparison, setComparison] = useState<ComparisonItem[]>([]);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [optimizerOpen, setOptimizerOpen] = useState(false);
  const [lastOptimizedResults, setLastOptimizedResults] = useState<LottoOptimizedComboResult[]>([]);
  const [lastRatioResults, setLastRatioResults] = useState<LottoOptimizedRatioResult[]>([]);
  const [lastStrategyCutoff, setLastStrategyCutoff] = useState<number>(0);
  const [lastRatioCutoff, setLastRatioCutoff] = useState<number>(0);
  const [holdoutNotice, setHoldoutNotice] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [customRoundsMode, setCustomRoundsMode] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const runIdRef = useRef(0);
  const validatedStrategyCacheRef = useRef<Map<string, BacktestResult>>(new Map());
  const validatedRatioCacheRef = useRef<Map<string, BacktestResult>>(new Map());

  useBackOverlay(detailModalOpen, () => setDetailModalOpen(false));
  useBackOverlay(optimizerOpen, () => setOptimizerOpen(false));
  useBackOverlay(ratioOptimizerOpen, onCloseRatioOptimizer);

  useEffect(() => {
    return () => {
      runIdRef.current += 1;
    };
  }, []);

  const currentPresetLabel =
    (activePreset === ADAPTIVE_PRESET_ID ? '자동 적응' : '') ||
    PREDICTOR_PRESETS.find((p) => p.id === activePreset)?.label ||
    customPresets.find((cp) => cp.id === activePreset)?.label ||
    '현재 조정 비율';

  const normalizedPersonal = normalizePersonalInput(personalInput);
  const { uniqueA, uniqueB } = getPersonalNumberFrequencies(normalizedPersonal);
  const hasStep1PersonalPicks = uniqueA.length > 0 || uniqueB.length > 0;
  const latestRound = allDraws.length > 0 ? Math.max(...allDraws.map((d) => d.round)) : 0;
  const effectiveBaseStrategy = !hasStep1PersonalPicks
    ? stripPersonalCondenser(weights, enabledMap)
    : { weights, enabledMap };
  // the chosen strategy includes personalCondenser (before it is left out for lack of markings)
  const personalIncluded = usesPersonalCondenser(weights, enabledMap);

  const normalizedPlan = normalizePurchasePlan(purchasePlan);
  const planSlips = normalizedPlan.slips;
  const planSummary = summarizePurchasePlan(normalizedPlan);
  const maxSelectableRounds = Math.max(
    1,
    allDraws.length - Math.min(60, Math.max(20, Math.floor(allDraws.length * 0.25))),
  );

  // Snapshot of the settings that produced the shown result. Taken after the render that shows it,
  // so settings applied together with a result (optimizer apply) are already in the props.
  useEffect(() => {
    if (!result) {
      setResultSnapshot(null);
      return;
    }
    setResultSnapshot(
      captureStrategySnapshot({ weights, enabledMap, activePreset, purchasePlan: normalizedPlan }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  const resolveEffectiveSlips = (targetSlips = normalizedPlan.slips) =>
    !hasStep1PersonalPicks
      ? targetSlips.map((slip) => {
          if (slip.presetId === 'slip-custom' && slip.customWeights && slip.customEnabled) {
            const cleaned = stripPersonalCondenser(slip.customWeights, slip.customEnabled);
            return { ...slip, customWeights: cleaned.weights, customEnabled: cleaned.enabledMap };
          }
          if (slip.presetId && slip.presetId !== 'current') {
            const pObj =
              PREDICTOR_PRESETS.find((p) => p.id === slip.presetId) ||
              customPresets.find((cp) => cp.id === slip.presetId);
            if (pObj && usesPersonalCondenser(pObj.weights, pObj.enabled)) {
              if (pObj.id === 'balanced') {
                const cleaned = stripPersonalCondenser(pObj.weights, pObj.enabled);
                return {
                  ...slip,
                  presetId: 'slip-custom',
                  customWeights: cleaned.weights,
                  customEnabled: cleaned.enabledMap,
                };
              }
              return { ...slip, presetId: 'convergence' };
            }
          }
          return slip;
        })
      : targetSlips;

  const handleRun = async (override?: {
    testRounds?: number;
    weights?: PredictorWeights;
    enabledMap?: PredictorEnabledMap;
    slips?: typeof normalizedPlan.slips;
    notice?: string | null;
    /** Run on draws up to this round (validation range of an optimizer result). */
    endRound?: number;
  }) => {
    const myRunId = runIdRef.current + 1;
    runIdRef.current = myRunId;
    const targetRounds = override?.testRounds ?? testRounds;
    setHoldoutNotice(override?.notice ?? null);
    setRunning(true);
    setProgress({ done: 0, total: targetRounds });

    try {
      const effectiveWeights = override?.weights ?? effectiveBaseStrategy.weights;
      const effectiveEnabled = override?.enabledMap ?? effectiveBaseStrategy.enabledMap;
      const effectiveSlips = resolveEffectiveSlips(override?.slips ?? normalizedPlan.slips);

      const endRound = override?.endRound;
      const runDraws =
        endRound && endRound < latestRound ? allDraws.filter((d) => d.round <= endRound) : allDraws;
      const res = await runWalkForwardBacktestAsync(
        {
          allDraws: runDraws,
          testRoundCount: targetRounds,
          gamesPerRound: planSummary.totalGames,
          includeBonus,
          periodPreset,
          weights: { ...effectiveWeights },
          enabledMap: { ...effectiveEnabled },
          params: { ...params },
          filter: { ...filterConfig },
          personalInput,
          manualPickHistory,
          // always the real purchase plan: slips, groups, fixed/excluded numbers and arrangement
          purchasePlan: {
            slips: effectiveSlips,
            ...(normalizedPlan.arrangement ? { arrangement: normalizedPlan.arrangement } : {}),
          },
          customPresets,
          computeNullStats: true,
          // a ratio override (e.g. applying a search result) is a fixed ratio, never adaptive
          adaptive: !override?.weights && activePreset === ADAPTIVE_PRESET_ID,
        },
        (done, total) => {
          if (runIdRef.current === myRunId) {
            setProgress({ done, total });
          }
        },
        () => runIdRef.current !== myRunId,
      );
      if (!res || runIdRef.current !== myRunId) return;
      setResult(res);
    } finally {
      if (runIdRef.current === myRunId) {
        setRunning(false);
        setProgress(null);
      }
    }
  };

  const describeValidationRange = (endRound: number, rounds: number) =>
    endRound >= latestRound
      ? `최근 ${rounds}회차(${Math.max(1, endRound - rounds + 1)}~${endRound}회)`
      : `${Math.max(1, endRound - rounds + 1)}~${endRound}회`;

  const resultRange = resultRangeOf(result);
  const totalWinningCount = result ? countWins(result) : 0;
  const topPct = result ? toTopPct(result) : null;

  const slipLabels = new Set(planSlips.map((s) => s.presetId ?? 'current'));
  const comparisonName = `${slipLabels.size > 1 ? '용지별 전략' : currentPresetLabel} · ${describeArrangement(
    normalizedPlan.arrangement,
  )}`;

  const addToComparison = () => {
    if (!result || !resultRange || !resultSnapshot) return;
    const strategyName =
      new Set(resultSnapshot.slipStrategies.map((s) => s.presetId ?? 'current')).size > 1
        ? '용지별 전략'
        : (resultSnapshot.activePreset === ADAPTIVE_PRESET_ID ? '자동 적응' : '') ||
          PREDICTOR_PRESETS.find((p) => p.id === resultSnapshot.activePreset)?.label ||
          customPresets.find((cp) => cp.id === resultSnapshot.activePreset)?.label ||
          '현재 조정 비율';
    const item: ComparisonItem = {
      id: `cmp-${Date.now()}`,
      name: `${strategyName} · ${describeArrangement(resultSnapshot.arrangement)}`,
      rangeStart: resultRange.start,
      rangeEnd: resultRange.end,
      testedRounds: result.testedRounds,
      hitRounds: result.hitRounds,
      totalWins: countWins(result),
      topPct: toTopPct(result),
      snapshot: resultSnapshot,
    };
    setComparison((prev) => [item, ...prev].slice(0, MAX_COMPARISON_ITEMS));
  };

  return (
    <>
      <SlipSettingsCard
        isPremium={isPremium}
        planSlips={planSlips}
        planSummary={planSummary}
        weights={weights}
        enabledMap={enabledMap}
        currentPresetLabel={currentPresetLabel}
        customPresets={customPresets}
        resolvedDefaultSlipPresetId={resolvedDefaultSlipPresetId}
        hasStep1PersonalPicks={hasStep1PersonalPicks}
        onSelectSlipStrategy={onSelectSlipStrategy}
        onOpenSlipCustomModal={onOpenSlipCustomModal}
        onOpenSlipNumberModal={onOpenSlipNumberModal}
        onToggleSlipAllowDuplicate={onToggleSlipAllowDuplicate}
        onOpenComboOptimizer={() => setOptimizerOpen(true)}
        comboOptimizerDisabled={running}
      />

      <div className="card">
        <div className="card-header bt-card-header">
          <div>
            <h2 className="step-hero-title">
              <FlaskConical size={20} color="#38bdf8" style={{ flexShrink: 0 }} />
              검증
            </h2>
            <p className="step-hero-desc">
              지금의 구매 계획(용지·그룹·고정수·제외수·번호 배치)으로 과거 회차를 모의실험합니다.
            </p>
          </div>
        </div>

        <div className="bt-run-toolbar">
          <div className="row-wrap" style={{ gap: 10 }}>
            <label className="row-wrap" style={{ fontSize: 12, gap: 6 }}>
              <span>검증 회차:</span>
              <select
                className="input-field"
                value={
                  customRoundsMode || !LOTTO_TEST_ROUND_OPTIONS.some((o) => o.value === testRounds)
                    ? 'custom'
                    : String(testRounds)
                }
                onChange={(e) => {
                  if (e.target.value === 'custom') {
                    setCustomRoundsMode(true);
                  } else {
                    setCustomRoundsMode(false);
                    setTestRounds(Number(e.target.value));
                  }
                }}
              >
                <option value={10}>최근 10회차</option>
                <option value={20}>최근 20회차</option>
                <option value={30}>최근 30회차</option>
                <option value={52}>최근 52회차 (1년)</option>
                <option value={100}>최근 100회차</option>
                <option value="custom">직접 입력</option>
              </select>
              {(customRoundsMode || !LOTTO_TEST_ROUND_OPTIONS.some((o) => o.value === testRounds)) && (
                <span className="row-wrap" style={{ gap: 4 }}>
                  <NumericInput
                    className="input-field"
                    style={{ width: 64, padding: '4px 6px', textAlign: 'center' }}
                    min={1}
                    max={maxSelectableRounds}
                    value={testRounds}
                    defaultValue={1}
                    onChangeValue={(val) => setTestRounds(val)}
                  />
                  <span className="muted">회</span>
                </span>
              )}
            </label>

            <span className="tag tag-blue" style={{ fontSize: 12 }}>
              구매 계획 기준 · 회차당 {planSummary.totalGames}게임 ({planSummary.slipCount}장) ·{' '}
              {describeArrangement(normalizedPlan.arrangement)}
            </span>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            disabled={running}
            onClick={() => void handleRun()}
          >
            {running ? (
              <>
                <Loader2 size={14} className="spin-icon" /> 계산 중...
                {progress && progress.total > 0 ? ` (${progress.done}/${progress.total}회)` : ''}
              </>
            ) : (
              <>
                <Play size={14} /> 백테스트 실행
              </>
            )}
          </button>
        </div>

        {personalIncluded && !hasStep1PersonalPicks && (
          <div className="bt-personal-notice">
            ※ 마킹한 번호가 없어 불운 역전 알고리즘을 빼고 모의실험합니다.
          </div>
        )}

        {holdoutNotice && (
          <div className="banner-info" style={{ marginBottom: 12 }}>
            <span>{holdoutNotice}</span>
          </div>
        )}

        {running && (
          <div className="bt-progress-box">
            <div className="row-wrap" style={{ gap: 8 }}>
              <Loader2 size={15} className="spin-icon" />
              <strong>
                과거 회차 모의실험 계산 중... (
                {progress && progress.total > 0
                  ? `${progress.done} / ${progress.total}회차`
                  : '준비 중'}
                )
              </strong>
            </div>
            {progress && progress.total > 0 && (
              <div className="bt-progress-track">
                <div
                  className="bt-progress-fill"
                  style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }}
                />
              </div>
            )}
          </div>
        )}

        {!result ? (
          <div style={{ padding: 20, textAlign: 'center' }} className="muted">
            <strong>백테스트 실행</strong> 버튼을 눌러 과거 회차 결과를 확인하세요.
          </div>
        ) : (
          <div className="stack-md">
            {resultRange && (
              <div className="row-wrap bt-range-bar" style={{ gap: 8, fontSize: 12 }}>
                <span className="tag tag-blue">
                  검증 구간 {resultRange.start}~{resultRange.end}회
                </span>
                {resultRange.end < latestRound && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={running}
                    onClick={() => void handleRun({ testRounds: result.testedRounds })}
                  >
                    최신 회차 기준으로 다시 실행
                  </button>
                )}
              </div>
            )}
            <div className="bt-summary-box">
              <div className="bt-summary-main">
                <div>
                  <div className="kpi-label">당첨 회차 (5등 이상 1게임 이상)</div>
                  <div className="bt-summary-total">
                    {result.hitRounds} / {result.testedRounds}회
                  </div>
                  {result.nullStats && (
                    <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                      무작위 추첨 기준 기대 {result.nullStats.expectedHitRounds.toFixed(1)}회
                      {topPct !== null ? ` · 상위 ${topPct}%` : ''}
                    </div>
                  )}
                </div>

                <div>
                  <div className="kpi-label">당첨 횟수 (총 {result.totalGames}게임)</div>
                  <div style={{ fontSize: 14, fontWeight: 800, marginTop: 4 }}>
                    {totalWinningCount}회{' '}
                    <span className="muted" style={{ fontSize: 11.5, fontWeight: 600 }}>
                      무작위 기대 {result.expectedWinsRandom.toFixed(1)}회
                    </span>
                  </div>
                </div>

                <div>
                  <div className="kpi-label">총 구매 / 당첨 금액</div>
                  <div style={{ fontSize: 14, fontWeight: 800, marginTop: 4 }}>
                    <span className="muted">{result.totalCost.toLocaleString()}원</span>
                    {' → '}
                    <span style={{ color: result.totalPrize >= result.totalCost ? '#34d399' : '#38bdf8' }}>
                      {result.totalPrize.toLocaleString()}원
                    </span>{' '}
                    <span className="muted" style={{ fontSize: 11.5 }}>
                      ({result.roiPct.toFixed(1)}%)
                    </span>
                  </div>
                </div>

                <div className="bt-rank-chips">
                  {(
                    [
                      ['1등', result.rankCounts.rank1],
                      ['2등', result.rankCounts.rank2],
                      ['3등', result.rankCounts.rank3],
                      ['4등', result.rankCounts.rank4],
                      ['5등', result.rankCounts.rank5],
                    ] as const
                  ).map(([label, count]) => (
                    <span key={label} className="bt-rank-chip">
                      <span className="muted">{label}</span>
                      <strong>{count}</strong>
                    </span>
                  ))}
                </div>
              </div>

              <div className="row-wrap" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="btn"
                  disabled={!resultSnapshot || comparison.length >= MAX_COMPARISON_ITEMS}
                  title={
                    comparison.length >= MAX_COMPARISON_ITEMS
                      ? `비교 목록은 최대 ${MAX_COMPARISON_ITEMS}개입니다. 항목을 지운 뒤 담으세요.`
                      : `${comparisonName} 결과를 비교 목록에 담습니다.`
                  }
                  onClick={addToComparison}
                >
                  <ListPlus size={15} /> 비교에 담기
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setDetailModalOpen(true)}
                >
                  <BarChart3 size={15} /> 자세히 보기
                </button>
              </div>
            </div>
          </div>
        )}

        {comparison.length > 0 && (
          <div className="bt-compare">
            <div className="bt-compare-head">
              <strong>비교 목록</strong>
              <span className="muted">
                {comparison.length}/{MAX_COMPARISON_ITEMS} · 새로고침하면 사라집니다
              </span>
            </div>
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>설정</th>
                    <th>구간</th>
                    <th>당첨 회차</th>
                    <th>당첨 횟수</th>
                    <th>무작위 대비</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {comparison.map((item) => (
                    <tr key={item.id}>
                      <td>{item.name}</td>
                      <td>
                        {item.rangeStart}~{item.rangeEnd}회
                      </td>
                      <td>
                        <strong>{item.hitRounds}</strong>
                        <span className="muted"> / {item.testedRounds}</span>
                      </td>
                      <td>{item.totalWins}회</td>
                      <td>{item.topPct !== null ? `상위 ${item.topPct}%` : '—'}</td>
                      <td>
                        <div className="row-wrap" style={{ gap: 4, justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => onRestoreSettings(item.snapshot)}
                            title="가중치·활성 여부·프리셋·번호 배치·용지별 전략을 이 결과를 낸 설정으로 되돌립니다."
                          >
                            <Undo2 size={13} /> 이 설정 적용
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            aria-label={`${item.name} 비교 항목 삭제`}
                            onClick={() =>
                              setComparison((prev) => prev.filter((c) => c.id !== item.id))
                            }
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {result && (
        <BacktestDetailModal
          open={detailModalOpen}
          result={result}
          totalWinningCount={totalWinningCount}
          onClose={() => setDetailModalOpen(false)}
        />
      )}

      <React.Suspense fallback={null}>
      <StrategyOptimizerModal
        isOpen={optimizerOpen}
        unitName="용지"
        unitCount={planSlips.length}
        latestRound={latestRound}
        drawDates={allDraws}
        hasPersonalMarkings={hasStep1PersonalPicks}
        defaultTestRounds={testRounds}
        testRoundOptions={LOTTO_TEST_ROUND_OPTIONS}
        presetOptions={buildLottoCandidatePresets(customPresets).map((p) => {
          const reqPersonal = usesPersonalCondenser(p.weights, p.enabled);
          return {
            id: p.id,
            label: getPresetDisplayLabel(p.id, p.label, hasStep1PersonalPicks),
            isCustom: p.isCustom,
            requiresPersonal: reqPersonal,
            disabled: isPresetDisabledWithoutPersonal(
              p.id,
              p.weights,
              p.enabled,
              hasStep1PersonalPicks,
            ),
          };
        })}
        titleOverride="자동 용지별 배분"
        subtitleOverride="과거 구간에서 성적이 가장 좋았던 용지별 전략 조합을 찾고, 다른 구간에서 다시 확인합니다. 과거 성적은 다음 추첨 결과와 무관할 수 있습니다."
        footerNoteOverride={AUTO_SEARCH_FOOTER}
        onRunSearch={async (
          selectedPresetIds,
          selectedTestRounds,
          cutoffRound,
          onProg,
          shouldAbort,
        ): Promise<OptimizerRunResponse> => {
          const scopedDraws =
            cutoffRound > 0 ? allDraws.filter((d) => d.round <= cutoffRound) : allDraws;
          const out = await runLottoStrategiesInWorker(
            {
              allDraws: scopedDraws,
              testRoundCount: selectedTestRounds,
              includeBonus,
              periodPreset,
              weights: { ...effectiveBaseStrategy.weights },
              enabledMap: { ...effectiveBaseStrategy.enabledMap },
              params: { ...params },
              filter: { ...filterConfig },
              personalInput,
              manualPickHistory,
              purchasePlan: normalizedPlan,
              customPresets,
              candidatePresetIds: selectedPresetIds,
              excludePersonalPresetsIfEmpty: true,
            },
            onProg,
            shouldAbort,
          );
          if (out.status !== 'completed') return out;
          validatedStrategyCacheRef.current.clear();
          setLastOptimizedResults(out.topResults);
          setLastStrategyCutoff(cutoffRound);
          return {
            status: 'completed',
            mode: out.mode === 'spread_local' ? 'beam_local' : out.mode,
            ...(out.mode === 'spread_local' ? { modeLabel: '분산 배치 기준 용지별 순차 개선' } : {}),
            evaluatedCount: out.evaluatedCount,
            totalPermutations: out.totalPermutations,
            avgBaseHits: out.avgBaseHits,
            elapsedMs: out.elapsedMs,
            abortedEarly: out.abortedEarly,
            items: out.topResults.map((r) => ({
              rank: r.rank,
              presetIds: r.presetIds,
              presetLabels: r.presetLabels,
              tier: r.tier,
              baseHits: r.baseHits,
              avgBaseHits: r.avgBaseHits,
              rankSummaryPills: [
                hitRoundsPill(r.backtestResult),
                { label: '1등', count: r.backtestResult.rankCounts.rank1, highlight: r.backtestResult.rankCounts.rank1 > 0 },
                { label: '2등', count: r.backtestResult.rankCounts.rank2, highlight: r.backtestResult.rankCounts.rank2 > 0 },
                { label: '3등', count: r.backtestResult.rankCounts.rank3, highlight: r.backtestResult.rankCounts.rank3 > 0 },
                { label: '4등', count: r.backtestResult.rankCounts.rank4 },
                { label: '5등', count: r.backtestResult.rankCounts.rank5 },
              ],
              extraSummary: `평균 일치 ${r.backtestResult.avgMatchesPerGame.toFixed(2)}개`,
            })),
          };
        }}
        onValidateItems={async (items, validationRounds, valEndRound): Promise<OptimizerValidationSummary[]> => {
          const targetDraws =
            valEndRound && valEndRound < latestRound
              ? allDraws.filter((d) => d.round <= valEndRound)
              : allDraws;
          const summaries: OptimizerValidationSummary[] = [];
          for (let idx = 0; idx < items.length; idx += 1) {
            const item = items[idx];
            const candPlan: PurchasePlan = {
              ...(normalizedPlan.arrangement ? { arrangement: normalizedPlan.arrangement } : {}),
              slips: resolveEffectiveSlips(
                normalizedPlan.slips.map((slip, sIdx) => ({
                  ...slip,
                  presetId: item.presetIds[sIdx] ?? slip.presetId,
                  customWeights: undefined,
                  customEnabled: undefined,
                })),
              ),
            };
            const btRes = await runWalkForwardBacktestAsync({
              allDraws: targetDraws,
              testRoundCount: validationRounds,
              gamesPerRound: planSummary.totalGames,
              includeBonus,
              periodPreset,
              weights: { ...effectiveBaseStrategy.weights },
              enabledMap: { ...effectiveBaseStrategy.enabledMap },
              params: { ...params },
              filter: { ...filterConfig },
              personalInput,
              manualPickHistory,
              purchasePlan: candPlan,
              customPresets,
              computeNullStats: true,
            });
            if (btRes) {
              validatedStrategyCacheRef.current.set(
                `${idx}:${validationRounds}:${valEndRound ?? latestRound}`,
                btRes,
              );
              summaries.push({
                testedRounds: btRes.testedRounds,
                totalCost: btRes.totalCost,
                totalPrize: btRes.totalPrize,
                roiPct: btRes.roiPct,
                rankSummaryPills: [
                  hitRoundsPill(btRes),
                  { label: '1등', count: btRes.rankCounts.rank1, highlight: btRes.rankCounts.rank1 > 0 },
                  { label: '2등', count: btRes.rankCounts.rank2, highlight: btRes.rankCounts.rank2 > 0 },
                  { label: '3등', count: btRes.rankCounts.rank3, highlight: btRes.rankCounts.rank3 > 0 },
                  { label: '4등', count: btRes.rankCounts.rank4 },
                  { label: '5등', count: btRes.rankCounts.rank5 },
                ],
                extraSummary: [nullStatsSummary(btRes), `평균 일치 ${btRes.avgMatchesPerGame.toFixed(2)}개`]
                  .filter(Boolean)
                  .join(' · '),
              });
            }
          }
          return summaries;
        }}
        onApplyCombo={(rankIdx, presetIds, validatedRounds, valEndRound) => {
          onApplyOptimizedStrategies(presetIds);
          const matched = lastOptimizedResults[rankIdx];
          if (validatedRounds && validatedRounds > 0) {
            setTestRounds(validatedRounds);
            setCustomRoundsMode(!LOTTO_TEST_ROUND_OPTIONS.some((o) => o.value === validatedRounds));
            const valEnd = valEndRound && valEndRound < latestRound ? valEndRound : latestRound;
            const cached = validatedStrategyCacheRef.current.get(
              `${rankIdx}:${validatedRounds}:${valEnd}`,
            );
            const rangeText = describeValidationRange(valEnd, validatedRounds);
            const notice =
              lastStrategyCutoff > 0 && lastStrategyCutoff < latestRound
                ? `${lastStrategyCutoff}회차까지 학습해 찾은 최적 조합을 적용하고, ${rangeText} 검증 결과를 반영했습니다.`
                : `선택한 최적 조합을 적용하고 ${rangeText} 검증 결과를 반영했습니다.`;
            if (cached) {
              setResult(cached);
              setHoldoutNotice(notice);
            } else {
              const nextSlips = normalizedPlan.slips.map((slip, sIdx) => ({
                ...slip,
                presetId: presetIds[sIdx] ?? slip.presetId,
                customWeights: undefined,
                customEnabled: undefined,
              }));
              void handleRun({
                testRounds: validatedRounds,
                slips: nextSlips,
                notice,
                endRound: valEnd,
              });
            }
          } else if (lastStrategyCutoff > 0 && lastStrategyCutoff < latestRound) {
            setResult(null);
            setHoldoutNotice(
              `${lastStrategyCutoff}회차까지 기준으로 찾은 최적 조합이 적용되었습니다. 위 [백테스트 실행]을 눌러 최신 ${
                latestRound - lastStrategyCutoff
              }회차 성과를 검증해 보세요.`,
            );
          } else if (matched) {
            setHoldoutNotice(null);
            setResult(matched.backtestResult);
          }
        }}
        onClose={() => setOptimizerOpen(false)}
      />

      <RatioOptimizerModal
        isOpen={ratioOptimizerOpen}
        kind="lotto"
        latestRound={latestRound}
        drawDates={allDraws}
        hasPersonalMarkings={hasStep1PersonalPicks}
        algorithmOptions={PREDICTOR_LIST.map((p) => ({
          id: p.id,
          label: p.shortName,
          isPersonal: p.id === 'personalCondenser',
        }))}
        defaultTestRounds={50}
        defaultValidationRounds={30}
        defaultSelectedIds={RATIO_SEARCH_DEFAULT_IDS}
        testRoundOptions={LOTTO_TEST_ROUND_OPTIONS}
        defaultGamesPerRound={planSummary.totalGames}
        titleOverride="자동 전략 찾기"
        subtitleOverride="과거 구간에서 성적이 가장 좋았던 알고리즘 비율을 찾고, 다른 구간에서 다시 확인합니다. 과거 성적은 다음 추첨 결과와 무관할 수 있습니다."
        footerNoteOverride={AUTO_SEARCH_FOOTER}
        planSummaryNote={`용지 ${planSlips.length}장 · ${planSummary.totalGames}게임 · ${describeArrangement(
          normalizedPlan.arrangement,
        )} — 모든 용지가 찾은 비율을 쓴다고 보고 계산합니다.`}
        applyNote="적용하면 기본 전략 비율이 바뀌고, 모든 용지의 전략이 '현재 전략'으로 돌아갑니다."
        showNoValidationNote
        onRunSearch={async (
          selectedAlgorithmIds,
          searchConfig,
          onProg,
          shouldAbort,
        ): Promise<RatioOptimizerRunResponse> => {
          const scopedDraws =
            searchConfig.cutoffRound > 0
              ? allDraws.filter((d) => d.round <= searchConfig.cutoffRound)
              : allDraws;
          const out = await runLottoRatiosInWorker(
            {
              allDraws: scopedDraws,
              testRoundCount: searchConfig.testRounds,
              gamesPerRound: planSummary.totalGames,
              includeBonus,
              periodPreset,
              params: { ...params },
              filter: { ...filterConfig },
              personalInput,
              manualPickHistory,
              selectedPredictorIds: selectedAlgorithmIds as PredictorId[],
              purchasePlan: normalizedPlan,
            },
            onProg,
            shouldAbort,
          );
          if (out.status !== 'completed') return out;
          validatedRatioCacheRef.current.clear();
          setLastRatioResults(out.topResults);
          setLastRatioCutoff(searchConfig.cutoffRound);
          return {
            status: 'completed',
            mode: out.mode,
            evaluatedCount: out.evaluatedCount,
            totalTheoreticalCombos: out.totalTheoreticalCombos,
            personalLockedOff: out.personalLockedOff,
            avgBaseHits: out.avgBaseHits,
            elapsedMs: out.elapsedMs,
            abortedEarly: out.abortedEarly,
            items: out.topResults.map((r) => ({
              rank: r.rank,
              weights: r.weights,
              enabledMap: r.enabledMap,
              summaryParts: r.summaryParts,
              tier: r.tier,
              baseHits: r.baseHits,
              avgBaseHits: r.avgBaseHits,
              totalCost: r.backtestResult.totalCost,
              totalPrize: r.backtestResult.totalPrize,
              roiPct: r.backtestResult.roiPct,
              rankSummaryPills: [
                hitRoundsPill(r.backtestResult),
                {
                  label: '1등',
                  count: r.backtestResult.rankCounts.rank1,
                  highlight: r.backtestResult.rankCounts.rank1 > 0,
                },
                {
                  label: '2등',
                  count: r.backtestResult.rankCounts.rank2,
                  highlight: r.backtestResult.rankCounts.rank2 > 0,
                },
                {
                  label: '3등',
                  count: r.backtestResult.rankCounts.rank3,
                  highlight: r.backtestResult.rankCounts.rank3 > 0,
                },
                { label: '4등', count: r.backtestResult.rankCounts.rank4 },
                { label: '5등', count: r.backtestResult.rankCounts.rank5 },
              ],
            })),
          };
        }}
        onValidateItems={async (items, validationRounds, searchCfg, valEndRound): Promise<OptimizerValidationSummary[]> => {
          const targetDraws =
            valEndRound && valEndRound < latestRound
              ? allDraws.filter((d) => d.round <= valEndRound)
              : allDraws;
          const summaries: OptimizerValidationSummary[] = [];
          for (let idx = 0; idx < items.length; idx += 1) {
            const item = items[idx];
            void searchCfg;
            // the plan as it will be after applying: every slip on the found ratio
            const btRes = await runWalkForwardBacktestAsync({
              allDraws: targetDraws,
              testRoundCount: validationRounds,
              gamesPerRound: planSummary.totalGames,
              includeBonus,
              periodPreset,
              weights: item.weights as PredictorWeights,
              enabledMap: item.enabledMap as PredictorEnabledMap,
              params: { ...params },
              filter: { ...filterConfig },
              personalInput,
              manualPickHistory,
              purchasePlan: resetSlipStrategies(normalizedPlan),
              customPresets: [],
              computeNullStats: true,
            });
            if (btRes) {
              validatedRatioCacheRef.current.set(
                `${idx}:${validationRounds}:${valEndRound ?? latestRound}`,
                btRes,
              );
              summaries.push({
                testedRounds: btRes.testedRounds,
                totalCost: btRes.totalCost,
                totalPrize: btRes.totalPrize,
                roiPct: btRes.roiPct,
                rankSummaryPills: [
                  hitRoundsPill(btRes),
                  { label: '1등', count: btRes.rankCounts.rank1, highlight: btRes.rankCounts.rank1 > 0 },
                  { label: '2등', count: btRes.rankCounts.rank2, highlight: btRes.rankCounts.rank2 > 0 },
                  { label: '3등', count: btRes.rankCounts.rank3, highlight: btRes.rankCounts.rank3 > 0 },
                  { label: '4등', count: btRes.rankCounts.rank4 },
                  { label: '5등', count: btRes.rankCounts.rank5 },
                ],
                extraSummary: [nullStatsSummary(btRes), `평균 일치 ${btRes.avgMatchesPerGame.toFixed(2)}개`]
                  .filter(Boolean)
                  .join(' · '),
              });
            }
          }
          return summaries;
        }}
        onApplyRatio={(rankIdx, presetLabel, validatedRounds, valEndRound) => {
          const matched = lastRatioResults[rankIdx];
          if (!matched) return;
          onApplyTunedWeights(matched.weights, matched.enabledMap, presetLabel, {
            resetSlipStrategies: true,
          });
          if (validatedRounds && validatedRounds > 0) {
            setTestRounds(validatedRounds);
            setCustomRoundsMode(!LOTTO_TEST_ROUND_OPTIONS.some((o) => o.value === validatedRounds));
            const valEnd = valEndRound && valEndRound < latestRound ? valEndRound : latestRound;
            const cached = validatedRatioCacheRef.current.get(
              `${rankIdx}:${validatedRounds}:${valEnd}`,
            );
            const rangeText = describeValidationRange(valEnd, validatedRounds);
            const notice =
              lastRatioCutoff > 0 && lastRatioCutoff < latestRound
                ? `${lastRatioCutoff}회차까지 학습해 찾은 최적 비율을 적용하고, ${rangeText} 검증 결과를 반영했습니다.`
                : `선택한 최적 비율을 적용하고 ${rangeText} 검증 결과를 반영했습니다.`;
            if (cached) {
              setResult(cached);
              setHoldoutNotice(notice);
            } else {
              void handleRun({
                testRounds: validatedRounds,
                weights: matched.weights,
                enabledMap: matched.enabledMap,
                slips: resetSlipStrategies(normalizedPlan).slips,
                notice,
                endRound: valEnd,
              });
            }
          } else if (lastRatioCutoff > 0 && lastRatioCutoff < latestRound) {
            setResult(null);
            setHoldoutNotice(
              `${lastRatioCutoff}회차까지 기준으로 찾은 최적 비율이 적용되었습니다. 위 [백테스트 실행]을 눌러 최신 ${
                latestRound - lastRatioCutoff
              }회차 성과를 검증해 보세요.`,
            );
          } else {
            setHoldoutNotice(null);
            setResult(matched.backtestResult);
          }
        }}
        onClose={onCloseRatioOptimizer}
      />
      </React.Suspense>
    </>
  );
};
