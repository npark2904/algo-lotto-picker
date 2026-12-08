import {
  Ban,
  BarChart3,
  Crown,
  FlaskConical,
  Loader2,
  Pin,
  Play,
  X,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import {
  getPresetDisplayLabel,
  isPresetDisabledWithoutPersonal,
  PREDICTOR_LIST,
  PREDICTOR_PRESETS,
  stripPersonalCondenser,
  usesPersonalCondenser,
} from '../algorithms/registry';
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
  BacktestRoundDetail,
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
} from '../types/lotto';
import { useBackOverlay } from '../utils/backNavigation';
import { getPersonalNumberFrequencies, normalizePersonalInput } from '../utils/personalInput';
import {
  formatSlipGroupsSummary,
  normalizePurchasePlan,
  summarizePurchasePlan,
} from '../utils/purchasePlan';
import { LottoBall } from './LottoBall';
import { NumericInput } from './NumericInput';
import type { SlipNumberTab } from './SlipNumberModal';
import { StrategyDropdown } from './StrategyDropdown';
import type { OptimizerValidationSummary } from './OptimizerScopeFields';
import {
  RatioOptimizerModal,
  type RatioOptimizerRunResponse,
} from './RatioOptimizerModal';
import {
  StrategyOptimizerModal,
  type OptimizerRunResponse,
} from './StrategyOptimizerModal';

interface BacktestTabProps {
  mode: 'tuning' | 'apply';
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
  ) => void;
}

const LOTTO_TEST_ROUND_OPTIONS = [
  { value: 20, label: '최근 20회차' },
  { value: 30, label: '최근 30회차' },
  { value: 52, label: '최근 52회차 (1년)' },
  { value: 100, label: '최근 100회차' },
];

