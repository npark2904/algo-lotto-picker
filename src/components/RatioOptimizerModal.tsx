import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  FlaskConical,
  Loader2,
  Play,
  Sliders,
  Square,
  X,
} from 'lucide-react';
import { formatDurationCompact } from '../utils/optimizerTiming';
import {
  computeMinValidCutoff,
  type DrawDatePoint,
  OptimizerScopeFields,
  type OptimizerValidationSummary,
} from './OptimizerScopeFields';

export interface RatioAlgorithmOption {
  id: string;
  label: string;
  isPersonal?: boolean;
}

export interface RatioOptimizerProgressState {
  phase: 'benchmark' | 'precompute' | 'search' | 'validate';
  percent: number;
  done: number;
  total: number;
  detail: string;
  elapsedMs?: number;
  estimatedRemainingMs?: number;
  evaluatedCount?: number;
}

export interface RatioResultCardItem {
  rank: number;
  weights: Record<string, number>;
  enabledMap: Record<string, boolean>;
  summaryParts: { id: string; label: string; weight: number }[];
  tier: 1 | 2;
  baseHits: number;
  avgBaseHits: number;
  totalCost: number;
  totalPrize: number;
  roiPct: number;
  rankSummaryPills: { label: string; count: number; highlight?: boolean }[];
}

export type RatioOptimizerRunResponse =
  | {
      status: 'completed';
      mode: 'exhaustive' | 'zoom_grid';
      evaluatedCount: number;
      totalTheoreticalCombos: number;
      personalLockedOff: boolean;
      avgBaseHits: number;
      elapsedMs: number;
      abortedEarly?: boolean;
      items: RatioResultCardItem[];
    }
  | {
      status: 'timeout_predicted';
      estimatedSeconds: number;
      totalTheoreticalCombos: number;
      message: string;
    }
  | {
      status: 'aborted';
    };

export interface RatioOptimizerSearchConfig {
  testRounds: number;
  cutoffRound: number;
  gamesPerRound: number;
  unitMode: 'allGroupsSet' | 'singleTicket';
  combosPerRound: number;
}

interface RatioOptimizerModalProps {
  isOpen: boolean;
  kind: 'lotto' | 'p720';
  latestRound: number;
  drawDates?: DrawDatePoint[];
  hasPersonalMarkings: boolean;
  algorithmOptions: RatioAlgorithmOption[];
  defaultTestRounds: number;
  testRoundOptions: { value: number; label: string }[];
  defaultGamesPerRound?: number;
  defaultUnitMode?: 'allGroupsSet' | 'singleTicket';
  defaultCombosPerRound?: number;
  onRunSearch: (
    selectedAlgorithmIds: string[],
    searchConfig: RatioOptimizerSearchConfig,
    onProgress: (p: RatioOptimizerProgressState) => void,
    shouldAbort: () => boolean,
  ) => Promise<RatioOptimizerRunResponse>;
  onValidateItems?: (
    items: RatioResultCardItem[],
    validationRounds: number,
    searchConfig: RatioOptimizerSearchConfig,
  ) => Promise<OptimizerValidationSummary[]>;
  onApplyRatio: (
    rankIdx: number,
    presetLabel?: string,
    validatedRounds?: number,
  ) => void;
  onClose: () => void;
}

const PHASE_LABELS: Record<RatioOptimizerProgressState['phase'], string> = {
  benchmark: '속도 측정 중',
  precompute: '원시 점수 캐싱 중',
  search: '비율 탐색 중',
  validate: '최종 검증 중',
};

const MODE_LABELS: Record<'exhaustive' | 'zoom_grid', string> = {
  exhaustive: '5% 단위 100% 완전 탐색',
  zoom_grid: '2단 격자 줌인 탐색 (10% → 5%)',
};

const VALIDATION_QUICK_OPTIONS = [10, 20, 30, 52];

