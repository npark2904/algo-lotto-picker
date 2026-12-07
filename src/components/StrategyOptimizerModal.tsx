import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  FlaskConical,
  Loader2,
  Play,
  Sparkles,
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

export interface OptimizerPresetOption {
  id: string;
  label: string;
  isCustom: boolean;
  requiresPersonal?: boolean;
  disabled?: boolean;
}

export interface OptimizerProgressState {
  phase: 'benchmark' | 'precompute' | 'search' | 'validate';
  percent: number;
  done: number;
  total: number;
  detail: string;
  elapsedMs?: number;
  estimatedRemainingMs?: number;
  evaluatedCount?: number;
}

export interface OptimizerResultCardItem {
  rank: number;
  presetIds: string[];
  presetLabels: string[];
  tier: 1 | 2;
  baseHits: number;
  avgBaseHits: number;
  rankSummaryPills: { label: string; count: number; highlight?: boolean }[];
  extraSummary: string;
}

export type OptimizerRunResponse =
  | {
      status: 'completed';
      mode: 'independent' | 'exhaustive' | 'beam_local';
      evaluatedCount: number;
      totalPermutations: number;
      avgBaseHits: number;
      elapsedMs: number;
      abortedEarly?: boolean;
      items: OptimizerResultCardItem[];
    }
  | {
      status: 'timeout_predicted';
      estimatedSeconds: number;
      totalPermutations: number;
      message: string;
    }
  | {
      status: 'aborted';
    };

interface StrategyOptimizerModalProps {
  isOpen: boolean;
  unitName: '용지' | '묶음';
  unitCount: number;
  latestRound: number;
  drawDates?: DrawDatePoint[];
  hasPersonalMarkings?: boolean;
  defaultTestRounds: number;
  testRoundOptions: { value: number; label: string }[];
  presetOptions: OptimizerPresetOption[];
  onRunSearch: (
    selectedPresetIds: string[],
    selectedTestRounds: number,
    cutoffRound: number,
    onProgress: (p: OptimizerProgressState) => void,
    shouldAbort: () => boolean,
  ) => Promise<OptimizerRunResponse>;
  onValidateItems?: (
    items: OptimizerResultCardItem[],
    validationRounds: number,
  ) => Promise<OptimizerValidationSummary[]>;
  onApplyCombo: (
    rankIndex: number,
    presetIds: string[],
    validatedRounds?: number,
  ) => void;
  onClose: () => void;
}

const PHASE_LABELS: Record<OptimizerProgressState['phase'], string> = {
  benchmark: '속도 측정 중',
  precompute: '사전 계산 중',
  search: '조합 탐색 중',
  validate: '최종 검증 중',
};

const MODE_LABELS: Record<'independent' | 'exhaustive' | 'beam_local', string> = {
  independent: '용지별 독립 최적 탐색',
  exhaustive: '100% 순열 완전 탐색',
  beam_local: '파레토·쿼터 빔 서치 + 다중 짝/순서 최적화',
};

const VALIDATION_QUICK_OPTIONS = [10, 20, 30, 52];

