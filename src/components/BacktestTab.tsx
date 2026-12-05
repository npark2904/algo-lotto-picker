import React, { useEffect, useRef, useState } from 'react';
import { FlaskConical, Loader2, Play } from 'lucide-react';
import { PREDICTOR_PRESETS } from '../algorithms/registry';
import { runWalkForwardBacktestAsync } from '../analytics/backtest';
import type {
  AlgorithmParams,
  BacktestResult,
  CombinationFilterConfig,
  CustomPreset,
  LottoDraw,
  PredictorEnabledMap,
  PredictorWeights,
} from '../types/lotto';
import { computeStrategyRatios } from '../utils/strategyRatio';
import { LottoBall } from './LottoBall';
import { StrategyDropdown } from './StrategyDropdown';
import {
  StrategyEditorModal,
  type StrategyDraftConfig,
} from './StrategyEditorModal';

interface BacktestTabProps {
  allDraws: LottoDraw[];
  includeBonus: boolean;
  weights: PredictorWeights;
  enabledMap: PredictorEnabledMap;
  activePreset: string;
  customPresets: CustomPreset[];
  params: AlgorithmParams;
  filterConfig: CombinationFilterConfig;
  convergedWindow: number;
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
  convergedWindow,
}) => {
  const [testRounds, setTestRounds] = useState(30);
  const [gamesPerRound, setGamesPerRound] = useState(5);
  const [selectedPresetId, setSelectedPresetId] = useState<string>('current');
  const [customConfig, setCustomConfig] = useState<StrategyDraftConfig | null>(null);
  const [modalDraft, setModalDraft] = useState<StrategyDraftConfig | null>(null);
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const runIdRef = useRef(0);

  useEffect(() => {
    return () => {
      runIdRef.current += 1;
    };
  }, []);

  const [lastRunMeta, setLastRunMeta] = useState<{
    strategyLabel: string;
    ratioSummary: string;
    testedRounds: number;
    gamesPerRound: number;
  } | null>(null);

  const currentPresetLabel =
    PREDICTOR_PRESETS.find((p) => p.id === activePreset)?.label ||
    customPresets.find((p) => p.id === activePreset)?.label ||
    '현재 조정 비율';

  const resolveActiveConfig = (): {
    label: string;
    cfg: StrategyDraftConfig;
  } => {
    if (selectedPresetId === 'slip-custom' && customConfig) {
      return {
        label: '커스텀 (즉석 조정)',
        cfg: customConfig,
      };
    }
    if (selectedPresetId !== 'current') {
      const found =
        PREDICTOR_PRESETS.find((p) => p.id === selectedPresetId) ||
        customPresets.find((cp) => cp.id === selectedPresetId);
      if (found) {
        return {
          label: found.label,
          cfg: {
            weights: { ...found.weights },
            enabled: { ...found.enabled },
            params: { ...params },
            filterConfig: { ...filterConfig },
          },
        };
      }
    }
    return {
      label: `2단계 현재 전략 (${currentPresetLabel})`,
      cfg: {
        weights: { ...weights },
        enabled: { ...enabledMap },
        params: { ...params },
        filterConfig: { ...filterConfig },
      },
    };
  };

  const activeInfo = resolveActiveConfig();
  const ratioInfo = computeStrategyRatios(activeInfo.cfg.weights, activeInfo.cfg.enabled);
  const personalIncluded = Boolean(
    activeInfo.cfg.enabled.personalCondenser &&
      (activeInfo.cfg.weights.personalCondenser ?? 0) > 0,
  );
  const onlyPersonalActive =
    personalIncluded &&
    ratioInfo.activeItems.length === 1 &&
    ratioInfo.activeItems[0].id === 'personalCondenser';

  const openCustomModal = () => {
    setModalDraft({
      weights: { ...activeInfo.cfg.weights },
      enabled: { ...activeInfo.cfg.enabled },
      params: { ...activeInfo.cfg.params },
      filterConfig: { ...activeInfo.cfg.filterConfig },
    });
  };

  const handleSelectStrategy = (nextId: string) => {
    if (nextId === 'slip-custom') {
      openCustomModal();
      return;
    }
    setSelectedPresetId(nextId);
  };

  const handleRun = async () => {
    const myRunId = runIdRef.current + 1;
    runIdRef.current = myRunId;
    const { label, cfg } = resolveActiveConfig();
    const currentRatios = computeStrategyRatios(cfg.weights, cfg.enabled);
    setRunning(true);
    setProgress({ done: 0, total: testRounds });

    try {
      const res = await runWalkForwardBacktestAsync(
        {
          allDraws,
          testRoundCount: testRounds,
          gamesPerRound,
          includeBonus,
          weights: cfg.weights,
          enabledMap: cfg.enabled,
          params: cfg.params,
          filter: cfg.filterConfig,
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
        strategyLabel: label,
        ratioSummary: currentRatios.summaryText,
        testedRounds: res.testedRounds,
        gamesPerRound,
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
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <FlaskConical size={16} color="#38bdf8" /> 과거 회차 모의실험 (백테스트)
            </h2>
            <p className="card-subtitle">
              아래에서 시험할 알고리즘 전략을 고른 뒤 실행하면, 매 과거 회차 직전까지의 데이터만으로
              점수를 계산해 필터 조건을 만족하는 <strong>최고점 상위 조합</strong>으로 적중 성과를
              검증합니다.
            </p>
          </div>
          <div className="row-wrap">
            <div className="row-wrap" style={{ fontSize: 12 }}>
              <span>검증 전략:</span>
              <StrategyDropdown
                value={selectedPresetId}
                onChange={handleSelectStrategy}
                onOpenCustom={openCustomModal}
                currentWeights={weights}
                currentEnabled={enabledMap}
                currentPresetLabel={currentPresetLabel}
                customPresets={customPresets}
                slipCustomWeights={customConfig?.weights}
                slipCustomEnabled={customConfig?.enabled}
                currentOptionLabel={`2단계 현재 전략 (${currentPresetLabel})`}
                ariaLabel="백테스트 검증 전략 선택"
                variant="dark"
              />
            </div>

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
            <label className="row-wrap" style={{ fontSize: 12 }}>
              <span>회차당 게임:</span>
              <select
                className="input-field"
                value={gamesPerRound}
                onChange={(e) => setGamesPerRound(Number(e.target.value))}
              >
                <option value={3}>3게임</option>
                <option value={5}>5게임</option>
                <option value={10}>10게임</option>
              </select>
            </label>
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
        </div>

        <div
          style={{
            marginBottom: 14,
            padding: '10px 13px',
            borderRadius: 10,
            background: 'var(--bg-root)',
            border: '1px solid var(--border-subtle)',
            fontSize: 12,
          }}
          className="stack-sm"
        >
          <div className="row-wrap" style={{ justifyContent: 'space-between', gap: 8 }}>
            <div>
              <strong style={{ color: '#93c5fd' }}>선택된 백테스트 전략: {activeInfo.label}</strong>
              <div className="muted" style={{ marginTop: 2 }}>
                실제 반영 비율: <strong>{ratioInfo.summaryText}</strong>
              </div>
            </div>
            <div className="row-wrap" style={{ gap: 5 }}>
              {ratioInfo.activeItems.map((it) => (
                <span key={it.id} className="tag tag-blue" style={{ fontSize: 11 }}>
                  {it.shortName} {it.effectivePct}%
                </span>
              ))}
            </div>
          </div>

          <div
            style={{
              fontSize: 11.5,
              color: onlyPersonalActive
                ? '#fde68a'
                : personalIncluded
                  ? '#fcd34d'
                  : 'var(--text-secondary)',
              lineHeight: 1.5,
              paddingTop: 4,
              borderTop: '1px solid var(--border-subtle)',
            }}
          >
            {onlyPersonalActive
              ? '※ 내 직감 번호 단독 전략은 과거 회차별 마킹 기록이 없어 백테스트 시 모든 번호가 기본 점수(50점)로만 계산됩니다. 내가 찍은 번호의 과거 적중률은 [정보 → 내 직감 적중 통계] 메뉴에서 확인하세요.'
              : '※ 안내: 선택한 전략에 [내 직감 번호]가 포함된 경우, 과거 회차에는 직감 마킹 이력이 없으므로 백테스트에서는 이를 제외한 나머지 통계 알고리즘 기준으로 점수가 산정됩니다. (직감 번호 적중률은 [정보 → 내 직감 적중 통계] 참고)'}
          </div>
        </div>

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
          <div style={{ padding: 28, textAlign: 'center' }} className="muted">
            검증할 전략을 고른 뒤 상단의 <strong>백테스트 실행</strong> 버튼을 눌러 과거 모의 성과를
            확인해 보세요.
          </div>
        ) : (
          <div className="stack-md">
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
                실행 결과 기준: <strong>{lastRunMeta.strategyLabel}</strong> ({lastRunMeta.ratioSummary})
                {' · '}최근 {lastRunMeta.testedRounds}회차 × 회차당 {lastRunMeta.gamesPerRound}게임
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
                <div className="kpi-label">추천 상위 15개 중 실제 적중</div>
                <div className="kpi-value">{result.avgTop15PoolHits.toFixed(2)}개</div>
                <div className="kpi-note">무작위 기대치 2.00개 (6 × 15/45)</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">당첨 등수 횟수 (총 {result.totalGames}게임)</div>
                <div className="kpi-value" style={{ color: '#34d399' }}>
                  {result.rankCounts.rank1 +
                    result.rankCounts.rank2 +
                    result.rankCounts.rank3 +
                    result.rankCounts.rank4 +
                    result.rankCounts.rank5}
                  회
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

            <div className="data-table-wrap" style={{ maxHeight: 400, overflowY: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>회차</th>
                    <th>실제 당첨 번호</th>
                    <th>상위 15개 중 적중</th>
                    <th>최고 적중 성적</th>
                    <th>최고점 1번 조합 미리보기</th>
                  </tr>
                </thead>
                <tbody>
                  {result.details.map((row) => {
                    const actualSet = new Set(row.actualNumbers);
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
                        <td>{row.top15PoolHits} / 6</td>
                        <td>
                          <span
                            className={`tag ${
                              row.bestMatches >= 3 ? 'tag-emerald' : 'tag-blue'
                            }`}
                          >
                            {row.bestRankLabel}
                          </span>
                        </td>
                        <td>
                          <div className="balls-row" style={{ gap: 6 }}>
                            {row.generatedLines[0]?.map((n) => {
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
        )}
      </div>

      {modalDraft && (
        <StrategyEditorModal
          title="백테스트 커스텀 전략 설정"
          subtitle="백테스트에 사용할 알고리즘 ON/OFF, 가중치 비율, 고급 설정을 직접 조정하세요."
          draft={modalDraft}
          convergedWindow={convergedWindow}
          customPresets={customPresets}
          onChangeDraft={setModalDraft}
          onCancel={() => setModalDraft(null)}
          onApply={() => {
            setCustomConfig({
              weights: { ...modalDraft.weights },
              enabled: { ...modalDraft.enabled },
              params: { ...modalDraft.params },
              filterConfig: { ...modalDraft.filterConfig },
            });
            setSelectedPresetId('slip-custom');
            setModalDraft(null);
          }}
        />
      )}
    </div>
  );
};
