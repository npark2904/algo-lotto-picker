import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  Loader2,
  Play,
  Sliders,
  Square,
  X,
} from 'lucide-react';
import {
  computeEffectiveCutoffRound,
  computeMinValidCutoff,
  CutoffMode,
  type DrawDatePoint,
  OptimizerScopeFields,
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
  onApplyRatio: (rankIdx: number, presetLabel?: string) => void;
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
  onApplyRatio,
  onClose,
}) => {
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
  const [progress, setProgress] = useState<RatioOptimizerProgressState | null>(null);
  const [timeoutNotice, setTimeoutNotice] = useState<{
    estimatedSeconds: number;
    message: string;
  } | null>(null);
  const [completed, setCompleted] = useState<
    Extract<RatioOptimizerRunResponse, { status: 'completed' }> | null
  >(null);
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

  const effectiveCutoffRound = computeEffectiveCutoffRound(
    latestRound,
    cutoffMode,
    customDate,
    drawDates,
  );

  const handleStart = async () => {
    if (running || selectedIds.length === 0) return;
    abortRef.current = false;
    setRunning(true);
    setTimeoutNotice(null);
    setCompleted(null);
    setPresetDrafts({});
    setProgress({
      phase: 'benchmark',
      percent: 1,
      done: 0,
      total: 1,
      detail: '기기 연산 속도 측정 중...',
    });

    try {
      const res = await onRunSearch(
        selectedIds,
        {
          testRounds: modalTestRounds,
          cutoffRound: effectiveCutoffRound,
          gamesPerRound: modalGamesPerRound,
          unitMode: modalUnitMode,
          combosPerRound: modalCombosPerRound,
        },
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

  const effectiveSelected = selectedIds.filter((id) => {
    const opt = algorithmOptions.find((a) => a.id === id);
    return opt ? !opt.isPersonal || hasPersonalMarkings : false;
  });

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
                선택한 알고리즘 조합으로 5% 단위 최적 비율을 탐색합니다 (고급 설정은 현재 값 유지)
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
          >
            {kind === 'lotto' && (
              <label className="optimizer-setting-field full-row">
                <strong className="optimizer-setting-label">회차당 게임</strong>
                <div className="optimizer-setting-control">
                  <select
                    className="input-field"
                    value={modalGamesPerRound}
                    disabled={running}
                    onChange={(e) => setModalGamesPerRound(Number(e.target.value))}
                  >
                    {[5, 10, 15, 20, 25, 30, 35, 40, 45, 50].map((g) => (
                      <option key={g} value={g}>
                        {g}게임
                      </option>
                    ))}
                  </select>
                </div>
              </label>
            )}

            {kind === 'p720' && (
              <div className="optimizer-setting-field full-row">
                <strong className="optimizer-setting-label">단위 · 조합 수</strong>
                <div className="optimizer-setting-control">
                  <select
                    className="input-field"
                    value={modalUnitMode}
                    disabled={running}
                    onChange={(e) =>
                      setModalUnitMode(
                        e.target.value === 'singleTicket' ? 'singleTicket' : 'allGroupsSet',
                      )
                    }
                  >
                    <option value="allGroupsSet">모든 조 세트</option>
                    <option value="singleTicket">낱장</option>
                  </select>
                  <div className="optimizer-cutoff-custom">
                    <input
                      type="number"
                      className="input-field optimizer-cutoff-input"
                      min={1}
                      max={15}
                      disabled={running}
                      value={modalCombosPerRound}
                      onChange={(e) =>
                        setModalCombosPerRound(
                          Math.max(1, Math.min(15, Number(e.target.value) || 1)),
                        )
                      }
                    />
                    <span className="muted">조합/회</span>
                  </div>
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
                조합에 포함할 알고리즘 ({effectiveSelected.length}/{algorithmOptions.length})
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
                  onClick={() => {
                    abortRef.current = true;
                  }}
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

              {completed.items.map((item, idx) => {
                const draftName =
                  presetDrafts[idx] ?? `AI 추천 ${item.rank}위 (${item.summaryParts[0]?.label ?? '최적'})`;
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
                          onApplyRatio(idx);
                          onClose();
                        }}
                      >
                        <Check size={13} /> 이 비율 적용
                      </button>
                    </div>

                    <div className="optimizer-assign-list">
                      {item.summaryParts.map((sp) => (
                        <span key={sp.id} className="optimizer-assign-pill">
                          {sp.label} <strong>{sp.weight}%</strong>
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
                      <span style={{ fontSize: 11.5, fontWeight: 700 }}>
                        <span className="muted">{item.totalCost.toLocaleString()}원</span>
                        {' → '}
                        <span style={{ color: item.totalPrize >= item.totalCost ? '#34d399' : '#38bdf8' }}>
                          {item.totalPrize.toLocaleString()}원
                        </span>{' '}
                        <span className="muted">({item.roiPct.toFixed(1)}%)</span>
                      </span>
                    </div>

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
                          onApplyRatio(idx, draftName.trim());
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