export const RatioOptimizerModal: React.FC<RatioOptimizerModalProps> = ({
  isOpen,
  kind,
  latestRound,
  drawDates = [],
  hasPersonalMarkings,
  algorithmOptions,
  defaultTestRounds,
  testRoundOptions,
  defaultGamesPerRound = 5,
  defaultUnitMode = 'allGroupsSet',
  defaultCombosPerRound = 2,
  onRunSearch,
  onValidateItems,
  onApplyRatio,
  onClose,
}) => {
  const minValidCutoff = computeMinValidCutoff(latestRound);
  const [modalSearchRounds, setModalSearchRounds] = useState<number>(defaultTestRounds);
  const [cutoffRound, setCutoffRound] = useState<number>(() =>
    Math.max(minValidCutoff + 5, latestRound - 20),
  );
  const [modalGamesPerRound, setModalGamesPerRound] = useState<number>(defaultGamesPerRound);
  const [modalUnitMode, setModalUnitMode] = useState<'allGroupsSet' | 'singleTicket'>(
    defaultUnitMode,
  );
  const [modalCombosPerRound, setModalCombosPerRound] = useState<number>(defaultCombosPerRound);
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    algorithmOptions
      .filter((a) => !a.isPersonal || hasPersonalMarkings)
      .map((a) => a.id),
  );
  const [running, setRunning] = useState(false);
  const [abortRequested, setAbortRequested] = useState(false);
  const [abortedNotice, setAbortedNotice] = useState<string | null>(null);
  const [progress, setProgress] = useState<RatioOptimizerProgressState | null>(null);
  const [timeoutNotice, setTimeoutNotice] = useState<{
    estimatedSeconds: number;
    message: string;
  } | null>(null);
  const [completed, setCompleted] = useState<
    Extract<RatioOptimizerRunResponse, { status: 'completed' }> | null
  >(null);
  const [lastSearchConfig, setLastSearchConfig] = useState<RatioOptimizerSearchConfig | null>(null);
  const [validationRounds, setValidationRounds] = useState<number>(20);
  const [validating, setValidating] = useState(false);
  const [validationResults, setValidationResults] = useState<OptimizerValidationSummary[] | null>(
    null,
  );
  const [presetDrafts, setPresetDrafts] = useState<Record<number, string>>({});
  const abortRef = useRef(false);

  useEffect(() => {
    if (isOpen) {
      setSelectedIds((prev) => {
        const validSet = new Set(
          algorithmOptions
            .filter((a) => !a.isPersonal || hasPersonalMarkings)
            .map((a) => a.id),
        );
        const kept = prev.filter((id) => validSet.has(id));
        if (kept.length > 0) return kept;
        return Array.from(validSet);
      });
    } else {
      abortRef.current = true;
      setRunning(false);
      setAbortRequested(false);
    }
  }, [isOpen, algorithmOptions, hasPersonalMarkings]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !running) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, running, onClose]);

  if (!isOpen) return null;

  const toggleAlgorithm = (opt: RatioAlgorithmOption) => {
    if (running) return;
    if (opt.isPersonal && !hasPersonalMarkings) return;
    setSelectedIds((prev) => {
      if (prev.includes(opt.id)) {
        if (prev.length <= 1) return prev;
        return prev.filter((x) => x !== opt.id);
      }
      return [...prev, opt.id];
    });
  };

  const effectiveCutoffRound = Math.max(
    Math.min(latestRound, minValidCutoff + 5),
    Math.min(latestRound, cutoffRound || latestRound),
  );
  const plannedHoldoutRounds = Math.max(0, latestRound - effectiveCutoffRound);

  const runValidation = async (
    items: RatioResultCardItem[],
    roundsToTest: number,
    cfg: RatioOptimizerSearchConfig,
  ) => {
    if (!onValidateItems || items.length === 0) return;
    setValidating(true);
    try {
      const summaries = await onValidateItems(items, roundsToTest, cfg);
      setValidationResults(summaries);
    } finally {
      setValidating(false);
    }
  };

  const handleStart = async () => {
    if (running || selectedIds.length === 0) return;
    abortRef.current = false;
    setAbortRequested(false);
    setAbortedNotice(null);
    setRunning(true);
    setTimeoutNotice(null);
    setCompleted(null);
    setValidationResults(null);
    setPresetDrafts({});

    const searchCfg: RatioOptimizerSearchConfig = {
      testRounds: modalSearchRounds,
      cutoffRound: effectiveCutoffRound,
      gamesPerRound: modalGamesPerRound,
      unitMode: modalUnitMode,
      combosPerRound: modalCombosPerRound,
    };

    setProgress({
      phase: 'precompute',
      percent: 2,
      done: 0,
      total: 1,
      detail: '탐색 준비 중...',
      elapsedMs: 0,
    });

    try {
      const res = await onRunSearch(
        selectedIds,
        searchCfg,
        (p) => setProgress(p),
        () => abortRef.current,
      );
      if (res.status === 'timeout_predicted') {
        setTimeoutNotice({
          estimatedSeconds: res.estimatedSeconds,
          message: res.message,
        });
      } else if (res.status === 'aborted') {
        setAbortedNotice(
          '탐색 후보를 계산하기 전에 중단되어 추천 결과를 만들 수 없었습니다. 다시 시도해 주세요.',
        );
      } else if (res.status === 'completed') {
        setCompleted(res);
        setLastSearchConfig(searchCfg);
        const initialValRounds = plannedHoldoutRounds > 0 ? plannedHoldoutRounds : 20;
        setValidationRounds(initialValRounds);
        if (onValidateItems && plannedHoldoutRounds > 0) {
          void runValidation(res.items, initialValRounds, searchCfg);
        }
      }
    } finally {
      setRunning(false);
      setAbortRequested(false);
    }
  };

  const effectiveSelected = selectedIds.filter((id) => {
    const opt = algorithmOptions.find((a) => a.id === id);
    return opt ? !opt.isPersonal || hasPersonalMarkings : false;
  });

  void testRoundOptions;
  const maxValRounds = Math.max(1, latestRound - minValidCutoff);

  return (
    <div
      className="strategy-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="AI 최적 비율 찾기"
      onClick={() => {
        if (!running) onClose();
      }}
    >
      <div
        className="strategy-modal-card optimizer-modal-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="strategy-modal-header">
          <div className="row-wrap" style={{ gap: 8 }}>
            <Sliders size={18} color="#38bdf8" />
            <div>
              <h3 style={{ margin: 0, fontSize: 16 }}>AI 최적 비율 찾기 (5% 단위)</h3>
              <div className="muted" style={{ fontSize: 12 }}>
                과거 구간 데이터로 최적 비율을 찾고, 원하는 최근 구간으로 바로 검증합니다
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            disabled={running}
            onClick={onClose}
            aria-label="닫기"
          >
            <X size={15} />
          </button>
        </div>

        <div className="strategy-modal-body stack-md">
          <OptimizerScopeFields
            searchRounds={modalSearchRounds}
            onChangeSearchRounds={setModalSearchRounds}
            cutoffRound={effectiveCutoffRound}
            onChangeCutoffRound={setCutoffRound}
            latestRound={latestRound}
            drawDates={drawDates}
            disabled={running}
          >
            {kind === 'lotto' && (
              <div className="timeline-slider-field">
                <div className="timeline-slider-head">
                  <strong className="optimizer-setting-label">회차당 게임 수</strong>
                  <span className="timeline-slider-badge">{modalGamesPerRound}게임</span>
                </div>
                <input
                  type="range"
                  className="timeline-range-input"
                  min={5}
                  max={50}
                  step={5}
                  disabled={running}
                  value={modalGamesPerRound}
                  onChange={(e) => setModalGamesPerRound(Number(e.target.value))}
                  aria-label="회차당 게임 수"
                />
                <div className="timeline-slider-ticks">
                  <span>5게임</span>
                  <span>15게임</span>
                  <span>30게임</span>
                  <span>50게임</span>
                </div>
              </div>
            )}

            {kind === 'p720' && (
              <div className="timeline-slider-field">
                <div className="timeline-slider-head">
                  <div className="row-wrap" style={{ gap: 8 }}>
                    <strong className="optimizer-setting-label">단위 · 회차당 조합</strong>
                    <div className="timeline-zoom-group">
                      <button
                        type="button"
                        className={`timeline-zoom-btn ${modalUnitMode === 'allGroupsSet' ? 'active' : ''}`}
                        disabled={running}
                        onClick={() => setModalUnitMode('allGroupsSet')}
                      >
                        모든 조 세트
                      </button>
                      <button
                        type="button"
                        className={`timeline-zoom-btn ${modalUnitMode === 'singleTicket' ? 'active' : ''}`}
                        disabled={running}
                        onClick={() => setModalUnitMode('singleTicket')}
                      >
                        낱장
                      </button>
                    </div>
                  </div>
                  <span className="timeline-slider-badge">{modalCombosPerRound}조합/회</span>
                </div>
                <input
                  type="range"
                  className="timeline-range-input"
                  min={1}
                  max={15}
                  step={1}
                  disabled={running}
                  value={modalCombosPerRound}
                  onChange={(e) => setModalCombosPerRound(Number(e.target.value))}
                  aria-label="회차당 조합 수"
                />
                <div className="timeline-slider-ticks">
                  <span>1조합</span>
                  <span>5조합</span>
                  <span>10조합</span>
                  <span>15조합</span>
                </div>
              </div>
            )}
          </OptimizerScopeFields>

          <div className="optimizer-preset-box">
            <div
              className="row-wrap"
              style={{ justifyContent: 'space-between', marginBottom: 8 }}
            >
              <strong style={{ fontSize: 13 }}>
                2. 조합에 포함할 알고리즘 ({effectiveSelected.length}/{algorithmOptions.length})
              </strong>
              <button
                type="button"
                className="btn btn-sm"
                disabled={running}
                onClick={() =>
                  setSelectedIds(
                    algorithmOptions
                      .filter((a) => !a.isPersonal || hasPersonalMarkings)
                      .map((a) => a.id),
                  )
                }
              >
                전체 선택
              </button>
            </div>

            <div className="optimizer-preset-grid">
              {algorithmOptions.map((opt) => {
                const lockedOff = Boolean(opt.isPersonal && !hasPersonalMarkings);
                const checked = !lockedOff && effectiveSelected.includes(opt.id);
                return (
                  <label
                    key={opt.id}
                    className={`optimizer-preset-chip ${checked ? 'checked' : ''} ${
                      running || lockedOff ? 'disabled' : ''
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={running || lockedOff}
                      onChange={() => toggleAlgorithm(opt)}
                    />
                    <span>{opt.label}</span>
                  </label>
                );
              })}
            </div>

            {!hasPersonalMarkings && (
              <div className="muted" style={{ fontSize: 11.5, marginTop: 8, color: '#fcd34d' }}>
                ※ 1단계 마킹 번호가 없어 불운 역전은 0%(OFF)로 고정됩니다.
              </div>
            )}
          </div>

          {timeoutNotice && (
            <div className="optimizer-timeout-alert" role="alert">
              <AlertTriangle size={18} color="#fbbf24" style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <strong style={{ color: '#fde68a', fontSize: 13.5 }}>
                  예상 소요 시간 초과 (약 {timeoutNotice.estimatedSeconds}초 예상)
                </strong>
                <p style={{ margin: '4px 0 0', fontSize: 12.5, lineHeight: 1.55 }}>
                  {timeoutNotice.message}
                </p>
              </div>
            </div>
          )}

          {abortedNotice && (
            <div className="optimizer-timeout-alert" role="status">
              <AlertTriangle size={18} color="#fbbf24" style={{ flexShrink: 0, marginTop: 2 }} />
              <div style={{ fontSize: 12.5 }}>{abortedNotice}</div>
            </div>
          )}

          {running && progress && (
            <div className="optimizer-progress-box">
              <div
                className="row-wrap"
                style={{ justifyContent: 'space-between', marginBottom: 6 }}
              >
                <span className="row-wrap" style={{ gap: 6, fontSize: 13, fontWeight: 700 }}>
                  <Loader2 size={15} className="spin-icon" color="#38bdf8" />
                  {PHASE_LABELS[progress.phase]}
                </span>
                <strong style={{ fontSize: 13, color: '#7dd3fc' }}>{progress.percent}%</strong>
              </div>
              <div className="optimizer-progress-track">
                <div
                  className="optimizer-progress-fill"
                  style={{ width: `${Math.max(2, Math.min(100, progress.percent))}%` }}
                />
              </div>
              <div className="optimizer-progress-meta">
                <span>
                  경과 {formatDurationCompact(progress.elapsedMs ?? 0)}
                </span>
                <span>
                  {progress.estimatedRemainingMs !== undefined
                    ? `남은 시간 약 ${formatDurationCompact(progress.estimatedRemainingMs)}`
                    : '진행 속도 측정 중...'}
                </span>
              </div>
              <div
                className="row-wrap"
                style={{ justifyContent: 'space-between', marginTop: 6, fontSize: 11.5 }}
              >
                <span className="muted">{progress.detail}</span>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  disabled={abortRequested}
                  onClick={() => {
                    abortRef.current = true;
                    setAbortRequested(true);
                  }}
                >
                  <Square size={12} />{' '}
                  {abortRequested ? '중단 · 현재까지 결과 정리 중...' : '탐색 중단'}
                </button>
              </div>
            </div>
          )}

          {completed && (
            <div className="stack-sm">
              {completed.abortedEarly && (
                <div className="optimizer-partial-banner">
                  <AlertTriangle size={15} color="#fbbf24" style={{ flexShrink: 0 }} />
                  <span>
                    중단 요청에 따라 <strong>지금까지 탐색한 {completed.evaluatedCount.toLocaleString()}건</strong>의 분석만으로 최적 비율을 도출했습니다.
                  </span>
                </div>
              )}

              <div
                className="row-wrap"
                style={{ justifyContent: 'space-between', fontSize: 12 }}
              >
                <span className="tag tag-blue">{MODE_LABELS[completed.mode]}</span>
                <span className="muted">
                  탐색 {completed.evaluatedCount.toLocaleString()}건 · 평균 기본당첨{' '}
                  {completed.avgBaseHits.toFixed(1)}건 · {formatDurationCompact(completed.elapsedMs)}
                </span>
              </div>

              {onValidateItems && lastSearchConfig && (
                <div className="optimizer-validation-bar">
                  <div className="optimizer-validation-bar-head">
                    <span className="row-wrap" style={{ gap: 6, fontSize: 12.5, fontWeight: 700, color: '#e0f2fe' }}>
                      <FlaskConical size={14} color="#34d399" />
                      찾은 비율로 원하는 최근 기간 바로 백테스트
                    </span>
                    <span className="timeline-slider-badge test">
                      최근 {validationRounds}회 ({Math.max(1, latestRound - validationRounds + 1)}~{latestRound}회)
                    </span>
                  </div>
                  <input
                    type="range"
                    className="timeline-range-input test"
                    min={1}
                    max={Math.min(100, maxValRounds)}
                    step={1}
                    disabled={validating}
                    value={Math.min(Math.min(100, maxValRounds), validationRounds)}
                    onChange={(e) => setValidationRounds(Number(e.target.value))}
                    aria-label="검증할 최근 회차 슬라이더"
                  />
                  <div className="optimizer-validation-controls">
                    <div className="optimizer-quick-pills">
                      {VALIDATION_QUICK_OPTIONS.filter((v) => v <= maxValRounds).map((v) => (
                        <button
                          key={v}
                          type="button"
                          className={`optimizer-quick-pill ${validationRounds === v ? 'active' : ''}`}
                          disabled={validating}
                          onClick={() => {
                            setValidationRounds(v);
                            void runValidation(completed.items, v, lastSearchConfig);
                          }}
                        >
                          {v}회
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      style={{ marginLeft: 'auto' }}
                      disabled={validating}
                      onClick={() =>
                        void runValidation(completed.items, validationRounds, lastSearchConfig)
                      }
                    >
                      {validating ? (
                        <>
                          <Loader2 size={13} className="spin-icon" /> 검증 중...
                        </>
                      ) : (
                        <>
                          <Play size={13} /> 최근 {validationRounds}회 검증 실행
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}

              {completed.items.map((item, idx) => {
                const draftName =
                  presetDrafts[idx] ?? `AI 추천 ${item.rank}위 (${item.summaryParts[0]?.label ?? '최적'})`;
                const valSummary = validationResults?.[idx];
                const applyTargetRounds = valSummary?.testedRounds ?? (plannedHoldoutRounds > 0 ? plannedHoldoutRounds : undefined);
                return (
                  <div key={item.rank} className="optimizer-result-card">
                    <div
                      className="row-wrap"
                      style={{ justifyContent: 'space-between', gap: 8, marginBottom: 8 }}
                    >
                      <div className="row-wrap" style={{ gap: 6 }}>
                        <span className={`optimizer-rank-badge rank-${item.rank}`}>
                          추천 {item.rank}위
                        </span>
                        <span
                          className={`tag ${item.tier === 1 ? 'tag-emerald' : 'tag-amber'}`}
                          style={{ fontSize: 11 }}
                        >
                          {item.tier === 1
                            ? `기본 체력 평균 이상 (${item.baseHits}/${item.avgBaseHits.toFixed(1)})`
                            : `기본 체력 평균 미만 (${item.baseHits}/${item.avgBaseHits.toFixed(1)})`}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => {
                          onApplyRatio(idx, undefined, applyTargetRounds);
                          onClose();
                        }}
                      >
                        <Check size={13} />{' '}
                        {applyTargetRounds ? `적용 · 최근 ${applyTargetRounds}회 반영` : '이 비율 적용'}
                      </button>
                    </div>

                    <div className="optimizer-assign-list">
                      {item.summaryParts.map((sp) => (
                        <span key={sp.id} className="optimizer-assign-pill">
                          {sp.label} <strong>{sp.weight}%</strong>
                        </span>
                      ))}
                    </div>

                    <div className="optimizer-metric-block">
                      <span className="optimizer-metric-tag">
                        학습 구간 ({lastSearchConfig?.cutoffRound ?? effectiveCutoffRound}회 기준 {lastSearchConfig?.testRounds ?? modalSearchRounds}회)
                      </span>
                      <div
                        className="row-wrap"
                        style={{ justifyContent: 'space-between', marginTop: 4, gap: 8 }}
                      >
                        <div className="row-wrap" style={{ gap: 4 }}>
                          {item.rankSummaryPills.map((p) => (
                            <span
                              key={p.label}
                              className={`optimizer-stat-pill ${p.highlight ? 'hi' : ''}`}
                            >
                              {p.label} {p.count}
                            </span>
                          ))}
                        </div>
                        <span style={{ fontSize: 11.5, fontWeight: 700 }}>
                          <span className="muted">{item.totalCost.toLocaleString()}원</span>
                          {' → '}
                          <span style={{ color: item.totalPrize >= item.totalCost ? '#34d399' : '#38bdf8' }}>
                            {item.totalPrize.toLocaleString()}원
                          </span>{' '}
                          <span className="muted">({item.roiPct.toFixed(1)}%)</span>
                        </span>
                      </div>
                    </div>

                    {valSummary && (
                      <div className="optimizer-metric-block validation">
                        <span className="optimizer-metric-tag validation">
                          🧪 실전 검증 (최근 {valSummary.testedRounds}회 · {Math.max(1, latestRound - valSummary.testedRounds + 1)}~{latestRound}회)
                        </span>
                        <div
                          className="row-wrap"
                          style={{ justifyContent: 'space-between', marginTop: 4, gap: 8 }}
                        >
                          <div className="row-wrap" style={{ gap: 4 }}>
                            {valSummary.rankSummaryPills.map((p) => (
                              <span
                                key={p.label}
                                className={`optimizer-stat-pill ${p.highlight ? 'hi' : ''}`}
                              >
                                {p.label} {p.count}
                              </span>
                            ))}
                          </div>
                          <span style={{ fontSize: 11.5, fontWeight: 700 }}>
                            <span className="muted">{valSummary.totalCost.toLocaleString()}원</span>
                            {' → '}
                            <span style={{ color: valSummary.totalPrize >= valSummary.totalCost ? '#34d399' : '#38bdf8' }}>
                              {valSummary.totalPrize.toLocaleString()}원
                            </span>{' '}
                            <span className="muted">({valSummary.roiPct.toFixed(1)}%)</span>
                          </span>
                        </div>
                        {valSummary.extraSummary && (
                          <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
                            {valSummary.extraSummary}
                          </div>
                        )}
                      </div>
                    )}

                    <div
                      className="row-wrap"
                      style={{
                        marginTop: 8,
                        paddingTop: 8,
                        borderTop: '1px dashed rgba(148, 163, 184, 0.2)',
                        justifyContent: 'space-between',
                        gap: 6,
                      }}
                    >
                      <input
                        type="text"
                        className="input-field"
                        style={{ flex: 1, minWidth: 160, padding: '4px 8px', fontSize: 12 }}
                        placeholder="저장할 프리셋 이름"
                        value={draftName}
                        onChange={(e) =>
                          setPresetDrafts((prev) => ({ ...prev, [idx]: e.target.value }))
                        }
                      />
                      <button
                        type="button"
                        className="btn btn-sm btn-emerald"
                        disabled={!draftName.trim()}
                        onClick={() => {
                          onApplyRatio(idx, draftName.trim(), applyTargetRounds);
                          onClose();
                        }}
                      >
                        <BookmarkPlus size={13} /> 프리셋으로 저장 및 적용
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="strategy-modal-footer">
          <span className="muted" style={{ fontSize: 12 }}>
            기본 당첨(평균 이상) + 상위 등수 균형 기준 · 언제든 중단 가능
          </span>
          <div className="row-wrap" style={{ gap: 8 }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={running}
              onClick={onClose}
            >
              닫기
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={running || effectiveSelected.length === 0}
              onClick={() => void handleStart()}
            >
              {running ? (
                <>
                  <Loader2 size={14} className="spin-icon" /> 탐색 중...
                </>
              ) : (
                <>
                  <Play size={14} /> 최적 비율 탐색 시작
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
