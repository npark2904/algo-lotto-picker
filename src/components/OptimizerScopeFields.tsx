import React, { useMemo, useRef, useState } from 'react';
import { GripVertical, Minus, Plus, Sparkles } from 'lucide-react';
import { NumericInput } from './NumericInput';

export interface TestRoundOption {
  value: number;
  label: string;
}

export interface DrawDatePoint {
  round: number;
  date: string;
}

export interface OptimizerValidationSummary {
  testedRounds: number;
  totalCost: number;
  totalPrize: number;
  roiPct: number;
  /** `text`, when given, is shown instead of "label count". */
  rankSummaryPills: { label: string; count: number; highlight?: boolean; text?: string }[];
  extraSummary?: string;
  /** Optional: rounds with at least one win (lotto single-algorithm baseline table). */
  hitRounds?: number;
}

export function computeMinValidCutoff(latestRound: number): number {
  return Math.min(latestRound, Math.max(1, Math.min(60, latestRound)));
}

export function formatKoreanMonthDay(dateStr: string): string {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(dateStr.trim());
  if (!m) return dateStr;
  return `${Number(m[2])}.${Number(m[3])}`;
}

export function formatKoreanYearMonth(dateStr: string): string {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(dateStr.trim());
  if (!m) return dateStr;
  return `${m[1].slice(2)}.${Number(m[2])}.${Number(m[3])}`;
}

export function resolveCutoffRoundByDate(
  sortedDraws: DrawDatePoint[],
  latestRound: number,
  targetDate: string,
): number {
  const minValidCutoff = computeMinValidCutoff(latestRound);
  if (sortedDraws.length === 0 || !targetDate) {
    return latestRound;
  }
  let matchedRound = minValidCutoff;
  for (const d of sortedDraws) {
    if (d.date <= targetDate) {
      matchedRound = d.round;
    } else {
      break;
    }
  }
  return Math.max(minValidCutoff, Math.min(latestRound, matchedRound));
}

type DragTarget = 'start' | 'end' | 'bar' | null;

const RECENT_DETAIL_ROUNDS = 120;
const COMPRESSED_WIDTH_PCT = 25;

export interface DualRangeTimelineLaneProps {
  label?: string;
  variant: 'train' | 'test' | 'retest';
  minRound: number;
  maxRound: number;
  allowedMinStart: number;
  minLength?: number;
  startRound: number;
  endRound: number;
  snapStartTo?: number;
  snapEndTo?: number;
  disabled?: boolean;
  emptyLabel?: string;
  onChangeRange: (nextStart: number, nextEnd: number) => void;
  showAxis?: boolean;
  byRound?: Map<number, DrawDatePoint>;
}

