import React, { useMemo, useRef, useState } from 'react';
import { Calendar, GripVertical, Minus, Plus, Sparkles } from 'lucide-react';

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
  rankSummaryPills: { label: string; count: number; highlight?: boolean }[];
  extraSummary?: string;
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

type TimelineZoom = 120 | 260 | 'all';
type DragTarget = 'start' | 'split' | 'bar' | null;

interface OptimizerScopeFieldsProps {
  searchRounds: number;
  onChangeSearchRounds: (value: number) => void;
  cutoffRound: number;
  onChangeCutoffRound: (round: number) => void;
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
  latestRound,
  drawDates = [],
  disabled = false,
  children,
}) => {
  const [zoom, setZoom] = useState<TimelineZoom>(120);
  const [activeDrag, setActiveDrag] = useState<DragTarget>(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const barDragOriginRef = useRef<{
    clientX: number;
    initialStart: number;
    initialCutoff: number;
  } | null>(null);

  const minHistoryBound = computeMinValidCutoff(latestRound);
  const minSearchRounds = 5;
  const minCutoffAllowed = Math.min(latestRound, minHistoryBound + minSearchRounds);

  const safeCutoff = Math.max(minCutoffAllowed, Math.min(latestRound, cutoffRound || latestRound));
  const maxSearchForCutoff = Math.max(minSearchRounds, safeCutoff - minHistoryBound);
  const safeSearch = Math.max(minSearchRounds, Math.min(maxSearchForCutoff, searchRounds));
  const searchStartRound = Math.max(minHistoryBound + 1, safeCutoff - safeSearch + 1);
  const holdoutCount = Math.max(0, latestRound - safeCutoff);

  const { sortedDraws, byRound, minDate, maxDate } = useMemo(() => {
    const sorted = [...drawDates].sort((a, b) => a.round - b.round);
    const map = new Map<number, DrawDatePoint>();
    for (const d of sorted) {
      map.set(d.round, d);
    }
    const minDraw = sorted.find((d) => d.round >= minCutoffAllowed) ?? sorted[0];
    const maxDraw = sorted[sorted.length - 1];
    return {
      sortedDraws: sorted,
      byRound: map,
      minDate: minDraw?.date ?? '',
      maxDate: maxDraw?.date ?? '',
    };
  }, [drawDates, minCutoffAllowed]);

  // Visible window start on the timeline (auto-expands if user dragged earlier than zoom preset)
  const baseWindowStart =
    zoom === 'all'
      ? Math.max(minHistoryBound, 1)
      : Math.max(minHistoryBound, latestRound - zoom);
  const windowStart = Math.max(
    minHistoryBound,
    Math.min(baseWindowStart, Math.max(minHistoryBound, searchStartRound - 10)),
  );
  const windowSpan = Math.max(1, latestRound - windowStart);

  const toPct = (round: number): number => {
    const clamped = Math.max(windowStart, Math.min(latestRound, round));
    return ((clamped - windowStart) / windowSpan) * 100;
  };

  const clientXToRound = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return safeCutoff;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return Math.round(windowStart + ratio * windowSpan);
  };

  const handlePointerDown = (
    target: Exclude<DragTarget, null>,
    e: React.PointerEvent<HTMLElement>,
  ) => {
    if (disabled) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setActiveDrag(target);
    if (target === 'bar') {
      barDragOriginRef.current = {
        clientX: e.clientX,
        initialStart: searchStartRound,
        initialCutoff: safeCutoff,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!activeDrag || disabled) return;
    if (activeDrag === 'start') {
      const targetRound = clientXToRound(e.clientX);
      const clampedStart = Math.max(
        minHistoryBound + 1,
        Math.min(safeCutoff - minSearchRounds + 1, targetRound),
      );
      onChangeSearchRounds(safeCutoff - clampedStart + 1);
    } else if (activeDrag === 'split') {
      const targetRound = clientXToRound(e.clientX);
      // Snap gently to latestRound when within 2 rounds of right edge
      const snapped = latestRound - targetRound <= 2 ? latestRound : targetRound;
      const nextCutoff = Math.max(minCutoffAllowed, Math.min(latestRound, snapped));
      const nextMaxSearch = Math.max(minSearchRounds, nextCutoff - minHistoryBound);
      onChangeCutoffRound(nextCutoff);
      if (safeSearch > nextMaxSearch) {
        onChangeSearchRounds(nextMaxSearch);
      }
    } else if (activeDrag === 'bar' && barDragOriginRef.current && trackRef.current) {
      const rect = trackRef.current.getBoundingClientRect();
      const dx = e.clientX - barDragOriginRef.current.clientX;
      const deltaRounds = Math.round((dx / Math.max(1, rect.width)) * windowSpan);
      const len = barDragOriginRef.current.initialCutoff - barDragOriginRef.current.initialStart + 1;
      let nextCutoff = barDragOriginRef.current.initialCutoff + deltaRounds;
      const minC = minHistoryBound + len;
      nextCutoff = Math.max(minC, Math.min(latestRound, nextCutoff));
      onChangeCutoffRound(nextCutoff);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLElement>) => {
    if (!activeDrag) return;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore if already released
    }
    setActiveDrag(null);
    barDragOriginRef.current = null;
  };

  const handleTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (disabled || activeDrag) return;
    const clickedRound = clientXToRound(e.clientX);
    // Move whichever handle is closer
    const distStart = Math.abs(clickedRound - searchStartRound);
    const distSplit = Math.abs(clickedRound - safeCutoff);
    if (distStart < distSplit) {
      const clampedStart = Math.max(
        minHistoryBound + 1,
        Math.min(safeCutoff - minSearchRounds + 1, clickedRound),
      );
      onChangeSearchRounds(safeCutoff - clampedStart + 1);
    } else {
      const snapped = latestRound - clickedRound <= 2 ? latestRound : clickedRound;
      const nextCutoff = Math.max(minCutoffAllowed, Math.min(latestRound, snapped));
      onChangeCutoffRound(nextCutoff);
      const nextMaxSearch = Math.max(minSearchRounds, nextCutoff - minHistoryBound);
      if (safeSearch > nextMaxSearch) onChangeSearchRounds(nextMaxSearch);
    }
  };

  const startPct = toPct(searchStartRound);
  const splitPct = toPct(safeCutoff);
  const trainWidthPct = Math.max(1.5, splitPct - startPct);
  const testWidthPct = Math.max(0, 100 - splitPct);

  const fmtDate = (round: number): string => {
    const d = byRound.get(round)?.date;
    return d ? formatKoreanYearMonth(d) : '';
  };

  const applyPreset = (search: number, holdout: number) => {
    if (disabled) return;
    const nextCutoff = Math.max(minCutoffAllowed, latestRound - holdout);
    const nextMaxSearch = Math.max(minSearchRounds, nextCutoff - minHistoryBound);
    const nextSearch = Math.max(minSearchRounds, Math.min(nextMaxSearch, search));
    onChangeCutoffRound(nextCutoff);
    onChangeSearchRounds(nextSearch);
    // Auto-adjust zoom if preset needs wider view
    if (zoom !== 'all' && latestRound - (nextCutoff - nextSearch) > zoom) {
      setZoom(latestRound - (nextCutoff - nextSearch) > 250 ? 'all' : 260);
    }
  };

  const adjustSearch = (delta: number) => {
    if (disabled) return;
    onChangeSearchRounds(Math.max(minSearchRounds, Math.min(maxSearchForCutoff, safeSearch + delta)));
  };

  const adjustHoldout = (delta: number) => {
    if (disabled) return;
    const nextHoldout = Math.max(0, Math.min(latestRound - minCutoffAllowed, holdoutCount + delta));
    const nextCutoff = latestRound - nextHoldout;
    onChangeCutoffRound(nextCutoff);
    const nextMaxSearch = Math.max(minSearchRounds, nextCutoff - minHistoryBound);
    if (safeSearch > nextMaxSearch) onChangeSearchRounds(nextMaxSearch);
  };

  const midRound = Math.round((windowStart + latestRound) / 2);

  return (
    <div className="optimizer-preset-box stack-sm">
      <div className="timeline-header-row">
        <div className="row-wrap" style={{ gap: 6 }}>
          <Sparkles size={14} color="#38bdf8" />
          <strong style={{ fontSize: 13 }}>1. 타임라인으로 학습 · 검증 구간 지정</strong>
        </div>

        <div className="timeline-zoom-group" role="group" aria-label="타임라인 보기 범위">
          {([120, 260, 'all'] as TimelineZoom[]).map((z) => (
            <button
              key={String(z)}
              type="button"
              className={`timeline-zoom-btn ${zoom === z ? 'active' : ''}`}
              disabled={disabled}
              onClick={() => setZoom(z)}
            >
              {z === 'all' ? '전체' : `최근 ${z}회`}
            </button>
          ))}
          <button
            type="button"
            className={`timeline-zoom-btn ${showDatePicker ? 'active' : ''}`}
            disabled={disabled}
            onClick={() => setShowDatePicker((v) => !v)}
            title="특정 날짜로 기준 시점 지정"
          >
            <Calendar size={11} /> 날짜
          </button>
        </div>
      </div>

      {/* 1-tap quick presets */}
      <div className="timeline-preset-strip">
        {TIMELINE_PRESETS.map((p) => {
          const isCurrent = safeSearch === p.search && holdoutCount === p.holdout;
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

      {showDatePicker && (
        <div className="timeline-date-drawer">
          <span className="muted" style={{ fontSize: 11.5 }}>
            학습 종료 기준 날짜 선택:
          </span>
          <input
            type="date"
            className="input-field optimizer-date-input"
            min={minDate || undefined}
            max={maxDate || undefined}
            disabled={disabled}
            value={byRound.get(safeCutoff)?.date ?? maxDate ?? ''}
            onChange={(e) => {
              const resolved = resolveCutoffRoundByDate(sortedDraws, latestRound, e.target.value);
              const nextCutoff = Math.max(minCutoffAllowed, Math.min(latestRound, resolved));
              onChangeCutoffRound(nextCutoff);
              const nextMaxSearch = Math.max(minSearchRounds, nextCutoff - minHistoryBound);
              if (safeSearch > nextMaxSearch) onChangeSearchRounds(nextMaxSearch);
            }}
          />
          <span className="muted" style={{ fontSize: 11.5 }}>
            → {safeCutoff}회차까지 학습
          </span>
        </div>
      )}

      {/* Interactive Visual Timeline Track */}
      <div className="timeline-scrubber-wrap">
        <div className="timeline-guide-caption">
          <span>← 핸들이나 파란 막대를 좌우로 드래그해 기간을 조절하세요 →</span>
        </div>

        <div
          ref={trackRef}
          className={`timeline-track ${activeDrag ? 'dragging' : ''}`}
          onClick={handleTrackClick}
        >
          {/* Base background (older history) */}
          <div className="timeline-rail" />

          {/* Blue Train / Search Segment (draggable bar) */}
          <div
            className={`timeline-segment train ${activeDrag === 'bar' ? 'active' : ''}`}
            style={{ left: `${startPct}%`, width: `${trainWidthPct}%` }}
            onPointerDown={(e) => handlePointerDown('bar', e)}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            title="좌우로 드래그하여 학습 구간 이동"
          >
            {trainWidthPct >= 16 && (
              <span className="timeline-seg-label">학습 {safeSearch}회</span>
            )}
          </div>

          {/* Emerald Test / Holdout Segment */}
          {holdoutCount > 0 && (
            <div
              className="timeline-segment test"
              style={{ left: `${splitPct}%`, width: `${testWidthPct}%` }}
            >
              {testWidthPct >= 14 && (
                <span className="timeline-seg-label">검증 {holdoutCount}회</span>
              )}
            </div>
          )}

          {/* Left Handle: Search Start */}
          <div
            role="slider"
            tabIndex={disabled ? -1 : 0}
            aria-label="AI 학습 시작 회차"
            aria-valuemin={minHistoryBound + 1}
            aria-valuemax={safeCutoff - minSearchRounds + 1}
            aria-valuenow={searchStartRound}
            className={`timeline-handle start ${activeDrag === 'start' ? 'active' : ''}`}
            style={{ left: `${startPct}%` }}
            onPointerDown={(e) => handlePointerDown('start', e)}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') adjustSearch(1);
              if (e.key === 'ArrowRight') adjustSearch(-1);
            }}
          >
            <div className="timeline-handle-tooltip start">
              {searchStartRound}회
            </div>
            <div className="timeline-handle-knob">
              <GripVertical size={11} />
            </div>
          </div>

          {/* Right/Split Handle: Train End / Validation Start */}
          <div
            role="slider"
            tabIndex={disabled ? -1 : 0}
            aria-label="학습 종료 및 검증 분기 회차"
            aria-valuemin={minCutoffAllowed}
            aria-valuemax={latestRound}
            aria-valuenow={safeCutoff}
            className={`timeline-handle split ${activeDrag === 'split' ? 'active' : ''}`}
            style={{ left: `${splitPct}%` }}
            onPointerDown={(e) => handlePointerDown('split', e)}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') adjustHoldout(1);
              if (e.key === 'ArrowRight') adjustHoldout(-1);
            }}
          >
            <div className="timeline-handle-tooltip split">
              {holdoutCount === 0 ? '최신' : `${safeCutoff}회`}
            </div>
            <div className="timeline-handle-knob">
              <GripVertical size={11} />
            </div>
          </div>
        </div>

        {/* Axis Ticks */}
        <div className="timeline-axis">
          <span>
            {windowStart}회{byRound.get(windowStart)?.date ? ` (${formatKoreanMonthDay(byRound.get(windowStart)!.date)})` : ''}
          </span>
          <span>{midRound}회</span>
          <span>
            최신 {latestRound}회{byRound.get(latestRound)?.date ? ` (${formatKoreanMonthDay(byRound.get(latestRound)!.date)})` : ''}
          </span>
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
                onClick={() => adjustSearch(-5)}
                aria-label="학습 회차 5회 감소"
              >
                <Minus size={12} />
              </button>
              <strong className="timeline-step-val">{safeSearch}회</strong>
              <button
                type="button"
                className="timeline-step-btn"
                disabled={disabled || safeSearch >= maxSearchForCutoff}
                onClick={() => adjustSearch(5)}
                aria-label="학습 회차 5회 증가"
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
              {holdoutCount > 0 ? `${safeCutoff + 1}~${latestRound}회` : '분리 안 함'}
            </span>
          </div>
          <div className="timeline-info-body">
            <span className="muted" style={{ fontSize: 11 }}>
              {holdoutCount > 0
                ? fmtDate(safeCutoff + 1) && fmtDate(latestRound)
                  ? `${fmtDate(safeCutoff + 1)} ~ ${fmtDate(latestRound)}`
                  : '최신 검증 구간'
                : '초록 핸들을 왼쪽으로 당기면 분리'}
            </span>
            <div className="timeline-stepper">
              <button
                type="button"
                className="timeline-step-btn"
                disabled={disabled || holdoutCount <= 0}
                onClick={() => adjustHoldout(-5)}
                aria-label="검증 회차 5회 감소"
              >
                <Minus size={12} />
              </button>
              <strong className="timeline-step-val">
                {holdoutCount > 0 ? `최근 ${holdoutCount}회` : '0회'}
              </strong>
              <button
                type="button"
                className="timeline-step-btn"
                disabled={disabled || holdoutCount >= latestRound - minCutoffAllowed}
                onClick={() => adjustHoldout(5)}
                aria-label="검증 회차 5회 증가"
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