export const BacktestTab: React.FC<BacktestTabProps> = ({
  mode,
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
}) => {
  const isTuningMode = mode === 'tuning';
  const [testRounds, setTestRounds] = useState(30);
  const [gamesPerRound, setGamesPerRound] = useState(5);
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [optimizerOpen, setOptimizerOpen] = useState(false);
  const [ratioOptimizerOpen, setRatioOptimizerOpen] = useState(false);
  const [lastOptimizedResults, setLastOptimizedResults] = useState<LottoOptimizedComboResult[]>([]);
  const [lastRatioResults, setLastRatioResults] = useState<LottoOptimizedRatioResult[]>([]);
  const [lastStrategyCutoff, setLastStrategyCutoff] = useState<number>(0);
  const [lastRatioCutoff, setLastRatioCutoff] = useState<number>(0);
  const [holdoutNotice, setHoldoutNotice] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [customRoundsMode, setCustomRoundsMode] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [hoveredTop15, setHoveredTop15] = useState<{
    row: BacktestRoundDetail;
    top: number;
    left: number;
  } | null>(null);
  const runIdRef = useRef(0);
  const validatedStrategyCacheRef = useRef<Map<string, BacktestResult>>(new Map());
  const validatedRatioCacheRef = useRef<Map<string, BacktestResult>>(new Map());

  useBackOverlay(detailModalOpen, () => setDetailModalOpen(false));
  useBackOverlay(optimizerOpen, () => setOptimizerOpen(false));
  useBackOverlay(ratioOptimizerOpen, () => setRatioOptimizerOpen(false));

  useEffect(() => {
    return () => {
      runIdRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (!hoveredTop15) return;
    const clearHover = () => setHoveredTop15(null);
    window.addEventListener('scroll', clearHover, true);
    window.addEventListener('resize', clearHover);
    return () => {
      window.removeEventListener('scroll', clearHover, true);
      window.removeEventListener('resize', clearHover);
    };
  }, [hoveredTop15]);

  useEffect(() => {
    if (!detailModalOpen) {
      setHoveredTop15(null);
    }
  }, [detailModalOpen]);

  const currentPresetLabel =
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
  const personalIncluded = Boolean(
    effectiveBaseStrategy.enabledMap.personalCondenser &&
      (effectiveBaseStrategy.weights.personalCondenser ?? 0) > 0,
  );

  const normalizedPlan = normalizePurchasePlan(purchasePlan);
  const planSlips = normalizedPlan.slips;
  const planSummary = summarizePurchasePlan(normalizedPlan);
  const maxSelectableRounds = Math.max(
    1,
    allDraws.length - Math.min(60, Math.max(20, Math.floor(allDraws.length * 0.25))),
  );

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

      const res = await runWalkForwardBacktestAsync(
        {
          allDraws,
          testRoundCount: targetRounds,
          gamesPerRound: isTuningMode ? gamesPerRound : planSummary.totalGames,
          includeBonus,
          periodPreset,
          weights: { ...effectiveWeights },
          enabledMap: { ...effectiveEnabled },
          params: { ...params },
          filter: { ...filterConfig },
          personalInput,
          manualPickHistory,
          purchasePlan: isTuningMode ? undefined : { slips: effectiveSlips },
          customPresets,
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

  const totalWinningCount = result
    ? result.rankCounts.rank1 +
      result.rankCounts.rank2 +
      result.rankCounts.rank3 +
      result.rankCounts.rank4 +
      result.rankCounts.rank5
    : 0;

  return (
    <div className="stack-md">
      <div className="card">
        <div className="card-header bt-card-header">
          <div>
            <h2 className={isTuningMode ? 'card-title' : 'step-hero-title'}>
              <FlaskConical size={isTuningMode ? 16 : 20} color="#38bdf8" style={{ flexShrink: 0 }} />
              {isTuningMode ? '알고리즘 성능 테스트' : '4단계: 전략 적용 및 검증'}
            </h2>
            <p className={isTuningMode ? 'card-subtitle' : 'step-hero-desc'}>
              {isTuningMode
                ? '현재 조정한 알고리즘 비율로 과거 회차 당첨률과 금액을 테스트합니다.'
                : '용지별 전략과 고정수·제외수를 지정해 실제 구매 계획 성과를 검증합니다.'}
            </p>
          </div>
        </div>

        {!isTuningMode && (
          <div className="bt-slip-config-section">
            <div className="bt-slip-config-head">
              <div>
                <strong style={{ fontSize: 13, color: '#e2e8f0' }}>
                  용지별 전략 · 고정수 · 제외수 설정
                </strong>
                <span className="muted" style={{ fontSize: 12, marginLeft: 8 }}>
                  총 {planSummary.slipCount}장 · {planSummary.totalGames}게임 (
                  {planSummary.totalBudget.toLocaleString()}원)
                </span>
              </div>
            </div>

            <div className="plan-slips-grid">
              {planSlips.map((slip, sIdx) => {
                const hasExplicitPreset = Boolean(slip.presetId && slip.presetId !== 'current');
                const effectivePresetId = hasExplicitPreset
                  ? (slip.presetId as string)
                  : resolvedDefaultSlipPresetId;
                const effectiveCustomWeights = hasExplicitPreset
                  ? slip.customWeights
                  : (slip.customWeights ?? weights);
                const effectiveCustomEnabled = hasExplicitPreset
                  ? slip.customEnabled
                  : (slip.customEnabled ?? enabledMap);
                const fixedCnt = slip.fixedNumbers?.length ?? 0;
                const excludedCnt = slip.excludedNumbers?.length ?? 0;

                return (
                  <div key={slip.id} className="plan-slip bt-plan-slip-compact">
                    <div className="plan-slip-header">
                      <div className="row-wrap" style={{ gap: 8 }}>
                        <span className="plan-slip-num">{sIdx + 1}</span>
                        <div>
                          <div style={{ fontSize: 13, fontWeight: 800, lineHeight: 1.2 }}>
                            로또 6/45 · {sIdx + 1}번째 용지
                          </div>
                          <div style={{ fontSize: 11, opacity: 0.92 }}>
                            구매 {slip.rows.length}게임 · {(slip.rows.length * 1000).toLocaleString()}
                            원
                          </div>
                        </div>
                      </div>
                      <span className="bt-slip-group-pill">
                        {formatSlipGroupsSummary(slip.rows)}
                      </span>
                    </div>

                    <div className="plan-slip-strategy">
                      <span className="plan-slip-strategy-label">적용 전략</span>
                      <StrategyDropdown
                        value={effectivePresetId}
                        onChange={(nextId) => onSelectSlipStrategy(sIdx, nextId)}
                        onOpenCustom={() => onOpenSlipCustomModal(sIdx)}
                        currentWeights={weights}
                        currentEnabled={enabledMap}
                        currentPresetLabel={currentPresetLabel}
                        customPresets={customPresets}
                        slipCustomWeights={effectiveCustomWeights}
                        slipCustomEnabled={effectiveCustomEnabled}
                        includeCurrentOption={false}
                        hasPersonalMarkings={hasStep1PersonalPicks}
                        ariaLabel={`${sIdx + 1}번째 용지 적용 전략`}
                        variant="paper"
                      />
                    </div>

                    <div className="plan-slip-numbers-bar bt-slip-numbers-compact">
                      <button
                        type="button"
                        className={`plan-slip-num-pill ${fixedCnt > 0 ? 'has-fixed' : ''}`}
                        onClick={() => onOpenSlipNumberModal(sIdx, 'fixed')}
                        title="이 용지에 무조건 포함할 고정수 설정"
                      >
                        <Pin size={12} style={{ flexShrink: 0 }} />
                        <span>고정수 {fixedCnt > 0 ? slip.fixedNumbers!.join(',') : '없음'}</span>
                      </button>
                      <button
                        type="button"
                        className={`plan-slip-num-pill ${excludedCnt > 0 ? 'has-excluded' : ''}`}
                        onClick={() => onOpenSlipNumberModal(sIdx, 'excluded')}
                        title="이 용지에서 완전히 제외할 번호 설정"
                      >
                        <Ban size={12} style={{ flexShrink: 0 }} />
                        <span>
                          제외수 {excludedCnt > 0 ? slip.excludedNumbers!.join(',') : '없음'}
                        </span>
                      </button>
                    </div>

                    <div className="dup-switch-row paper">
                      <span className="dup-switch-label">다른 세트와 같은 번호 허용</span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={Boolean(slip.allowSameNumbersWithOtherSets)}
                        aria-label={`${sIdx + 1}번째 용지 다른 세트와 같은 번호 허용`}
                        className={`dup-switch-btn ${slip.allowSameNumbersWithOtherSets ? 'on' : 'off'}`}
                        onClick={() =>
                          onToggleSlipAllowDuplicate(sIdx, !slip.allowSameNumbersWithOtherSets)
                        }
                      >
                        <span className="dup-switch-track">
                          <span className="dup-switch-thumb" />
                        </span>
                        <span className="dup-switch-state">
                          {slip.allowSameNumbersWithOtherSets ? 'ON' : 'OFF'}
                        </span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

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

            {isTuningMode ? (
              <label className="row-wrap" style={{ fontSize: 12 }}>
                <span>회차당 게임:</span>
                <select
                  className="input-field"
                  value={gamesPerRound}
                  onChange={(e) => setGamesPerRound(Number(e.target.value))}
                >
                  <option value={5}>5게임</option>
                  <option value={10}>10게임</option>
                  <option value={15}>15게임</option>
                  <option value={20}>20게임</option>
                  <option value={25}>25게임</option>
                  <option value={30}>30게임</option>
                  <option value={35}>35게임</option>
                  <option value={40}>40게임</option>
                  <option value={45}>45게임</option>
                  <option value={50}>50게임</option>
                </select>
              </label>
            ) : (
              <span className="tag tag-blue" style={{ fontSize: 12 }}>
                구매 계획 기준 · 회차당 {planSummary.totalGames}게임 ({planSummary.slipCount}장)
              </span>
            )}
          </div>

          <div className="row-wrap" style={{ gap: 8 }}>
            {isPremium &&
              (isTuningMode ? (
                <button
                  type="button"
                  className="btn btn-premium"
                  disabled={running}
                  onClick={() => setRatioOptimizerOpen(true)}
                  title="5% 단위 최적 알고리즘 비율을 백테스트로 탐색합니다 (프리미엄)"
                >
                  <Crown size={14} color="#fbbf24" />
                  AI 최적 비율 찾기
                  <span className="premium-pill">PRO</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-premium"
                  disabled={running}
                  onClick={() => setOptimizerOpen(true)}
                  title="용지별 최적의 프리셋 조합을 백테스트로 탐색합니다 (프리미엄)"
                >
                  <Crown size={14} color="#fbbf24" />
                  AI 최적 조합 찾기
                  <span className="premium-pill">PRO</span>
                </button>
              ))}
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
        </div>

        {personalIncluded && !hasStep1PersonalPicks && (
          <div
            style={{
              marginBottom: 12,
              padding: '8px 12px',
              borderRadius: 8,
              background: 'rgba(245, 158, 11, 0.08)',
              border: '1px solid rgba(245, 158, 11, 0.25)',
              fontSize: 11.5,
              color: '#fde68a',
              lineHeight: 1.5,
            }}
          >
            ※ 번호 뽑기 1단계에서 마킹한 불운 역전 번호가 없어, 백테스트 시 회차별 랜덤 마킹 번호를
            기준으로 모의실험을 진행합니다.
          </div>
        )}

        {holdoutNotice && (
          <div className="banner-info" style={{ marginBottom: 12 }}>
            <span>{holdoutNotice}</span>
          </div>
        )}

        {running && (
          <div
            style={{
              marginBottom: 14,
              padding: '12px 14px',
              borderRadius: 10,
              background: 'rgba(59, 130, 246, 0.1)',
              border: '1px solid rgba(59, 130, 246, 0.35)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              fontSize: 12,
              color: '#bfdbfe',
            }}
          >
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
              <div
                style={{
                  width: 140,
                  height: 7,
                  borderRadius: 999,
                  background: 'rgba(15, 23, 42, 0.7)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${Math.round((progress.done / progress.total) * 100)}%`,
                    height: '100%',
                    background: 'linear-gradient(90deg, #3b82f6, #22d3ee)',
                    transition: 'width 0.12s ease',
                  }}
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
            <div className="bt-summary-box">
              <div className="bt-summary-main">
                <div>
                  <div className="kpi-label">당첨 등수 횟수 (총 {result.totalGames}게임)</div>
                  <div className="bt-summary-total">{totalWinningCount}회 당첨</div>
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
                  <span className="bt-rank-chip">
                    <span className="muted">1등</span>
                    <strong>{result.rankCounts.rank1}</strong>
                  </span>
                  <span className="bt-rank-chip">
                    <span className="muted">2등</span>
                    <strong>{result.rankCounts.rank2}</strong>
                  </span>
                  <span className="bt-rank-chip">
                    <span className="muted">3등</span>
                    <strong>{result.rankCounts.rank3}</strong>
                  </span>
                  <span className="bt-rank-chip">
                    <span className="muted">4등</span>
                    <strong>{result.rankCounts.rank4}</strong>
                  </span>
                  <span className="bt-rank-chip">
                    <span className="muted">5등</span>
                    <strong>{result.rankCounts.rank5}</strong>
                  </span>
                </div>
              </div>

              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setDetailModalOpen(true)}
              >
                <BarChart3 size={15} /> 자세히 보기
              </button>
            </div>
          </div>
        )}
      </div>

      {detailModalOpen && result && (
        <div
          className="strategy-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="과거 회차 모의실험 상세 결과"
          onClick={() => setDetailModalOpen(false)}
        >
          <div
            className="strategy-modal-card"
            style={{ width: 'min(920px, 100%)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="strategy-modal-header">
              <div>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>
                  과거 회차 모의실험 상세 결과
                </h3>
                <p className="muted" style={{ margin: '3px 0 0', fontSize: 12 }}>
                  전체 지표 및 회차별 적중 내역 (후보 15개 수치에 마우스를 올리면 후보 번호를
                  확인할 수 있습니다)
                </p>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setDetailModalOpen(false)}
                aria-label="상세 결과 팝업 닫기"
              >
                <X size={14} />
              </button>
            </div>

            <div className="strategy-modal-body">
              <div className="grid-4">
                <div className="kpi-card">
                  <div className="kpi-label">총 구매 / 당첨 금액</div>
                  <div className="kpi-value" style={{ fontSize: 15, color: '#34d399' }}>
                    {result.totalPrize.toLocaleString()}원
                  </div>
                  <div className="kpi-note">
                    구매 {result.totalCost.toLocaleString()}원 · 회수율 {result.roiPct.toFixed(1)}%
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">게임당 평균 적중</div>
                  <div className="kpi-value" style={{ color: '#38bdf8' }}>
                    {result.avgMatchesPerGame.toFixed(3)}개
                  </div>
                  <div className="kpi-note">
                    완전 무작위(0.80개) 대비 {result.liftPct >= 0 ? '+' : ''}
                    {result.liftPct.toFixed(1)}%
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">추천 후보 15개 중 실제 포함</div>
                  <div className="kpi-value">{result.avgTop15PoolHits.toFixed(2)}개</div>
                  <div className="kpi-note">무작위 기대치 2.00개 (6 × 15/45)</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">당첨 등수 (총 {result.totalGames}게임)</div>
                  <div className="kpi-value" style={{ color: '#34d399' }}>
                    {totalWinningCount}회
                  </div>
                  <div className="kpi-note">
                    1·2등 {result.rankCounts.rank1}/{result.rankCounts.rank2} · 3·4·5등{' '}
                    {result.rankCounts.rank3}/{result.rankCounts.rank4}/{result.rankCounts.rank5}
                  </div>
                </div>
              </div>

              <div
                className="data-table-wrap"
                style={{ maxHeight: 400, overflowY: 'auto' }}
                onScroll={() => setHoveredTop15(null)}
              >
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>회차</th>
                      <th>실제 당첨 번호</th>
                      <th>후보 15개 포함</th>
                      <th>최고 적중 성적</th>
                      <th>최고 적중 조합 미리보기</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.details.map((row) => {
                      const actualSet = new Set(row.actualNumbers);
                      const bestIdx = row.bestLineIndex ?? 0;
                      const bestLine = row.generatedLines[bestIdx] ?? row.generatedLines[0] ?? [];
                      const showPopover = (el: HTMLElement) => {
                        const rect = el.getBoundingClientRect();
                        const popWidth = 324;
                        const popHeight = 178;
                        const left = Math.min(
                          Math.max(12, rect.left - 80),
                          window.innerWidth - popWidth - 12,
                        );
                        const top =
                          rect.bottom + 8 + popHeight > window.innerHeight
                            ? Math.max(12, rect.top - popHeight - 8)
                            : rect.bottom + 8;
                        setHoveredTop15({ row, top, left });
                      };
                      return (
                        <tr key={row.round}>
                          <td>
                            <strong>{row.round}회</strong>
                            <div className="muted" style={{ fontSize: 11 }}>
                              {row.date}
                            </div>
                          </td>
                          <td>
                            <div className="balls-row">
                              {row.actualNumbers.map((n) => (
                                <LottoBall key={n} num={n} size="sm" />
                              ))}
                            </div>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="bt-top15-trigger"
                              onMouseEnter={(e) => showPopover(e.currentTarget)}
                              onMouseLeave={() => setHoveredTop15(null)}
                              onFocus={(e) => showPopover(e.currentTarget)}
                              onBlur={() => setHoveredTop15(null)}
                            >
                              {row.top15PoolHits} / 6
                            </button>
                          </td>
                          <td>
                            <span
                              className={`tag ${row.bestMatches >= 3 ? 'tag-emerald' : 'tag-blue'}`}
                            >
                              {row.bestRankLabel}
                            </span>
                          </td>
                          <td>
                            <div className="balls-row" style={{ gap: 6 }}>
                              {row.generatedLines.length > 1 && (
                                <span
                                  className="muted"
                                  style={{ fontSize: 11, fontWeight: 700, minWidth: 24 }}
                                >
                                  #{bestIdx + 1}
                                </span>
                              )}
                              {bestLine.map((n) => {
                                const isHit = actualSet.has(n);
                                const isBonus = n === row.actualBonus;
                                return (
                                  <LottoBall
                                    key={n}
                                    num={n}
                                    size="sm"
                                    highlight={isHit}
                                    bonusHighlight={isBonus}
                                    dimmed={!isHit && !isBonus}
                                  />
                                );
                              })}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="strategy-modal-footer">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setDetailModalOpen(false)}
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}

      {hoveredTop15 && (
        <div
          className="bt-top15-popover"
          role="tooltip"
          style={{ top: hoveredTop15.top, left: hoveredTop15.left }}
        >
          <div className="bt-top15-popover-head">
            <strong>
              {hoveredTop15.row.round}회 추천 후보 15개 ({hoveredTop15.row.top15PoolHits} / 6개 포함)
            </strong>
          </div>
          <p className="bt-top15-popover-desc">
            알고리즘 점수 상위 15개 번호 중 실제 당첨번호가 몇 개 포함되었는지 보여줍니다.
          </p>
          <div className="bt-top15-popover-balls">
            {hoveredTop15.row.top15Numbers.map((n) => {
              const isHit = hoveredTop15.row.actualNumbers.includes(n);
              const isBonus = n === hoveredTop15.row.actualBonus;
              return (
                <LottoBall
                  key={n}
                  num={n}
                  size="sm"
                  highlight={isHit}
                  bonusHighlight={isBonus}
                  dimmed={!isHit && !isBonus}
                />
              );
            })}
          </div>
        </div>
      )}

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
            mode: out.mode,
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
            });
            if (btRes) {
              validatedStrategyCacheRef.current.set(`${idx}:${validationRounds}`, btRes);
              summaries.push({
                testedRounds: btRes.testedRounds,
                totalCost: btRes.totalCost,
                totalPrize: btRes.totalPrize,
                roiPct: btRes.roiPct,
                rankSummaryPills: [
                  { label: '1등', count: btRes.rankCounts.rank1, highlight: btRes.rankCounts.rank1 > 0 },
                  { label: '2등', count: btRes.rankCounts.rank2, highlight: btRes.rankCounts.rank2 > 0 },
                  { label: '3등', count: btRes.rankCounts.rank3, highlight: btRes.rankCounts.rank3 > 0 },
                  { label: '4등', count: btRes.rankCounts.rank4 },
                  { label: '5등', count: btRes.rankCounts.rank5 },
                ],
                extraSummary: `평균 일치 ${btRes.avgMatchesPerGame.toFixed(2)}개 · 후보15 평균 ${btRes.avgTop15PoolHits.toFixed(2)}개`,
              });
            }
          }
          return summaries;
        }}
        onApplyCombo={(rankIdx, presetIds, validatedRounds) => {
          onApplyOptimizedStrategies(presetIds);
          const matched = lastOptimizedResults[rankIdx];
          if (validatedRounds && validatedRounds > 0) {
            setTestRounds(validatedRounds);
            setCustomRoundsMode(!LOTTO_TEST_ROUND_OPTIONS.some((o) => o.value === validatedRounds));
            const cached = validatedStrategyCacheRef.current.get(`${rankIdx}:${validatedRounds}`);
            const notice =
              lastStrategyCutoff > 0 && lastStrategyCutoff < latestRound
                ? `${lastStrategyCutoff}회차까지 학습해 찾은 최적 조합을 적용하고, 최근 ${validatedRounds}회차 검증 결과를 반영했습니다.`
                : `선택한 최적 조합을 적용하고 최근 ${validatedRounds}회차 검증 결과를 반영했습니다.`;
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
        defaultTestRounds={testRounds}
        testRoundOptions={LOTTO_TEST_ROUND_OPTIONS}
        defaultGamesPerRound={gamesPerRound}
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
              gamesPerRound: searchConfig.gamesPerRound,
              includeBonus,
              periodPreset,
              params: { ...params },
              filter: { ...filterConfig },
              personalInput,
              manualPickHistory,
              selectedPredictorIds: selectedAlgorithmIds as PredictorId[],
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
            const btRes = await runWalkForwardBacktestAsync({
              allDraws: targetDraws,
              testRoundCount: validationRounds,
              gamesPerRound: searchCfg.gamesPerRound,
              includeBonus,
              periodPreset,
              weights: item.weights as PredictorWeights,
              enabledMap: item.enabledMap as PredictorEnabledMap,
              params: { ...params },
              filter: { ...filterConfig },
              personalInput,
              manualPickHistory,
              customPresets: [],
            });
            if (btRes) {
              validatedRatioCacheRef.current.set(`${idx}:${validationRounds}`, btRes);
              summaries.push({
                testedRounds: btRes.testedRounds,
                totalCost: btRes.totalCost,
                totalPrize: btRes.totalPrize,
                roiPct: btRes.roiPct,
                rankSummaryPills: [
                  { label: '1등', count: btRes.rankCounts.rank1, highlight: btRes.rankCounts.rank1 > 0 },
                  { label: '2등', count: btRes.rankCounts.rank2, highlight: btRes.rankCounts.rank2 > 0 },
                  { label: '3등', count: btRes.rankCounts.rank3, highlight: btRes.rankCounts.rank3 > 0 },
                  { label: '4등', count: btRes.rankCounts.rank4 },
                  { label: '5등', count: btRes.rankCounts.rank5 },
                ],
                extraSummary: `평균 일치 ${btRes.avgMatchesPerGame.toFixed(2)}개 · 후보15 평균 ${btRes.avgTop15PoolHits.toFixed(2)}개`,
              });
            }
          }
          return summaries;
        }}
        onApplyRatio={(rankIdx, presetLabel, validatedRounds) => {
          const matched = lastRatioResults[rankIdx];
          if (!matched) return;
          onApplyTunedWeights(matched.weights, matched.enabledMap, presetLabel);
          if (validatedRounds && validatedRounds > 0) {
            setTestRounds(validatedRounds);
            setCustomRoundsMode(!LOTTO_TEST_ROUND_OPTIONS.some((o) => o.value === validatedRounds));
            const cached = validatedRatioCacheRef.current.get(`${rankIdx}:${validatedRounds}`);
            const notice =
              lastRatioCutoff > 0 && lastRatioCutoff < latestRound
                ? `${lastRatioCutoff}회차까지 학습해 찾은 최적 비율을 적용하고, 최근 ${validatedRounds}회차 검증 결과를 반영했습니다.`
                : `선택한 최적 비율을 적용하고 최근 ${validatedRounds}회차 검증 결과를 반영했습니다.`;
            if (cached) {
              setResult(cached);
              setHoldoutNotice(notice);
            } else {
              void handleRun({
                testRounds: validatedRounds,
                weights: matched.weights,
                enabledMap: matched.enabledMap,
                notice,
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
        onClose={() => setRatioOptimizerOpen(false)}
      />
    </div>
  );
};
