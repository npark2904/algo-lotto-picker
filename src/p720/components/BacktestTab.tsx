import React, { useEffect, useRef, useState } from 'react';
import { Ban, BarChart3, FlaskConical, Info, Loader2, Pin, Play, Power, X } from 'lucide-react';
import { PREDICTOR_PRESETS } from '../algorithms/registry';
import { runWalkForwardBacktestAsync } from '../analytics/backtest';
import {
  DIGIT_POS_LABELS,
  DIGIT_POSITIONS,
  type CustomPreset,
  type PensionAlgorithmParams,
  type PensionBacktestResult,
  type PensionDraw,
  type PensionFilterConfig,
  type PensionPersonalInput,
  type PredictorEnabledMap,
  type PredictorWeights,
  type PurchasePlan,
} from '../types/p720';
import { useBackOverlay } from '../../utils/backNavigation';
import { formatKrwCompact } from '../utils/pensionRules';
import { normalizePersonalInput } from '../utils/personalInput';
import { normalizePurchasePlan, summarizePurchasePlan } from '../utils/purchasePlan';
import { computeStrategyRatios } from '../utils/strategyRatio';
import { PensionTicketRow } from './PensionTicketRow';
import type { SlotNumberTab } from './SlotNumberModal';
import { StrategyDropdown } from './StrategyDropdown';