export const DualRangeTimelineLane: React.FC<DualRangeTimelineLaneProps> = ({
  label,
  variant,
  minRound,
  maxRound,
  allowedMinStart,
  minLength = 1,
  startRound,
  endRound,
  snapStartTo,
  snapEndTo,
  disabled = false,
  emptyLabel,
  onChangeRange,
  showAxis = false,
  byRound,
}) => {
  const [activeDrag, setActiveDrag] = useState<DragTarget>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const didDragRef = useRef(false);
  const barOriginRef = useRef<{
    clientX: number;
    initialStart: number;
    initialEnd: number;
    initialEndRatio: number;
  } | null>(null);

  const hasRange = startRound > 0 && endRound >= startRound && endRound <= maxRound;
  const totalSpan = Math.max(1, maxRound - minRound);
  const useCompressedScale = totalSpan > RECENT_DETAIL_ROUNDS;
  const splitRound = useCompressedScale ? Math.max(minRound + 1, maxRound - RECENT_DETAIL_ROUNDS) : minRound;

  const toPct = (round: number): number => {
    const clamped = Math.max(minRound, Math.min(maxRound, round));
    if (!useCompressedScale) {
      return ((clamped - minRound) / totalSpan) * 100;
    }
    if (clamped <= splitRound) {
      return ((clamped - minRound) / Math.max(1, splitRound - minRound)) * COMPRESSED_WIDTH_PCT;
    }
    return (
      COMPRESSED_WIDTH_PCT +
      ((clamped - splitRound) / Math.max(1, maxRound - splitRound)) * (100 - COMPRESSED_WIDTH_PCT)
    );
  };

  const ratioToRound = (ratio: number): number => {
    const r = Math.max(0, Math.min(1, ratio));
    if (!useCompressedScale) {
      return Math.round(minRound + r * totalSpan);
    }
    const splitRatio = COMPRESSED_WIDTH_PCT / 100;
    if (r <= splitRatio) {
      return Math.round(minRound + (r / splitRatio) * (splitRound - minRound));
    }
    return Math.round(
      splitRound + ((r - splitRatio) / (1 - splitRatio)) * (maxRound - splitRound),
    );
  };

  const clientXToRound = (clientX: number, fallback: number): number => {
    const el = trackRef.current;
    if (!el) return fallback;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return ratioToRound(ratio);
  };

  const applySnap = (candidate: number, target?: number): number => {
    if (target === undefined) return candidate;
    if (Math.abs(toPct(candidate) - toPct(target)) <= 2.2) {
      return target;
    }
    return candidate;
  };

  const handlePointerDown = (
    target: Exclude<DragTarget, null>,
    e: React.PointerEvent<HTMLElement>,
  ) => {
    if (disabled) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    didDragRef.current = false;
    setActiveDrag(target);
    if (target === 'bar' && hasRange) {
      barOriginRef.current = {
        clientX: e.clientX,
        initialStart: startRound,
        initialEnd: endRound,
        initialEndRatio: toPct(endRound) / 100,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!activeDrag || disabled || !hasRange) return;
    didDragRef.current = true;
    if (activeDrag === 'start') {
      const targetRound = applySnap(clientXToRound(e.clientX, startRound), snapStartTo);
      const nextStart = Math.max(
        allowedMinStart,
        Math.min(endRound - minLength + 1, targetRound),
      );
      onChangeRange(nextStart, endRound);
    } else if (activeDrag === 'end') {
      const rawRound = clientXToRound(e.clientX, endRound);
      const snappedEdge = maxRound - rawRound <= 2 ? maxRound : rawRound;
      const targetRound = applySnap(snappedEdge, snapEndTo);
      const nextEnd = Math.max(
        allowedMinStart + minLength - 1,
        Math.min(maxRound, targetRound),
      );
      const nextStart = Math.min(startRound, nextEnd - minLength + 1);
      onChangeRange(nextStart, nextEnd);
    } else if (activeDrag === 'bar' && barOriginRef.current && trackRef.current) {
      const rect = trackRef.current.getBoundingClientRect();
      const dxRatio = (e.clientX - barOriginRef.current.clientX) / Math.max(1, rect.width);
      const targetEndRound = ratioToRound(barOriginRef.current.initialEndRatio + dxRatio);
      const len = barOriginRef.current.initialEnd - barOriginRef.current.initialStart + 1;
      const minEnd = allowedMinStart + len - 1;
      const nextEnd = Math.max(minEnd, Math.min(maxRound, targetEndRound));
      const nextStart = nextEnd - len + 1;
      onChangeRange(nextStart, nextEnd);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLElement>) => {
    if (!activeDrag) return;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setActiveDrag(null);
    barOriginRef.current = null;
  };

  const handleTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (disabled || activeDrag) return;
    if (didDragRef.current) {
      didDragRef.current = false;
      return;
    }
    const clickedRound = clientXToRound(e.clientX, maxRound);
    if (!hasRange) {
      const nextStart = Math.max(allowedMinStart, Math.min(maxRound - minLength + 1, clickedRound));
      onChangeRange(nextStart, Math.min(maxRound, nextStart + minLength - 1));
      return;
    }
    const distStart = Math.abs(toPct(clickedRound) - toPct(startRound));
    const distEnd = Math.abs(toPct(clickedRound) - toPct(endRound));
    if (distStart < distEnd) {
      const targetRound = applySnap(clickedRound, snapStartTo);
      const nextStart = Math.max(
        allowedMinStart,
        Math.min(endRound - minLength + 1, targetRound),
      );
      onChangeRange(nextStart, endRound);
    } else {
      const snappedEdge = maxRound - clickedRound <= 2 ? maxRound : clickedRound;
      const targetRound = applySnap(snappedEdge, snapEndTo);
      const nextEnd = Math.max(
        allowedMinStart + minLength - 1,
        Math.min(maxRound, targetRound),
      );
      const nextStart = Math.min(startRound, nextEnd - minLength + 1);
      onChangeRange(nextStart, nextEnd);
    }
  };

  const startPct = hasRange ? toPct(startRound) : 100;
  const endPct = hasRange ? toPct(endRound) : 100;
  const widthPct = hasRange ? Math.max(1.5, endPct - startPct) : 0;
  const count = hasRange ? endRound - startRound + 1 : 0;
  const segLabelPrefix = variant === 'train' ? '학습' : variant === 'retest' ? '재검증' : '검증';
  const handleToneClass = variant === 'train' ? 'start' : variant === 'retest' ? 'retest' : 'split';
  const isStartSnapped = snapStartTo !== undefined && hasRange && startRound === snapStartTo;
  const isEndSnapped = snapEndTo !== undefined && hasRange && endRound === snapEndTo;

  return (
    <>
      <div className="timeline-lane-row">
        {label && <span className={`timeline-lane-tag ${variant}`}>{label}</span>}
        <div
          ref={trackRef}
          className={`timeline-track ${activeDrag ? 'dragging' : ''}`}
          onClick={handleTrackClick}
        >
          <div className="timeline-rail">
            {useCompressedScale && (
              <>
                <div
                  className="timeline-compressed-zone"
                  style={{ width: `${COMPRESSED_WIDTH_PCT}%` }}
                  title={`과거 회차(${minRound}~${splitRound}회) 압축 영역`}
                />
                <div
                  className="timeline-compress-divider"
                  style={{ left: `${COMPRESSED_WIDTH_PCT}%` }}
                  title={`압축 경계 (${splitRound}회)`}
                />
              </>
            )}
          </div>

          {!hasRange && emptyLabel && (
            <span className="timeline-empty-hint">{emptyLabel}</span>
          )}

          {hasRange && (
            <>
              <div
                className={`timeline-segment ${variant} independent ${activeDrag === 'bar' ? 'active' : ''}`}
                style={{ left: `${startPct}%`, width: `${widthPct}%` }}
                onPointerDown={(e) => handlePointerDown('bar', e)}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                title="가운데 막대를 드래그해 간격을 유지한 채 이동"
              >
                {widthPct >= 14 && (
                  <span className="timeline-seg-label">
                    {segLabelPrefix} {count}회
                  </span>
                )}
              </div>

              <div
                role="slider"
                tabIndex={disabled ? -1 : 0}
                aria-label={`${segLabelPrefix} 시작 회차`}
                aria-valuemin={allowedMinStart}
                aria-valuemax={endRound - minLength + 1}
                aria-valuenow={startRound}
                className={`timeline-handle ${handleToneClass} ${activeDrag === 'start' ? 'active' : ''} ${isStartSnapped ? 'snapped' : ''}`}
                style={{ left: `${startPct}%` }}
                onPointerDown={(e) => handlePointerDown('start', e)}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') {
                    onChangeRange(Math.max(allowedMinStart, startRound - 1), endRound);
                  }
                  if (e.key === 'ArrowRight') {
                    onChangeRange(Math.min(endRound - minLength + 1, startRound + 1), endRound);
                  }
                }}
              >
                <div className={`timeline-handle-tooltip ${handleToneClass}`}>
                  {startRound}회{isStartSnapped ? ' · 연결' : ''}
                </div>
                <div className="timeline-handle-knob">
                  <GripVertical size={11} />
                </div>
              </div>

              <div
                role="slider"
                tabIndex={disabled ? -1 : 0}
                aria-label={`${segLabelPrefix} 종료 회차`}
                aria-valuemin={startRound + minLength - 1}
                aria-valuemax={maxRound}
                aria-valuenow={endRound}
                className={`timeline-handle ${handleToneClass} ${activeDrag === 'end' ? 'active' : ''} ${isEndSnapped ? 'snapped' : ''}`}
                style={{ left: `${endPct}%` }}
                onPointerDown={(e) => handlePointerDown('end', e)}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') {
                    onChangeRange(startRound, Math.max(startRound + minLength - 1, endRound - 1));
                  }
                  if (e.key === 'ArrowRight') {
                    onChangeRange(startRound, Math.min(maxRound, endRound + 1));
                  }
                }}
              >
                <div className={`timeline-handle-tooltip ${handleToneClass}`}>
                  {endRound === maxRound ? '최신' : `${endRound}회`}
                  {isEndSnapped ? ' · 연결' : ''}
                </div>
                <div className="timeline-handle-knob">
                  <GripVertical size={11} />
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {showAxis && (
        <div
          className={`timeline-axis ${useCompressedScale ? 'compressed' : ''}`}
          style={{ marginLeft: label ? 44 : 10 }}
        >
          <span>{minRound}회</span>
          {useCompressedScale ? (
            <span
              className="timeline-axis-split"
              style={{ left: `${COMPRESSED_WIDTH_PCT}%` }}
              title={`1~${splitRound}회 과거 압축 구간 · ${splitRound}~${maxRound}회 상세 구간`}
            >
              {splitRound}회 · 상세 ▶
            </span>
          ) : (
            <span>{Math.round((minRound + maxRound) / 2)}회</span>
          )}
          <span>
            최신 {maxRound}회
            {byRound?.get(maxRound)?.date ? ` (${formatKoreanMonthDay(byRound.get(maxRound)!.date)})` : ''}
          </span>
        </div>
      )}
    </>
  );
};

