import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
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
  /** `text`, when given, is shown instead of "label count". */
  rankSummaryPills: { label: string; count: number; highlight?: boolean; text?: string }[];
  extraSummary: string;
}

export type OptimizerRunResponse =
  | {
      status: 'completed';
      mode: 'independent' | 'exhaustive' | 'beam_local';
      /** Optional: shown instead of the label of `mode`. */
      modeLabel?: string;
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
    valEndRound?: number,
  ) => Promise<OptimizerValidationSummary[]>;
  onApplyCombo: (
    rankIndex: number,
    presetIds: string[],
    validatedRounds?: number,
    valEndRound?: number,
  ) => void;
  onClose: () => void;
  /** Optional: replaces the title "AI 최적 전략 조합 찾기". */
  titleOverride?: string;
  /** Optional: shown above the slip / candidate count line. */
  subtitleOverride?: string;
  /** Optional: replaces the footer's ranking-rule note. */
  footerNoteOverride?: string;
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

const STRATEGY_PREFS_STORAGE_PREFIX = 'lottopgc_strategy_opt_prefs_';

interface SavedStrategyPrefs {
  searchRounds?: number;
  cutoffRound?: number;
  valStartRound?: number;
  valEndRound?: number;
  selectedIds?: string[];
}

function readSavedStrategyPrefs(unitName: string): SavedStrategyPrefs | null {
  try {
    const raw = window.localStorage.getItem(`${STRATEGY_PREFS_STORAGE_PREFIX}${unitName}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as SavedStrategyPrefs) : null;
  } catch {
    return null;
  }
}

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
  titleOverride,
  subtitleOverride,
  footerNoteOverride,
}) => {
  const minValidCutoff = computeMinValidCutoff(latestRound);
  const enabledPresets = presetOptions.filter((p) => !p.disabled);
  const savedPrefs = useMemo(() => readSavedStrategyPrefs(unitName), [unitName]);
  const [modalSearchRounds, setModalSearchRounds] = useState<number>(() =>
    typeof savedPrefs?.searchRounds === 'number' && savedPrefs.searchRounds >= 5
      ? savedPrefs.searchRounds
      : defaultTestRounds,
  );
  const [cutoffRound, setCutoffRound] = useState<number>(() =>
    typeof savedPrefs?.cutoffRound === 'number' && savedPrefs.cutoffRound > 0
      ? Math.max(minValidCutoff + 5, Math.min(latestRound, savedPrefs.cutoffRound))
      : Math.max(minValidCutoff + 5, latestRound - 20),
  );
  const [valStartRound, setValStartRound] = useState<number>(() => {
    if (typeof savedPrefs?.valStartRound === 'number') {
      if (savedPrefs.valStartRound === 0) return 0;
      return Math.max(1, Math.min(latestRound, savedPrefs.valStartRound));
    }
    return Math.max(minValidCutoff + 1, latestRound - 19);
  });
  const [valEndRound, setValEndRound] = useState<number>(() => {
    if (typeof savedPrefs?.valEndRound === 'number') {
      if (savedPrefs.valEndRound === 0) return 0;
      return Math.max(1, Math.min(latestRound, savedPrefs.valEndRound));
    }
    return latestRound;
  });
  const [lastValidatedRange, setLastValidatedRange] = useState<{
    start: number;
    end: number;
  } | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    const validSet = new Set(presetOptions.filter((p) => !p.disabled).map((p) => p.id));
    if (Array.isArray(savedPrefs?.selectedIds)) {
      const kept = savedPrefs.selectedIds.filter((id: string) => validSet.has(id));
      if (kept.length > 0) return kept;
    }
    return Array.from(validSet);
  });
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
  const [validating, setValidating] = useState(false);
  const [validationResults, setValidationResults] = useState<OptimizerValidationSummary[] | null>(
    null,
  );
  const abortRef = useRef(false);

  useEffect(() => {
    if (isOpen) {
      setSelectedIds((prev) => {
        const validSet = new Set(presetOptions.filter((p) => !p.disabled).map((p) => p.id));
        return prev.filter((id) => validSet.has(id));
      });
    } else {
      abortRef.current = true;
      setRunning(false);
      setAbortRequested(false);
    }
  }, [isOpen, presetOptions]);

  useEffect(() => {
    try {
      const payload: SavedStrategyPrefs = {
        searchRounds: modalSearchRounds,
        cutoffRound,
        valStartRound,
        valEndRound,
        selectedIds,
      };
      window.localStorage.setItem(
        `${STRATEGY_PREFS_STORAGE_PREFIX}${unitName}`,
        JSON.stringify(payload),
      );
    } catch {
      // ignore storage quota errors
    }
  }, [unitName, modalSearchRounds, cutoffRound, valStartRound, valEndRound, selectedIds]);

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

  const customEnabledIds = enabledPresets.filter((p) => p.isCustom).map((p) => p.id);
  const selectCustomOnly = () => {
    if (running) return;
    if (customEnabledIds.length > 0) setSelectedIds(customEnabledIds);
  };

  const effectiveCutoffRound = Math.max(
    Math.min(latestRound, minValidCutoff + 5),
    Math.min(latestRound, cutoffRound || latestRound),
  );
  const plannedHoldoutRounds =
    valStartRound > 0 && valEndRound >= valStartRound && valEndRound <= latestRound
      ? valEndRound - valStartRound + 1
      : 0;

  const runValidation = async (
    items: OptimizerResultCardItem[],
    startRound: number,
    endRound: number,
  ) => {
    if (!onValidateItems || items.length === 0 || endRound < startRound || startRound <= 0) return;
    setValidating(true);
    try {
      const roundsToTest = endRound - startRound + 1;
      const summaries = await onValidateItems(items, roundsToTest, endRound);
      setValidationResults(summaries);
      setLastValidatedRange({ start: startRound, end: endRound });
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
        setLastValidatedRange(null);
        if (onValidateItems && plannedHoldoutRounds > 0) {
          void runValidation(res.items, valStartRound, valEndRound);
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

  return (
    <div
      className="strategy-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={titleOverride ?? 'AI 최적 전략 조합 찾기'}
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
              <h3 style={{ margin: 0, fontSize: 16 }}>{titleOverride ?? 'AI 최적 전략 조합 찾기'}</h3>
              {subtitleOverride && (
                <div className="muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
                  {subtitleOverride}
                </div>
              )}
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
            valStartRound={valStartRound}
            valEndRound={valEndRound}
            onChangeValRange={(s, e) => {
              setValStartRound(s);
              setValEndRound(e);
            }}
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
                {(() => {
                  const isAllSelected =
                    enabledPresets.length > 0 &&
                    enabledPresets.every((p) => selectedIds.includes(p.id));
                  return (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={running || enabledPresets.length === 0}
                      onClick={() => (isAllSelected ? setSelectedIds([]) : selectAll())}
                    >
                      {isAllSelected ? '전체 해제' : '전체 선택'}
                    </button>
                  );
                })()}
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={running}
                  onClick={selectBuiltInOnly}
                >
                  기본만
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={running || customEnabledIds.length === 0}
                  onClick={selectCustomOnly}
                  title={
                    customEnabledIds.length === 0
                      ? '저장된 사용자 프리셋이 없습니다.'
                      : '내가 만든 사용자 프리셋만 선택합니다.'
                  }
                >
                  사용자 프리셋만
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
                <span className="tag tag-blue">{completed.modeLabel ?? MODE_LABELS[completed.mode]}</span>
                <span className="muted">
                  탐색 {completed.evaluatedCount.toLocaleString()}건 · 평균 기본당첨{' '}
                  {completed.avgBaseHits.toFixed(1)}건 · {formatDurationCompact(completed.elapsedMs)}
                </span>
              </div>

              <div className="optimizer-results-section">
                <div className="optimizer-results-banner">
                  <div className="row-wrap" style={{ gap: 8 }}>
                    <div className="optimizer-results-heading">
                      <span className="optimizer-results-dot" />
                      <strong>탐색 및 실전 검증 결과</strong>
                    </div>
                    <span className="tag tag-emerald" style={{ fontSize: 11.5 }}>
                      총 {completed.items.length}개 추천
                    </span>
                  </div>
                  {onValidateItems && (() => {
                    const isValRangeDirty =
                      plannedHoldoutRounds > 0 &&
                      (!lastValidatedRange ||
                        lastValidatedRange.start !== valStartRound ||
                        lastValidatedRange.end !== valEndRound);
                    return (
                      <button
                        type="button"
                        className={`btn btn-sm ${isValRangeDirty ? 'btn-amber' : 'btn-primary'}`}
                        disabled={validating || plannedHoldoutRounds <= 0}
                        onClick={() =>
                          void runValidation(completed.items, valStartRound, valEndRound)
                        }
                        title="위 타임라인에서 검증 구간을 조절한 뒤 클릭하면 백테스트만 다시 수행합니다"
                      >
                        {validating ? (
                          <>
                            <Loader2 size={13} className="spin-icon" /> 검증 중...
                          </>
                        ) : plannedHoldoutRounds > 0 ? (
                          <>
                            <Play size={13} />{' '}
                            {isValRangeDirty
                              ? `변경된 구간 재검증 (${valStartRound}~${valEndRound}회)`
                              : `검증 다시 실행 (${valStartRound}~${valEndRound}회)`}
                          </>
                        ) : (
                          '위 검증 막대에서 구간 지정 후 재검증'
                        )}
                      </button>
                    );
                  })()}
                </div>

              {completed.items.map((item, idx) => {
                const valSummary = validationResults?.[idx];
                const applyTargetRounds = valSummary?.testedRounds ?? (plannedHoldoutRounds > 0 ? plannedHoldoutRounds : undefined);
                // last round of the validated range, so the caller can re-run on the same range (optional arg)
                const applyValEndRound = valSummary
                  ? (lastValidatedRange?.end ?? valEndRound)
                  : plannedHoldoutRounds > 0
                    ? valEndRound
                    : undefined;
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
                          title="탐색된 전체 후보의 평균 하위 당첨(4·5등 등) 건수 대비 안정성 지표입니다."
                        >
                          {item.tier === 1
                            ? `소액 당첨 안정성 우수 · ${item.baseHits}건 (평균 ${item.avgBaseHits.toFixed(1)}건)`
                            : `소액 당첨 평균 미만 · ${item.baseHits}건 (평균 ${item.avgBaseHits.toFixed(1)}건)`}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => {
                          onApplyCombo(idx, item.presetIds, applyTargetRounds, applyValEndRound);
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

                    <div className={`optimizer-metrics-grid ${valSummary ? 'two-col' : ''}`}>
                      <div className="optimizer-metric-block train">
                        <div className="optimizer-metric-head">
                          <span className="optimizer-metric-tag train">📘 학습 구간</span>
                          <span className="muted" style={{ fontSize: 11 }}>
                            {Math.max(1, (lastScope?.cutoffRound ?? effectiveCutoffRound) - (lastScope?.searchRounds ?? modalSearchRounds) + 1)}~{lastScope?.cutoffRound ?? effectiveCutoffRound}회 ({lastScope?.searchRounds ?? modalSearchRounds}회)
                          </span>
                        </div>
                        <div className="row-wrap" style={{ gap: 4, marginTop: 6 }}>
                          {item.rankSummaryPills.map((p) => (
                            <span
                              key={p.label}
                              className={`optimizer-stat-pill ${p.highlight ? 'hi' : ''}`}
                            >
                              {p.text ?? `${p.label} ${p.count}`}
                            </span>
                          ))}
                        </div>
                        {item.extraSummary && (
                          <div className="optimizer-metric-finance">
                            <span className="muted">{item.extraSummary}</span>
                          </div>
                        )}
                      </div>

                      {valSummary && (
                        <div className="optimizer-metric-block validation">
                          <div className="optimizer-metric-head">
                            <span className="optimizer-metric-tag validation">🧪 실전 검증</span>
                            <span className="muted" style={{ fontSize: 11 }}>
                              {lastValidatedRange
                                ? `${lastValidatedRange.start}~${lastValidatedRange.end}회`
                                : `${Math.max(1, valEndRound - valSummary.testedRounds + 1)}~${valEndRound}회`}{' '}
                              ({valSummary.testedRounds}회)
                            </span>
                          </div>
                          <div className="row-wrap" style={{ gap: 4, marginTop: 6 }}>
                            {valSummary.rankSummaryPills.map((p) => (
                              <span
                                key={p.label}
                                className={`optimizer-stat-pill ${p.highlight ? 'hi' : ''}`}
                              >
                                {p.text ?? `${p.label} ${p.count}`}
                              </span>
                            ))}
                          </div>
                          <div className="optimizer-metric-finance">
                            <span className="muted">{valSummary.totalCost.toLocaleString()}원</span>
                            {' → '}
                            <span style={{ color: valSummary.totalPrize >= valSummary.totalCost ? '#34d399' : '#38bdf8' }}>
                              {valSummary.totalPrize.toLocaleString()}원
                            </span>{' '}
                            <span className="muted">({valSummary.roiPct.toFixed(1)}%)</span>
                          </div>
                          {valSummary.extraSummary && (
                            <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
                              {valSummary.extraSummary}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
              </div>
            </div>
          )}
        </div>

        <div className="strategy-modal-footer">
          <span className="muted" style={{ fontSize: 12 }}>
            {footerNoteOverride ?? '기본 당첨(평균 이상) + 상위 등수 균형 기준 · 언제든 중단 가능'}
          </span>
          <div className="row-wrap" style={{ gap: 10 }}>
            <button
              type="button"
              className="btn optimizer-footer-btn"
              disabled={running}
              onClick={onClose}
            >
              닫기
            </button>
            <button
              type="button"
              className="btn btn-primary optimizer-footer-btn"
              disabled={running || selectedIds.length === 0}
              onClick={() => void handleStart()}
            >
              {running ? (
                <>
                  <Loader2 size={16} className="spin-icon" /> 탐색 중...
                </>
              ) : (
                <>
                  <Play size={16} /> 최적 조합 탐색 시작
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