interface BacktestTabProps {
  allDraws: PensionDraw[];
  includeBonus: boolean;
  weights: PredictorWeights;
  enabledMap: PredictorEnabledMap;
  activePreset: string;
  customPresets: CustomPreset[];
  params: PensionAlgorithmParams;
  filterConfig: PensionFilterConfig;
  personalInput: PensionPersonalInput;
  purchasePlan: PurchasePlan;
  resolvedDefaultSlotPresetId: string;
  unappliedTestMode: boolean;
  onChangeUnappliedTestMode: (next: boolean) => void;
  onSelectSlotStrategy: (slotIdx: number, presetId: string) => void;
  onOpenSlotCustomModal: (slotIdx: number) => void;
  onOpenSlotNumberModal: (slotIdx: number, tab: SlotNumberTab) => void;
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
  resolvedDefaultSlotPresetId,
  unappliedTestMode,
  onChangeUnappliedTestMode,
  onSelectSlotStrategy,
  onOpenSlotCustomModal,
  onOpenSlotNumberModal,
}) => {
  const [testRounds, setTestRounds] = useState(40);
  const [combosPerRound, setCombosPerRound] = useState(2);
  const [unitMode, setUnitMode] = useState<'allGroupsSet' | 'singleTicket'>('allGroupsSet');
  const [result, setResult] = useState<PensionBacktestResult | null>(null);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const runIdRef = useRef(0);

  useBackOverlay(detailModalOpen, () => setDetailModalOpen(false));

  useEffect(() => {
    return () => {
      runIdRef.current += 1;
    };
  }, []);

  const [lastRunMeta, setLastRunMeta] = useState<{
    strategyLabel: string;
    ratioSummary: string;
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
  const normPersonal = normalizePersonalInput(personalInput);
  const hasPersonalPicks = normPersonal.gamesA.length > 0 || normPersonal.gamesB.length > 0;

  const normPlan = normalizePurchasePlan(purchasePlan);
  const planSummary = summarizePurchasePlan(normPlan);

  const handleRun = async () => {
    const myRunId = runIdRef.current + 1;
    runIdRef.current = myRunId;
    setRunning(true);
    setProgress({ done: 0, total: testRounds });

    try {
      const res = await runWalkForwardBacktestAsync(
        {
          allDraws,
          testRoundCount: testRounds,
          combosPerRound: unappliedTestMode ? combosPerRound : planSummary.totalDistinctCombos,
          unitMode,
          includeBonus,
          weights: { ...weights },
          enabledMap: { ...enabledMap },
          params: { ...params },
          filter: { ...filterConfig },
          personalInput,
          purchasePlan: unappliedTestMode ? undefined : normPlan,
          customPresets,
        },
        (done, total) => {
          if (runIdRef.current === myRunId) setProgress({ done, total });
        },
        () => runIdRef.current !== myRunId,
      );
      if (!res || runIdRef.current !== myRunId) return;
      setResult(res);
      setLastRunMeta({
        strategyLabel: currentPresetLabel,
        ratioSummary: ratioInfo.summaryText,
        planSummaryLabel: unappliedTestMode
          ? `구매 계획 미적용 · 회차당 ${res.combosPerRound}조합 (${unitMode === 'allGroupsSet' ? '모든조 세트' : '낱장'})`
          : `구매 계획 적용 (${planSummary.slotCount}개 항목 · 회차당 ${res.ticketsPerRound}매)`,
      });
    } finally {
      if (runIdRef.current === myRunId) {
        setRunning(false);
        setProgress(null);
      }
    }
  };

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
              과거 추첨 이력에서 미래 데이터를 절대 참조하지 않는 Strictly Causal 방식으로
              ROI·끝자리 적중률(7등 10% / 6등 1%)·자리별 Top-3 적중률을 검증합니다.
            </p>
          </div>
          <div className="bt-header-actions">
            {!unappliedTestMode ? (
              <button
                type="button"
                className="btn btn-sm bt-mode-toggle-btn"
                onClick={() => onChangeUnappliedTestMode(true)}
              >
                <FlaskConical size={15} />
                <span>구매 계획 미적용 테스트</span>
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-sm btn-amber bt-mode-toggle-btn"
                onClick={() => onChangeUnappliedTestMode(false)}
              >
                <Power size={15} />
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
              현재 전략 <strong>{currentPresetLabel} ({ratioInfo.summaryText})</strong>만으로 순수
              백테스트를 실행합니다.
            </p>
          </div>
        ) : (
          <div className="bt-slip-config-section">
            <div className="bt-slip-config-head">
              <div className="row-wrap" style={{ gap: 8 }}>
                <strong style={{ fontSize: 13.5, color: '#f1f5f9' }}>
                  구매 항목별 전략 · 고정/제외 숫자 지정
                </strong>
                <span className="tag tag-blue">
                  총 {planSummary.slotCount}항목 · {planSummary.totalSheets}매 (
                  {planSummary.totalBudget.toLocaleString()}원)
                </span>
              </div>
            </div>

            <div className="grid-2">
              {normPlan.slots.map((slot, sIdx) => {
                const effPresetId =
                  !slot.presetId || slot.presetId === 'current'
                    ? resolvedDefaultSlotPresetId
                    : slot.presetId;
                const fixedCount =
                  (slot.fixedDigits?.filter((x) => x !== null).length ?? 0) +
                  (slot.fixedGroup !== undefined && slot.fixedGroup !== null ? 1 : 0);
                const exCount =
                  (slot.excludedByPos?.reduce((a, arr) => a + arr.length, 0) ?? 0) +
                  (slot.excludedGroups?.length ?? 0);

                return (
                  <div key={slot.id} className="p720-slot-card">
                    <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                      <strong style={{ fontSize: 13, color: '#fde68a' }}>
                        {sIdx + 1}번 항목 ·{' '}
                        {slot.mode === 'allGroupsSet' ? '모든 조 5장 세트' : '낱장 구매'} ×{' '}
                        {slot.count}
                      </strong>
                      <span className="tag tag-emerald" style={{ fontSize: 11 }}>
                        {(slot.count * (slot.mode === 'allGroupsSet' ? 5000 : 1000)).toLocaleString()}원
                      </span>
                    </div>

                    <div className="row-wrap" style={{ justifyContent: 'space-between', gap: 6 }}>
                      <StrategyDropdown
                        value={effPresetId}
                        onChange={(pid) => onSelectSlotStrategy(sIdx, pid)}
                        onOpenCustom={() => onOpenSlotCustomModal(sIdx)}
                        currentWeights={weights}
                        currentEnabled={enabledMap}
                        currentPresetLabel={currentPresetLabel}
                        customPresets={customPresets}
                        slotCustomWeights={slot.customWeights}
                        slotCustomEnabled={slot.customEnabled}
                        includeCurrentOption={false}
                        ariaLabel={`${sIdx + 1}번 항목 적용 전략`}
                        variant="dark"
                      />
                      <div className="row-wrap" style={{ gap: 4 }}>
                        <button
                          type="button"
                          className={`btn btn-sm ${fixedCount > 0 ? 'btn-primary' : ''}`}
                          onClick={() => onOpenSlotNumberModal(sIdx, 'fixed')}
                        >
                          <Pin size={11} /> 고정{fixedCount > 0 ? `(${fixedCount})` : ''}
                        </button>
                        <button
                          type="button"
                          className={`btn btn-sm ${exCount > 0 ? 'btn-danger' : ''}`}
                          onClick={() => onOpenSlotNumberModal(sIdx, 'excluded')}
                        >
                          <Ban size={11} /> 제외{exCount > 0 ? `(${exCount})` : ''}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="bt-run-toolbar">
          <div className="row-wrap" style={{ fontSize: 12, gap: 10 }}>
            <div className="row-wrap" style={{ gap: 6 }}>
              <span className="muted">검증 회차:</span>
              {[20, 40, 80, 120, 200].map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  className={`btn btn-sm ${testRounds === cnt ? 'btn-primary' : ''}`}
                  onClick={() => setTestRounds(cnt)}
                >
                  최근 {cnt}회
                </button>
              ))}
            </div>

            {unappliedTestMode && (
              <div className="row-wrap" style={{ gap: 6 }}>
                <span className="muted">단위:</span>
                <select
                  className="input-field"
                  style={{ width: 115, padding: '4px 6px' }}
                  value={unitMode}
                  onChange={(e) =>
                    setUnitMode(
                      e.target.value === 'singleTicket' ? 'singleTicket' : 'allGroupsSet',
                    )
                  }
                >
                  <option value="allGroupsSet">모든 조 세트</option>
                  <option value="singleTicket">낱장</option>
                </select>
                <input
                  type="number"
                  className="input-field"
                  style={{ width: 56, padding: '4px 6px', textAlign: 'center' }}
                  min={1}
                  max={15}
                  value={combosPerRound}
                  onChange={(e) =>
                    setCombosPerRound(Math.max(1, Math.min(15, Number(e.target.value) || 1)))
                  }
                />
                <span className="muted">조합/회</span>
              </div>
            )}
          </div>

          <button
            type="button"
            className="btn btn-primary"
            disabled={running}
            onClick={handleRun}
            style={{ marginLeft: 'auto' }}
          >
            {running ? <Loader2 size={15} className="spin-icon" /> : <Play size={15} />}
            {running
              ? `검증 중... (${progress?.done ?? 0}/${progress?.total ?? testRounds}회)`
              : '모의실험 실행'}
          </button>
        </div>

        {personalIncluded && (
          <div
            className="muted"
            style={{ fontSize: 11.5, marginBottom: result ? 12 : 0, color: '#cbd5e1' }}
          >
            {hasPersonalPicks
              ? '※ 1단계 직감 픽이 랜덤 자리 마스크 커버링 + 비선택 자리 역전 회피로 백테스트에 함께 반영됩니다.'
              : '※ 1단계 직감 픽이 비어 있어 회차별 가상 직감 1개를 시드 생성해 랜덤 자리 마스크 커버링을 검증합니다.'}
          </div>
        )}

        {result && (
          <div className="stack-sm">
            {lastRunMeta && (
              <div className="row-wrap" style={{ justifyContent: 'space-between', fontSize: 12 }}>
                <div className="row-wrap" style={{ gap: 6 }}>
                  <span className="tag tag-emerald">전략: {lastRunMeta.strategyLabel}</span>
                  <span className="tag tag-blue">{lastRunMeta.planSummaryLabel}</span>
                </div>
                <span className="muted">{lastRunMeta.ratioSummary}</span>
              </div>
            )}

            <div className="bt-summary-box">
              <div className="bt-summary-main">
                <div>
                  <div className="kpi-label">총 회수율 (ROI)</div>
                  <div className="bt-summary-total">
                    {result.roiPct.toFixed(1)}%{' '}
                    <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>
                      ({formatKrwCompact(result.totalPrize)} / {formatKrwCompact(result.totalCost)})
                    </span>
                  </div>
                </div>
                <div>
                  <div className="kpi-label">7등(끝1) · 6등(끝2) 적중률</div>
                  <div style={{ fontSize: 13.5, fontWeight: 700, marginTop: 4 }}>
                    7등 {result.rank7HitRatePct}%{' '}
                    <span className="muted">(기대 10%, {result.rank7LiftPct >= 0 ? '+' : ''}{result.rank7LiftPct}%)</span>
                    {' · '}6등 {result.rank6HitRatePct}%
                  </div>
                </div>
                <div>
                  <div className="kpi-label">자리별 Top-3 적중</div>
                  <div style={{ fontSize: 13.5, fontWeight: 700, marginTop: 4 }}>
                    평균 {result.avgTop3PosHits} / 6자리{' '}
                    <span className="muted">(랜덤 1.80자리)</span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setDetailModalOpen(true)}
              >
                <BarChart3 size={14} /> 회차별 상세 ({result.testedRounds}회)
              </button>
            </div>

            <div className="bt-rank-chips">
              <span className="bt-rank-chip">
                1등 <strong>{result.rankCounts.rank1}</strong>
              </span>
              <span className="bt-rank-chip">
                2등 <strong>{result.rankCounts.rank2}</strong>
              </span>
              <span className="bt-rank-chip">
                보너스 <strong>{result.rankCounts.bonus}</strong>
              </span>
              <span className="bt-rank-chip">
                3등 <strong>{result.rankCounts.rank3}</strong>
              </span>
              <span className="bt-rank-chip">
                4등 <strong>{result.rankCounts.rank4}</strong>
              </span>
              <span className="bt-rank-chip">
                5등 <strong>{result.rankCounts.rank5}</strong>
              </span>
              <span className="bt-rank-chip">
                6등 <strong>{result.rankCounts.rank6}</strong>
              </span>
              <span className="bt-rank-chip">
                7등 <strong>{result.rankCounts.rank7}</strong>
              </span>
              {DIGIT_POSITIONS.map((pos) => (
                <span key={pos} className="bt-rank-chip" style={{ fontSize: 11.5 }}>
                  {DIGIT_POS_LABELS[pos]} Top3: <strong>{result.posTop3Rates[pos]}%</strong>
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {detailModalOpen && result && (
        <div
          className="strategy-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="백테스트 회차별 상세"
          onClick={() => setDetailModalOpen(false)}
        >
          <div
            className="strategy-modal-card"
            style={{ width: 'min(920px, 100%)', maxHeight: '88vh' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="strategy-modal-header">
              <div>
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800 }}>
                  백테스트 회차별 상세 ({result.testedRounds}회)
                </h3>
                <div className="muted" style={{ fontSize: 12 }}>
                  노란 테두리는 직감 마스크가 유지된 자릿수, 초록 외곽선은 끝자리 당첨 일치입니다.
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setDetailModalOpen(false)}
                aria-label="닫기"
              >
                <X size={14} />
              </button>
            </div>
            <div className="strategy-modal-body" style={{ overflowY: 'auto' }}>
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>회차</th>
                      <th>실제 1등 번호</th>
                      <th>예측 생성 번호</th>
                      <th>최고 결과</th>
                      <th>회차 당첨금</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.details.map((row) => (
                      <tr key={row.round}>
                        <td>
                          <strong>{row.round}회</strong>
                          <div className="muted" style={{ fontSize: 10 }}>
                            Top3 {row.top3PosHits}/6
                          </div>
                        </td>
                        <td>
                          <PensionTicketRow
                            group={row.actualGroup}
                            digits={row.actualDigits}
                            size="sm"
                          />
                        </td>
                        <td>
                          <div className="stack-xs">
                            {row.generatedTickets.map((gt, idx) => (
                              <PensionTicketRow
                                key={idx}
                                group={gt.group}
                                digits={gt.digits}
                                size="sm"
                                maskedPositions={gt.maskedPositions}
                                actualDigits={row.actualDigits}
                                actualGroup={row.actualGroup}
                                highlightMode="suffix"
                              />
                            ))}
                          </div>
                        </td>
                        <td>
                          <span
                            className={`tag ${
                              row.roundPrize > 0 ? 'tag-emerald' : 'tag-blue'
                            }`}
                          >
                            {row.bestRankLabel}
                          </span>
                        </td>
                        <td style={{ fontWeight: 700, color: row.roundPrize > 0 ? '#34d399' : '#94a3b8' }}>
                          {row.roundPrize.toLocaleString()}원
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
