import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Loader2, Play, Sparkles, Square, X } from 'lucide-react';
import {
  computeEffectiveCutoffRound,
  computeMinValidCutoff,
  CutoffMode,
  type DrawDatePoint,
  OptimizerScopeFields,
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
  onApplyCombo: (rankIndex: number, presetIds: string[]) => void;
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
  onApplyCombo,
  onClose,
}) => {
  const enabledPresets = presetOptions.filter((p) => !p.disabled);
  const [modalTestRounds, setModalTestRounds] = useState<number>(defaultTestRounds);
  const [cutoffMode, setCutoffMode] = useState<CutoffMode>('latest');
  const [customDate, setCustomDate] = useState<string>(() => {
    const sorted = [...drawDates].sort((a, b) => a.round - b.round);
    const targetRound = Math.max(computeMinValidCutoff(latestRound), latestRound - 20);
    return (
      sorted.find((d) => d.round === targetRound)?.date ??
      sorted[sorted.length - 1]?.date ??
      ''
    );
  });
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    presetOptions.filter((p) => !p.disabled).map((p) => p.id),
  );
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<OptimizerProgressState | null>(null);
  const [timeoutNotice, setTimeoutNotice] = useState<{
    estimatedSeconds: number;
    message: string;
  } | null>(null);
  const [completed, setCompleted] = useState<
    Extract<OptimizerRunResponse, { status: 'completed' }> | null
  >(null);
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
        if (prev.length <= 1) return prev; // 최소 1개 유지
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

  const effectiveCutoffRound = computeEffectiveCutoffRound(
    latestRound,
    cutoffMode,
    customDate,
    drawDates,
  );

  const handleStart = async () => {
    const validSelected = selectedIds.filter((id) => enabledPresets.some((p) => p.id === id));
    if (running || validSelected.length === 0) return;
    abortRef.current = false;
    setRunning(true);
    setTimeoutNotice(null);
    setCompleted(null);
    setProgress({
      phase: 'benchmark',
      percent: 1,
      done: 0,
      total: 1,
      detail: '기기 연산 속도 측정 중...',
    });

    try {
      const res = await onRunSearch(
        validSelected,
        modalTestRounds,
        effectiveCutoffRound,
        (p) => setProgress(p),
        () => abortRef.current,
      );
      if (res.status === 'timeout_predicted') {
        setTimeoutNotice({
          estimatedSeconds: res.estimatedSeconds,
          message: res.message,
        });
      } else if (res.status === 'completed') {
        setCompleted(res);
      }
    } finally {
      setRunning(false);
    }
  };

  const handleAbort = () => {
    abortRef.current = true;
  };

  const totalPerms = Math.pow(selectedIds.length, unitCount);
  const permsDisplay =
    totalPerms > 1e12
      ? totalPerms.toExponential(2)
      : Math.round(totalPerms).toLocaleString();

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
                {effectiveCutoffRound < latestRound
                  ? `${effectiveCutoffRound}회차 기준 최근 ${modalTestRounds}회차`
                  : `최신(${latestRound}회) 기준 최근 ${modalTestRounds}회차`}{' '}
                · {unitCount}개 {unitName} · 후보 프리셋 {selectedIds.length}개 (이론상{' '}
                {permsDisplay}조합)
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
            testRoundSelectId="optimizer-test-rounds"
            testRounds={modalTestRounds}
            testRoundOptions={testRoundOptions}
            onChangeTestRounds={setModalTestRounds}
            latestRound={latestRound}
            drawDates={drawDates}
            cutoffMode={cutoffMode}
            onChangeCutoffMode={setCutoffMode}
            customDate={customDate}
            onChangeCustomDate={setCustomDate}
            disabled={running}
          />

          <div className="optimizer-preset-box">
            <div
              className="row-wrap"
              style={{ justifyContent: 'space-between', marginBottom: 8 }}
            >
              <strong style={{ fontSize: 13 }}>
                탐색에 포함할 프리셋 ({selectedIds.length}/{enabledPresets.length})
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
              <div
                className="row-wrap"
                style={{ justifyContent: 'space-between', marginTop: 6, fontSize: 11.5 }}
              >
                <span className="muted">{progress.detail}</span>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={handleAbort}
                >
                  <Square size={12} /> 탐색 중단
                </button>
              </div>
            </div>
          )}

          {completed && (
            <div className="stack-sm">
              <div
                className="row-wrap"
                style={{ justifyContent: 'space-between', fontSize: 12 }}
              >
                <span className="tag tag-blue">{MODE_LABELS[completed.mode]}</span>
                <span className="muted">
                  탐색 {completed.evaluatedCount.toLocaleString()}건 · 평균 기본당첨{' '}
                  {completed.avgBaseHits.toFixed(1)}건 · {(completed.elapsedMs / 1000).toFixed(1)}초
                </span>
              </div>

              {completed.items.map((item, idx) => (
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
                        onApplyCombo(idx, item.presetIds);
                        onClose();
                      }}
                    >
                      <Check size={13} /> 이 조합 적용
                    </button>
                  </div>

                  <div className="optimizer-assign-list">
                    {item.presetLabels.map((lbl, uIdx) => (
                      <span key={uIdx} className="optimizer-assign-pill">
                        {uIdx + 1}번 {unitName}: <strong>{lbl}</strong>
                      </span>
                    ))}
                  </div>

                  <div
                    className="row-wrap"
                    style={{ justifyContent: 'space-between', marginTop: 8, gap: 8 }}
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
              ))}
            </div>
          )}
        </div>

        <div className="strategy-modal-footer">
          <span className="muted" style={{ fontSize: 12 }}>
            기본 당첨(평균 이상) + 상위 등수 균형 기준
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