interface OptimizerScopeFieldsProps {
  searchRounds: number;
  onChangeSearchRounds: (value: number) => void;
  cutoffRound: number;
  onChangeCutoffRound: (round: number) => void;
  valStartRound?: number;
  valEndRound?: number;
  onChangeValRange?: (startRound: number, endRound: number) => void;
  latestRound: number;
  drawDates?: DrawDatePoint[];
  disabled?: boolean;
  children?: React.ReactNode;
}

const TIMELINE_PRESETS: { label: string; search: number; holdout: number }[] = [
  { label: '30학습 · 20검증', search: 30, holdout: 20 },
  { label: '50학습 · 20검증', search: 50, holdout: 20 },
  { label: '50학습 · 30검증', search: 50, holdout: 30 },
  { label: '100학습 · 30검증', search: 100, holdout: 30 },
  { label: '최신 30회 전체', search: 30, holdout: 0 },
];

export const OptimizerScopeFields: React.FC<OptimizerScopeFieldsProps> = ({
  searchRounds,
  onChangeSearchRounds,
  cutoffRound,
  onChangeCutoffRound,
  valStartRound,
  valEndRound,
  onChangeValRange,
  latestRound,
  drawDates = [],
  disabled = false,
  children,
}) => {
  const minHistoryBound = computeMinValidCutoff(latestRound);
  const minSearchRounds = 5;
  const minCutoffAllowed = Math.min(latestRound, minHistoryBound + minSearchRounds);

  const safeCutoff = Math.max(minCutoffAllowed, Math.min(latestRound, cutoffRound || latestRound));
  const maxSearchForCutoff = Math.max(minSearchRounds, safeCutoff);
  const safeSearch = Math.max(minSearchRounds, Math.min(maxSearchForCutoff, searchRounds));
  const searchStartRound = Math.max(1, safeCutoff - safeSearch + 1);

  const minValAllowed = 1;
  const hasExplicitVal =
    typeof valStartRound === 'number' &&
    typeof valEndRound === 'number' &&
    onChangeValRange !== undefined;
  const rawValStart = hasExplicitVal ? valStartRound : safeCutoff + 1;
  const rawValEnd = hasExplicitVal ? valEndRound : latestRound;
  const hasValidation = rawValStart > 0 && rawValEnd >= rawValStart && rawValEnd <= latestRound;
  const safeValEnd = hasValidation ? Math.max(minValAllowed, Math.min(latestRound, rawValEnd)) : 0;
  const safeValStart = hasValidation
    ? Math.max(minValAllowed, Math.min(safeValEnd, rawValStart))
    : 0;
  const holdoutCount = hasValidation ? safeValEnd - safeValStart + 1 : 0;

  const { byRound } = useMemo(() => {
    const map = new Map<number, DrawDatePoint>();
    for (const d of drawDates) {
      map.set(d.round, d);
    }
    return {
      byRound: map,
    };
  }, [drawDates]);

  const updateValRange = (nextStart: number, nextEnd: number) => {
    if (onChangeValRange) {
      onChangeValRange(nextStart, nextEnd);
    } else {
      const clampedCutoff = Math.max(minCutoffAllowed, Math.min(latestRound, nextStart - 1));
      onChangeCutoffRound(clampedCutoff);
    }
  };

  const fmtDate = (round: number): string => {
    const d = byRound.get(round)?.date;
    return d ? formatKoreanYearMonth(d) : '';
  };

  const applyPreset = (search: number, holdout: number) => {
    if (disabled) return;
    const nextCutoff = Math.max(minCutoffAllowed, latestRound - holdout);
    const nextSearch = Math.max(minSearchRounds, Math.min(nextCutoff, search));
    onChangeCutoffRound(nextCutoff);
    onChangeSearchRounds(nextSearch);
    if (onChangeValRange) {
      if (holdout > 0 && nextCutoff < latestRound) {
        onChangeValRange(nextCutoff + 1, latestRound);
      } else {
        onChangeValRange(0, 0);
      }
    }
  };

  const adjustSearch = (delta: number) => {
    if (disabled) return;
    onChangeSearchRounds(Math.max(minSearchRounds, Math.min(maxSearchForCutoff, safeSearch + delta)));
  };

  const adjustHoldout = (delta: number) => {
    if (disabled) return;
    if (!hasValidation) {
      if (delta > 0) {
        const start = Math.max(minValAllowed, Math.min(latestRound, safeCutoff + 1));
        updateValRange(start, latestRound);
      }
      return;
    }
    if (delta < 0) {
      if (holdoutCount <= 1) {
        updateValRange(0, 0);
      } else {
        updateValRange(safeValStart + 1, safeValEnd);
      }
    } else {
      if (safeValStart > minValAllowed) {
        updateValRange(safeValStart - 1, safeValEnd);
      } else if (safeValEnd < latestRound) {
        updateValRange(safeValStart, safeValEnd + 1);
      }
    }
  };

  return (
    <div className="optimizer-preset-box stack-sm">
      <div className="timeline-header-row">
        <div className="row-wrap" style={{ gap: 6 }}>
          <Sparkles size={14} color="#38bdf8" />
          <strong style={{ fontSize: 13 }}>1. 타임라인으로 학습 · 검증 구간 지정</strong>
        </div>
      </div>

      {/* 1-tap quick presets */}
      <div className="timeline-preset-strip">
        {TIMELINE_PRESETS.map((p) => {
          const isCurrent =
            safeSearch === p.search &&
            holdoutCount === p.holdout &&
            (p.holdout === 0 || (safeValStart === safeCutoff + 1 && safeValEnd === latestRound));
          return (
            <button
              key={p.label}
              type="button"
              className={`timeline-preset-chip ${isCurrent ? 'active' : ''}`}
              disabled={disabled}
              onClick={() => applyPreset(p.search, p.holdout)}
            >
              {p.label}
            </button>
          );
        })}
      </div>

      {/* Interactive Visual Timeline Track (Dual independent fixed-axis lanes: 1 ~ latestRound) */}
      <div className="timeline-scrubber-wrap">
        <div className="timeline-guide-caption">
          <span>← 학습·검증 양쪽 끝 핸들이나 막대를 드래그해 각 구간을 독립적으로 조절하세요 →</span>
        </div>

        <DualRangeTimelineLane
          label="학습"
          variant="train"
          minRound={1}
          maxRound={latestRound}
          allowedMinStart={1}
          minLength={minSearchRounds}
          startRound={searchStartRound}
          endRound={safeCutoff}
          snapEndTo={hasValidation ? safeValStart - 1 : undefined}
          disabled={disabled}
          onChangeRange={(nextStart, nextEnd) => {
            const clampedEnd = Math.max(minCutoffAllowed, Math.min(latestRound, nextEnd));
            const clampedStart = Math.max(1, Math.min(clampedEnd - minSearchRounds + 1, nextStart));
            onChangeCutoffRound(clampedEnd);
            onChangeSearchRounds(clampedEnd - clampedStart + 1);
          }}
        />

        <div style={{ marginTop: 12 }}>
          <DualRangeTimelineLane
            label="검증"
            variant="test"
            minRound={1}
            maxRound={latestRound}
            allowedMinStart={minValAllowed}
            minLength={1}
            startRound={safeValStart}
            endRound={safeValEnd}
            snapStartTo={safeCutoff + 1}
            disabled={disabled}
            emptyLabel="검증 분리 안 함 (트랙 클릭 또는 아래 + 버튼으로 추가)"
            onChangeRange={(nextStart, nextEnd) => updateValRange(nextStart, nextEnd)}
            showAxis
            byRound={byRound}
          />
        </div>
      </div>

      {/* Compact Visual Readout & Stepper Cards */}
      <div className="timeline-cards-grid">
        <div className="timeline-info-card train">
          <div className="timeline-info-head">
            <span className="timeline-dot train" />
            <strong>AI 탐색 (학습)</strong>
            <span className="timeline-range-tag">
              {searchStartRound}~{safeCutoff}회
            </span>
          </div>
          <div className="timeline-round-inputs">
            <NumericInput
              className="input-field timeline-round-input"
              min={1}
              max={safeCutoff - minSearchRounds + 1}
              value={searchStartRound}
              defaultValue={searchStartRound}
              disabled={disabled}
              aria-label="학습 시작 회차 입력"
              onChangeValue={(nextStart) => {
                onChangeSearchRounds(safeCutoff - nextStart + 1);
              }}
            />
            <span className="muted">~</span>
            <NumericInput
              className="input-field timeline-round-input"
              min={minCutoffAllowed}
              max={latestRound}
              value={safeCutoff}
              defaultValue={safeCutoff}
              disabled={disabled}
              aria-label="학습 종료 회차 입력"
              onChangeValue={(nextEnd) => {
                const nextSearch = Math.max(minSearchRounds, Math.min(nextEnd, nextEnd - searchStartRound + 1));
                onChangeCutoffRound(nextEnd);
                onChangeSearchRounds(nextSearch);
              }}
            />
            <span className="muted" style={{ fontSize: 11 }}>회</span>
          </div>
          <div className="timeline-info-body">
            <span className="muted" style={{ fontSize: 11 }}>
              {fmtDate(searchStartRound) && fmtDate(safeCutoff)
                ? `${fmtDate(searchStartRound)} ~ ${fmtDate(safeCutoff)}`
                : '과거 탐색 구간'}
            </span>
            <div className="timeline-stepper">
              <button
                type="button"
                className="timeline-step-btn"
                disabled={disabled || safeSearch <= minSearchRounds}
                onClick={() => adjustSearch(-1)}
                aria-label="학습 회차 1회 감소"
              >
                <Minus size={12} />
              </button>
              <strong className="timeline-step-val">{safeSearch}회</strong>
              <button
                type="button"
                className="timeline-step-btn"
                disabled={disabled || safeSearch >= maxSearchForCutoff}
                onClick={() => adjustSearch(1)}
                aria-label="학습 회차 1회 증가"
              >
                <Plus size={12} />
              </button>
            </div>
          </div>
        </div>

        <div className={`timeline-info-card test ${holdoutCount === 0 ? 'inactive' : ''}`}>
          <div className="timeline-info-head">
            <span className="timeline-dot test" />
            <strong>실전 검증 (테스트)</strong>
            <span className="timeline-range-tag test">
              {hasValidation ? `${safeValStart}~${safeValEnd}회` : '분리 안 함'}
            </span>
          </div>
          {hasValidation && (
            <div className="timeline-round-inputs">
              <NumericInput
                className="input-field timeline-round-input"
                min={minValAllowed}
                max={safeValEnd}
                value={safeValStart}
                defaultValue={safeValStart}
                disabled={disabled}
                aria-label="검증 시작 회차 입력"
                onChangeValue={(nextStart) => {
                  updateValRange(nextStart, safeValEnd);
                }}
              />
              <span className="muted">~</span>
              <NumericInput
                className="input-field timeline-round-input"
                min={safeValStart}
                max={latestRound}
                value={safeValEnd}
                defaultValue={safeValEnd}
                disabled={disabled}
                aria-label="검증 종료 회차 입력"
                onChangeValue={(nextEnd) => {
                  updateValRange(safeValStart, nextEnd);
                }}
              />
              <span className="muted" style={{ fontSize: 11 }}>회</span>
            </div>
          )}
          <div className="timeline-info-body">
            <span className="muted" style={{ fontSize: 11 }}>
              {hasValidation
                ? fmtDate(safeValStart) && fmtDate(safeValEnd)
                  ? `${fmtDate(safeValStart)} ~ ${fmtDate(safeValEnd)}`
                  : '실전 검증 구간'
                : '+ 버튼을 눌러 검증 구간 추가'}
            </span>
            <div className="timeline-stepper">
              <button
                type="button"
                className="timeline-step-btn"
                disabled={disabled || holdoutCount <= 0}
                onClick={() => adjustHoldout(-1)}
                aria-label="검증 회차 1회 감소"
              >
                <Minus size={12} />
              </button>
              <strong className="timeline-step-val">
                {holdoutCount > 0 ? `${holdoutCount}회` : '0회'}
              </strong>
              <button
                type="button"
                className="timeline-step-btn"
                disabled={disabled || (hasValidation && safeValStart <= minValAllowed && safeValEnd >= latestRound)}
                onClick={() => adjustHoldout(1)}
                aria-label="검증 회차 1회 증가"
              >
                <Plus size={12} />
              </button>
            </div>
          </div>
        </div>
      </div>

      {children}
    </div>
  );
};