export const StrategyOptimizerModal: React.FC<StrategyOptimizerModalProps> = ({
  isOpen,
  unitName,
  unitCount,
  latestRound,
  drawDates = [],
  hasPersonalMarkings = true,
  defaultTestRounds,
  testRoundOptions,
  presetOptions,
  onRunSearch,
  onValidateItems,
  onApplyCombo,
  onClose,
}) => {
  const minValidCutoff = computeMinValidCutoff(latestRound);
  const enabledPresets = presetOptions.filter((p) => !p.disabled);
  const [modalSearchRounds, setModalSearchRounds] = useState<number>(defaultTestRounds);
  const [cutoffRound, setCutoffRound] = useState<number>(() =>
    Math.max(minValidCutoff + 5, latestRound - 20),
  );
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    presetOptions.filter((p) => !p.disabled).map((p) => p.id),
  );
  const [running, setRunning] = useState(false);
  const [abortRequested, setAbortRequested] = useState(false);
  const [abortedNotice, setAbortedNotice] = useState<string | null>(null);
  const [progress, setProgress] = useState<OptimizerProgressState | null>(null);
  const [timeoutNotice, setTimeoutNotice] = useState<{
    estimatedSeconds: number;
    message: string;
  } | null>(null);
  const [completed, setCompleted] = useState<
    Extract<OptimizerRunResponse, { status: 'completed' }> | null
  >(null);
  const [lastScope, setLastScope] = useState<{ searchRounds: number; cutoffRound: number } | null>(
    null,
  );
  const [validationRounds, setValidationRounds] = useState<number>(20);
  const [validating, setValidating] = useState(false);
  const [validationResults, setValidationResults] = useState<OptimizerValidationSummary[] | null>(
    null,
  );
  const abortRef = useRef(false);

  useEffect(() => {
    if (isOpen) {
      setSelectedIds((prev) => {
        const validSet = new Set(presetOptions.filter((p) => !p.disabled).map((p) => p.id));
        const kept = prev.filter((id) => validSet.has(id));
        return kept.length > 0 ? kept : Array.from(validSet);
      });
    } else {
      abortRef.current = true;
      setRunning(false);
      setAbortRequested(false);
    }
  }, [isOpen, presetOptions]);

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

  const togglePreset = (opt: OptimizerPresetOption) => {
    if (running || opt.disabled) return;
    setSelectedIds((prev) => {
      if (prev.includes(opt.id)) {
        if (prev.length <= 1) return prev;
        return prev.filter((x) => x !== opt.id);
      }
      return [...prev, opt.id];
    });
  };

  const selectAll = () => {
    if (running) return;
    setSelectedIds(enabledPresets.map((p) => p.id));
  };

  const selectBuiltInOnly = () => {
    if (running) return;
    const builtIn = enabledPresets.filter((p) => !p.isCustom).map((p) => p.id);
    if (builtIn.length > 0) setSelectedIds(builtIn);
  };

  const effectiveCutoffRound = Math.max(
    Math.min(latestRound, minValidCutoff + 5),
    Math.min(latestRound, cutoffRound || latestRound),
  );
  const plannedHoldoutRounds = Math.max(0, latestRound - effectiveCutoffRound);

  const runValidation = async (items: OptimizerResultCardItem[], roundsToTest: number) => {
    if (!onValidateItems || items.length === 0) return;
    setValidating(true);
    try {
      const summaries = await onValidateItems(items, roundsToTest);
      setValidationResults(summaries);
    } finally {
      setValidating(false);
    }
  };

  const handleStart = async () => {
    const validSelected = selectedIds.filter((id) => enabledPresets.some((p) => p.id === id));
    if (running || validSelected.length === 0) return;
    abortRef.current = false;
    setAbortRequested(false);
    setAbortedNotice(null);
    setRunning(true);
    setTimeoutNotice(null);
    setCompleted(null);
    setValidationResults(null);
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
        validSelected,
        modalSearchRounds,
        effectiveCutoffRound,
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
        setLastScope({ searchRounds: modalSearchRounds, cutoffRound: effectiveCutoffRound });
        const initialValRounds = plannedHoldoutRounds > 0 ? plannedHoldoutRounds : 20;
        setValidationRounds(initialValRounds);
        if (onValidateItems && plannedHoldoutRounds > 0) {
          void runValidation(res.items, initialValRounds);
        }
      }
    } finally {
      setRunning(false);
      setAbortRequested(false);
    }
  };

  const handleAbort = () => {
    abortRef.current = true;
    setAbortRequested(true);
  };

  const totalPerms = Math.pow(selectedIds.length, unitCount);
  const permsDisplay =
    totalPerms > 1e12
      ? totalPerms.toExponential(2)
      : Math.round(totalPerms).toLocaleString();

  void testRoundOptions;
  const maxValRounds = Math.max(1, latestRound - minValidCutoff);

  return (
    <div
      className="strategy-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="AI 최적 전략 조합 찾기"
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
            <Sparkles size={18} color="#38bdf8" />
            <div>
              <h3 style={{ margin: 0, fontSize: 16 }}>AI 최적 전략 조합 찾기</h3>
              <div className="muted" style={{ fontSize: 12 }}>
                {unitCount}개 {unitName} · 후보 프리셋 {selectedIds.length}개 (이론상 {permsDisplay}조합)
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
          />

          <div className="optimizer-preset-box">
            <div
              className="row-wrap"
              style={{ justifyContent: 'space-between', marginBottom: 8 }}
            >
              <strong style={{ fontSize: 13 }}>
                2. 탐색에 포함할 프리셋 ({selectedIds.length}/{enabledPresets.length})
              </strong>
              <div className="row-wrap" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={running}
                  onClick={selectAll}
                >
                  전체 선택
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={running}
                  onClick={selectBuiltInOnly}
                >
                  기본만
                </button>
              </div>
            </div>

            {!hasPersonalMarkings && presetOptions.some((p) => p.requiresPersonal) && (
              <p className="muted" style={{ fontSize: 11.5, margin: '0 0 8px', color: '#fde68a' }}>
                ※ 1단계 불운 역전 마킹 번호가 없어 &apos;불운 역전&apos;을 사용하는 프리셋은 선택할 수 없습니다.
              </p>
            )}

            <div className="optimizer-preset-grid">
              {presetOptions.map((opt) => {
                const checked = !opt.disabled && selectedIds.includes(opt.id);
                return (
                  <label
                    key={opt.id}
                    className={`optimizer-preset-chip ${checked ? 'checked' : ''} ${
                      running || opt.disabled ? 'disabled' : ''
                    }`}
                    title={
                      opt.disabled
                        ? '1단계 불운 역전 마킹 번호가 없어 비활성화되었습니다'
                        : undefined
                    }
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={running || opt.disabled}
                      onChange={() => togglePreset(opt)}
                    />
                    <span>{opt.label}</span>
                    {opt.isCustom && <span className="optimizer-custom-tag">사용자</span>}
                    {opt.disabled && <span className="optimizer-custom-tag">1단계 미마킹</span>}
                  </label>
                );
              })}
            </div>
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
                  onClick={handleAbort}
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
                    중단 요청에 따라 <strong>지금까지 탐색한 {completed.evaluatedCount.toLocaleString()}건</strong>의 분석만으로 최적 조합을 도출했습니다.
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

              {onValidateItems && (
                <div className="optimizer-validation-bar">
                  <div className="optimizer-validation-bar-head">
                    <span className="row-wrap" style={{ gap: 6, fontSize: 12.5, fontWeight: 700, color: '#e0f2fe' }}>
                      <FlaskConical size={14} color="#34d399" />
                      찾은 조합으로 원하는 최근 기간 바로 백테스트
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
                            void runValidation(completed.items, v);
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
                      onClick={() => void runValidation(completed.items, validationRounds)}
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
                          onApplyCombo(idx, item.presetIds, applyTargetRounds);
                          onClose();
                        }}
                      >
                        <Check size={13} />{' '}
                        {applyTargetRounds ? `적용 · 최근 ${applyTargetRounds}회 반영` : '이 조합 적용'}
                      </button>
                    </div>

                    <div className="optimizer-assign-list">
                      {item.presetLabels.map((lbl, uIdx) => (
                        <span key={uIdx} className="optimizer-assign-pill">
                          {uIdx + 1}번 {unitName}: <strong>{lbl}</strong>
                        </span>
                      ))}
                    </div>

                    <div className="optimizer-metric-block">
                      <span className="optimizer-metric-tag">
                        학습 구간 ({lastScope?.cutoffRound ?? effectiveCutoffRound}회 기준 {lastScope?.searchRounds ?? modalSearchRounds}회)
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
                        <span className="muted" style={{ fontSize: 11.5 }}>
                          {item.extraSummary}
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
              disabled={running || selectedIds.length === 0}
              onClick={() => void handleStart()}
            >
              {running ? (
                <>
                  <Loader2 size={14} className="spin-icon" /> 탐색 중...
                </>
              ) : (
                <>
                  <Play size={14} /> 최적 조합 탐색 시작
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
