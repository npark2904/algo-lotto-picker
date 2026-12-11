import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  /** `text`, when given, is shown instead of "label count". */
  rankSummaryPills: { label: string; count: number; highlight?: boolean; text?: string }[];
}

/** Optional (lotto): one selected algorithm at 100% (Phase 7 G7 baseline table). */
export interface RatioBaselineRow {
  label: string;
  /** Training-range rounds with at least one win, and the rounds tested. */
  trainHitRounds: number;
  trainRounds: number;
  /** Validated with `onValidateItems` together with the results. */
  item: RatioResultCardItem;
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
      baselines?: RatioBaselineRow[];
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
    valEndRound?: number,
  ) => Promise<OptimizerValidationSummary[]>;
  onApplyRatio: (
    rankIdx: number,
    presetLabel?: string,
    validatedRounds?: number,
    valEndRound?: number,
  ) => void;
  onClose: () => void;
  /** Optional: replaces the title "AI 최적 비율 찾기 (5% 단위)". */
  titleOverride?: string;
  /** Optional: replaces the line under the title. */
  subtitleOverride?: string;
  /** Optional: replaces the footer's ranking-rule note. */
  footerNoteOverride?: string;
  /**
   * Optional (lotto): the search follows a purchase plan. The games-per-round slider is replaced
   * by this note and `defaultGamesPerRound` is passed as `gamesPerRound`.
   */
  planSummaryNote?: string;
  /** Optional: one line under each result's apply button (what applying changes). */
  applyNote?: string;
  /** Optional: when no validation range is set, label the results as unvalidated. */
  showNoValidationNote?: boolean;
  /** Optional: default validation length (the latest N rounds, training ends just before). Default 20. */
  defaultValidationRounds?: number;
  /** Optional: algorithms ticked when nothing is saved yet. Default: every usable algorithm. */
  defaultSelectedIds?: string[];
  /**
   * Optional: replaces the wording that calls a result the optimum. Each field falls back to the
   * existing text when left out.
   */
  resultWording?: {
    /** End of the banner shown after a stopped search (follows "N건"). */
    abortedSuffix?: string;
    /** Default preset name prefix before a search config exists. */
    presetPrefix?: string;
    /** Start button label. */
    startLabel?: string;
  };
  /** Optional: warn when the validation range overlaps the training range. */
  warnValidationOverlap?: boolean;
  /** Optional: title of the baseline table (shown only when the response has `baselines`). */
  baselineTitle?: string;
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

const RATIO_PREFS_STORAGE_PREFIX = 'lottopgc_ratio_opt_prefs_';

interface SavedRatioPrefs {
  searchRounds?: number;
  cutoffRound?: number;
  valStartRound?: number;
  valEndRound?: number;
  gamesPerRound?: number;
  unitMode?: 'allGroupsSet' | 'singleTicket';
  combosPerRound?: number;
  selectedIds?: string[];
}

