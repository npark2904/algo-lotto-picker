import React, { useMemo } from 'react';

export type CutoffMode = 'latest' | 'minus10' | 'minus20' | 'minus30' | 'custom';

export interface TestRoundOption {
  value: number;
  label: string;
}

export interface DrawDatePoint {
  round: number;
  date: string;
}

export function computeMinValidCutoff(latestRound: number): number {
  return Math.min(latestRound, Math.max(1, Math.min(60, latestRound)));
}

export function formatKoreanMonthDay(dateStr: string): string {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(dateStr.trim());
  if (!m) return dateStr;
  return `${Number(m[2])}월 ${Number(m[3])}일`;
}

function formatModalTestRoundLabel(rawLabel: string): string {
  const withoutRecent = rawLabel.replace(/^최근\s*/, '').trim();
  const parenMatch = /^(.*?)(\s*\([^)]+\))$/.exec(withoutRecent);
  if (parenMatch) {
    return `기준일로부터 ${parenMatch[1].trim()} 전까지${parenMatch[2]}`;
  }
  return `기준일로부터 ${withoutRecent} 전까지`;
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

export function computeEffectiveCutoffRound(
  latestRound: number,
  cutoffMode: CutoffMode,
  customDate: string,
  drawDates: DrawDatePoint[] = [],
): number {
  const minValidCutoff = computeMinValidCutoff(latestRound);
  if (cutoffMode === 'latest') return latestRound;
  if (cutoffMode === 'minus10') return Math.max(minValidCutoff, latestRound - 10);
  if (cutoffMode === 'minus20') return Math.max(minValidCutoff, latestRound - 20);
  if (cutoffMode === 'minus30') return Math.max(minValidCutoff, latestRound - 30);

  const sorted = [...drawDates].sort((a, b) => a.round - b.round);
  return resolveCutoffRoundByDate(sorted, latestRound, customDate);
}

interface OptimizerScopeFieldsProps {
  testRoundSelectId?: string;
  testRounds: number;
  testRoundOptions: TestRoundOption[];
  onChangeTestRounds: (value: number) => void;
  latestRound: number;
  drawDates?: DrawDatePoint[];
  cutoffMode: CutoffMode;
  onChangeCutoffMode: (mode: CutoffMode) => void;
  customDate: string;
  onChangeCustomDate: (date: string) => void;
  disabled?: boolean;
  children?: React.ReactNode;
}

export const OptimizerScopeFields: React.FC<OptimizerScopeFieldsProps> = ({
  testRoundSelectId,
  testRounds,
  testRoundOptions,
  onChangeTestRounds,
  latestRound,
  drawDates = [],
  cutoffMode,
  onChangeCutoffMode,
  customDate,
  onChangeCustomDate,
  disabled = false,
  children,
}) => {
  const minValidCutoff = computeMinValidCutoff(latestRound);

  const { sortedDraws, byRound, minDate, maxDate } = useMemo(() => {
    const sorted = [...drawDates].sort((a, b) => a.round - b.round);
    const map = new Map<number, DrawDatePoint>();
    for (const d of sorted) {
      map.set(d.round, d);
    }
    const minDraw = sorted.find((d) => d.round >= minValidCutoff) ?? sorted[0];
    const maxDraw = sorted[sorted.length - 1];
    return {
      sortedDraws: sorted,
      byRound: map,
      minDate: minDraw?.date ?? '',
      maxDate: maxDraw?.date ?? '',
    };
  }, [drawDates, minValidCutoff]);

  const effectiveCutoffRound = computeEffectiveCutoffRound(
    latestRound,
    cutoffMode,
    customDate,
    sortedDraws,
  );

  const formatRoundOptionLabel = (round: number, prefix?: string): string => {
    const info = byRound.get(round);
    const datePart = info?.date ? `${formatKoreanMonthDay(info.date)} - ` : '';
    return prefix ? `${prefix} (${datePart}${round}회)` : `${datePart}${round}회까지`;
  };

  const activeCustomDate = customDate || byRound.get(Math.max(minValidCutoff, latestRound - 20))?.date || maxDate;

  return (
    <div className="optimizer-preset-box stack-xs">
      <div className="optimizer-settings-grid">
        <div className="optimizer-setting-field">
          <strong className="optimizer-setting-label">기준 날짜</strong>
          <div className="optimizer-setting-control">
            <select
              className="input-field"
              value={cutoffMode}
              disabled={disabled}
              onChange={(e) => onChangeCutoffMode(e.target.value as CutoffMode)}
            >
              <option value="latest">{formatRoundOptionLabel(latestRound, '최신')}</option>
              {latestRound - 10 >= minValidCutoff && (
                <option value="minus10">{formatRoundOptionLabel(latestRound - 10)}</option>
              )}
              {latestRound - 20 >= minValidCutoff && (
                <option value="minus20">{formatRoundOptionLabel(latestRound - 20)}</option>
              )}
              {latestRound - 30 >= minValidCutoff && (
                <option value="minus30">{formatRoundOptionLabel(latestRound - 30)}</option>
              )}
              <option value="custom">직접 입력 (날짜 선택)</option>
            </select>
            {cutoffMode === 'custom' && (
              <div className="optimizer-cutoff-custom">
                <input
                  type="date"
                  className="input-field optimizer-date-input"
                  min={minDate || undefined}
                  max={maxDate || undefined}
                  disabled={disabled}
                  value={activeCustomDate}
                  onChange={(e) => onChangeCustomDate(e.target.value)}
                />
                <span className="muted">{effectiveCutoffRound}회까지</span>
              </div>
            )}
          </div>
        </div>

        <label className="optimizer-setting-field">
          <strong className="optimizer-setting-label">검증 회차</strong>
          <div className="optimizer-setting-control">
            <select
              id={testRoundSelectId}
              className="input-field"
              value={testRounds}
              disabled={disabled}
              onChange={(e) => onChangeTestRounds(Number(e.target.value))}
            >
              {testRoundOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {formatModalTestRoundLabel(opt.label)}
                </option>
              ))}
            </select>
          </div>
        </label>

        {children}
      </div>

      {effectiveCutoffRound < latestRound && (
        <div className="optimizer-cutoff-hint">
          ※ {byRound.get(effectiveCutoffRound)?.date ? `${formatKoreanMonthDay(byRound.get(effectiveCutoffRound)!.date)} (` : ''}
          {effectiveCutoffRound}회차{byRound.get(effectiveCutoffRound)?.date ? ')' : ''}까지의 이력만으로 탐색합니다. 적용 후 바깥에서 최근{' '}
          {latestRound - effectiveCutoffRound}회차 백테스트를 돌리면 AI가 보지 않은 최신 구간 성과를
          검증할 수 있습니다.
        </div>
      )}
    </div>
  );
};
