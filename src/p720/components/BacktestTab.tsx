import {
  BarChart3,
  Crown,
  FlaskConical,
  Loader2,
  Play,
  X,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { NumericInput } from '../../components/NumericInput';
import type { OptimizerValidationSummary } from '../../components/OptimizerScopeFields';
import {
  RatioOptimizerModal,
  type RatioOptimizerRunResponse,
} from '../../components/RatioOptimizerModal';
import { useBackOverlay } from '../../utils/backNavigation';
import {
  PREDICTOR_LIST,
  stripPersonalCondenser,
} from '../algorithms/registry';
import { runWalkForwardBacktestAsync } from '../analytics/backtest';
import { summarizeEnd2Hits, type P720OptimizedRatioResult } from '../analytics/ratioOptimizer';
import { runP720RatiosParallel } from '../../workers/p720RatioSearchParallel';
import {
  DIGIT_POS_LABELS,
  DIGIT_POSITIONS,
  type CustomPreset,
  type ManualPensionPickRecord,
  type PensionAlgorithmParams,
  type PensionBacktestResult,
  type PensionDraw,
  type PensionFilterConfig,
  type PensionPersonalInput,
  type PeriodPreset,
  type PredictorEnabledMap,
  type PredictorId,
  type PredictorWeights,
  type PurchasePlan,
} from '../types/p720';
import { normalizePersonalInput } from '../utils/personalInput';
import { normalizePurchasePlan, summarizePurchasePlan } from '../utils/purchasePlan';
import { PensionTicketRow } from './PensionTicketRow';

interface BacktestTabProps {
  isPremium?: boolean;
  allDraws: PensionDraw[];
  includeBonus: boolean;
  periodPreset: Exclude<PeriodPreset, 'custom'>;
  weights: PredictorWeights;
  enabledMap: PredictorEnabledMap;
  customPresets: CustomPreset[];
  params: PensionAlgorithmParams;
  filterConfig: PensionFilterConfig;
  personalInput: PensionPersonalInput;
  manualPickHistory: ManualPensionPickRecord[];
  purchasePlan: PurchasePlan;
  onApplyTunedWeights: (
    weights: PredictorWeights,
    enabledMap: PredictorEnabledMap,
    presetLabel?: string,
  ) => void;
}

const AUTO_SEARCH_FOOTER = '6등 이상 당첨 회차가 많은 순 · 차이가 작으면 단순한 비율 · 언제든 중단 가능';

/** Optimizer result pill: rounds in which a ticket matched the last 2 digits or more. */
function hitRoundsPill(result: PensionBacktestResult) {
  const hits = summarizeEnd2Hits(result.details).hitRounds;
  return {
    label: '6등 이상 당첨 회차',
    count: hits,
    highlight: true,
    text: `6등 이상 당첨 회차 ${hits}/${result.testedRounds}`,
  };
}

const P720_TEST_ROUND_OPTIONS = [
  { value: 20, label: '최근 20회' },
  { value: 40, label: '최근 40회' },
  { value: 80, label: '최근 80회' },
  { value: 120, label: '최근 120회' },
  { value: 200, label: '최근 200회' },
];

export const BacktestTab: React.FC<BacktestTabProps> = ({
  isPremium = false,
  allDraws,
  includeBonus,
  periodPreset,
  weights,
  enabledMap,
  customPresets,
  params,
  filterConfig,
  personalInput,
  manualPickHistory,
  purchasePlan,
  onApplyTunedWeights,
}) => {
  const [testRounds, setTestRounds] = useState(40);
  const [result, setResult] = useState<PensionBacktestResult | null>(null);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [ratioOptimizerOpen, setRatioOptimizerOpen] = useState(false);
  const [lastRatioResults, setLastRatioResults] = useState<P720OptimizedRatioResult[]>([]);
  const [lastRatioCutoff, setLastRatioCutoff] = useState<number>(0);
  const [holdoutNotice, setHoldoutNotice] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [customRoundsMode, setCustomRoundsMode] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const runIdRef = useRef(0);
  const validatedRatioCacheRef = useRef<Map<string, PensionBacktestResult>>(new Map());

  useBackOverlay(detailModalOpen, () => setDetailModalOpen(false));
  useBackOverlay(ratioOptimizerOpen, () => setRatioOptimizerOpen(false));

  useEffect(() => {
    return () => {
      runIdRef.current += 1;
    };
  }, []);

  const normPersonal = normalizePersonalInput(personalInput);
  const hasPersonalPicks = normPersonal.gamesA.length > 0 || normPersonal.gamesB.length > 0;
  const latestRound = allDraws.length > 0 ? Math.max(...allDraws.map((d) => d.round)) : 0;
  const effectiveBaseStrategy = !hasPersonalPicks
    ? stripPersonalCondenser(weights, enabledMap)
    : { weights, enabledMap };
  const personalIncluded = Boolean(
    effectiveBaseStrategy.enabledMap.personalCondenser &&
      (effectiveBaseStrategy.weights.personalCondenser ?? 0) > 0,
  );

  const normPlan = normalizePurchasePlan(purchasePlan);
  const planSummary = summarizePurchasePlan(normPlan);
  // the ratio search follows the purchase plan: its main unit and up to 15 tickets per round
  const planUnitMode: 'allGroupsSet' | 'singleTicket' = normPlan.slots.some(
    (slot) => slot.mode === 'allGroupsSet',
  )
    ? 'allGroupsSet'
    : 'singleTicket';
  const planSearchCombos = Math.max(1, Math.min(15, planSummary.totalDistinctCombos));
  const maxSelectableRounds = Math.max(
    1,
    allDraws.length - Math.min(80, Math.max(30, Math.floor(allDraws.length * 0.25))),
  );

  const handleRun = async (override?: {
    testRounds?: number;
    weights?: PredictorWeights;
    enabledMap?: PredictorEnabledMap;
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

      const res = await runWalkForwardBacktestAsync(
        {
          allDraws,
          testRoundCount: targetRounds,
          combosPerRound: planSummary.totalDistinctCombos,
          unitMode: planUnitMode,
          includeBonus,
          periodPreset,
          weights: { ...effectiveWeights },
          enabledMap: { ...effectiveEnabled },
          params: { ...params },
          filter: { ...filterConfig },
          personalInput,
          manualPickHistory,
          purchasePlan: normPlan,
          customPresets,
        },
        (done, total) => {
          if (runIdRef.current === myRunId) setProgress({ done, total });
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

  return (
    <div className="stack-md">
      <div className="card">
        <div className="card-header bt-card-header">
          <div>
            <h2 className="step-hero-title">
              <FlaskConical size={20} color="#38bdf8" style={{ flexShrink: 0 }} />
              구매 계획 검증
            </h2>
            <p className="step-hero-desc">
              2단계 구매 계획({planSummary.slotCount}항목 · {planSummary.totalSheets}매 ·{' '}
              {planSummary.totalBudget.toLocaleString()}원)으로 과거 회차에 샀다면 어땠을지 확인합니다.
            </p>
          </div>
        </div>

        <div className="bt-run-toolbar">
          <div className="row-wrap" style={{ fontSize: 12, gap: 10 }}>
            <label className="row-wrap" style={{ gap: 6 }}>
              <span className="muted">검증 회차:</span>
              <select
                className="input-field"
                value={
                  customRoundsMode || !P720_TEST_ROUND_OPTIONS.some((o) => o.value === testRounds)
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
                {P720_TEST_ROUND_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
                <option value="custom">직접 입력</option>
              </select>
              {(customRoundsMode || !P720_TEST_ROUND_OPTIONS.some((o) => o.value === testRounds)) && (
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

          </div>

          <div className="row-wrap" style={{ gap: 8, marginLeft: 'auto' }}>
            {isPremium && (
              <button
                type="button"
                className="btn btn-premium"
                disabled={running}
                onClick={() => setRatioOptimizerOpen(true)}
                title="알고리즘 비율을 여러 가지로 바꿔 과거 회차에 대 보고, 성적이 좋았던 비율을 골라 줍니다"
              >
                <Crown size={14} color="#fbbf24" />
                자동 전략 찾기
                <span className="premium-pill">PRO</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={running}
              onClick={() => void handleRun()}
            >
              {running ? <Loader2 size={15} className="spin-icon" /> : <Play size={15} />}
              {running
                ? `검증 중... (${progress?.done ?? 0}/${progress?.total ?? testRounds}회)`
                : '모의실험 실행'}
            </button>
          </div>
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

        {holdoutNotice && (
          <div className="banner-info" style={{ marginBottom: 12 }}>
            <span>{holdoutNotice}</span>
          </div>
        )}

        {result && (
          <div className="stack-sm">
            <div className="bt-summary-box">
              <div className="bt-summary-main">
                <div>
                  <div className="kpi-label">총 구매 / 당첨 금액</div>
                  <div className="bt-summary-total">
                    <span className="muted" style={{ fontSize: 13 }}>
                      {result.totalCost.toLocaleString()}원
                    </span>
                    {' → '}
                    <span style={{ color: result.totalPrize >= result.totalCost ? '#34d399' : '#38bdf8' }}>
                      {result.totalPrize.toLocaleString()}원
                    </span>{' '}
                    <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>
                      (회수율 {result.roiPct.toFixed(1)}%)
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

      <RatioOptimizerModal
        isOpen={ratioOptimizerOpen}
        kind="p720"
        latestRound={latestRound}
        drawDates={allDraws}
        hasPersonalMarkings={hasPersonalPicks}
        algorithmOptions={PREDICTOR_LIST.map((p) => ({
          id: p.id,
          label: p.shortName,
          isPersonal: p.id === 'personalCondenser',
        }))}
        defaultTestRounds={testRounds}
        testRoundOptions={P720_TEST_ROUND_OPTIONS}
        defaultUnitMode={planUnitMode}
        defaultCombosPerRound={planSearchCombos}
        defaultValidationRounds={30}
        titleOverride="자동 전략 찾기"
        subtitleOverride="과거 구간에서 성적이 가장 좋았던 알고리즘 비율을 찾고, 다른 구간에서 다시 확인합니다."
        footerNoteOverride={AUTO_SEARCH_FOOTER}
        planSummaryNote={`구매 계획 기준 · 회차당 ${planSearchCombos}조합`}
        applyNote="적용하면 점수 전략의 알고리즘 비율이 바뀝니다."
        resultWording={{
          abortedSuffix: '만으로 성적이 좋았던 비율을 골랐습니다.',
          presetPrefix: '찾은 비율',
          startLabel: '비율 찾기 시작',
        }}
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
          const out = await runP720RatiosParallel(
            {
              allDraws: scopedDraws,
              testRoundCount: searchConfig.testRounds,
              combosPerRound: searchConfig.combosPerRound,
              unitMode: searchConfig.unitMode,
              includeBonus,
              periodPreset,
              params: { ...params },
              filter: { ...filterConfig },
              personalInput,
              manualPickHistory,
              selectedPredictorIds: selectedAlgorithmIds as PredictorId[],
              customPresets,
              preferSimpleRatios: true,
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
                {
                  label: '4등',
                  count: r.backtestResult.rankCounts.rank4,
                  highlight: r.backtestResult.rankCounts.rank4 > 0,
                },
                { label: '5등', count: r.backtestResult.rankCounts.rank5 },
                { label: '6등', count: r.backtestResult.rankCounts.rank6 },
                { label: '7등', count: r.backtestResult.rankCounts.rank7 },
                { label: '보너스', count: r.backtestResult.rankCounts.bonus },
              ],
            })),
            baselines: (out.singleBaselines ?? []).map((b) => ({
              label: b.label,
              trainHitRounds: b.hitRounds,
              trainRounds: b.testedRounds,
              item: {
                rank: 0,
                weights: b.weights,
                enabledMap: b.enabledMap,
                summaryParts: [{ id: b.id, label: b.label, weight: 100 }],
                tier: 1 as const,
                baseHits: 0,
                avgBaseHits: 0,
                totalCost: 0,
                totalPrize: 0,
                roiPct: 0,
                rankSummaryPills: [],
              },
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
              combosPerRound: searchCfg.combosPerRound,
              unitMode: searchCfg.unitMode,
              includeBonus,
              periodPreset,
              weights: item.weights as PredictorWeights,
              enabledMap: item.enabledMap as PredictorEnabledMap,
              params: { ...params },
              filter: { ...filterConfig },
              personalInput,
              manualPickHistory,
              customPresets,
            });
            if (btRes) {
              validatedRatioCacheRef.current.set(`${idx}:${validationRounds}`, btRes);
              summaries.push({
                testedRounds: btRes.testedRounds,
                hitRounds: summarizeEnd2Hits(btRes.details).hitRounds,
                totalCost: btRes.totalCost,
                totalPrize: btRes.totalPrize,
                roiPct: btRes.roiPct,
                rankSummaryPills: [
                  hitRoundsPill(btRes),
                  { label: '1등', count: btRes.rankCounts.rank1, highlight: btRes.rankCounts.rank1 > 0 },
                  { label: '2등', count: btRes.rankCounts.rank2, highlight: btRes.rankCounts.rank2 > 0 },
                  { label: '3등', count: btRes.rankCounts.rank3, highlight: btRes.rankCounts.rank3 > 0 },
                  { label: '4등', count: btRes.rankCounts.rank4, highlight: btRes.rankCounts.rank4 > 0 },
                  { label: '5등', count: btRes.rankCounts.rank5 },
                  { label: '6등', count: btRes.rankCounts.rank6 },
                  { label: '7등', count: btRes.rankCounts.rank7 },
                  { label: '보너스', count: btRes.rankCounts.bonus },
                ],
                extraSummary: `7등 적중률 ${btRes.rank7HitRatePct}% · 자리 Top3 평균 ${btRes.avgTop3PosHits}/6`,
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
            setCustomRoundsMode(!P720_TEST_ROUND_OPTIONS.some((o) => o.value === validatedRounds));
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
              `${lastRatioCutoff}회차까지 기준으로 찾은 최적 비율이 적용되었습니다. 위 [모의실험 실행]을 눌러 최신 ${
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
