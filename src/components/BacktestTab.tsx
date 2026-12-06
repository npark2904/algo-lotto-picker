import React, { useEffect, useRef, useState } from 'react';
import { Ban, BarChart3, FlaskConical, Info, Loader2, Pin, Play, Power, X } from 'lucide-react';
import { PREDICTOR_PRESETS } from '../algorithms/registry';
import { runWalkForwardBacktestAsync } from '../analytics/backtest';
import type {
  AlgorithmParams,
  BacktestResult,
  BacktestRoundDetail,
  CombinationFilterConfig,
  CustomPreset,
  LottoDraw,
  PersonalCondenserInput,
  PredictorEnabledMap,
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
import { computeStrategyRatios } from '../utils/strategyRatio';
import { LottoBall } from './LottoBall';
import type { SlipNumberTab } from './SlipNumberModal';
import { StrategyDropdown } from './StrategyDropdown';

interface BacktestTabProps {
  allDraws: LottoDraw[];
  includeBonus: boolean;
  weights: PredictorWeights;
  enabledMap: PredictorEnabledMap;
  activePreset: string;
  customPresets: CustomPreset[];
  params: AlgorithmParams;
  filterConfig: CombinationFilterConfig;
  personalInput: PersonalCondenserInput;
  purchasePlan: PurchasePlan;
  resolvedDefaultSlipPresetId: string;
  unappliedTestMode: boolean;
  onChangeUnappliedTestMode: (next: boolean) => void;
  onSelectSlipStrategy: (slipIdx: number, presetId: string) => void;
  onOpenSlipCustomModal: (slipIdx: number) => void;
  onOpenSlipNumberModal: (slipIdx: number, tab: SlipNumberTab) => void;
}

export const BacktestTab: React.FC<BacktestTabProps> = ({
  allDraws,
  includeBonus,
  weights,
  enabledMap,
  activePreset,
  customPresets,
  params,
  filterConfig,
  personalInput,
  purchasePlan,
  resolvedDefaultSlipPresetId,
  unappliedTestMode,
  onChangeUnappliedTestMode,
  onSelectSlipStrategy,
  onOpenSlipCustomModal,
  onOpenSlipNumberModal,
}) => {
  const [testRounds, setTestRounds] = useState(30);
  const [gamesPerRound, setGamesPerRound] = useState(5);
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [hoveredTop15, setHoveredTop15] = useState<{
    row: BacktestRoundDetail;
    top: number;
    left: number;
  } | null>(null);
  const runIdRef = useRef(0);

  useBackOverlay(detailModalOpen, () => setDetailModalOpen(false));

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

  const [lastRunMeta, setLastRunMeta] = useState<{
    strategyLabel: string;
    ratioSummary: string;
    testedRounds: number;
    gamesPerRound: number;
    planSummaryLabel: string;
  } | null>(null);

  const currentPresetLabel =
    PREDICTOR_PRESETS.find((p) => p.id === activePreset)?.label ||
    customPresets.find((cp) => cp.id === activePreset)?.label ||
    '현재 조정 비율';

  const ratioInfo = computeStrategyRatios(weights, enabledMap);
  const personalIncluded = Boolean(
    enabledMap.personalCondenser && (weights.personalCondenser ?? 0) > 0,
  );
  const normalizedPersonal = normalizePersonalInput(personalInput);
  const { uniqueA, uniqueB } = getPersonalNumberFrequencies(normalizedPersonal);
  const hasStep1PersonalPicks = uniqueA.length > 0 || uniqueB.length > 0;

  const normalizedPlan = normalizePurchasePlan(purchasePlan);
  const planSlips = normalizedPlan.slips;
  const planSummary = summarizePurchasePlan(normalizedPlan);

  const handleRun = async () => {
    const myRunId = runIdRef.current + 1;
    runIdRef.current = myRunId;
    const currentRatios = computeStrategyRatios(weights, enabledMap);
    const strategyLabel = currentPresetLabel;
    setRunning(true);
    setProgress({ done: 0, total: testRounds });

    try {
      const res = await runWalkForwardBacktestAsync(
        {
          allDraws,
          testRoundCount: testRounds,
          gamesPerRound: unappliedTestMode ? gamesPerRound : planSummary.totalGames,
          includeBonus,
          weights: { ...weights },
          enabledMap: { ...enabledMap },
          params: { ...params },
          filter: { ...filterConfig },
          personalInput,
          purchasePlan: unappliedTestMode ? undefined : normalizedPlan,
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
      setLastRunMeta({
        strategyLabel,
        ratioSummary: currentRatios.summaryText,
        testedRounds: res.testedRounds,
        gamesPerRound: res.gamesPerRound,
        planSummaryLabel: unappliedTestMode
          ? `구매 계획 미적용 · 회차당 ${res.gamesPerRound}게임 (동일 전략 단독 조합)`
          : `구매 계획 적용 (${planSummary.slipCount}장 · 회차당 ${res.gamesPerRound}게임)`,
      });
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
            <h2 className="card-title">
              <FlaskConical size={16} color="#38bdf8" style={{ flexShrink: 0 }} /> 전략 적용 및
              사전 검증 (과거 회차 모의실험)
            </h2>
            <p className="card-subtitle">
              2단계에서 구성한 <strong>용지별 전략과 고정수·제외수</strong>를 지정하고, 과거
              회차 기준 모의실험으로 실제 구매 계획의 적중 성과를 검증합니다.
            </p>
          </div>
          <div className="bt-header-actions">
            {!unappliedTestMode ? (
              <button
                type="button"
                className="btn btn-sm bt-mode-toggle-btn"
                onClick={() => onChangeUnappliedTestMode(true)}
                title="구매 계획과 무관하게 현재 전략만으로 순수 테스트합니다"
              >
                <FlaskConical size={15} style={{ flexShrink: 0 }} />
                <span>구매 계획 미적용 테스트</span>
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-sm btn-amber bt-mode-toggle-btn"
                onClick={() => onChangeUnappliedTestMode(false)}
              >
                <Power size={15} style={{ flexShrink: 0 }} />
                <span>구매 계획 테스트 종료</span>
              </button>
            )}
          </div>
        </div>

        {unappliedTestMode ? (
          <div className="bt-unapplied-guide">
            <div className="row-wrap" style={{ justifyContent: 'space-between', gap: 10 }}>
              <div className="row-wrap" style={{ gap: 8 }}>
                <Info size={16} color="#fbbf24" />
                <strong style={{ color: '#fde68a', fontSize: 13.5 }}>
                  구매 계획 미적용 테스트 모드 진행 중
                </strong>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-amber"
                onClick={() => onChangeUnappliedTestMode(false)}
              >
                <Power size={13} /> 구매 계획 테스트 종료
              </button>
            </div>
            <p style={{ margin: '6px 0 0', fontSize: 12.5, color: '#e2e8f0', lineHeight: 1.55 }}>
              2단계에서 만든 구매 계획(용지 수·그룹 복사·용지별 전략·고정수·제외수)을 모두
              제외하고, 위에서 선택한 <strong>{currentPresetLabel} ({ratioInfo.summaryText})</strong>{' '}
              전략 하나만을 모든 게임에 동일하게 적용해 순수 전략 성능을 테스트합니다.
              <br />
              <span style={{ color: '#fcd34d' }}>
                ※ 이 모드에서는 하단의 이전/다음 단계 이동이 잠금 처리됩니다. 테스트를 마치려면{' '}
                <strong>구매 계획 테스트 종료</strong> 버튼을 눌러 주세요.
              </span>
            </p>
          </div>
        ) : (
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
              <span className="muted" style={{ fontSize: 11.5 }}>
                위 3단계 설정이 기본 적용되며, 용지별로 다르게 지정할 수 있습니다.
              </span>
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
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="bt-run-toolbar">
          <div className="row-wrap" style={{ gap: 10 }}>
            <label className="row-wrap" style={{ fontSize: 12 }}>
              <span>검증 회차:</span>
              <select
                className="input-field"
                value={testRounds}
                onChange={(e) => setTestRounds(Number(e.target.value))}
              >
                <option value={20}>최근 20회차</option>
                <option value={30}>최근 30회차</option>
                <option value={52}>최근 52회차 (1년)</option>
                <option value={100}>최근 100회차</option>
              </select>
            </label>

            {unappliedTestMode ? (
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
                </select>
              </label>
            ) : (
              <span className="tag tag-blue" style={{ fontSize: 12 }}>
                구매 계획 기준 · 회차당 {planSummary.totalGames}게임 ({planSummary.slipCount}장)
              </span>
            )}
          </div>

          <button type="button" className="btn btn-primary" disabled={running} onClick={handleRun}>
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
          <div style={{ padding: 22, textAlign: 'center' }} className="muted">
            {unappliedTestMode ? (
              <>
                상단의 <strong>백테스트 실행</strong> 버튼을 눌러 구매 계획 없이 현재 전략만의 순수
                성과를 확인해 보세요.
              </>
            ) : (
              <>
                위에서 용지별 전략과 고정수·제외수를 확인한 뒤 <strong>백테스트 실행</strong> 버튼을
                눌러 과거 당첨 성과를 검증해 보세요.
              </>
            )}
          </div>
        ) : (
          <div className="stack-md">
            {lastRunMeta && (
              <div
                style={{
                  padding: '9px 13px',
                  borderRadius: 8,
                  background: 'rgba(16, 185, 129, 0.1)',
                  border: '1px solid rgba(16, 185, 129, 0.3)',
                  fontSize: 12.5,
                  color: '#a7f3d0',
                  lineHeight: 1.5,
                }}
              >
                실행 결과 기준: <strong>{lastRunMeta.strategyLabel}</strong> ({lastRunMeta.ratioSummary})
                {' · '}최근 {lastRunMeta.testedRounds}회차 × {lastRunMeta.planSummaryLabel}
              </div>
            )}

            <div className="bt-summary-box">
              <div className="bt-summary-main">
                <div>
                  <div className="kpi-label">당첨 등수 횟수 (총 {result.totalGames}게임)</div>
                  <div className="bt-summary-total">{totalWinningCount}회 당첨</div>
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
              {lastRunMeta && (
                <div
                  style={{
                    padding: '8px 12px',
                    borderRadius: 8,
                    background: 'rgba(16, 185, 129, 0.1)',
                    border: '1px solid rgba(16, 185, 129, 0.3)',
                    fontSize: 12,
                    color: '#a7f3d0',
                  }}
                >
                  실행 결과 기준: <strong>{lastRunMeta.strategyLabel}</strong> (
                  {lastRunMeta.ratioSummary}){' · '}최근 {lastRunMeta.testedRounds}회차 ×{' '}
                  {lastRunMeta.planSummaryLabel}
                </div>
              )}

              <div className="grid-4">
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
                  <div className="kpi-label">당첨 등수 횟수 (총 {result.totalGames}게임)</div>
                  <div className="kpi-value" style={{ color: '#34d399' }}>
                    {totalWinningCount}회
                  </div>
                  <div className="kpi-note">
                    3등 {result.rankCounts.rank3} · 4등 {result.rankCounts.rank4} · 5등{' '}
                    {result.rankCounts.rank5}
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">1·2등 적중</div>
                  <div className="kpi-value">
                    {result.rankCounts.rank1} / {result.rankCounts.rank2}
                  </div>
                  <div className="kpi-note">검증 구간 {result.testedRounds}회차 기준</div>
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
    </div>
  );
};