function readSavedRatioPrefs(kind: 'lotto' | 'p720'): SavedRatioPrefs | null {
  try {
    const raw = window.localStorage.getItem(`${RATIO_PREFS_STORAGE_PREFIX}${kind}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as SavedRatioPrefs) : null;
  } catch {
    return null;
  }
}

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
  titleOverride,
  subtitleOverride,
  footerNoteOverride,
  resultWording,
  warnValidationOverlap = false,
  baselineTitle,
  planSummaryNote,
  applyNote,
  showNoValidationNote = false,
  defaultValidationRounds = 20,
  defaultSelectedIds,
}) => {
  const minValidCutoff = computeMinValidCutoff(latestRound);
  const defaultValRounds = Math.max(1, Math.floor(defaultValidationRounds));
  const savedPrefs = useMemo(() => readSavedRatioPrefs(kind), [kind]);
  const [modalSearchRounds, setModalSearchRounds] = useState<number>(() =>
    typeof savedPrefs?.searchRounds === 'number' && savedPrefs.searchRounds >= 5
      ? savedPrefs.searchRounds
      : defaultTestRounds,
  );
  const [cutoffRound, setCutoffRound] = useState<number>(() =>
    typeof savedPrefs?.cutoffRound === 'number' && savedPrefs.cutoffRound > 0
      ? Math.max(minValidCutoff + 5, Math.min(latestRound, savedPrefs.cutoffRound))
      : Math.max(minValidCutoff + 5, latestRound - defaultValRounds),
  );
  const [valStartRound, setValStartRound] = useState<number>(() => {
    if (typeof savedPrefs?.valStartRound === 'number') {
      if (savedPrefs.valStartRound === 0) return 0;
      return Math.max(1, Math.min(latestRound, savedPrefs.valStartRound));
    }
    return Math.max(minValidCutoff + 1, latestRound - defaultValRounds + 1);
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
  const [modalGamesPerRound, setModalGamesPerRound] = useState<number>(() =>
    typeof savedPrefs?.gamesPerRound === 'number' && savedPrefs.gamesPerRound >= 5
      ? savedPrefs.gamesPerRound
      : defaultGamesPerRound,
  );
  const [modalUnitMode, setModalUnitMode] = useState<'allGroupsSet' | 'singleTicket'>(() =>
    savedPrefs?.unitMode === 'singleTicket' || savedPrefs?.unitMode === 'allGroupsSet'
      ? savedPrefs.unitMode
      : defaultUnitMode,
  );
  const [modalCombosPerRound, setModalCombosPerRound] = useState<number>(() =>
    typeof savedPrefs?.combosPerRound === 'number' && savedPrefs.combosPerRound >= 1
      ? savedPrefs.combosPerRound
      : defaultCombosPerRound,
  );
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    const validSet = new Set(
      algorithmOptions
        .filter((a) => !a.isPersonal || hasPersonalMarkings)
        .map((a) => a.id),
    );
    if (Array.isArray(savedPrefs?.selectedIds)) {
      const kept = savedPrefs.selectedIds.filter((id: string) => validSet.has(id));
      if (kept.length > 0) return kept;
    }
    if (defaultSelectedIds) {
      const preferred = defaultSelectedIds.filter((id) => validSet.has(id));
      if (preferred.length > 0) return preferred;
    }
    return Array.from(validSet);
  });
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
  const [validating, setValidating] = useState(false);
  const [validationResults, setValidationResults] = useState<OptimizerValidationSummary[] | null>(
    null,
  );
  const [baselineValidation, setBaselineValidation] = useState<OptimizerValidationSummary[] | null>(null);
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
        return prev.filter((id) => validSet.has(id));
      });
    } else {
      abortRef.current = true;
      setRunning(false);
      setAbortRequested(false);
    }
  }, [isOpen, algorithmOptions, hasPersonalMarkings]);

  useEffect(() => {
    try {
      const payload: SavedRatioPrefs = {
        searchRounds: modalSearchRounds,
        cutoffRound,
        valStartRound,
        valEndRound,
        gamesPerRound: modalGamesPerRound,
        unitMode: modalUnitMode,
        combosPerRound: modalCombosPerRound,
        selectedIds,
      };
      window.localStorage.setItem(`${RATIO_PREFS_STORAGE_PREFIX}${kind}`, JSON.stringify(payload));
    } catch {
      // ignore storage quota errors
    }
  }, [
    kind,
    modalSearchRounds,
    cutoffRound,
    valStartRound,
    valEndRound,
    modalGamesPerRound,
    modalUnitMode,
    modalCombosPerRound,
    selectedIds,
  ]);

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
        return prev.filter((x) => x !== opt.id);
      }
      return [...prev, opt.id];
    });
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
    items: RatioResultCardItem[],
    startRound: number,
    endRound: number,
    cfg: RatioOptimizerSearchConfig,
    baselines?: RatioBaselineRow[],
  ) => {
    if (!onValidateItems || items.length === 0 || endRound < startRound || startRound <= 0) return;
    setValidating(true);
    try {
      const roundsToTest = endRound - startRound + 1;
      const baselineItems = (baselines ?? []).map((b) => b.item);
      const all = await onValidateItems([...items, ...baselineItems], roundsToTest, cfg, endRound);
      const summaries = all.slice(0, items.length);
      setBaselineValidation(baselineItems.length > 0 ? all.slice(items.length) : null);
      setValidationResults(summaries);
      setLastValidatedRange({ start: startRound, end: endRound });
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
    setBaselineValidation(null);
    setPresetDrafts({});

    const searchCfg: RatioOptimizerSearchConfig = {
      testRounds: modalSearchRounds,
      cutoffRound: effectiveCutoffRound,
      gamesPerRound: planSummaryNote ? defaultGamesPerRound : modalGamesPerRound,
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
        setLastValidatedRange(null);
        if (onValidateItems && plannedHoldoutRounds > 0) {
          void runValidation(res.items, valStartRound, valEndRound, searchCfg, res.baselines);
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

  return (
    <div
      className="strategy-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={titleOverride ?? 'AI 최적 비율 찾기'}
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
              <h3 style={{ margin: 0, fontSize: 16 }}>{titleOverride ?? 'AI 최적 비율 찾기 (5% 단위)'}</h3>
              <div className="muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
                {subtitleOverride ?? '과거 구간 데이터로 최적 비율을 찾고, 원하는 최근 구간으로 바로 검증합니다'}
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
          >
            {kind === 'lotto' && planSummaryNote && (
              <div className="timeline-slider-field">
                <div className="timeline-slider-head">
                  <strong className="optimizer-setting-label">구매 계획 기준</strong>
                </div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {planSummaryNote}
                </div>
              </div>
            )}
            {kind === 'lotto' && !planSummaryNote && (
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
                  <span>20게임</span>
                  <span>35게임</span>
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
                <div className="timeline-slider-ticks positioned">
                  {[1, 5, 10, 15].map((v) => {
                    const pct = ((v - 1) / 14) * 100;
                    const edgeClass = v === 1 ? 'edge-start' : v === 15 ? 'edge-end' : '';
                    return (
                      <span
                        key={v}
                        className={`timeline-slider-tick-item ${edgeClass}`}
                        style={{ left: `${pct}%` }}
                      >
                        {v}조합
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
          </OptimizerScopeFields>
          {warnValidationOverlap &&
            plannedHoldoutRounds > 0 &&
            valStartRound <= effectiveCutoffRound &&
            valEndRound >= effectiveCutoffRound - modalSearchRounds + 1 && (
              <div className="optimizer-partial-banner">
                <AlertTriangle size={15} color="#fbbf24" style={{ flexShrink: 0 }} />
                <span>
                  검증 구간이 학습 구간({Math.max(1, effectiveCutoffRound - modalSearchRounds + 1)}~
                  {effectiveCutoffRound}회)과 겹칩니다. 학습에 쓴 회차로 검증하면 성적이 실제보다 좋게
                  나옵니다. 검증 구간을 학습 구간 뒤로 옮겨 주세요.
                </span>
              </div>
            )}

          <div className="optimizer-preset-box">
            <div
              className="row-wrap"
              style={{ justifyContent: 'space-between', marginBottom: 8 }}
            >
              <strong style={{ fontSize: 13 }}>
                2. 조합에 포함할 알고리즘 ({effectiveSelected.length}/{algorithmOptions.length})
              </strong>
              {(() => {
                const availableIds = algorithmOptions
                  .filter((a) => !a.isPersonal || hasPersonalMarkings)
                  .map((a) => a.id);
                const isAllSelected =
                  availableIds.length > 0 &&
                  availableIds.every((id) => effectiveSelected.includes(id));
                return (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={running || availableIds.length === 0}
                    onClick={() => setSelectedIds(isAllSelected ? [] : availableIds)}
                  >
                    {isAllSelected ? '전체 해제' : '전체 선택'}
                  </button>
                );
              })()}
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
                    중단 요청에 따라 <strong>지금까지 탐색한 {completed.evaluatedCount.toLocaleString()}건</strong>{resultWording?.abortedSuffix ?? '의 분석만으로 최적 비율을 도출했습니다.'}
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
                  {onValidateItems && lastSearchConfig && (() => {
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
                          void runValidation(completed.items, valStartRound, valEndRound, lastSearchConfig, completed.baselines)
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
                const buildDefaultPresetName = (): string => {
                  if (!lastSearchConfig) return `${resultWording?.presetPrefix ?? '최적 비율'} ${item.rank}순위`;
                  const trainEnd = lastSearchConfig.cutoffRound;
                  const trainStart = Math.max(1, trainEnd - lastSearchConfig.testRounds + 1);
                  const parts: string[] = [`학습${trainStart}~${trainEnd}`];
                  if (lastValidatedRange) {
                    parts.push(`검증${lastValidatedRange.start}~${lastValidatedRange.end}`);
                  } else if (valSummary && valSummary.testedRounds > 0) {
                    const valEnd = valEndRound;
                    const valStart = Math.max(1, valEnd - valSummary.testedRounds + 1);
                    parts.push(`검증${valStart}~${valEnd}`);
                  } else if (plannedHoldoutRounds > 0) {
                    parts.push(`검증${valStartRound}~${valEndRound}`);
                  }
                  if (kind === 'lotto') {
                    parts.push(`${lastSearchConfig.gamesPerRound}게임`);
                  } else {
                    const unitTag = lastSearchConfig.unitMode === 'singleTicket' ? '낱장' : '세트';
                    parts.push(`${unitTag}${lastSearchConfig.combosPerRound}조합`);
                  }
                  return `${parts.join('·')} ${item.rank}순위`;
                };
                const draftName = presetDrafts[idx] ?? buildDefaultPresetName();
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
                          onApplyRatio(idx, undefined, applyTargetRounds, applyValEndRound);
                          onClose();
                        }}
                      >
                        <Check size={13} />{' '}
                        {applyTargetRounds ? `적용 · 최근 ${applyTargetRounds}회 반영` : '이 비율 적용'}
                      </button>
                    </div>
                    {applyNote && (
                      <div className="muted" style={{ fontSize: 11.5, margin: '-4px 0 8px', textAlign: 'right' }}>
                        {applyNote}
                      </div>
                    )}
                    {showNoValidationNote && !valSummary && plannedHoldoutRounds <= 0 && (
                      <div className="muted" style={{ fontSize: 11.5, marginBottom: 8, color: '#fcd34d' }}>
                        검증 없음: 같은 구간에서 고른 성적입니다
                      </div>
                    )}

                    <div className="optimizer-assign-list">
                      {item.summaryParts.map((sp) => (
                        <span key={sp.id} className="optimizer-assign-pill">
                          {sp.label} <strong>{sp.weight}%</strong>
                        </span>
                      ))}
                    </div>

                    <div className={`optimizer-metrics-grid ${valSummary ? 'two-col' : ''}`}>
                      <div className="optimizer-metric-block train">
                        <div className="optimizer-metric-head">
                          <span className="optimizer-metric-tag train">📘 학습 구간</span>
                          <span className="muted" style={{ fontSize: 11 }}>
                            {Math.max(1, (lastSearchConfig?.cutoffRound ?? effectiveCutoffRound) - (lastSearchConfig?.testRounds ?? modalSearchRounds) + 1)}~{lastSearchConfig?.cutoffRound ?? effectiveCutoffRound}회 ({lastSearchConfig?.testRounds ?? modalSearchRounds}회)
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
                        <div className="optimizer-metric-finance">
                          <span className="muted">{item.totalCost.toLocaleString()}원</span>
                          {' → '}
                          <span style={{ color: item.totalPrize >= item.totalCost ? '#34d399' : '#38bdf8' }}>
                            {item.totalPrize.toLocaleString()}원
                          </span>{' '}
                          <span className="muted">({item.roiPct.toFixed(1)}%)</span>
                        </div>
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
                          onApplyRatio(idx, draftName.trim(), applyTargetRounds, applyValEndRound);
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
              {completed.baselines && completed.baselines.length > 0 && (
                <div className="optimizer-baseline">
                  <strong style={{ fontSize: 13 }}>{baselineTitle ?? '알고리즘 하나만 썼을 때'}</strong>
                  <table className="data-table" style={{ marginTop: 6 }}>
                    <thead>
                      <tr>
                        <th>알고리즘(100%)</th>
                        <th>학습 당첨 회차</th>
                        <th>검증 당첨 회차</th>
                      </tr>
                    </thead>
                    <tbody>
                      {completed.baselines.map((b, bIdx) => {
                        const v = baselineValidation?.[bIdx];
                        return (
                          <tr key={b.label}>
                            <td>{b.label}</td>
                            <td>
                              {b.trainHitRounds}/{b.trainRounds}
                            </td>
                            <td>
                              {v && v.hitRounds !== undefined
                                ? `${v.hitRounds}/${v.testedRounds}`
                                : validating
                                  ? '검증 중...'
                                  : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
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
              disabled={running || effectiveSelected.length === 0}
              onClick={() => void handleStart()}
            >
              {running ? (
                <>
                  <Loader2 size={16} className="spin-icon" /> 탐색 중...
                </>
              ) : (
                <>
                  <Play size={16} /> {resultWording?.startLabel ?? '최적 비율 탐색 시작'}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
